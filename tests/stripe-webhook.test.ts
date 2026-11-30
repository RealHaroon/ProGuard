import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { projectStripeEvent, verifyStripeSignature } from '../server/domain/stripeWebhook.ts';

const secret = 'whsec_test_secret';
const timestamp = 1_800_000_000;
const raw = Buffer.from('{"id":"evt_1"}', 'utf8');
const signature = crypto.createHmac('sha256', secret)
  .update(`${timestamp}.${raw.toString('utf8')}`, 'utf8')
  .digest('hex');

test('verifies Stripe signatures against the exact raw body and timestamp', () => {
  const header = `t=${timestamp},v1=${signature}`;
  assert.equal(verifyStripeSignature(raw, header, secret, timestamp), true);
  assert.equal(verifyStripeSignature(Buffer.from('{"id":"evt_2"}'), header, secret, timestamp), false);
  assert.equal(verifyStripeSignature(raw, header, secret, timestamp + 301), false);
  assert.equal(verifyStripeSignature(raw, `t=${timestamp},v1=${'0'.repeat(64)}`, secret, timestamp), false);
});

test('projects verified Checkout and subscription events into entitlements', () => {
  const checkout = projectStripeEvent({
    id: 'evt_checkout',
    type: 'checkout.session.completed',
    created: 100,
    data: { object: {
      id: 'cs_1',
      status: 'complete',
      payment_status: 'paid',
      customer: 'cus_123',
      subscription: 'sub_123',
      client_reference_id: 'owner-1',
      metadata: { firebase_uid: 'owner-1', plan_tier: 'starter', billing_cycle: 'monthly' },
    } },
  }, new Date('2026-11-30T12:00:00.000Z'));
  assert.equal(checkout?.entitlement.planTier, 'starter');
  assert.equal(checkout?.entitlement.stripeCustomerId, 'cus_123');

  const canceled = projectStripeEvent({
    id: 'evt_deleted',
    type: 'customer.subscription.deleted',
    created: 200,
    data: { object: {
      id: 'sub_123',
      customer: 'cus_123',
      status: 'active',
      metadata: { firebase_uid: 'owner-1', plan_tier: 'desk', billing_cycle: 'annual' },
    } },
  });
  assert.equal(canceled?.entitlement.planTier, 'free');
  assert.equal(canceled?.entitlement.subscriptionStatus, 'canceled');
  const paused = projectStripeEvent({
    id: 'evt_paused',
    type: 'customer.subscription.updated',
    created: 201,
    data: { object: {
      id: 'sub_123',
      customer: 'cus_123',
      status: 'paused',
      metadata: { firebase_uid: 'owner-1', plan_tier: 'desk', billing_cycle: 'annual' },
    } },
  });
  assert.equal(paused?.entitlement.accessActive, false);
  assert.equal(paused?.entitlement.features.paperTrading, false);
  assert.equal(projectStripeEvent({ id: 'evt_x', type: 'invoice.created', created: 1, data: { object: {} } }), null);
});
