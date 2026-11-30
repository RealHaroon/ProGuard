import crypto from 'node:crypto';
import {
  entitlementForPlan,
  isPaidPlanSelection,
  type BillingEntitlement,
  type SubscriptionStatus,
} from './billingEntitlements.ts';

export interface StripeEventProjection {
  eventId: string;
  eventType: string;
  eventCreated: number;
  entitlement: BillingEntitlement;
}

export function verifyStripeSignature(
  rawBody: Buffer,
  signatureHeader: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300
): boolean {
  if (!rawBody.length || !secret || rawBody.length > 1_048_576) return false;
  const fields = signatureHeader.split(',').map((part) => part.trim().split('='));
  const timestampText = fields.find(([key]) => key === 't')?.[1];
  const signatures = fields.filter(([key]) => key === 'v1').map(([, value]) => value);
  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(String(timestamp), 'utf8')
    .update('.', 'utf8')
    .update(rawBody)
    .digest();
  return signatures.some((candidate) => {
    if (!/^[a-f0-9]{64}$/i.test(candidate || '')) return false;
    const received = Buffer.from(candidate, 'hex');
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

export function projectStripeEvent(event: unknown, now = new Date()): StripeEventProjection | null {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const root = event as Record<string, unknown>;
  const eventId = stringValue(root.id);
  const eventType = stringValue(root.type);
  const eventCreated = root.created;
  const data = root.data as { object?: unknown } | undefined;
  if (!eventId || !/^evt_[A-Za-z0-9]+$/.test(eventId) || eventId.length > 128
    || !eventType || !Number.isSafeInteger(eventCreated) || !data?.object
    || typeof data.object !== 'object' || Array.isArray(data.object)) return null;
  const object = data.object as Record<string, unknown>;
  const metadata = object.metadata && typeof object.metadata === 'object' && !Array.isArray(object.metadata)
    ? object.metadata as Record<string, unknown>
    : {};
  const ownerUid = stringValue(metadata.firebase_uid) || stringValue(object.client_reference_id);
  const planTier = metadata.plan_tier;
  const billingCycle = metadata.billing_cycle;
  if (!ownerUid || ownerUid.length > 128 || ownerUid.includes('/')) return null;

  let status: SubscriptionStatus;
  if (eventType === 'checkout.session.completed' || eventType === 'checkout.session.async_payment_succeeded') {
    if (typeof object.subscription !== 'string' || !/^sub_[A-Za-z0-9]+$/.test(object.subscription)) return null;
    const paid = object.status === 'complete'
      && (object.payment_status === 'paid' || object.payment_status === 'no_payment_required');
    if (!paid || !isPaidPlanSelection(planTier, billingCycle)) return null;
    if (billingCycle !== 'monthly' && billingCycle !== 'annual') return null;
    status = 'active';
  } else if ([
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
  ].includes(eventType)) {
    if (typeof object.id !== 'string' || !/^sub_[A-Za-z0-9]+$/.test(object.id)) return null;
    if (!isPaidPlanSelection(planTier, billingCycle)) return null;
    if (billingCycle !== 'monthly' && billingCycle !== 'annual') return null;
    const rawStatus = eventType === 'customer.subscription.deleted' ? 'canceled' : object.status;
    if (![
      'active', 'trialing', 'past_due', 'canceled', 'unpaid',
      'incomplete', 'incomplete_expired', 'paused',
    ].includes(String(rawStatus))) return null;
    status = rawStatus as SubscriptionStatus;
  } else {
    return null;
  }

  return {
    eventId,
    eventType,
    eventCreated: Number(eventCreated),
    entitlement: entitlementForPlan({
      ownerUid,
      planTier,
      billingCycle,
      subscriptionStatus: status,
      sourceEventCreated: Number(eventCreated),
      updatedAt: now.toISOString(),
      stripeCustomerId: stringValue(object.customer),
      stripeSubscriptionId: stringValue(object.subscription) || stringValue(object.id),
    }),
  };
}
