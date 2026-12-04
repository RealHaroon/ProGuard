import assert from 'node:assert/strict';
import test from 'node:test';
import { createPaperExecutionMessage } from '../server/domain/orderOutbox.ts';
import { InMemoryOrderOutboxRepository } from '../server/repositories/orderOutboxRepository.ts';
import { InMemoryOrderRepository } from '../server/repositories/orderRepository.ts';
import { PaperOrderReconciliationWorker } from '../server/services/paperOrderReconciliationWorker.ts';
import { PaperOrderService, type ReceivePaperOrderInput } from '../server/services/paperOrderService.ts';

const timestamp = '2026-11-30T12:00:00.000Z';

function input(overrides: Partial<ReceivePaperOrderInput> = {}): ReceivePaperOrderInput {
  return {
    ownerUid: 'owner-1',
    idempotencyKey: 'position-order-1',
    accountId: 'account-1',
    symbol: 'MNQ',
    side: 'buy',
    quantity: 2,
    requestedPrice: 21_000,
    quotePrice: 21_000,
    quoteTimestampMs: Date.parse(timestamp) - 100,
    nowMs: Date.parse(timestamp),
    maxQuantity: 5,
    maxQuoteAgeMs: 2_000,
    maxPriceDeviationBps: 10,
    killSwitchLocked: false,
    sessionOpen: true,
    ...overrides,
  };
}

test('fills atomically materialize positions and immutable execution records', async () => {
  const orders = new InMemoryOrderRepository();
  const outbox = new InMemoryOrderOutboxRepository();
  let id = 0;
  const service = new PaperOrderService(orders, () => new Date(timestamp), () => `id-${++id}`);
  const worker = new PaperOrderReconciliationWorker(orders, outbox, () => new Date(timestamp));

  const buy = await service.receive(input());
  const buyMessage = createPaperExecutionMessage(buy, timestamp);
  await outbox.enqueue(buyMessage);
  const filledBuy = await worker.process(buy.ownerUid, buyMessage.id);
  assert.equal(filledBuy?.state, 'FILLED');

  let position = await orders.findPosition('owner-1', 'account-1', 'MNQ');
  assert.equal(position?.quantity, 2);
  assert.equal(position?.averagePrice, 21_000);
  assert.equal(position?.realizedPnlPoints, 0);
  const buyFillId = filledBuy?.appliedEventIds.at(-1);
  assert.ok(buyFillId);
  assert.equal((await orders.findFill('owner-1', buyFillId))?.positionAfter, 2);

  const sell = await service.receive(input({
    idempotencyKey: 'position-order-2',
    side: 'sell',
    quantity: 3,
    requestedPrice: 21_010,
    quotePrice: 21_010,
  }));
  const sellMessage = createPaperExecutionMessage(sell, timestamp);
  await outbox.enqueue(sellMessage);
  await worker.process(sell.ownerUid, sellMessage.id);

  position = await orders.findPosition('owner-1', 'account-1', 'MNQ');
  assert.equal(position?.quantity, -1);
  assert.equal(position?.averagePrice, 21_010);
  assert.equal(position?.realizedPnlPoints, 20);
  assert.equal(position?.version, 2);

  assert.equal(await worker.process(sell.ownerUid, sellMessage.id), null);
  assert.equal((await orders.findPosition('owner-1', 'account-1', 'MNQ'))?.version, 2);
  assert.equal(await orders.findPosition('other-owner', 'account-1', 'MNQ'), null);
});

test('partial fills preserve a weighted average and emit one record per increment', async () => {
  const orders = new InMemoryOrderRepository();
  let id = 0;
  const service = new PaperOrderService(orders, () => new Date(timestamp), () => `partial-${++id}`);
  let order = await service.receive(input({ idempotencyKey: 'partial-order', quantity: 3 }));
  order = await service.transition(order, 'SENT');
  order = await service.transition(order, 'ACKNOWLEDGED');
  order = await service.transition(order, 'PARTIALLY_FILLED', undefined, 1, 21_000);
  order = await service.transition(order, 'FILLED', undefined, 3, 21_030);

  const position = await orders.findPosition('owner-1', 'account-1', 'MNQ');
  assert.equal(position?.quantity, 3);
  assert.equal(position?.averagePrice, 21_020);
  assert.equal(position?.appliedFillIds.length, 2);
  assert.equal(order.averageFillPrice, 21_020);
});

test('reduce-only exits close held contracts and reject excess quantity at fill time', async () => {
  const orders = new InMemoryOrderRepository();
  const service = new PaperOrderService(orders);
  const fill = async (overrides: Partial<ReceivePaperOrderInput>) => {
    let order = await service.receive(input(overrides));
    order = await service.transition(order, 'SENT');
    order = await service.transition(order, 'ACKNOWLEDGED');
    return service.transition(order, 'FILLED', undefined, order.quantity);
  };
  await fill({});
  const exit = { reduceOnly: true, side: 'sell' as const };
  assert.equal((await fill({ ...exit, quantity: 3, idempotencyKey: 'oversize' })).state, 'REJECTED');
  assert.equal((await fill({ ...exit, quantity: 2, idempotencyKey: 'close' })).state, 'FILLED');
  assert.equal((await fill({ ...exit, quantity: 1, idempotencyKey: 'again' })).state, 'REJECTED');
  assert.equal((await orders.findPosition('owner-1', 'account-1', 'MNQ'))?.quantity, 0);
});
