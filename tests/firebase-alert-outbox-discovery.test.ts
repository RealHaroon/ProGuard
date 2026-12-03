import assert from 'node:assert/strict';
import test from 'node:test';
import type { AlertDeliveryMessage } from '../server/domain/alertOutbox.ts';
import { FirebaseAlertOutboxRepository } from '../server/repositories/firebaseAlertOutboxRepository.ts';

class FakeQuery {
  private readonly filters: Array<[string, string, unknown]> = [];
  private maximum = 100;

  constructor(private readonly messages: AlertDeliveryMessage[]) {}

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
      const actual = message[field as keyof AlertDeliveryMessage];
      if (operation === '==') return actual === value;
      if (operation === '<=') return typeof actual === 'string' && actual <= String(value);
      return false;
    })).slice(0, this.maximum);
    return { docs: matches.map((message) => ({ data: () => structuredClone(message) })) };
  }
}

function message(
  id: string,
  status: AlertDeliveryMessage['status'],
  availableAt: string,
  leaseUntil: string | null = null
): AlertDeliveryMessage {
  return {
    id,
    ownerUid: 'owner-1',
    idempotencyKeyHash: '1'.repeat(64),
    payloadHash: '2'.repeat(64),
    request: { severity: 'warning', accountName: 'Demo', message: 'Risk warning', escalationStage: null },
    channels: ['webhook'],
    deliveredChannels: [],
    configurationVersion: 1,
    status,
    attempts: 0,
    availableAt,
    leaseUntil,
    lastError: null,
    createdAt: availableAt,
    updatedAt: availableAt,
  };
}

test('Firestore alert discovery returns due work and expired leases only', async () => {
  const messages = [
    message('alert:pending', 'PENDING', '2026-12-03T11:59:00.000Z'),
    message('alert:future', 'PENDING', '2026-12-03T12:01:00.000Z'),
    message('alert:expired', 'PROCESSING', '2026-12-03T11:55:00.000Z', '2026-12-03T11:58:00.000Z'),
    message('alert:leased', 'PROCESSING', '2026-12-03T11:55:00.000Z', '2026-12-03T12:02:00.000Z'),
    message('alert:done', 'COMPLETED', '2026-12-03T11:00:00.000Z'),
  ];
  const firestore = {
    collectionGroup: () => new FakeQuery(messages),
    doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }),
    runTransaction: async () => { throw new Error('not used'); },
  };
  const repository = new FirebaseAlertOutboxRepository(firestore as any);
  assert.deepEqual(
    await repository.listDue(new Date('2026-12-03T12:00:00.000Z'), 10),
    [
      { ownerUid: 'owner-1', messageId: 'alert:expired' },
      { ownerUid: 'owner-1', messageId: 'alert:pending' },
    ]
  );
});
