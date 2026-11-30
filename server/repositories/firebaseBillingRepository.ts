import type { BillingEntitlement } from '../domain/billingEntitlements.ts';
import type { StripeEventProjection } from '../domain/stripeWebhook.ts';
import { idempotencyDocumentId } from './firebaseOrderRepository.ts';

interface Snapshot {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

interface BillingFirestoreLike {
  doc(path: string): { get(): Promise<Snapshot> };
  collection?(path: string): {
    count(): { get(): Promise<{ data(): { count: number } }> };
  };
  runTransaction<T>(handler: (transaction: {
    get(reference: unknown): Promise<Snapshot>;
    create(reference: unknown, data: unknown): void;
    set(reference: unknown, data: unknown, options?: unknown): void;
  }) => Promise<T>): Promise<T>;
}

function safeUid(ownerUid: string): string {
  if (!ownerUid || ownerUid.length > 128 || ownerUid.includes('/')) throw new Error('Invalid billing owner UID.');
  return ownerUid;
}

function readEntitlement(value: Record<string, unknown> | undefined, ownerUid: string): BillingEntitlement {
  const entitlement = value as unknown as BillingEntitlement;
  if (
    !entitlement
    || entitlement.ownerUid !== ownerUid
    || !['free', 'starter', 'funded_pro', 'desk'].includes(entitlement.planTier)
    || !['monthly', 'annual'].includes(entitlement.billingCycle)
    || ![
      'active', 'trialing', 'past_due', 'canceled', 'unpaid',
      'incomplete', 'incomplete_expired', 'paused',
    ].includes(entitlement.subscriptionStatus)
    || typeof entitlement.accessActive !== 'boolean'
    || !Number.isSafeInteger(entitlement.maxAccounts)
    || entitlement.maxAccounts < 1
    || !entitlement.features
    || typeof entitlement.features.paperTrading !== 'boolean'
    || !Number.isSafeInteger(entitlement.sourceEventCreated)
  ) {
    throw new Error('Stored billing entitlement is invalid.');
  }
  return entitlement;
}

export class FirebaseBillingRepository {
  constructor(private readonly firestore: BillingFirestoreLike) {}

  private entitlementPath(ownerUid: string) {
    return `users/${safeUid(ownerUid)}/billing/entitlement`;
  }

  private customerPath(ownerUid: string) {
    return `stripeCustomers/${idempotencyDocumentId(safeUid(ownerUid))}`;
  }

  private checkoutPath(ownerUid: string) {
    return `users/${safeUid(ownerUid)}/billingCheckout/current`;
  }

  async findEntitlement(ownerUid: string): Promise<BillingEntitlement | null> {
    const snapshot = await this.firestore.doc(this.entitlementPath(ownerUid)).get();
    if (!snapshot.exists) return null;
    const value = readEntitlement(snapshot.data(), ownerUid);
    return structuredClone(value);
  }

  async findCustomerId(ownerUid: string): Promise<string | null> {
    const snapshot = await this.firestore.doc(this.customerPath(ownerUid)).get();
    if (!snapshot.exists) return null;
    const value = snapshot.data();
    if (value?.ownerUid !== ownerUid || typeof value.customerId !== 'string') {
      throw new Error('Stored Stripe customer ownership mismatch.');
    }
    return value.customerId;
  }

  async saveCustomerId(ownerUid: string, customerId: string, now: Date): Promise<string> {
    if (!/^cus_[A-Za-z0-9]+$/.test(customerId)) throw new Error('Invalid Stripe customer ID.');
    const reference = this.firestore.doc(this.customerPath(ownerUid));
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (snapshot.exists) {
        const existing = snapshot.data();
        if (existing?.ownerUid !== ownerUid || typeof existing.customerId !== 'string') {
          throw new Error('Stored Stripe customer ownership mismatch.');
        }
        return existing.customerId;
      }
      transaction.create(reference, {
        ownerUid,
        customerId,
        createdAt: now.toISOString(),
      });
      return customerId;
    });
  }

  async reserveCheckout(input: {
    ownerUid: string;
    requestHash: string;
    planTier: string;
    billingCycle: string;
    now: Date;
    leaseMs?: number;
  }): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(input.requestHash)) throw new Error('Invalid Checkout request hash.');
    const reference = this.firestore.doc(this.checkoutPath(input.ownerUid));
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const current = snapshot.exists ? snapshot.data() : null;
      const active = current?.status === 'pending'
        && typeof current.expiresAt === 'string'
        && Date.parse(current.expiresAt) > input.now.getTime();
      if (active && current?.requestHash !== input.requestHash) {
        throw new Error('Another billing Checkout is already in progress.');
      }
      transaction.set(reference, {
        ownerUid: input.ownerUid,
        requestHash: input.requestHash,
        planTier: input.planTier,
        billingCycle: input.billingCycle,
        status: 'pending',
        createdAt: input.now.toISOString(),
        expiresAt: new Date(input.now.getTime() + (input.leaseMs ?? 30 * 60_000)).toISOString(),
      });
    });
  }

  async applyProviderEvent(
    projection: StripeEventProjection
  ): Promise<'applied' | 'duplicate'> {
    const { entitlement } = projection;
    const eventReference = this.firestore.doc(
      `stripeWebhookEvents/${idempotencyDocumentId(projection.eventId)}`
    );
    const entitlementReference = this.firestore.doc(this.entitlementPath(entitlement.ownerUid));
    const profileReference = this.firestore.doc(`users/${safeUid(entitlement.ownerUid)}`);
    const checkoutReference = this.firestore.doc(this.checkoutPath(entitlement.ownerUid));
    return this.firestore.runTransaction(async (transaction) => {
      const [eventSnapshot, entitlementSnapshot, profileSnapshot] = await Promise.all([
        transaction.get(eventReference),
        transaction.get(entitlementReference),
        transaction.get(profileReference),
      ]);
      if (eventSnapshot.exists) return 'duplicate';
      if (entitlementSnapshot.exists) {
        readEntitlement(entitlementSnapshot.data(), entitlement.ownerUid);
      }
      transaction.create(eventReference, {
        eventId: projection.eventId,
        eventType: projection.eventType,
        ownerUid: entitlement.ownerUid,
        eventCreated: projection.eventCreated,
        outcome: 'applied',
        processedAt: entitlement.updatedAt,
      });
      transaction.set(entitlementReference, entitlement);
      transaction.set(checkoutReference, {
        ownerUid: entitlement.ownerUid,
        status: 'completed',
        completedByEventId: projection.eventId,
        completedAt: entitlement.updatedAt,
      }, { merge: true });
      if (profileSnapshot.exists) {
        transaction.set(profileReference, {
          planTier: entitlement.planTier,
          billingCycle: entitlement.billingCycle,
          subscriptionStatus: ['active', 'trialing', 'past_due'].includes(entitlement.subscriptionStatus)
            ? entitlement.subscriptionStatus
            : 'active',
          updatedAt: new Date(entitlement.updatedAt),
        }, { merge: true });
      }
      return 'applied';
    });
  }

  async countAccounts(ownerUid: string): Promise<number> {
    if (!this.firestore.collection) throw new Error('Firestore account aggregation is unavailable.');
    const snapshot = await this.firestore.collection(`users/${safeUid(ownerUid)}/accounts`).count().get();
    const count = snapshot.data().count;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid Firestore account count.');
    return count;
  }
}
