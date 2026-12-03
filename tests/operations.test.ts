import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { verifyInternalBearer } from '../server/internalAuth.ts';
import { ServiceTelemetry } from '../server/observability.ts';
import { PaperOrderReconciliationJob } from '../server/services/paperOrderReconciliationJob.ts';
import { AlertDeliveryJob } from '../server/services/alertDeliveryJob.ts';

test('internal operations authentication fails closed and compares bearer secrets', () => {
  const secret = 's'.repeat(40);
  assert.equal(verifyInternalBearer(`Bearer ${secret}`, secret), true);
  assert.equal(verifyInternalBearer(`Bearer ${'x'.repeat(40)}`, secret), false);
  assert.equal(verifyInternalBearer('', secret), false);
  assert.equal(verifyInternalBearer('Bearer short', 'short'), false);
  assert.equal(verifyInternalBearer('Bearer REPLACE_WITH_A_LONG_RANDOM_INTERNAL_TOKEN', 'REPLACE_WITH_A_LONG_RANDOM_INTERNAL_TOKEN'), false);
});

test('request telemetry propagates safe request IDs and records bounded metrics', () => {
  const telemetry = new ServiceTelemetry();
  const response = Object.assign(new EventEmitter(), {
    locals: {},
    statusCode: 201,
    headers: new Map<string, string>(),
    setHeader(name: string, value: string) { this.headers.set(name, value); },
  });
  const request = {
    method: 'POST',
    path: '/api/v2/paper-orders',
    header: (name: string) => name === 'x-request-id' ? 'request-safe-123' : '',
  };
  const originalLog = console.log;
  console.log = () => undefined;
  try {
    let continued = false;
    telemetry.requestMiddleware(request as any, response as any, () => { continued = true; });
    assert.equal(continued, true);
    assert.equal(response.headers.get('X-Request-Id'), 'request-safe-123');
    response.emit('finish');
  } finally {
    console.log = originalLog;
  }
  const snapshot = telemetry.snapshot();
  assert.equal(snapshot.inFlight, 0);
  assert.equal(snapshot.requests['POST:2xx'].count, 1);
  assert.equal(snapshot.requests['POST:2xx'].errors, 0);
});

test('durable reconciliation jobs isolate failures and cap batch size', async () => {
  let requestedLimit = 0;
  const source = {
    listDue: async (_now: Date, limit: number) => {
      requestedLimit = limit;
      return [
        { ownerUid: 'owner-1', messageId: 'execute:one' },
        { ownerUid: 'owner-1', messageId: 'execute:two' },
        { ownerUid: 'owner-2', messageId: 'execute:three' },
      ];
    },
  };
  const processor = {
    process: async (_ownerUid: string, messageId: string) => {
      if (messageId.endsWith('three')) throw new Error('simulated worker failure');
      return messageId.endsWith('two') ? null : { state: 'FILLED' };
    },
  };
  const job = new PaperOrderReconciliationJob(source, processor, () => new Date('2026-12-01T00:00:00Z'));
  assert.deepEqual(await job.run(500), {
    discovered: 3,
    processed: 1,
    skipped: 1,
    failed: 1,
  });
  assert.equal(requestedLimit, 100);
});

test('alert delivery jobs isolate a failed tenant message from the rest of the batch', async () => {
  let requestedLimit = 0;
  const source = {
    listDue: async (_now: Date, limit: number) => {
      requestedLimit = limit;
      return [
        { ownerUid: 'owner-1', messageId: 'alert:one' },
        { ownerUid: 'owner-2', messageId: 'alert:two' },
      ];
    },
  };
  const processor = {
    process: async (_ownerUid: string, messageId: string) => {
      if (messageId.endsWith('one')) throw new Error('provider unavailable');
      return { status: 'COMPLETED' };
    },
  };
  const job = new AlertDeliveryJob(source, processor, () => new Date('2026-12-03T00:00:00Z'));
  assert.deepEqual(await job.run(50), {
    discovered: 2,
    processed: 1,
    skipped: 0,
    failed: 1,
  });
  assert.equal(requestedLimit, 10);
});
