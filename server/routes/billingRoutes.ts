import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { freeEntitlement, isPaidPlanSelection } from '../domain/billingEntitlements.ts';
import { projectStripeEvent, verifyStripeSignature } from '../domain/stripeWebhook.ts';
import { getAdminFirestore } from '../firebaseAdmin.ts';
import { FirebaseBillingRepository } from '../repositories/firebaseBillingRepository.ts';
import { StripeBillingService } from '../services/stripeBillingService.ts';

const stripePrices = () => ({
  starter_monthly: process.env.STRIPE_PRICE_STARTER_MONTHLY || '',
  starter_annual: process.env.STRIPE_PRICE_STARTER_ANNUAL || '',
  funded_pro_monthly: process.env.STRIPE_PRICE_FUNDED_PRO_MONTHLY || '',
  funded_pro_annual: process.env.STRIPE_PRICE_FUNDED_PRO_ANNUAL || '',
  desk_monthly: process.env.STRIPE_PRICE_DESK_MONTHLY || '',
  desk_annual: process.env.STRIPE_PRICE_DESK_ANNUAL || '',
});

let repositoryPromise: Promise<FirebaseBillingRepository> | null = null;
async function repository() {
  if (!repositoryPromise) {
    repositoryPromise = getAdminFirestore()
      .then((firestore) => new FirebaseBillingRepository(firestore))
      .catch((error) => {
        repositoryPromise = null;
        throw error;
      });
  }
  return repositoryPromise;
}

function stripeService(billingRepository: FirebaseBillingRepository) {
  return new StripeBillingService(
    billingRepository,
    process.env.STRIPE_SECRET_KEY || '',
    process.env.APP_URL || '',
    stripePrices(),
    process.env.STRIPE_API_VERSION || ''
  );
}

function auth(res: Response): { uid: string; email: string } {
  const value = res.locals.auth;
  if (!value?.uid || !value?.email) throw new Error('Verified billing identity is missing.');
  return { uid: value.uid, email: value.email };
}

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next);
  };
}

export function registerStripeWebhookRoute(app: Express, demoMode: boolean): void {
  app.post('/api/billing/webhook', express.raw({ type: 'application/json', limit: '1mb' }), asyncRoute(async (req, res) => {
    if (demoMode) {
      return res.status(404).json({ ok: false, error: 'Billing webhooks are disabled in Demo Mode.' });
    }
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signature = req.header('stripe-signature') || '';
    const secret = process.env.STRIPE_WEBHOOK_SECRET || '';
    if (!verifyStripeSignature(rawBody, signature, secret)) {
      return res.status(400).json({ ok: false, error: 'Invalid Stripe webhook signature.' });
    }
    let event: unknown;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return res.status(400).json({ ok: false, error: 'Invalid Stripe webhook JSON.' });
    }
    const billingRepository = await repository();
    const hydratedEvent = await stripeService(billingRepository).hydrateSubscriptionEvent(event);
    const projection = projectStripeEvent(hydratedEvent);
    if (!projection) return res.json({ ok: true, received: true, applied: false });
    const outcome = await billingRepository.applyProviderEvent(projection);
    res.json({ ok: true, received: true, applied: outcome === 'applied', outcome });
  }));
}

export function registerBillingRoutes(app: Express, demoMode: boolean): void {
  app.post('/api/v2/billing/checkout', asyncRoute(async (req: Request, res: Response) => {
    const identity = auth(res);
    const { planTier, billingCycle } = req.body || {};
    if (demoMode) {
      return res.json({
        ok: true,
        preview: true,
        activated: false,
        message: 'Demo preview only. No subscription or entitlement was changed.',
      });
    }
    if (!isPaidPlanSelection(planTier, billingCycle)) {
      return res.status(400).json({ ok: false, error: 'Invalid billing plan or cycle.' });
    }
    if (billingCycle !== 'monthly' && billingCycle !== 'annual') {
      return res.status(400).json({ ok: false, error: 'Invalid billing cycle.' });
    }
    const requestId = String(req.header('idempotency-key') || '');
    if (!/^[A-Za-z0-9._:-]{8,64}$/.test(requestId)) {
      return res.status(400).json({ ok: false, error: 'A valid Idempotency-Key header is required.' });
    }
    try {
      const billingRepository = await repository();
      const service = stripeService(billingRepository);
      const checkoutUrl = await service.createCheckout({
        ownerUid: identity.uid,
        verifiedEmail: identity.email,
        planTier,
        billingCycle,
        requestId,
      });
      res.json({ ok: true, checkoutUrl });
    } catch (error) {
      res.status(503).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Billing checkout is unavailable.',
      });
    }
  }));

  app.get('/api/v2/billing/entitlement', asyncRoute(async (_req, res) => {
    const identity = auth(res);
    const entitlement = await (await repository()).findEntitlement(identity.uid)
      || freeEntitlement(identity.uid);
    res.json({ ok: true, entitlement });
  }));
}
