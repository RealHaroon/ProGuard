import { paperAccountLocked } from '../domain/paperRiskPolicy.ts';
import type { Express, NextFunction, Request, Response } from 'express';
import { isFuturesPaperSessionOpen } from '../domain/futuresSession.ts';
import type { PaperOrder } from '../domain/orderLifecycle.ts';
import { enforceAccountLimit, freeEntitlement } from '../domain/billingEntitlements.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { FirebaseBillingRepository } from '../repositories/firebaseBillingRepository.ts';
import { FirebaseOrderRepository } from '../repositories/firebaseOrderRepository.ts';
import { FirebaseOrderOutboxRepository } from '../repositories/firebaseOrderOutboxRepository.ts';
import { sameInstrumentFamily, validatePaperOrderApiInput } from '../requestPaperOrderValidation.ts';
import { PaperOrderKeyConflict, PaperOrderService } from '../services/paperOrderService.ts';
import { PaperOrderReconciliationWorker } from '../services/paperOrderReconciliationWorker.ts';
import { UserEventBus } from '../services/userEventBus.ts';

interface PaperOrderRouteDependencies {
  getQuote(symbol: string): { price: number; timestampMs: number; source: string } | null;
  enforceEntitlements?: boolean;
}

const eventBus = new UserEventBus();
let resourcesPromise: Promise<{
  repository: FirebaseOrderRepository;
  service: PaperOrderService;
  firestore: Awaited<ReturnType<typeof getAdminFirestore>>;
  worker: PaperOrderReconciliationWorker;
  billing: FirebaseBillingRepository;
}> | null = null;

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch((error) => {
      if (error instanceof PaperOrderKeyConflict) {
        res.status(409).json({ ok: false, error: error.message });
      } else {
        next(error);
      }
    });
  };
}

async function resources() {
  if (!resourcesPromise) {
    resourcesPromise = (async () => {
      const firestore = await getAdminFirestore();
      const repository = new FirebaseOrderRepository(firestore);
      const outbox = new FirebaseOrderOutboxRepository(firestore);
      return {
        firestore,
        repository,
        service: new PaperOrderService(repository),
        worker: new PaperOrderReconciliationWorker(repository, outbox),
        billing: new FirebaseBillingRepository(firestore),
      };
    })().catch((error) => {
      resourcesPromise = null;
      throw error;
    });
  }
  return resourcesPromise;
}

function authenticatedUid(res: Response): string {
  const uid = res.locals.auth?.uid;
  if (typeof uid !== 'string' || !uid) throw new Error('Authenticated user context is missing.');
  return uid;
}

function apiOrder(order: PaperOrder) {
  const { idempotencyKey: _idempotencyKey, appliedEventIds: _appliedEventIds, ...safe } = order;
  return safe;
}

