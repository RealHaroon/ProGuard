import crypto from 'node:crypto';
import type { BillingCycle, PaidPlanTier } from '../domain/billingEntitlements.ts';
import { FirebaseBillingRepository } from '../repositories/firebaseBillingRepository.ts';

interface StripeResponse extends Record<string, unknown> {
  id?: string;
  url?: string;
  error?: { message?: string };
}

export class StripeBillingService {
  constructor(
    private readonly repository: FirebaseBillingRepository,
    private readonly secretKey: string,
    private readonly appUrl: string,
    private readonly prices: Record<string, string>,
    private readonly apiVersion: string,
    private readonly request: typeof fetch = fetch
  ) {}

  private async stripeRequest(
    path: string,
    parameters: URLSearchParams,
    idempotencyKey: string
  ): Promise<StripeResponse> {
    if (!/^\d{4}-\d{2}-\d{2}\.[a-z]+$/.test(this.apiVersion)) {
      throw new Error('Stripe API version is not configured.');
    }
    const response = await this.request(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': idempotencyKey,
        'Stripe-Version': this.apiVersion,
      },
      body: parameters.toString(),
    });
    const body = await response.json() as StripeResponse;
    if (!response.ok) throw new Error(body.error?.message || 'Stripe request failed.');
    return body;
  }

  async retrieveSubscription(subscriptionId: string): Promise<Record<string, unknown>> {
    if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) throw new Error('Invalid Stripe subscription ID.');
    if (!this.secretKey || !/^\d{4}-\d{2}-\d{2}\.[a-z]+$/.test(this.apiVersion)) {
      throw new Error('Stripe subscription retrieval is not configured.');
    }
    const response = await this.request(
      `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { headers: { Authorization: `Bearer ${this.secretKey}`, 'Stripe-Version': this.apiVersion } }
    );
    const body = await response.json() as StripeResponse;
    if (!response.ok) throw new Error(body.error?.message || 'Stripe subscription retrieval failed.');
    if (body.id !== subscriptionId) throw new Error('Stripe returned an unexpected subscription.');
    return body;
  }

  async hydrateSubscriptionEvent(event: unknown): Promise<unknown> {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return event;
    const root = event as Record<string, unknown>;
    const eventType = typeof root.type === 'string' ? root.type : '';
    if (eventType === 'customer.subscription.deleted') return event;
    const hydratable = [
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded',
      'customer.subscription.created',
      'customer.subscription.updated',
    ].includes(eventType);
    if (!hydratable) return event;
    const data = root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? root.data as Record<string, unknown>
      : null;
    const object = data?.object && typeof data.object === 'object' && !Array.isArray(data.object)
      ? data.object as Record<string, unknown>
      : null;
    if (!object) return event;
    const subscriptionId = eventType.startsWith('checkout.session.')
      ? object.subscription
      : eventType.startsWith('customer.subscription.') ? object.id : null;
    if (typeof subscriptionId !== 'string' || !subscriptionId.startsWith('sub_')) return event;
    const subscription = await this.retrieveSubscription(subscriptionId);
    return {
      ...root,
      type: 'customer.subscription.updated',
      data: { ...data, object: subscription },
    };
  }

  private idempotencyKey(purpose: string, ...values: string[]): string {
    const digest = crypto.createHash('sha256').update(values.join('\u0000'), 'utf8').digest('hex');
    return `proguard-${purpose}-${digest}`;
  }

  private returnBaseUrl(): string {
    let url: URL;
    try {
      url = new URL(this.appUrl);
    } catch {
      throw new Error('APP_URL is not configured for billing.');
    }
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !localHttp) throw new Error('Billing APP_URL must use HTTPS.');
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  }

  private async customer(ownerUid: string, verifiedEmail: string): Promise<string> {
    const existing = await this.repository.findCustomerId(ownerUid);
    if (existing) return existing;
    const parameters = new URLSearchParams({
      email: verifiedEmail,
      'metadata[firebase_uid]': ownerUid,
    });
    const response = await this.stripeRequest(
      'customers',
      parameters,
      this.idempotencyKey('customer', ownerUid)
    );
    if (!response.id) throw new Error('Stripe did not return a customer ID.');
    return this.repository.saveCustomerId(ownerUid, response.id, new Date());
  }

  async createCheckout(input: {
    ownerUid: string;
    verifiedEmail: string;
    planTier: PaidPlanTier;
    billingCycle: BillingCycle;
    requestId: string;
  }): Promise<string> {
    if (!this.secretKey) throw new Error('Stripe billing is not configured.');
    if (!/^\d{4}-\d{2}-\d{2}\.[a-z]+$/.test(this.apiVersion)) {
      throw new Error('Stripe API version is not configured.');
    }
    const price = this.prices[`${input.planTier}_${input.billingCycle}`];
    if (!/^price_[A-Za-z0-9]+$/.test(price || '')) throw new Error('Stripe price is not configured.');
    const returnBaseUrl = this.returnBaseUrl();
    const current = await this.repository.findEntitlement(input.ownerUid);
    if (current?.accessActive && current.planTier !== 'free') {
      throw new Error('An active paid subscription already exists for this account.');
    }
    const requestHash = crypto.createHash('sha256')
      .update(`${input.ownerUid}\u0000${input.requestId}`, 'utf8')
      .digest('hex');
    await this.repository.reserveCheckout({
      ownerUid: input.ownerUid,
      requestHash,
      planTier: input.planTier,
      billingCycle: input.billingCycle,
      now: new Date(),
    });
    const customerId = await this.customer(input.ownerUid, input.verifiedEmail);
    const metadata = {
      firebase_uid: input.ownerUid,
      plan_tier: input.planTier,
      billing_cycle: input.billingCycle,
    };
    const parameters = new URLSearchParams({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: input.ownerUid,
      success_url: `${returnBaseUrl}?billing=success`,
      cancel_url: `${returnBaseUrl}?billing=cancel`,
      'line_items[0][price]': price,
      'line_items[0][quantity]': '1',
      'metadata[firebase_uid]': metadata.firebase_uid,
      'metadata[plan_tier]': metadata.plan_tier,
      'metadata[billing_cycle]': metadata.billing_cycle,
      'subscription_data[metadata][firebase_uid]': metadata.firebase_uid,
      'subscription_data[metadata][plan_tier]': metadata.plan_tier,
      'subscription_data[metadata][billing_cycle]': metadata.billing_cycle,
    });
    const response = await this.stripeRequest(
      'checkout/sessions',
      parameters,
      this.idempotencyKey('checkout', input.ownerUid, input.requestId)
    );
    if (!response.url) throw new Error('Stripe did not return a Checkout URL.');
    return response.url;
  }
}
