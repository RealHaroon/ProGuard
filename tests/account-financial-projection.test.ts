import assert from 'node:assert/strict';
import test from 'node:test';
import { projectAccountFinancials } from '../server/domain/accountFinancialProjection.ts';
import { paperFillRejection } from '../server/domain/paperRiskPolicy.ts';
import type { PaperFillRecord } from '../server/domain/paperPosition.ts';

const fill = (overrides: Partial<PaperFillRecord> = {}): PaperFillRecord => ({
  id: 'fill-1',
  ownerUid: 'owner-1',
  orderId: 'order-1',
  accountId: 'account-1',
  symbol: 'MNQ',
  side: 'buy',
  quantity: 2,
  price: 21_000,
  positionBefore: 0,
  positionAfter: 2,
  averagePriceAfter: 21_000,
  realizedPnlPoints: 0,
  occurredAt: '2026-12-02T12:00:00.000Z',
  ...overrides,
});

const account = (overrides: Record<string, unknown> = {}) => ({
  ownerId: 'owner-1',
  symbol: 'MNQ',
  balance: 50_000,
  equity: 50_000,
  peakEquity: 50_000,
  pointValue: 2,
  startBalance: 50_000,
  dayStartBalance: 50_000,
  peakEodBalance: 50_000,
  maxDrawdown: 2_500,
  dailyLossLimit: 1_200,
  ddType: 'trailing_eod' as const,
  status: 'protected' as const,
  ...overrides,
});

test('projects opening fills without manufacturing realized profit', () => {
  const projection = projectAccountFinancials(account({ financialVersion: 0 }), fill());
  assert.equal(projection.balance, 50_000);
  assert.equal(projection.equity, 50_000);
  assert.equal(projection.position, 2);
  assert.equal(projection.avgPrice, 21_000);
  assert.equal(projection.financialVersion, 1);
});

test('converts realized points to dollars on closes and reversals', () => {
  const projection = projectAccountFinancials(account({ financialVersion: 1 }), fill({
    id: 'fill-2', side: 'sell', quantity: 3, price: 21_010,
    positionBefore: 2, positionAfter: -1, averagePriceAfter: 21_010,
    realizedPnlPoints: 20,
  }));
  assert.equal(projection.balance, 50_040);
  assert.equal(projection.equity, 50_040);
  assert.equal(projection.peakEquity, 50_040);
  assert.equal(projection.position, -1);
  assert.equal(projection.financialVersion, 2);
});

test('rejects cross-owner, cross-symbol, archived, and duplicate projections', () => {
  const source = account();
  assert.throws(() => projectAccountFinancials(source, fill({ ownerUid: 'owner-2' })), /ownership/);
  assert.throws(() => projectAccountFinancials(source, fill({ symbol: 'MES' })), /instrument/);
  assert.throws(() => projectAccountFinancials(account({ archivedAt: new Date() }), fill()), /Archived/);
  assert.throws(() => projectAccountFinancials(account({ lastPaperFillId: 'fill-1' }), fill()), /already applied/);
});

test('locks accounts when a fill breaches the server-side daily loss floor', () => {
  const projection = projectAccountFinancials(account({
    balance: 49_000,
    equity: 49_000,
    dailyLossLimit: 1_200,
  }), fill({
    id: 'loss-fill',
    side: 'sell',
    quantity: 1,
    price: 20_800,
    positionBefore: 1,
    positionAfter: 0,
    averagePriceAfter: 0,
    realizedPnlPoints: -200,
  }));
  assert.equal(projection.balance, 48_600);
  assert.equal(projection.status, 'emergency');
});

test('a lowered position limit permits reductions and blocks increases or oversized reversals', () => {
  const source = account({ maxContracts: 2, position: -5 });
  const decision = (positionAfter: number) => paperFillRejection(source, fill({ positionBefore: -5, positionAfter }));
  assert.equal(decision(-4), null);
  assert.equal(decision(0), null);
  assert.match(decision(-6) || '', /limit/);
  assert.match(decision(3) || '', /limit/);
  assert.match(paperFillRejection({ ...source, archivedAt: 'today' }, fill()) || '', /archived/);
  assert.match(paperFillRejection(source, fill()) || '', /disagree/);
});
