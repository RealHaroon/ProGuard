import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectBrokerPreset,
  normalizeTradingSymbol,
  parseCsvNumber,
  parseCsvRawGrid,
} from '../src/engine/csvTradeParser.ts';

test('CSV parser handles quoted commas and CRLF rows', () => {
  const grid = parseCsvRawGrid('Symbol,Setup,Net PnL\r\nNQ,"Open, Sweep","$1,250.50"\r\n');
  assert.deepEqual(grid.headers, ['Symbol', 'Setup', 'Net PnL']);
  assert.deepEqual(grid.rows[0], ['NQ', 'Open, Sweep', '$1,250.50']);
});

test('numeric parser handles currency, grouping, and accounting losses', () => {
  assert.equal(parseCsvNumber('$1,250.50'), 1_250.5);
  assert.equal(parseCsvNumber('(425.25)'), -425.25);
});

test('symbol normalization removes futures contract suffixes', () => {
  assert.equal(normalizeTradingSymbol('NQZ26'), 'NQ');
  assert.equal(normalizeTradingSymbol('/ES'), 'ES');
});

test('broker preset detection recognizes common exports', () => {
  assert.equal(detectBrokerPreset(['BuyPrice', 'Symbol', 'BoughtTimestamp']), 'tradovate');
});
