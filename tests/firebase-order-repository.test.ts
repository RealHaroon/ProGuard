import assert from 'node:assert/strict';
import test from 'node:test';
import type { PaperOrder, PaperOrderEvent } from '../server/domain/orderLifecycle.ts';
import {
  FirebaseOrderRepository,
  idempotencyDocumentId,
  paperPositionDocumentId,
  type AdminFirestoreLike,
} from '../server/repositories/firebaseOrderRepository.ts';
import { FirebaseOrderOutboxRepository } from '../server/repositories/firebaseOrderOutboxRepository.ts';

class FakeFirestore implements AdminFirestoreLike {
  readonly documents = new Map<string, Record<string, unknown>>();

  doc(path: string) {
    return { path, get: async () => this.snapshot(path) };
  }

  async runTransaction<T>(handler: (transaction: any) => Promise<T>): Promise<T> {
    const pending = new Map<string, Record<string, unknown>>();
    const transaction = {
      get: async (reference: { path: string }) => this.snapshot(reference.path),
      create: (reference: { path: string }, data: Record<string, unknown>) => {
        if (this.documents.has(reference.path) || pending.has(reference.path)) {
          throw new Error('Document already exists.');
        }
        pending.set(reference.path, structuredClone(data));
      },
      set: (
        reference: { path: string },
        data: Record<string, unknown>,
        options?: { merge?: boolean }
      ) => {
        const current = pending.get(reference.path) || this.documents.get(reference.path) || {};
        pending.set(reference.path, structuredClone(options?.merge ? { ...current, ...data } : data));
      },
    };
    const result = await handler(transaction);
    for (const [path, data] of pending) this.documents.set(path, data);
    return result;
  }

  private snapshot(path: string) {
    const value = this.documents.get(path);
    return {
      exists: Boolean(value),
      data: () => value ? structuredClone(value) : undefined,
    };
  }
}

const order = (): PaperOrder => ({
  id: 'order-1',
  ownerUid: 'owner-1',
  idempotencyKey: 'idem-order-1',
  accountId: 'account-1',
  symbol: 'MNQ',
  side: 'buy',
  quantity: 2,
  requestedPrice: 21_000,
  filledQuantity: 0,
  state: 'RECEIVED',
  version: 0,
  createdAt: '2026-11-30T12:00:00.000Z',
  updatedAt: '2026-11-30T12:00:00.000Z',
  appliedEventIds: [],
});

test('durable repository recovers orders and idempotency records after reconstruction', async () => {
  const firestore = new FakeFirestore();
  await new FirebaseOrderRepository(firestore).create(order());
  const reconstructed = new FirebaseOrderRepository(firestore);
  assert.equal((await reconstructed.findById('owner-1', 'order-1'))?.id, 'order-1');
  assert.equal((await reconstructed.findByIdempotencyKey('owner-1', 'idem-order-1'))?.id, 'order-1');
  assert.equal(await reconstructed.findById('other-owner', 'order-1'), null);
});

