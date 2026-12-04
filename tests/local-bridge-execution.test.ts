import assert from 'node:assert/strict';
import test from 'node:test';
import { localOrders, localFlatten, type BridgeBinding } from '../src/services/localBridgeExecution.ts';
import type { BrokerOrderExecutionRequest } from '../src/services/brokerAdapters.ts';
import { validateCopierDispatch, validateOrderInput } from '../server/requestValidation.ts';

const bindings: BridgeBinding[] = [
  { tradingAccountId: 'first', mode: 'SierraChart', accountSpec: 'SIM-A' },
  { tradingAccountId: 'second', mode: 'SierraChart', accountSpec: 'SIM-B' },
];
const targets = bindings.map((binding, i) => ({ accountId: binding.tradingAccountId, broker: binding.mode, qty: i + 1 }));
const request: BrokerOrderExecutionRequest = {
  order: { id: 'test-order', symbol: 'NQ', qty: 4, side: 'buy', isExit: false, tickValue: 5, stopTicks: 4, timeIso: '' },
  legs: targets, copierMode: 'local', localBridgeUrl: 'http://workstation.invalid',
};

test('local copier addresses each bound account once and awaits broker confirmation', async (t) => {
  const bodies: { accountSpec: string; qty: number; orderId: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://workstation.invalid/sierra/order');
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true, sentToSierra: true });
  });
  const result = await localOrders(request, async () => bindings);
  assert.deepEqual(result.pending, ['first', 'second']);
  assert.deepEqual(result.dispatches, []);
  assert.deepEqual(bodies.map(b => [b.accountSpec, b.qty, b.orderId]), [
    ['SIM-A', 1, 'test-order-first'], ['SIM-B', 2, 'test-order-second'],
  ]);
});

test('unreachable workstation leaves status unknown and missing bindings never dispatch', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  const result = await localOrders(request, async () => bindings.slice(0, 1));
  assert.deepEqual(result.pending, ['first']);
  assert.equal(result.failures?.[0].accountId, 'second');
  assert.equal(fetch.mock.callCount(), 1);
});

test('local flatten reports failed forwarding and never claims confirmed closure', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'http://workstation.invalid/sierra/flatten');
    return Response.json({ ok: true, sentToSierra: false });
  });
  const result = await localFlatten(request.localBridgeUrl, targets, async () => bindings);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.ok, false);
  assert.match(result.error || '', /Bridge declined/);
});

test('cloud order endpoints reject commands marked for local execution', () => {
  const input = { orderId: 'test-order', symbol: 'NQ', qty: 1, side: 'buy', copierMode: 'local' };
  assert.equal(validateOrderInput(input).ok, false);
  assert.equal(validateCopierDispatch({ ...input, legs: targets }).ok, false);
});
