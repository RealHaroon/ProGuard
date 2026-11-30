import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCheckoutEntitlement, isPaidPlanSelection } from '../server/domain/billingEntitlements.ts';

test('accepts only known paid plans and billing cycles', () => {
  assert.equal(isPaidPlanSelection('funded_pro', 'monthly'), true);
  assert.equal(isPaidPlanSelection('desk', 'annual'), true);
  assert.equal(isPaidPlanSelection('admin', 'monthly'), false);
  assert.equal(isPaidPlanSelection('desk', 'lifetime'), false);
});

test('derives entitlement only from completed paid session metadata', () => {
  assert.deepEqual(deriveCheckoutEntitlement({
    status: 'complete',
    paymentStatus: 'paid',
    metadata: { planTier: 'starter', billingCycle: 'monthly' },
  }), { active: true, planTier: 'starter', billingCycle: 'monthly' });
  assert.deepEqual(deriveCheckoutEntitlement({
    status: 'complete',
    paymentStatus: 'paid',
    metadata: { planTier: 'unknown', billingCycle: 'monthly' },
  }), { active: false });
  assert.deepEqual(deriveCheckoutEntitlement({
    status: 'open',
    paymentStatus: 'unpaid',
    metadata: { planTier: 'desk', billingCycle: 'annual' },
  }), { active: false });
});