test('durable repository atomically persists transitions and rejects stale versions', async () => {
  const firestore = new FakeFirestore();
  firestore.documents.set('users/owner-1/accounts/account-1', {
    ownerId: 'owner-1',
    symbol: 'MNQ',
    balance: 50_000,
    equity: 50_000,
    peakEquity: 50_000,
    pointValue: 2,
    startBalance: 50_000,
    dayStartBalance: 50_000,
    peakEodBalance: 50_000,
    maxDrawdown: 2_500,
    dailyLossLimit: 1_200,
    ddType: 'trailing_eod',
    status: 'protected',
    position: 0,
    maxContracts: 3,
    avgPrice: 0,
    financialVersion: 0,
  });
  const repository = new FirebaseOrderRepository(firestore);
  const created = await repository.create(order());
  const event: PaperOrderEvent = {
    id: 'event-approved',
    orderId: created.id,
    ownerUid: created.ownerUid,
    type: 'RISK_APPROVED',
    occurredAt: '2026-11-30T12:00:01.000Z',
    price: 21_000,
  };
  const approved = await repository.appendEvent(event, 0);
  assert.equal(approved.state, 'RISK_APPROVED');
  const messageId = `execute:${approved.id}`;
  const outboxPath = `users/owner-1/paperOrderOutbox/${idempotencyDocumentId(messageId)}`;
  assert.equal(firestore.documents.get(outboxPath)?.status, 'PENDING');
  const outbox = new FirebaseOrderOutboxRepository(firestore);
  const claimed = await outbox.claim('owner-1', messageId, new Date(event.occurredAt), 30_000);
  assert.equal(claimed?.status, 'PROCESSING');
  assert.equal(await outbox.claim('owner-1', messageId, new Date(event.occurredAt), 30_000), null);
  if (!claimed) assert.fail('Expected the durable outbox message to be claimable.');
  await outbox.complete(claimed, new Date(event.occurredAt));
  assert.equal(firestore.documents.get(outboxPath)?.status, 'COMPLETED');
  assert.equal((await new FirebaseOrderRepository(firestore).findById('owner-1', 'order-1'))?.version, 1);
  assert.deepEqual(await repository.appendEvent(event, 0), approved);
  await assert.rejects(
    () => repository.appendEvent({ ...event, id: 'event-stale', type: 'SENT' }, 0),
    /version conflict/
  );

  let progressed = await repository.appendEvent({
    id: 'event-sent', orderId: approved.id, ownerUid: approved.ownerUid,
    type: 'SENT', occurredAt: '2026-11-30T12:00:02.000Z',
  }, approved.version);
  progressed = await repository.appendEvent({
    id: 'event-acknowledged', orderId: progressed.id, ownerUid: progressed.ownerUid,
    type: 'ACKNOWLEDGED', occurredAt: '2026-11-30T12:00:03.000Z',
  }, progressed.version);
  const fillEvent: PaperOrderEvent = {
    id: 'event-filled', orderId: progressed.id, ownerUid: progressed.ownerUid,
    type: 'FILLED', occurredAt: '2026-11-30T12:00:04.000Z', filledQuantity: 2, price: 21_005,
  };
  const filled = await repository.appendEvent(fillEvent, progressed.version);
  assert.equal(filled.state, 'FILLED');
  const positionPath = `users/owner-1/paperPositions/${paperPositionDocumentId('account-1', 'MNQ')}`;
  assert.equal(firestore.documents.get(positionPath)?.quantity, 2);
  assert.equal((await repository.findPosition('owner-1', 'account-1', 'MNQ'))?.averagePrice, 21_005);
  assert.equal((await repository.findFill('owner-1', 'event-filled'))?.positionAfter, 2);
  const projectedAccount = firestore.documents.get('users/owner-1/accounts/account-1');
  assert.equal(projectedAccount?.position, 2);
  assert.equal(projectedAccount?.avgPrice, 21_005);
  assert.equal(projectedAccount?.balance, 50_000);
  assert.equal(projectedAccount?.financialVersion, 1);
  assert.equal(projectedAccount?.lastPaperFillId, 'event-filled');
  await repository.appendEvent(fillEvent, progressed.version);
  assert.equal(firestore.documents.get('users/owner-1/accounts/account-1')?.financialVersion, 1);
  assert.equal((await repository.findPosition('owner-1', 'account-1', 'MNQ'))?.version, 1);
  // A second distinct order passed the per-order limit, but both fills would hold four contracts.
  const queued = await repository.create({
    ...order(), id: 'order-2', idempotencyKey: 'second-order', state: 'ACKNOWLEDGED', approvedPrice: 21005,
  });
  const secondFill = { ...fillEvent, id: 'second-fill', orderId: queued.id };
  const rejected = await repository.appendEvent(secondFill, queued.version);
  assert.equal(rejected.state, 'REJECTED');
  assert.match(rejected.rejectionReason || '', /position limit of 3/);
  assert.deepEqual(await repository.appendEvent(secondFill, queued.version), rejected);
  assert.equal(await repository.findFill('owner-1', secondFill.id), null);
  assert.equal(firestore.documents.get('users/owner-1/accounts/account-1')?.financialVersion, 1);
  assert.equal((await repository.findPosition('owner-1', 'account-1', 'MNQ'))?.quantity, 2);
  assert.equal(await repository.findPosition('other-owner', 'account-1', 'MNQ'), null);
});

