import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCopierOrder } from '../src/engine/copierAndDiscipline.ts';
import type { EconomicEvent, OrderRequest, TradingAccount } from '../src/engine/types.ts';

const nowIso = '2026-11-28T14:30:00.000Z';

function account(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'acct-1',
    accountName: 'Demo Account',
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
    verifiedOn: nowIso,
    multiplier: 1,
    symbol: 'NQ',
    position: 0,
    avgPrice: 21_000,
    pointValue: 20,
    safetyPct: 0.85,
    status: 'protected',
    ...overrides,
  };
}

function order(overrides: Partial<OrderRequest> = {}): OrderRequest {
  return {
    id: 'order-1',
    symbol: 'NQ',
    side: 'buy',
    qty: 2,
    timeIso: nowIso,
    stopTicks: 20,
    tickValue: 5,
    isExit: false,
    ...overrides,
  };
}

function evaluate(acct: TradingAccount, req = order(), events: EconomicEvent[] = []) {
  return evaluateCopierOrder(req, [acct], events, false, nowIso, 21_000);
}

test('copier blocks stale firm rules', () => {
  const result = evaluate(account({ verifiedOn: '2026-11-28T10:00:00.000Z' }));
  assert.equal(result.results[0].decision, 'block');
  assert.match(result.results[0].reason, /stale/);
});

test('copier blocks entries without a measurable stop', () => {
  const result = evaluate(account(), order({ stopTicks: null }));
  assert.equal(result.results[0].decision, 'block');
  assert.match(result.results[0].reason, /No stop loss/);
});

test('copier blocks entries inside a high-impact news window', () => {
  const events: EconomicEvent[] = [{
    id: 'cpi',
    timeIso: '2026-11-28T14:32:00.000Z',
    displayTime: '9:32 AM ET',
    name: 'CPI',
    currency: 'USD',
    impact: 'high',
    forecast: '0.3%',
    previous: '0.2%',
  }];
  const result = evaluate(account(), order(), events);
  assert.equal(result.results[0].decision, 'block');
  assert.match(result.results[0].reason, /News blackout/);
});

test('copier reduces size to fit the configured risk buffer', () => {
  const constrained = account({
    state: {
      balance: 49_300,
      equity: 49_300,
      peakEquity: 50_000,
      peakEodBalance: 50_000,
      dayStartBalance: 50_000,
    },
  });
  const result = evaluate(constrained, order({ qty: 5, stopTicks: 20, tickValue: 5 }));
  assert.equal(result.results[0].decision, 'reduce');
  assert.equal(result.results[0].qty, 1);
});

test('exit orders only reach selected accounts in the requested instrument family', () => {
  const exit = order({ isExit: true, side: 'sell', targetAccountIds: ['acct-1'] });
  assert.equal(evaluate(account({ position: 2 }), exit).results[0].decision, 'allow');
  assert.equal(evaluate(account({ id: 'excluded', position: 2 }), exit).results[0].decision, 'skip');
  assert.equal(evaluate(account({ symbol: 'ES', position: 2 }), exit).results[0].decision, 'skip');
});
