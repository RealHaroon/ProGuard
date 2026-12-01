import assert from 'node:assert/strict';
import test from 'node:test';
import { validateTradingAccountInput } from '../server/domain/tradingAccount.ts';

export function validAccount(id = 'acct-1') {
  return {
    id,
    accountName: 'Evaluation 50K',
    firm: 'Example Firm',
    accountType: 'Futures · Custom',
    broker: 'Simulated',
    rules: {
      startBalance: 50_000,
      maxDrawdown: 2_500,
      dailyLossLimit: 1_200,
      ddType: 'trailing_eod',
      lockAtStart: true,
      dailyBasis: 'equity',
    },
    state: {
      balance: 50_000,
      equity: 50_000,
      peakEquity: 50_000,
      peakEodBalance: 50_000,
      dayStartBalance: 50_000,
    },
    maxContracts: 5,
    copierPolicy: 'allowed',
    copierAck: true,
    newsBlackoutMin: 5,
    consistencyPct: 0.3,
    minTradingDays: 5,
    profitTarget: 3_000,
    verifiedOn: '2026-12-01T12:00:00Z',
    multiplier: 1,
    symbol: 'mnq',
    position: 0,
    avgPrice: 21_000,
    pointValue: 2,
    safetyPct: 0.85,
    status: 'protected',
  };
}

test('normalizes a valid account and strips unrecognized fields', () => {
  const result = validateTradingAccountInput({ ...validAccount(), ownerId: 'attacker', ignored: true });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.document.symbol, 'MNQ');
  assert.equal('ownerId' in result.value.document, false);
  assert.equal('ignored' in result.value.document, false);
});

test('rejects poisoned IDs and unsafe financial values', () => {
  assert.equal(validateTradingAccountInput(validAccount('../other')).ok, false);
  assert.equal(validateTradingAccountInput({
    ...validAccount(),
    state: { ...validAccount().state, equity: Number.NaN },
  }).ok, false);
  assert.equal(validateTradingAccountInput({ ...validAccount(), maxContracts: 101 }).ok, false);
});