test('a reduce-only fill against a flat position atomically records a rejection', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseOrderRepository(firestore);
  const original = { ...order(), reduceOnly: true, state: 'ACKNOWLEDGED' as const, approvedPrice: 21000 };
  await repository.create(original);
  const event: PaperOrderEvent = {
    id: 'unsafe-exit', orderId: original.id, ownerUid: original.ownerUid,
    type: 'FILLED', occurredAt: original.createdAt, filledQuantity: original.quantity,
  };
  const rejected = await repository.appendEvent(event, original.version);
  assert.equal(rejected.state, 'REJECTED');
  assert.equal(rejected.filledQuantity, 0);
  assert.deepEqual(await repository.appendEvent(event, original.version), rejected);
  assert.equal(await repository.findFill(original.ownerUid, event.id), null);
  assert.equal(await repository.findPosition(original.ownerUid, original.accountId, original.symbol), null);
});

test('durable outbox fails closed on a stored ownership mismatch', async () => {
  const firestore = new FakeFirestore();
  const messageId = 'execute:order-1';
  const path = `users/owner-1/paperOrderOutbox/${idempotencyDocumentId(messageId)}`;
  firestore.documents.set(path, {
    id: messageId,
    ownerUid: 'other-owner',
    orderId: 'order-1',
    type: 'EXECUTE_PAPER_ORDER',
    status: 'PENDING',
    attempts: 0,
    availableAt: '2026-11-30T12:00:00.000Z',
    leaseUntil: null,
    lastError: null,
    createdAt: '2026-11-30T12:00:00.000Z',
    updatedAt: '2026-11-30T12:00:00.000Z',
  });
  const outbox = new FirebaseOrderOutboxRepository(firestore);
  await assert.rejects(
    () => outbox.claim('owner-1', messageId, new Date('2026-11-30T12:00:00.000Z'), 30_000),
    /ownership mismatch/
  );
});

test('recent paper history is bounded, ordered, and scoped to the authenticated owner', async () => {
  const stored = order();
  const firestore = Object.assign(new FakeFirestore(), {
    collection(path: string) {
      assert.equal(path, 'users/owner-1/paperOrders');
      return {
        orderBy(field: string, direction: string) {
          assert.equal(field, 'createdAt');
          assert.equal(direction, 'desc');
          return { limit(count: number) {
            assert.equal(count, 25);
            return { get: async () => ({ docs: [{ exists: true, data: () => ({ ...stored }) }] }) };
          } };
        },
      };
    },
  });
  const repository = new FirebaseOrderRepository(firestore);
  assert.deepEqual(await repository.recentOrders('owner-1'), [stored]);
  stored.ownerUid = 'another-user';
  await assert.rejects(repository.recentOrders('owner-1'), /ownership mismatch/);
  await assert.rejects(repository.recentOrders('invalid/path'), /Invalid owner UID/);
});

test('locking a partially filled account cancels only the outstanding quantity', async () => {
  const firestore = new FakeFirestore();
  firestore.documents.set('users/owner-1/accounts/account-1', {
    ownerId: 'owner-1', symbol: 'MNQ', status: 'quarantined', position: 1, maxContracts: 3,
  });
  const repository = new FirebaseOrderRepository(firestore);
  const partial = await repository.create({
    ...order(), state: 'PARTIALLY_FILLED', filledQuantity: 1, approvedPrice: 21000, averageFillPrice: 21000,
  });
  const result = await repository.appendEvent({
    id: 'remainder', orderId: partial.id, ownerUid: partial.ownerUid, type: 'FILLED',
    occurredAt: partial.createdAt, filledQuantity: 2,
  }, partial.version);
  assert.equal(result.state, 'CANCELED');
  assert.equal(result.filledQuantity, 1);
  assert.equal(result.averageFillPrice, 21000);
  assert.match(result.cancellationReason || '', /locked/);
  assert.equal(await repository.findFill(partial.ownerUid, 'remainder'), null);
});
