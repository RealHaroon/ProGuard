import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCopierDispatch, validateOrderInput } from '../server/requestValidation.ts';

test('accepts a bounded demo order', () => {
  const result = validateOrderInput({
    orderId: 'order-123',
    symbol: 'MNQ',
    side: 'buy',
    qty: 2,
    copierMode: 'cloud',
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.qty, 2);
});

test('rejects coercion, invalid sides, and unsafe identifiers', () => {
  assert.equal(validateOrderInput({ orderId: 'a', symbol: 'NQ', side: 'buy', qty: '2' }).ok, false);
  assert.equal(validateOrderInput({ orderId: 'a', symbol: 'NQ', side: 'hold', qty: 1 }).ok, false);
  assert.equal(validateOrderInput({ orderId: '../a', symbol: 'NQ', side: 'buy', qty: 1 }).ok, false);
});

test('validates every copier leg and caps fan-out', () => {
  const valid = validateCopierDispatch({
    orderId: 'copy-1',
    symbol: 'MES',
    side: 'sell',
    copierMode: 'cloud',
    legs: [{ accountId: 'acct-1', qty: 1 }],
  });
  assert.equal(valid.ok, true);
  const oversized = Array.from({ length: 101 }, (_, index) => ({ accountId: `acct-${index}`, qty: 1 }));
  assert.equal(validateCopierDispatch({ orderId: 'copy-2', symbol: 'MES', side: 'sell', legs: oversized }).ok, false);
});
