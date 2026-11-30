export type PaidPlanTier = 'starter' | 'funded_pro' | 'desk';
export type BillingCycle = 'monthly' | 'annual';

export function isPaidPlanSelection(
  planTier: unknown,
  billingCycle: unknown
): planTier is PaidPlanTier {
  return ['starter', 'funded_pro', 'desk'].includes(String(planTier))
    && (billingCycle === 'monthly' || billingCycle === 'annual');
}

export function deriveCheckoutEntitlement(input: {
  status?: unknown;
  paymentStatus?: unknown;
  metadata?: { planTier?: unknown; billingCycle?: unknown };
}): { active: true; planTier: PaidPlanTier; billingCycle: BillingCycle } | { active: false } {
  const paymentComplete = input.status === 'complete'
    && (input.paymentStatus === 'paid' || input.paymentStatus === 'no_payment_required');
  const planTier = input.metadata?.planTier;
  const billingCycle = input.metadata?.billingCycle;
  if (!paymentComplete || !isPaidPlanSelection(planTier, billingCycle)) return { active: false };
  if (billingCycle !== 'monthly' && billingCycle !== 'annual') return { active: false };
  return { active: true, planTier, billingCycle };
}
