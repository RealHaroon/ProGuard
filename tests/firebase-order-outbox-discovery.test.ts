import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrderOutboxMessage } from '../server/domain/orderOutbox.ts';
import { FirebaseOrderOutboxRepository } from '../server/repositories/firebaseOrderOutboxRepository.ts';

class FakeQuery {
  private readonly filters: Array<[string, string, unknown]> = [];
  private maximum = 100;

  constructor(private readonly messages: OrderOutboxMessage[]) {}

  where(field: string, operation: string, value: unknown) {
    this.filters.push([field, operation, value]);
    return this;
  }

  orderBy() { return this; }

  limit(value: number) {
    this.maximum = value;
    return this;
  }

  async get() {
    const matches = this.messages.filter((message) => this.filters.every(([field, operation, value]) => {
      const actual = message[field as keyof OrderOutboxMessage];
      if (operation === '==') return actual === value;
      if (operation === '<=') return typeof actual === 'string' && actual <= String(value);
      return false;
    })).slice(0, this.maximum);
    return { docs: matches.map((message) => ({ data: () => structuredClone(message) })) };
  }
}

function message(
  id: string,
  status: OrderOutboxMessage['status'],
  availableAt: string,
  leaseUntil: string | null = null
): OrderOutboxMessage {
  return {
    id,
    ownerUid: 'owner-1',
    orderId: id.replace('execute:', ''),
    type: 'EXECUTE_PAPER_ORDER',
    status,
    attempts: 0,
    availableAt,
    leaseUntil,
    lastError: null,
    createdAt: availableAt,
    updatedAt: availableAt,
  };
}

test('Firestore discovery returns pending work and expired leases only', async () => {
  const messages = [
    message('execute:pending', 'PENDING', '2026-12-01T11:59:00.000Z'),
    message('execute:future', 'PENDING', '2026-12-01T12:01:00.000Z'),
    message('execute:expired', 'PROCESSING', '2026-12-01T11:55:00.000Z', '2026-12-01T11:58:00.000Z'),
    message('execute:leased', 'PROCESSING', '2026-12-01T11:55:00.000Z', '2026-12-01T12:02:00.000Z'),
    message('execute:done', 'COMPLETED', '2026-12-01T11:00:00.000Z'),
  ];
  const firestore = {
    collectionGroup: () => new FakeQuery(messages),
    doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
    runTransaction: async () => { throw new Error('not used'); },
  };
  const repository = new FirebaseOrderOutboxRepository(firestore as any);
  assert.deepEqual(
    await repository.listDue(new Date('2026-12-01T12:00:00.000Z'), 10),
    [
      { ownerUid: 'owner-1', messageId: 'execute:expired' },
      { ownerUid: 'owner-1', messageId: 'execute:pending' },
    ]
  );
});
