import assert from 'node:assert/strict';
import test from 'node:test';
import { isFuturesPaperSessionOpen } from '../server/domain/futuresSession.ts';
import { sameInstrumentFamily, validatePaperOrderApiInput } from '../server/requestPaperOrderValidation.ts';

test('validates the public shape of a paper-order request', () => {
  const result = validatePaperOrderApiInput({
    accountId: 'acct-1',
    symbol: 'mnq',
    side: 'buy',
    quantity: 2,
    requestedPrice: 21_000.25,
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.symbol, 'MNQ');
  assert.equal(validatePaperOrderApiInput({
    accountId: '../other',
    symbol: 'MNQ',
    side: 'buy',
    quantity: 1,
    requestedPrice: 21_000,
  }).ok, false);
  assert.equal(validatePaperOrderApiInput({
    accountId: 'acct-1',
    symbol: 'MNQ',
    side: 'buy',
    quantity: '2',
    requestedPrice: 21_000,
  }).ok, false);
});

test('matches only equivalent mini, micro, and index aliases', () => {
  assert.equal(sameInstrumentFamily('MNQ', 'NQ'), true);
  assert.equal(sameInstrumentFamily('MES', 'SPX500'), true);
  assert.equal(sameInstrumentFamily('MNQ', 'ES'), false);
});

test('enforces the daily futures maintenance window and weekend close', () => {
  assert.equal(isFuturesPaperSessionOpen(new Date('2026-11-30T15:00:00Z')), true);
  assert.equal(isFuturesPaperSessionOpen(new Date('2026-11-30T22:30:00Z')), false);
  assert.equal(isFuturesPaperSessionOpen(new Date('2026-11-28T15:00:00Z')), false);
  assert.equal(isFuturesPaperSessionOpen(new Date('2026-11-29T23:30:00Z')), true);
});
