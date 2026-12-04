import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryOrderRepository } from '../server/repositories/orderRepository.ts';
import { PaperOrderService, type ReceivePaperOrderInput } from '../server/services/paperOrderService.ts';

let idCounter = 0;
const service = () => {
  const repository = new InMemoryOrderRepository();
  const orderService = new PaperOrderService(
    repository,
    () => new Date('2026-11-28T12:00:00.000Z'),
    () => `id-${++idCounter}`
  );
  return { repository, orderService };
};

const validInput = (overrides: Partial<ReceivePaperOrderInput> = {}): ReceivePaperOrderInput => ({
  ownerUid: 'owner-1',
  idempotencyKey: 'idem-1',
  accountId: 'account-1',
  symbol: 'MNQ',
  side: 'buy' as const,
  quantity: 2,
  requestedPrice: 21_000,
  quotePrice: 21_000,
  quoteTimestampMs: Date.parse('2026-11-28T11:59:59.500Z'),
  nowMs: Date.parse('2026-11-28T12:00:00.000Z'),
  maxQuantity: 5,
  maxQuoteAgeMs: 2_000,
  maxPriceDeviationBps: 10,
  killSwitchLocked: false,
  sessionOpen: true,
  ...overrides,
});

test('approves a valid paper order and deduplicates retries', async () => {
  const { orderService } = service();
  const first = await orderService.receive(validInput());
  const duplicate = await orderService.receive(validInput());
  assert.equal(first.state, 'RISK_APPROVED');
  assert.equal(duplicate.id, first.id);
  assert.equal(duplicate.version, first.version);
});

test('concurrent duplicate receipts resolve to one user-scoped order', async () => {
  const { orderService } = service();
  const [first, second] = await Promise.all([
    orderService.receive(validInput()),
    orderService.receive(validInput()),
  ]);
  assert.equal(first.id, second.id);
  assert.equal(first.state, 'RISK_APPROVED');
  assert.equal(second.state, 'RISK_APPROVED');
});

test('an idempotent retry resumes a persisted RECEIVED order after restart', async () => {
  const repository = new InMemoryOrderRepository();
  await repository.create({
    id: 'interrupted-order',
    ownerUid: 'owner-1',
    idempotencyKey: 'idem-1',
    accountId: 'account-1',
    symbol: 'MNQ',
    side: 'buy',
    quantity: 2,
    requestedPrice: 21_000,
    filledQuantity: 0,
    state: 'RECEIVED',
    version: 0,
    createdAt: '2026-11-28T11:59:59.000Z',
    updatedAt: '2026-11-28T11:59:59.000Z',
    appliedEventIds: [],
  });
  const restarted = new PaperOrderService(
    repository,
    () => new Date('2026-11-28T12:00:00.000Z'),
    () => `id-${++idCounter}`
  );
  await assert.rejects(() => restarted.receive(validInput({ quantity: 1 })), /different order/);
  assert.equal((await repository.findById('owner-1', 'interrupted-order'))?.state, 'RECEIVED');
  const recovered = await restarted.receive(validInput());
  assert.equal(recovered.id, 'interrupted-order');
  assert.equal(recovered.state, 'RISK_APPROVED');
});

test('rejects invalid risk limits and timestamps', async () => {
  for (const override of [
    { maxQuantity: NaN }, { maxQuoteAgeMs: Infinity }, { maxPriceDeviationBps: NaN },
    { quoteTimestampMs: NaN }, { nowMs: Infinity },
  ]) {
    const { orderService } = service();
    const order = await orderService.receive(validInput(override));
    assert.equal(order.state, 'REJECTED');
  }
});

test('rejects stale quotes before an order can be sent', async () => {
  const { orderService } = service();
  const order = await orderService.receive(validInput({ quoteTimestampMs: 0 }));
  assert.equal(order.state, 'REJECTED');
  assert.match(order.rejectionReason || '', /stale/);
});

test('tracks acknowledged, partial, and complete fills', async () => {
  const { orderService } = service();
  let order = await orderService.receive(validInput());
  order = await orderService.transition(order, 'SENT');
  order = await orderService.transition(order, 'ACKNOWLEDGED');
  order = await orderService.transition(order, 'PARTIALLY_FILLED', undefined, 1);
  order = await orderService.transition(order, 'FILLED', undefined, 2);
  assert.equal(order.state, 'FILLED');
  assert.equal(order.filledQuantity, 2);
});

test('rejects invalid terminal transitions and version conflicts', async () => {
  const { repository, orderService } = service();
  let order = await orderService.receive(validInput({ killSwitchLocked: true }));
  await assert.rejects(() => orderService.transition(order, 'SENT'), /Invalid order transition/);
  const approved = await new PaperOrderService(repository, () => new Date(), () => `id-${++idCounter}`)
    .receive(validInput({ ownerUid: 'owner-2', idempotencyKey: 'idem-2' }));
  order = { ...approved, version: approved.version - 1 };
  await assert.rejects(() => orderService.transition(order, 'SENT'), /version conflict/);
});

test('repository queries are isolated by owner UID', async () => {
  const { repository, orderService } = service();
  const order = await orderService.receive(validInput());
  assert.equal(await repository.findById('other-owner', order.id), null);
  assert.equal(await repository.findByIdempotencyKey('other-owner', 'idem-1'), null);
});
