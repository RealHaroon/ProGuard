import assert from 'node:assert/strict';
import test from 'node:test';
import { DEMO_MODE, isPublicApiRoute, rejectLiveBrokerInDemo } from '../server/demoMode.ts';

test('demo mode is fail-closed by default', () => {
  assert.equal(DEMO_MODE, true);
});

test('demo mode permits only simulated and named sandbox environments', () => {
  assert.equal(rejectLiveBrokerInDemo('Simulated'), null);
  assert.equal(rejectLiveBrokerInDemo('TradovateDemo'), null);
  assert.equal(rejectLiveBrokerInDemo('RithmicPaper'), null);
});

test('demo mode blocks live and ambiguous broker environments', () => {
  assert.match(rejectLiveBrokerInDemo('TradovateLive') || '', /blocks broker environment/);
  assert.match(rejectLiveBrokerInDemo('RithmicLive') || '', /blocks broker environment/);
  assert.match(rejectLiveBrokerInDemo('CQG') || '', /blocks broker environment/);
  assert.match(rejectLiveBrokerInDemo(undefined) || '', /blocks broker environment/);
});

test('only explicitly documented read/webhook routes bypass owner auth', () => {
  assert.equal(isPublicApiRoute('GET', '/health'), true);
  assert.equal(isPublicApiRoute('GET', '/stream'), true);
  assert.equal(isPublicApiRoute('POST', '/webhook/tradingview'), true);
  assert.equal(isPublicApiRoute('POST', '/webhook/rotate-secret'), false);
  assert.equal(isPublicApiRoute('POST', '/brokers/order'), false);
  assert.equal(isPublicApiRoute('GET', '/brokers/sessions'), false);
});
