import type { Express, NextFunction, Request, Response } from 'express';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { createInternalAuthMiddleware } from '../internalAuth.ts';
import { ServiceTelemetry, structuredLog } from '../observability.ts';
import { FirebaseOrderOutboxRepository } from '../repositories/firebaseOrderOutboxRepository.ts';
import { FirebaseOrderRepository } from '../repositories/firebaseOrderRepository.ts';
import { PaperOrderReconciliationJob } from '../services/paperOrderReconciliationJob.ts';
import { PaperOrderReconciliationWorker } from '../services/paperOrderReconciliationWorker.ts';

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next);
  };
}

let jobPromise: Promise<PaperOrderReconciliationJob> | null = null;
async function reconciliationJob() {
  if (!jobPromise) {
    jobPromise = getAdminFirestore()
      .then((firestore) => {
        const orders = new FirebaseOrderRepository(firestore);
        const outbox = new FirebaseOrderOutboxRepository(firestore);
        return new PaperOrderReconciliationJob(
          outbox,
          new PaperOrderReconciliationWorker(orders, outbox)
        );
      })
      .catch((error) => {
        jobPromise = null;
        throw error;
      });
  }
  return jobPromise;
}

let readinessCache: { checkedAtMs: number; ready: boolean } | null = null;
async function firebaseReady(): Promise<boolean> {
  const now = Date.now();
  if (readinessCache && now - readinessCache.checkedAtMs < 10_000) return readinessCache.ready;
  try {
    const firestore = await getAdminFirestore();
    await firestore.doc('_system/readiness').get();
    readinessCache = { checkedAtMs: now, ready: true };
  } catch {
    readinessCache = { checkedAtMs: now, ready: false };
  }
  return readinessCache.ready;
}

export function registerOperationsRoutes(
  app: Express,
  telemetry: ServiceTelemetry,
  options?: { runAlertDeliveryJob(limit: number): Promise<{
    discovered: number;
    processed: number;
    skipped: number;
    failed: number;
  }> }
): void {
  const internalAuth = createInternalAuthMiddleware(process.env.PROGUARD_INTERNAL_TOKEN || '');

  app.get('/api/ready', asyncRoute(async (_req, res) => {
    const ready = await firebaseReady();
    res.status(ready ? 200 : 503).json({
      ok: ready,
      ready,
      timestamp: new Date().toISOString(),
      requestId: res.locals.requestId,
    });
  }));

  app.get('/api/internal/metrics', internalAuth, (_req, res) => {
    res.json({ ok: true, metrics: telemetry.snapshot() });
  });

  app.post('/api/internal/jobs/paper-orders', internalAuth, asyncRoute(async (req, res) => {
    const requestedLimit = Number(req.query.limit || 50);
    const limit = Number.isSafeInteger(requestedLimit) ? requestedLimit : 50;
    const startedAt = Date.now();
    const result = await (await reconciliationJob()).run(limit);
    telemetry.recordJob('paper_order_reconciliation', result);
    structuredLog(result.failed ? 'WARN' : 'INFO', 'paper_order_reconciliation_job', {
      requestId: res.locals.requestId,
      ...result,
      durationMs: Date.now() - startedAt,
    });
    res.status(result.failed ? 207 : 200).json({ ok: result.failed === 0, result });
  }));

  if (options) {
    app.post('/api/internal/jobs/alerts', internalAuth, asyncRoute(async (req, res) => {
      const requestedLimit = Number(req.query.limit || 10);
      const limit = Number.isSafeInteger(requestedLimit) ? requestedLimit : 10;
      const startedAt = Date.now();
      const result = await options.runAlertDeliveryJob(limit);
      telemetry.recordJob('alert_delivery', result);
      structuredLog(result.failed ? 'WARN' : 'INFO', 'alert_delivery_job', {
        requestId: res.locals.requestId,
        ...result,
        durationMs: Date.now() - startedAt,
      });
      res.status(result.failed ? 207 : 200).json({ ok: result.failed === 0, result });
    }));
  }
}
