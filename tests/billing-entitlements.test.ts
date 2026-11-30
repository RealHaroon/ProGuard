import assert from 'node:assert/strict';
import test from 'node:test';
import {
  enforceAccountLimit,
  entitlementForPlan,
  freeEntitlement,
  isPaidPlanSelection,
} from '../server/domain/billingEntitlements.ts';

test('accepts only known paid plans and billing cycles', () => {
  assert.equal(isPaidPlanSelection('funded_pro', 'monthly'), true);
  assert.equal(isPaidPlanSelection('desk', 'annual'), true);
  assert.equal(isPaidPlanSelection('admin', 'monthly'), false);
  assert.equal(isPaidPlanSelection('desk', 'lifetime'), false);
});

test('derives server account and feature limits from active subscription state', () => {
  const active = entitlementForPlan({
    ownerUid: 'owner-1',
    planTier: 'funded_pro',
    billingCycle: 'annual',
    subscriptionStatus: 'active',
    sourceEventCreated: 100,
    updatedAt: '2026-11-30T12:00:00.000Z',
  });
  assert.equal(active.maxAccounts, 15);
  assert.equal(active.features.tradeCopier, true);
  assert.equal(enforceAccountLimit(active, 15), null);
  assert.match(enforceAccountLimit(active, 16) || '', /limit exceeded/);

  const pastDue = entitlementForPlan({
    ownerUid: 'owner-1',
    planTier: 'desk',
    billingCycle: 'monthly',
    subscriptionStatus: 'past_due',
    sourceEventCreated: 101,
    updatedAt: '2026-11-30T12:00:01.000Z',
  });
  assert.equal(pastDue.planTier, 'free');
  assert.equal(pastDue.maxAccounts, 1);
  assert.equal(pastDue.accessActive, false);
  assert.equal(pastDue.features.paperTrading, false);
  assert.match(enforceAccountLimit(pastDue, 1) || '', /not enabled/);
  assert.equal(freeEntitlement('owner-2').features.paperTrading, true);
});
