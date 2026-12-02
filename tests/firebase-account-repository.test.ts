import assert from 'node:assert/strict';
import test from 'node:test';
import { freeEntitlement } from '../server/domain/billingEntitlements.ts';
import { validateTradingAccountInput } from '../server/domain/tradingAccount.ts';
import {
  AccountConflictError,
  AccountLimitError,
  AccountNotFoundError,
  FirebaseAccountRepository,
} from '../server/repositories/firebaseAccountRepository.ts';
import { validAccount } from './trading-account.test.ts';

class FakeFirestore {
  readonly documents = new Map<string, Record<string, any>>();

  doc(path: string) {
    return { path };
  }

  collection(path: string) {
    return {
      path,
      get: async () => this.query({ path }),
    };
  }

  async runTransaction<T>(handler: (transaction: any) => Promise<T>): Promise<T> {
    const pending = new Map<string, Record<string, any>>();
    const transaction = {
      get: async (reference: { path: string }) => reference.path.split('/').length % 2 === 0
        ? this.snapshot(reference.path)
        : this.query(reference),
      create: (reference: { path: string }, data: Record<string, any>) => {
        if (this.documents.has(reference.path) || pending.has(reference.path)) throw new Error('exists');
        pending.set(reference.path, structuredClone(data));
      },
      set: (reference: { path: string }, data: Record<string, any>, options?: { merge?: boolean }) => {
        const current = pending.get(reference.path) || this.documents.get(reference.path) || {};
        pending.set(reference.path, structuredClone(options?.merge ? { ...current, ...data } : data));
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

  private query(reference: { path: string }) {
    const prefix = `${reference.path}/`;
    const docs = [...this.documents.entries()]
      .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
      .map(([path, value]) => ({
        id: path.slice(prefix.length),
        exists: true,
        data: () => structuredClone(value),
      }));
    return { docs };
  }
}

function validated(id = 'acct-1') {
  const result = validateTradingAccountInput(validAccount(id));
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

test('creates, lists, and updates accounts only inside the owner partition', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseAccountRepository(firestore);
  await repository.create('owner-1', validated(), freeEntitlement('owner-1'));
  assert.equal((await repository.list('owner-1')).length, 1);
  assert.equal((await repository.list('owner-2')).length, 0);

  const changed = validated();
  changed.document.accountName = 'Renamed Account';
  changed.document.balance = 999_999;
  changed.document.position = 4;
  changed.document.status = 'emergency';
  await repository.update('owner-1', 'acct-1', changed);
  const productionAccount = (await repository.list('owner-1'))[0];
  assert.equal(productionAccount.accountName, 'Renamed Account');
  assert.equal(productionAccount.state.balance, 50_000);
  assert.equal(productionAccount.position, 0);
  assert.equal(productionAccount.status, 'protected');

  await repository.update('owner-1', 'acct-1', changed, true);
  const demoAccount = (await repository.list('owner-1'))[0];
  assert.equal(demoAccount.state.balance, 999_999);
  assert.equal(demoAccount.position, 4);
  assert.equal(demoAccount.status, 'emergency');
  await assert.rejects(() => repository.update('owner-2', 'acct-1', changed), AccountNotFoundError);
});

test('enforces account quota and rejects duplicate IDs', async () => {
  const repository = new FirebaseAccountRepository(new FakeFirestore());
  await repository.create('owner-1', validated(), freeEntitlement('owner-1'));
  await assert.rejects(
    () => repository.create('owner-1', validated('acct-2'), freeEntitlement('owner-1')),
    AccountLimitError
  );
  await assert.rejects(
    () => repository.create('owner-1', validated(), { ...freeEntitlement('owner-1'), maxAccounts: 2 }),
    AccountConflictError
  );
});

test('archives flat accounts but refuses to archive an open position', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseAccountRepository(firestore);
  await repository.create('owner-1', validated(), freeEntitlement('owner-1'));
  await repository.archive('owner-1', 'acct-1');
  assert.equal((await repository.list('owner-1')).length, 0);

  const open = validated('open-account');
  open.document.position = 1;
  await repository.create('owner-1', open, freeEntitlement('owner-1'));
  await assert.rejects(() => repository.archive('owner-1', 'open-account'), AccountConflictError);
});
