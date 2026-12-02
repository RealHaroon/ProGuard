import type { BillingEntitlement } from '../domain/billingEntitlements.ts';
import { accountApiView, type ValidatedAccountInput } from '../domain/tradingAccount.ts';

interface Snapshot {
  exists: boolean;
  id?: string;
  data(): Record<string, any> | undefined;
}

interface FirestoreLike {
  doc(path: string): unknown;
  collection(path: string): {
    get(): Promise<{ docs: Snapshot[] }>;
  };
  runTransaction<T>(handler: (transaction: {
    get(reference: any): Promise<any>;
    create(reference: any, data: unknown): void;
    set(reference: any, data: unknown, options?: unknown): void;
  }) => Promise<T>): Promise<T>;
}

function safeUid(value: string): string {
  if (!value || value.length > 128 || value.includes('/')) throw new Error('Invalid account owner UID.');
  return value;
}

export class AccountConflictError extends Error {}
export class AccountLimitError extends Error {}
export class AccountNotFoundError extends Error {}

export class FirebaseAccountRepository {
  constructor(private readonly firestore: FirestoreLike) {}

  private collectionPath(ownerUid: string) {
    return `users/${safeUid(ownerUid)}/accounts`;
  }

  async list(ownerUid: string): Promise<ReturnType<typeof accountApiView>[]> {
    const snapshot = await this.firestore.collection(this.collectionPath(ownerUid)).get();
    return snapshot.docs
      .filter((item) => item.exists && !item.data()?.archivedAt)
      .map((item) => accountApiView(String(item.id), item.data() || {}));
  }

  async create(
    ownerUid: string,
    input: ValidatedAccountInput,
    entitlement: BillingEntitlement,
    now = new Date()
  ): Promise<ReturnType<typeof accountApiView>> {
    const collection = this.firestore.collection(this.collectionPath(ownerUid));
    const reference = this.firestore.doc(`${this.collectionPath(ownerUid)}/${input.id}`);
    await this.firestore.runTransaction(async (transaction) => {
      const [existing, accounts] = await Promise.all([
        transaction.get(reference),
        transaction.get(collection),
      ]);
      if (existing.exists) throw new AccountConflictError('An account with this ID already exists.');
      const activeCount = accounts.docs.filter((item: Snapshot) => !item.data()?.archivedAt).length;
      if (activeCount >= entitlement.maxAccounts) {
        throw new AccountLimitError(
          `Account limit reached (${activeCount}/${entitlement.maxAccounts}) for ${entitlement.planTier}.`
        );
      }
      transaction.create(reference, {
        ownerId: ownerUid,
        ...input.document,
        financialVersion: 0,
        createdAt: now,
        updatedAt: now,
      });
    });
    return accountApiView(input.id, input.document);
  }

  async update(
    ownerUid: string,
    accountId: string,
    input: ValidatedAccountInput,
    allowDemoFinancialState = false,
    now = new Date()
  ) {
    const reference = this.firestore.doc(`${this.collectionPath(ownerUid)}/${accountId}`);
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const current = snapshot.exists ? snapshot.data() : null;
      if (!current || current.ownerId !== ownerUid || current.archivedAt) {
        throw new AccountNotFoundError('Trading account not found.');
      }
      const {
        balance: _balance,
        equity: _equity,
        peakEquity: _peakEquity,
        peakEodBalance: _peakEodBalance,
        dayStartBalance: _dayStartBalance,
        position: _position,
        avgPrice: _avgPrice,
        status: _status,
        startBalance: _startBalance,
        symbol,
        pointValue,
        ...configuration
      } = input.document;
      const instrument = current.position === 0 ? { symbol, pointValue } : {};
      const patch = allowDemoFinancialState
        ? input.document
        : { ...configuration, ...instrument };
      transaction.set(reference, { ...patch, ownerId: ownerUid, updatedAt: now }, { merge: true });
      return accountApiView(accountId, { ...current, ...patch });
    });
  }

  async archive(ownerUid: string, accountId: string, now = new Date()): Promise<void> {
    const reference = this.firestore.doc(`${this.collectionPath(ownerUid)}/${accountId}`);
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const current = snapshot.exists ? snapshot.data() : null;
      if (!current || current.ownerId !== ownerUid || current.archivedAt) {
        throw new AccountNotFoundError('Trading account not found.');
      }
      if (current.position !== 0) throw new AccountConflictError('Flatten the account before archiving it.');
      transaction.set(reference, { status: 'closed', archivedAt: now, updatedAt: now }, { merge: true });
    });
  }
}
