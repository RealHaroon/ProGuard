import assert from 'node:assert/strict';
import test from 'node:test';
import { formatHm, formatHour } from '../src/engine/clockFormat.ts';

test('formats midnight, noon, and seconds in 12-hour time', () => {
  assert.equal(formatHm('00:05'), '12:05 AM');
  assert.equal(formatHm('12:30'), '12:30 PM');
  assert.equal(formatHm('23:59:07', true), '11:59:07 PM');
});

test('preserves exact hours in 24-hour time and normalizes hour labels', () => {
  assert.equal(formatHm('7:04', false, '24h'), '07:04');
  assert.equal(formatHour(24, '24h'), '00:00');
  assert.equal(formatHour(-1), '11 PM');
});