export function registerPaperOrderRoutes(app: Express, dependencies: PaperOrderRouteDependencies): void {
  app.get('/api/v2/events', (req, res) => {
    const ownerUid = authenticatedUid(res);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`data: ${JSON.stringify({ type: 'connected', ownerUid, timestamp: new Date().toISOString() })}\n\n`);
    const unsubscribe = eventBus.subscribe(ownerUid, res);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.post('/api/v2/paper-orders', asyncRoute(async (req, res) => {
    const ownerUid = authenticatedUid(res);
    const idempotencyKey = String(req.header('idempotency-key') || '').trim();
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      return res.status(400).json({ ok: false, error: 'A valid Idempotency-Key header is required.' });
    }
    const validated = validatePaperOrderApiInput(req.body);
    if (!validated.ok) return res.status(400).json({ ok: false, error: validated.error });
    const quote = dependencies.getQuote(validated.value.symbol);
    if (!quote) return res.status(422).json({ ok: false, error: 'No authoritative quote is available for this symbol.' });

    const { firestore, service, worker, billing } = await resources();
    if (dependencies.enforceEntitlements) {
      const entitlement = await billing.findEntitlement(ownerUid) || freeEntitlement(ownerUid);
      const limitError = enforceAccountLimit(entitlement, await billing.countAccounts(ownerUid));
      if (limitError) return res.status(403).json({ ok: false, error: limitError });
    }
    const accountSnapshot = await firestore.doc(
      `users/${ownerUid}/accounts/${validated.value.accountId}`
    ).get();
    const account = accountSnapshot.exists ? accountSnapshot.data() : null;
    if (!account || account.ownerId !== ownerUid || account.archivedAt) {
      return res.status(404).json({ ok: false, error: 'Trading account not found.' });
    }
    if (typeof account.symbol !== 'string' || !sameInstrumentFamily(account.symbol, validated.value.symbol)) {
      return res.status(422).json({ ok: false, error: 'Order symbol does not match the trading account instrument.' });
    }
    const maxQuantity = Math.min(100, typeof account.maxContracts === 'number' ? account.maxContracts : NaN);
    const killSwitchLocked = paperAccountLocked(account.status);
    const nowMs = Date.now();
    let order = await service.receive({
      ownerUid,
      idempotencyKey,
      accountId: validated.value.accountId,
      symbol: account.symbol.toUpperCase(),
      reduceOnly: validated.value.reduceOnly,
      side: validated.value.side,
      quantity: validated.value.quantity,
      requestedPrice: validated.value.requestedPrice,
      quotePrice: quote.price,
      quoteTimestampMs: quote.timestampMs,
      nowMs,
      maxQuantity,
      maxQuoteAgeMs: 5_000,
      maxPriceDeviationBps: 20,
      killSwitchLocked,
      sessionOpen: isFuturesPaperSessionOpen(new Date(nowMs)),
    });
    if (order.state === 'RISK_APPROVED') {
      try {
        order = await worker.process(ownerUid, `execute:${order.id}`) || order;
      } catch {
        // The durable outbox remains pending for an authenticated retry.
      }
    }
    const safeOrder = apiOrder(order);
    eventBus.publish(ownerUid, { type: 'paper_order_updated', order: safeOrder, quoteSource: quote.source });
    const accepted = order.state !== 'REJECTED' && order.state !== 'CANCELED';
    res.status(accepted ? 202 : 422).json({ ok: accepted, order: safeOrder });
  }));

  app.post('/api/v2/paper-orders/:orderId/reconcile', asyncRoute(async (req, res) => {
    const ownerUid = authenticatedUid(res);
    const orderId = String(req.params.orderId || '');
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(orderId)) {
      return res.status(400).json({ ok: false, error: 'Invalid order ID.' });
    }
    const { worker } = await resources();
    const order = await worker.process(ownerUid, `execute:${orderId}`);
    if (!order) return res.status(409).json({ ok: false, error: 'No executable outbox message is available.' });
    const safeOrder = apiOrder(order);
    eventBus.publish(ownerUid, { type: 'paper_order_updated', order: safeOrder });
    res.json({ ok: true, order: safeOrder });
  }));

  app.get('/api/v2/paper-orders', asyncRoute(async (_req, res) => {
    const uid = authenticatedUid(res);
    const { repository } = await resources();
    const orders = await repository.recentOrders(uid);
    res.set('Cache-Control', 'no-store').json({ ok: true, orders: orders.map(apiOrder) });
  }));

  app.get('/api/v2/paper-orders/:orderId', asyncRoute(async (req, res) => {
    const ownerUid = authenticatedUid(res);
    const orderId = String(req.params.orderId || '');
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(orderId)) {
      return res.status(400).json({ ok: false, error: 'Invalid order ID.' });
    }
    const { repository } = await resources();
    const order = await repository.findById(ownerUid, orderId);
    if (!order) return res.status(404).json({ ok: false, error: 'Paper order not found.' });
    res.json({ ok: true, order: apiOrder(order) });
  }));

  app.get('/api/v2/paper-positions/:accountId/:symbol', asyncRoute(async (req, res) => {
    const ownerUid = authenticatedUid(res);
    const accountId = String(req.params.accountId || '');
    const symbol = String(req.params.symbol || '').trim().toUpperCase();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(accountId) || !/^[A-Z0-9._-]{1,16}$/.test(symbol)) {
      return res.status(400).json({ ok: false, error: 'Invalid position identity.' });
    }
    const { repository } = await resources();
    const position = await repository.findPosition(ownerUid, accountId, symbol);
    if (!position) return res.status(404).json({ ok: false, error: 'Paper position not found.' });
    res.json({ ok: true, position });
  }));
}
