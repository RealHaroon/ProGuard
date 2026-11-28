import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkTemplateSymbolAllowed,
  isWithinTradingWindowEt,
  PREBUILT_RISK_TEMPLATES,
} from '../src/engine/riskTemplates.ts';

test('supports normal and overnight Eastern trading windows', () => {
  assert.equal(isWithinTradingWindowEt('2026-01-15T15:00:00Z', '09:30', '16:00').ok, true);
  assert.equal(isWithinTradingWindowEt('2026-01-15T22:00:00Z', '09:30', '16:00').ok, false);
  assert.equal(isWithinTradingWindowEt('2026-01-16T01:00:00Z', '18:00', '16:00').ok, true);
});

test('blocks a full-size contract on a micro-only account', () => {
  const template = PREBUILT_RISK_TEMPLATES.find((item) => item.id === 'tpl-funded-micros');
  assert.ok(template);
  const result = checkTemplateSymbolAllowed('NQ', 'MNQ', template);
  assert.equal(result.ok, false);
  assert.match(result.reason || '', /Micro-Mini Guard/);
});
