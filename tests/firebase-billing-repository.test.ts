import assert from 'node:assert/strict';
import test from 'node:test';
import { entitlementForPlan } from '../server/domain/billingEntitlements.ts';
import type { StripeEventProjection } from '../server/domain/stripeWebhook.ts';
import { FirebaseBillingRepository } from '../server/repositories/firebaseBillingRepository.ts';

class FakeFirestore {
  readonly documents = new Map<string, Record<string, unknown>>();

  doc(path: string) {
    return { path, get: async () => this.snapshot(path) };
  }

  collection(path: string) {
    return {
      select: () => ({
        get: async () => ({
          docs: [...this.documents.keys()].filter((key) => key.startsWith(`${path}/`)).map(key => this.snapshot(key)),
        }),
      }),
    };
  }

  async runTransaction<T>(handler: (transaction: any) => Promise<T>): Promise<T> {
    const pending = new Map<string, Record<string, unknown>>();
    const transaction = {
      get: async (reference: { path: string }) => this.snapshot(reference.path),
      create: (reference: { path: string }, data: Record<string, unknown>) => {
        if (this.documents.has(reference.path) || pending.has(reference.path)) throw new Error('Document exists.');
        pending.set(reference.path, structuredClone(data));
      },
      set: (reference: { path: string }, data: Record<string, unknown>, options?: { merge?: boolean }) => {
        const existing = pending.get(reference.path) || this.documents.get(reference.path) || {};
        pending.set(reference.path, structuredClone(options?.merge ? { ...existing, ...data } : data));
      },
    };
    const result = await handler(transaction);
    for (const [path, value] of pending) this.documents.set(path, value);
    return result;
  }

  private snapshot(path: string) {
    const value = this.documents.get(path);
    return { exists: Boolean(value), data: () => value ? structuredClone(value) : undefined };
  }
}

function projection(eventId: string, created: number, planTier: 'starter' | 'desk'): StripeEventProjection {
  return {
    eventId,
    eventType: 'customer.subscription.updated',
    eventCreated: created,
    entitlement: entitlementForPlan({
      ownerUid: 'owner-1',
      planTier,
      billingCycle: 'monthly',
      subscriptionStatus: 'active',
      sourceEventCreated: created,
      updatedAt: new Date(created * 1_000).toISOString(),
      stripeCustomerId: 'cus_123',
      stripeSubscriptionId: 'sub_123',
    }),
  };
}

test('billing events are idempotent and atomically project current provider state', async () => {
  const firestore = new FakeFirestore();
  firestore.documents.set('users/owner-1', {
    uid: 'owner-1', planTier: 'free', billingCycle: 'monthly', subscriptionStatus: 'active',
  });
  const repository = new FirebaseBillingRepository(firestore);
  assert.equal(await repository.applyProviderEvent(projection('evt_new', 200, 'desk')), 'applied');
  assert.equal(await repository.applyProviderEvent(projection('evt_new', 200, 'desk')), 'duplicate');

  const entitlement = await repository.findEntitlement('owner-1');
  assert.equal(entitlement?.planTier, 'desk');
  assert.equal(entitlement?.sourceEventCreated, 200);
  assert.equal(firestore.documents.get('users/owner-1')?.planTier, 'desk');
  assert.equal(firestore.documents.get('users/owner-1/billingCheckout/current')?.status, 'completed');
  assert.equal(await repository.findEntitlement('other-owner'), null);
});

test('Stripe customer mapping is owner-scoped and immutable', async () => {
  const repository = new FirebaseBillingRepository(new FakeFirestore());
  assert.equal(await repository.saveCustomerId('owner-1', 'cus_123', new Date()), 'cus_123');
  assert.equal(await repository.saveCustomerId('owner-1', 'cus_999', new Date()), 'cus_123');
  assert.equal(await repository.findCustomerId('owner-1'), 'cus_123');
  assert.equal(await repository.findCustomerId('owner-2'), null);
});

test('an out-of-order delivery can apply the latest hydrated subscription state', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseBillingRepository(firestore);
  assert.equal(await repository.applyProviderEvent(projection('evt_active', 300, 'desk')), 'applied');
  const canceled = projection('evt_old_delivery', 100, 'desk');
  canceled.entitlement = entitlementForPlan({
    ownerUid: 'owner-1',
    planTier: 'desk',
    billingCycle: 'monthly',
    subscriptionStatus: 'canceled',
    sourceEventCreated: 100,
    updatedAt: new Date(300_000).toISOString(),
  });
  assert.equal(await repository.applyProviderEvent(canceled), 'applied');
  assert.equal((await repository.findEntitlement('owner-1'))?.planTier, 'free');
});

test('account aggregation is scoped to the billing owner', async () => {
  const firestore = new FakeFirestore();
  firestore.documents.set('users/owner-1/accounts/a', {});
  firestore.documents.set('users/owner-1/accounts/b', {});
  firestore.documents.set('users/owner-2/accounts/c', {});
  const repository = new FirebaseBillingRepository(firestore);
  firestore.documents.set('users/owner-1/accounts/archived', { archivedAt: new Date() });
  assert.equal(await repository.countAccounts('owner-1'), 2);
  assert.equal(await repository.countAccounts('owner-2'), 1);
});

test('Checkout reservations allow retries but exclude concurrent attempts', async () => {
  const repository = new FirebaseBillingRepository(new FakeFirestore());
  const now = new Date('2026-11-30T12:00:00.000Z');
  const first = 'a'.repeat(64);
  await repository.reserveCheckout({
    ownerUid: 'owner-1', requestHash: first, planTier: 'starter', billingCycle: 'monthly', now,
  });
  await repository.reserveCheckout({
    ownerUid: 'owner-1', requestHash: first, planTier: 'starter', billingCycle: 'monthly', now,
  });
  await assert.rejects(() => repository.reserveCheckout({
    ownerUid: 'owner-1', requestHash: 'b'.repeat(64), planTier: 'desk', billingCycle: 'annual', now,
  }), /already in progress/);
  await repository.reserveCheckout({
    ownerUid: 'owner-1', requestHash: 'b'.repeat(64), planTier: 'desk', billingCycle: 'annual',
    now: new Date(now.getTime() + 31 * 60_000),
  });
});
