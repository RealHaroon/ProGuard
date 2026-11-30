export type PaidPlanTier = 'starter' | 'funded_pro' | 'desk';
export type BillingCycle = 'monthly' | 'annual';
export type PlanTier = 'free' | PaidPlanTier;
export type SubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'incomplete'
  | 'incomplete_expired'
  | 'paused';

export interface BillingEntitlement {
  ownerUid: string;
  planTier: PlanTier;
  billingCycle: BillingCycle;
  subscriptionStatus: SubscriptionStatus;
  accessActive: boolean;
  maxAccounts: number;
  features: {
    paperTrading: boolean;
    cloudEnforcer: boolean;
    tradeCopier: boolean;
  };
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  sourceEventCreated: number;
  updatedAt: string;
}

const PLAN_POLICIES: Record<PlanTier, Omit<BillingEntitlement, 'ownerUid' | 'billingCycle' | 'subscriptionStatus' | 'accessActive' | 'sourceEventCreated' | 'updatedAt'>> = {
  free: { maxAccounts: 1, features: { paperTrading: true, cloudEnforcer: false, tradeCopier: false } },
  starter: { maxAccounts: 3, features: { paperTrading: true, cloudEnforcer: true, tradeCopier: false } },
  funded_pro: { maxAccounts: 15, features: { paperTrading: true, cloudEnforcer: true, tradeCopier: true } },
  desk: { maxAccounts: 999, features: { paperTrading: true, cloudEnforcer: true, tradeCopier: true } },
};

export function entitlementForPlan(input: {
  ownerUid: string;
  planTier: PlanTier;
  billingCycle: BillingCycle;
  subscriptionStatus: SubscriptionStatus;
  sourceEventCreated: number;
  updatedAt: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
}): BillingEntitlement {
  const paidAccess = input.planTier !== 'free'
    && (input.subscriptionStatus === 'active' || input.subscriptionStatus === 'trialing');
  const suspended = input.planTier !== 'free'
    && ['past_due', 'unpaid', 'incomplete', 'incomplete_expired', 'paused']
      .includes(input.subscriptionStatus);
  const effectivePlan = paidAccess ? input.planTier : 'free';
  const policy = PLAN_POLICIES[effectivePlan];
  return {
    ownerUid: input.ownerUid,
    planTier: effectivePlan,
    billingCycle: paidAccess ? input.billingCycle : 'monthly',
    subscriptionStatus: input.subscriptionStatus,
    accessActive: !suspended && (effectivePlan === 'free' || paidAccess),
    ...policy,
    features: suspended ? { ...policy.features, paperTrading: false } : policy.features,
    ...(input.stripeCustomerId ? { stripeCustomerId: input.stripeCustomerId } : {}),
    ...(input.stripeSubscriptionId ? { stripeSubscriptionId: input.stripeSubscriptionId } : {}),
    sourceEventCreated: input.sourceEventCreated,
    updatedAt: input.updatedAt,
  };
}

export function freeEntitlement(ownerUid: string, updatedAt = new Date().toISOString()): BillingEntitlement {
  return entitlementForPlan({
    ownerUid,
    planTier: 'free',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
    sourceEventCreated: 0,
    updatedAt,
  });
}

export function enforceAccountLimit(entitlement: BillingEntitlement, accountCount: number): string | null {
  if (!Number.isSafeInteger(accountCount) || accountCount < 0) return 'Account count is invalid.';
  if (!entitlement.features.paperTrading) return 'Paper trading is not enabled for this subscription.';
  if (accountCount > entitlement.maxAccounts) {
    return `Account limit exceeded (${accountCount}/${entitlement.maxAccounts}) for ${entitlement.planTier}.`;
  }
  return null;
}

export function isPaidPlanSelection(
  planTier: unknown,
  billingCycle: unknown
): planTier is PaidPlanTier {
  return ['starter', 'funded_pro', 'desk'].includes(String(planTier))
    && (billingCycle === 'monthly' || billingCycle === 'annual');
}
