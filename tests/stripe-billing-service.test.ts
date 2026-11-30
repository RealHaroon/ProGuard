import assert from 'node:assert/strict';
import test from 'node:test';
import type { FirebaseBillingRepository } from '../server/repositories/firebaseBillingRepository.ts';
import { entitlementForPlan } from '../server/domain/billingEntitlements.ts';
import { StripeBillingService } from '../server/services/stripeBillingService.ts';
import { projectStripeEvent } from '../server/domain/stripeWebhook.ts';

test('Checkout binds the verified owner, configured price, and idempotency key', async () => {
  let storedCustomer: string | null = null;
  const repository = {
    findEntitlement: async () => null,
    reserveCheckout: async () => undefined,
    findCustomerId: async () => storedCustomer,
    saveCustomerId: async (_uid: string, customerId: string) => {
      storedCustomer = customerId;
      return customerId;
    },
  } as unknown as FirebaseBillingRepository;
  const requests: Array<{ path: string; body: URLSearchParams; idempotencyKey: string; apiVersion: string }> = [];
  const request = async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input);
    const headers = new Headers(init?.headers);
    requests.push({
      path,
      body: new URLSearchParams(String(init?.body || '')),
      idempotencyKey: headers.get('Idempotency-Key') || '',
      apiVersion: headers.get('Stripe-Version') || '',
    });
    return path.endsWith('/customers')
      ? new Response(JSON.stringify({ id: 'cus_123' }), { status: 200 })
      : new Response(JSON.stringify({ url: 'https://checkout.stripe.test/session' }), { status: 200 });
  };
  const service = new StripeBillingService(
    repository,
    'sk_test_secret',
    'https://proguard.test',
    { funded_pro_annual: 'price_annual123' },
    '2026-11-18.endive',
    request as typeof fetch
  );

  const url = await service.createCheckout({
    ownerUid: 'owner-1',
    verifiedEmail: 'verified@example.test',
    planTier: 'funded_pro',
    billingCycle: 'annual',
    requestId: 'request-123',
  });

  assert.equal(url, 'https://checkout.stripe.test/session');
  assert.equal(requests[0].body.get('email'), 'verified@example.test');
  assert.equal(requests[0].body.get('metadata[firebase_uid]'), 'owner-1');
  assert.equal(requests[1].body.get('line_items[0][price]'), 'price_annual123');
  assert.equal(requests[1].body.get('subscription_data[metadata][firebase_uid]'), 'owner-1');
  assert.match(requests[1].idempotencyKey, /^proguard-checkout-[a-f0-9]{64}$/);
  assert.equal(requests[1].idempotencyKey.includes('owner-1'), false);
  assert.equal(requests[1].apiVersion, '2026-11-18.endive');
});

test('Checkout refuses to create a second active paid subscription', async () => {
  const repository = {
    findEntitlement: async () => entitlementForPlan({
      ownerUid: 'owner-1',
      planTier: 'starter',
      billingCycle: 'monthly',
      subscriptionStatus: 'active',
      sourceEventCreated: 1,
      updatedAt: '2026-11-30T12:00:00.000Z',
    }),
  } as unknown as FirebaseBillingRepository;
  let requested = false;
  const service = new StripeBillingService(
    repository,
    'sk_test_secret',
    'https://proguard.test',
    { desk_monthly: 'price_desk123' },
    '2026-11-18.endive',
    (async () => {
      requested = true;
      return new Response('{}');
    }) as typeof fetch
  );
  await assert.rejects(() => service.createCheckout({
    ownerUid: 'owner-1',
    verifiedEmail: 'verified@example.test',
    planTier: 'desk',
    billingCycle: 'monthly',
    requestId: 'request-456',
  }), /active paid subscription/);
  assert.equal(requested, false);
});

test('out-of-order webhook delivery is hydrated from the current Stripe subscription', async () => {
  const service = new StripeBillingService(
    {} as FirebaseBillingRepository,
    'sk_test_secret',
    'https://proguard.test',
    {},
    '2026-11-18.endive',
    (async () => new Response(JSON.stringify({
      id: 'sub_123',
      customer: 'cus_123',
      status: 'canceled',
      metadata: { firebase_uid: 'owner-1', plan_tier: 'desk', billing_cycle: 'annual' },
    }), { status: 200 })) as typeof fetch
  );
  const hydrated = await service.hydrateSubscriptionEvent({
    id: 'evt_delayed',
    type: 'customer.subscription.updated',
    created: 100,
    data: { object: {
      id: 'sub_123',
      status: 'active',
      metadata: { firebase_uid: 'owner-1', plan_tier: 'desk', billing_cycle: 'annual' },
    } },
  });
  const projection = projectStripeEvent(hydrated);
  assert.equal(projection?.entitlement.planTier, 'free');
  assert.equal(projection?.entitlement.subscriptionStatus, 'canceled');
});
