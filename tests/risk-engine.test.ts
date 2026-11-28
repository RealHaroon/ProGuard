import assert from 'node:assert/strict';
import test from 'node:test';
import { calcUsage, drawdownFloor, levelFor, stepAccountOnTick } from '../src/engine/riskEngine.ts';
import { RiskLevel } from '../src/engine/types.ts';
import type { TradingAccount } from '../src/engine/types.ts';
import { riskService } from '../src/services/riskService.ts';

function account(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'acct-1',
    accountName: 'Demo 50K',
    firm: 'Demo Firm',
    accountType: 'Evaluation',
    broker: 'Simulated',
    rules: {
      startBalance: 50_000,
      maxDrawdown: 2_000,
      dailyLossLimit: 1_000,
      ddType: 'static',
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
    consistencyPct: null,
    minTradingDays: 0,
    profitTarget: null,
    verifiedOn: new Date().toISOString(),
    multiplier: 1,
    symbol: 'NQ',
    position: 1,
    avgPrice: 21_000,
    pointValue: 20,
    safetyPct: 0.85,
    status: 'protected',
    ...overrides,
  };
}

test('static drawdown floor remains below the starting balance', () => {
  const value = account();
  assert.equal(drawdownFloor(value.rules, value.state), 48_000);
});

test('usage selects the stricter daily limit', () => {
  const value = account({
    state: { balance: 49_250, equity: 49_250, peakEquity: 50_000, peakEodBalance: 50_000, dayStartBalance: 50_000 },
  });
  const usage = calcUsage(value.rules, value.state);
  assert.equal(usage.daily, 0.75);
  assert.equal(usage.worstName, 'daily');
  assert.equal(usage.roomDollars, 250);
});

test('risk levels honor every configured threshold', () => {
  assert.equal(levelFor(0.69), RiskLevel.OK);
  assert.equal(levelFor(0.70), RiskLevel.WARNING);
  assert.equal(levelFor(0.80), RiskLevel.EMERGENCY);
  assert.equal(levelFor(0.85), RiskLevel.FINAL);
  assert.equal(levelFor(0.92), RiskLevel.HARD);
});

test('an account is flattened when the 85 percent safety threshold is reached', () => {
  const result = stepAccountOnTick(account(), 20_957.5);
  assert.equal(result.triggeredAutoClose, true);
  assert.equal(result.updated.position, 0);
  assert.equal(result.updated.status, 'closed');
  assert.equal(result.updated.state.equity, 49_150);
});

test('RiskService exposes the same deterministic tick policy', () => {
  const result = riskService.evaluateTick(account(), 20_957.5);
  assert.equal(result.triggeredAutoClose, true);
  assert.equal(result.updated.position, 0);
});
