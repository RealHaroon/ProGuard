import assert from 'node:assert/strict';
import test from 'node:test';
import { buildChainedLedger, verifyLedgerChain } from '../src/engine/ledger.ts';

const rawTrade = {
  id: 'trade-1',
  kind: 'trade' as const,
  recordedAt: 1_700_000_000,
  accountId: 'acct-1',
  propFirm: 'Demo Firm',
  brokerOrderId: 'SIM-1',
  symbol: 'NQ',
  side: 'long' as const,
  qty: 1,
  entryTime: '2026-11-27T14:30:00Z',
  exitTime: '2026-11-27T14:35:00Z',
  entryPrice: 21_000,
  exitPrice: 21_010,
  pointValue: 20,
  marginUsed: 1_000,
  commission: 3,
  fees: 1.5,
  grossPnl: 200,
  netPnl: 195.5,
  result: 'win' as const,
  setup: 'Demo',
};

test('a newly built ledger verifies successfully', async () => {
  const ledger = await buildChainedLedger([rawTrade, { ...rawTrade, id: 'trade-2', brokerOrderId: 'SIM-2' }]);
  const result = await verifyLedgerChain(ledger);
  assert.equal(result.valid, true);
  assert.equal(result.brokenIndex, null);
  assert.equal(result.headHash, ledger[1].hash);
});

test('editing a chained trade is detected', async () => {
  const ledger = await buildChainedLedger([rawTrade]);
  const tampered = [{ ...ledger[0], netPnl: 9_999 }];
  const result = await verifyLedgerChain(tampered);
  assert.equal(result.valid, false);
  assert.equal(result.brokenIndex, 0);
});
