import assert from 'node:assert/strict';
import test from 'node:test';
import { createAlertDeliveryMessage, validateAlertIdempotencyKey } from '../server/domain/alertOutbox.ts';
import {
  AlertIdempotencyConflictError,
  InMemoryAlertOutboxRepository,
} from '../server/repositories/alertOutboxRepository.ts';
import {
  AlertDeliveryWorker,
  NonRetryableAlertDeliveryError,
  RejectedAlertChannelError,
} from '../server/services/alertDeliveryWorker.ts';

const timestamp = '2026-12-03T12:00:00.000Z';

function message(overrides: Partial<Parameters<typeof createAlertDeliveryMessage>[0]> = {}) {
  return createAlertDeliveryMessage({
    ownerUid: 'owner-1',
    idempotencyKey: 'alert-test-0001',
    request: {
      severity: 'critical',
      accountName: 'Demo Account',
      message: 'Risk threshold reached',
      escalationStage: 'sms',
    },
    channels: ['webhook', 'telegram'],
    configurationVersion: 1,
    timestamp,
    ...overrides,
  });
}

for (const fullyConfirmed of [false, true]) {
  test(`recovers a crashed final attempt with fullyConfirmed=${fullyConfirmed}`, async () => {
    const outbox = new InMemoryAlertOutboxRepository();
    const job = await outbox.enqueue(message());
    let now = Date.parse(timestamp);
    for (let attempt = 1; attempt <= 5; attempt++) {
      const claim = await outbox.claim(job.ownerUid, job.id, new Date(now), 30_000);
      assert.equal(claim?.attempts, attempt);
      if (attempt === 5) {
        await outbox.recordChannelResult(claim!, 'webhook', new Date(now));
        if (fullyConfirmed) await outbox.recordChannelResult(claim!, 'telegram', new Date(now));
        assert.equal(await outbox.claim(job.ownerUid, job.id, new Date(now + 29_999), 30_000), null);
        assert.equal((await outbox.find(job.ownerUid, job.id))?.status, 'PROCESSING');
      }
      now += 30_000;
    }
    assert.equal(await outbox.claim(job.ownerUid, job.id, new Date(now), 30_000), null);
    const recovered = await outbox.find(job.ownerUid, job.id);
    assert.equal(recovered?.attempts, 5);
    assert.equal(recovered?.status, fullyConfirmed ? 'COMPLETED' : 'DEAD');
    assert.equal(recovered?.leaseUntil, null);
    assert.ok(recovered?.deliveredChannels.includes('webhook'));
  });
}

test('enqueue is idempotent and rejects key reuse with different content', async () => {
  const outbox = new InMemoryAlertOutboxRepository();
  const original = message();
  assert.equal((await outbox.enqueue(original)).id, original.id);
  assert.equal((await outbox.enqueue(original)).id, original.id);
  await assert.rejects(() => outbox.enqueue(message({
    request: { ...original.request, message: 'Different payload' },
  })), AlertIdempotencyConflictError);
});

test('idempotency keys reject missing, short, or unsafe values', () => {
  assert.throws(() => validateAlertIdempotencyKey(undefined), /Idempotency-Key/);
  assert.throws(() => validateAlertIdempotencyKey('short'), /Idempotency-Key/);
  assert.throws(() => validateAlertIdempotencyKey('unsafe key value'), /Idempotency-Key/);
  assert.equal(validateAlertIdempotencyKey('alert-safe-key-001'), 'alert-safe-key-001');
});

test('retries only unfinished channels and completes without resending successes', async () => {
  const outbox = new InMemoryAlertOutboxRepository();
  const queued = message();
  await outbox.enqueue(queued);
  let currentTime = new Date(timestamp);
  let telegramAttempts = 0;
  const calls: string[] = [];
  const worker = new AlertDeliveryWorker(outbox, {
    send: async (_delivery, channel) => {
      calls.push(channel);
      if (channel === 'telegram' && telegramAttempts++ === 0) throw new Error('Telegram unavailable');
    },
  }, () => currentTime);

  await assert.rejects(() => worker.process(queued.ownerUid, queued.id), /Telegram unavailable/);
  const retained = await outbox.find(queued.ownerUid, queued.id);
  assert.equal(retained?.status, 'PENDING');
  assert.deepEqual(retained?.deliveredChannels, ['webhook']);

  currentTime = new Date(Date.parse(retained!.availableAt) + 1);
  await worker.process(queued.ownerUid, queued.id);
  assert.deepEqual(calls, ['webhook', 'telegram', 'telegram']);
  assert.equal((await outbox.find(queued.ownerUid, queued.id))?.status, 'COMPLETED');
});

test('mixed provider failures preserve healthy channels and retry only transient failures', async () => {
  const outbox = new InMemoryAlertOutboxRepository();
  const job = await outbox.enqueue(message({ channels: ['webhook', 'telegram', 'twilioSms'] }));
  let now = new Date(timestamp);
  const calls: string[] = [];
  const worker = new AlertDeliveryWorker(outbox, {
    async send(delivery, channel) {
      calls.push(channel);
      if (channel === 'webhook') throw new RejectedAlertChannelError('Webhook rejected');
      if (channel === 'telegram' && delivery.attempts === 1) throw new Error('Temporary outage');
    },
  }, () => now);
  await assert.rejects(worker.process(job.ownerUid, job.id), /Temporary outage/);
  const pending = await outbox.find(job.ownerUid, job.id);
  assert.deepEqual(pending?.deliveredChannels, ['twilioSms']);
  assert.deepEqual(pending?.rejectedChannels, ['webhook']);
  now = new Date(pending!.availableAt);
  await assert.rejects(worker.process(job.ownerUid, job.id), /Rejected channels: webhook/);
  assert.deepEqual(calls, ['webhook', 'telegram', 'twilioSms', 'telegram']);
  assert.equal((await outbox.find(job.ownerUid, job.id))?.status, 'DEAD');
});

test('active leases exclude another worker and permanent failures dead-letter immediately', async () => {
  const outbox = new InMemoryAlertOutboxRepository();
  const leased = message();
  await outbox.enqueue(leased);
  assert.ok(await outbox.claim(leased.ownerUid, leased.id, new Date(timestamp), 30_000));
  assert.equal(await outbox.claim(leased.ownerUid, leased.id, new Date(timestamp), 30_000), null);

  const permanent = message({ idempotencyKey: 'alert-test-0002', channels: ['webhook'] });
  await outbox.enqueue(permanent);
  const worker = new AlertDeliveryWorker(outbox, {
    send: async () => { throw new NonRetryableAlertDeliveryError('Configuration changed'); },
  }, () => new Date(timestamp));
  await assert.rejects(() => worker.process(permanent.ownerUid, permanent.id), /Configuration changed/);
  assert.equal((await outbox.find(permanent.ownerUid, permanent.id))?.status, 'DEAD');
});
