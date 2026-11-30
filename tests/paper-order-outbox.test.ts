import assert from 'node:assert/strict';
import test from 'node:test';
import { createPaperExecutionMessage } from '../server/domain/orderOutbox.ts';
import { InMemoryOrderOutboxRepository } from '../server/repositories/orderOutboxRepository.ts';
import { InMemoryOrderRepository } from '../server/repositories/orderRepository.ts';
import { PaperOrderReconciliationWorker } from '../server/services/paperOrderReconciliationWorker.ts';
import { PaperOrderService, type ReceivePaperOrderInput } from '../server/services/paperOrderService.ts';

const timestamp = '2026-11-30T12:00:00.000Z';

const validInput: ReceivePaperOrderInput = {
  ownerUid: 'owner-1',
  idempotencyKey: 'idem-outbox-1',
  accountId: 'account-1',
  symbol: 'MNQ',
  side: 'buy',
  quantity: 2,
  requestedPrice: 21_000,
  quotePrice: 21_000,
  quoteTimestampMs: Date.parse(timestamp) - 500,
  nowMs: Date.parse(timestamp),
  maxQuantity: 5,
  maxQuoteAgeMs: 2_000,
  maxPriceDeviationBps: 10,
  killSwitchLocked: false,
  sessionOpen: true,
};

test('leased outbox processing fills an approved order exactly once', async () => {
  const orders = new InMemoryOrderRepository();
  const outbox = new InMemoryOrderOutboxRepository();
  const service = new PaperOrderService(orders, () => new Date(timestamp), () => 'order-1');
  const approved = await service.receive(validInput);
  const message = createPaperExecutionMessage(approved, timestamp);
  await outbox.enqueue(message);

  const worker = new PaperOrderReconciliationWorker(orders, outbox, () => new Date(timestamp));
  const filled = await worker.process(approved.ownerUid, message.id);

  assert.equal(filled?.state, 'FILLED');
  assert.equal(filled?.filledQuantity, 2);
  assert.equal((await outbox.find(approved.ownerUid, message.id))?.status, 'COMPLETED');
  assert.equal(await worker.process(approved.ownerUid, message.id), null);
  assert.equal((await orders.findById(approved.ownerUid, approved.id))?.version, 4);
});

test('an active outbox lease excludes a concurrent worker', async () => {
  const outbox = new InMemoryOrderOutboxRepository();
  const orders = new InMemoryOrderRepository();
  const service = new PaperOrderService(orders, () => new Date(timestamp), () => 'order-2');
  const approved = await service.receive({ ...validInput, idempotencyKey: 'idem-outbox-2' });
  const message = createPaperExecutionMessage(approved, timestamp);
  await outbox.enqueue(message);

  const first = await outbox.claim(approved.ownerUid, message.id, new Date(timestamp), 30_000);
  const second = await outbox.claim(approved.ownerUid, message.id, new Date(timestamp), 30_000);

  assert.equal(first?.status, 'PROCESSING');
  assert.equal(second, null);
});

test('failed reconciliation is retained with retry backoff', async () => {
  const orders = new InMemoryOrderRepository();
  const outbox = new InMemoryOrderOutboxRepository();
  const message = createPaperExecutionMessage({
    id: 'missing-order',
    ownerUid: 'owner-1',
    idempotencyKey: 'idem-missing',
    accountId: 'account-1',
    symbol: 'MNQ',
    side: 'buy',
    quantity: 1,
    requestedPrice: 21_000,
    approvedPrice: 21_000,
    filledQuantity: 0,
    state: 'RISK_APPROVED',
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    appliedEventIds: ['approved'],
  }, timestamp);
  await outbox.enqueue(message);
  const worker = new PaperOrderReconciliationWorker(orders, outbox, () => new Date(timestamp));

  await assert.rejects(() => worker.process(message.ownerUid, message.id), /not found/);
  const retained = await outbox.find(message.ownerUid, message.id);
  assert.equal(retained?.status, 'PENDING');
  assert.equal(retained?.attempts, 1);
  assert.match(retained?.lastError || '', /not found/);
  assert.ok(Date.parse(retained?.availableAt || '') > Date.parse(timestamp));
});
