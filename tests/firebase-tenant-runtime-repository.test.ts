import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FirebaseTenantRuntimeRepository,
  TenantRuntimeVersionConflictError,
  type DurableTenantRuntimeSnapshot,
} from '../server/repositories/firebaseTenantRuntimeRepository.ts';

class FakeFirestore {
  readonly documents = new Map<string, Record<string, any>>();
  doc(path: string) {
    return { path, get: async () => this.snapshot(path) };
  }
  async runTransaction<T>(handler: (transaction: any) => Promise<T>): Promise<T> {
    const pending = new Map<string, Record<string, any>>();
    const result = await handler({
      get: async (reference: { path: string }) => this.snapshot(reference.path),
      set: (reference: { path: string }, value: Record<string, any>) => pending.set(reference.path, structuredClone(value)),
    });
    for (const [path, value] of pending) this.documents.set(path, value);
    return result;
  }
  private snapshot(path: string) {
    const value = this.documents.get(path);
    return { exists: Boolean(value), data: () => value ? structuredClone(value) : undefined };
  }
}

function snapshot(ownerUid = 'owner-1'): Omit<DurableTenantRuntimeSnapshot, 'version'> {
  return {
    schemaVersion: 1,
    ownerUid,
    brokerRecovery: {
      mode: 'Simulated', accountSpec: 'SIM-1', accountId: 1, baseUrl: '',
      encryptedToken: { iv: 'aa', tag: 'bb', ciphertext: 'cc' },
      connectedAt: '2026-12-02T00:00:00.000Z', transport: 'simulated', bindings: [],
    },
    watchdog: {
      armed: true, graceSec: 10, lastHeartbeatMs: 1, openPositionsCount: 0,
      autoFlattenTriggered: false, events: [],
    },
    cloud: {
      enabled: true, desktopTerminalConnected: true, ticksEvaluated: 0,
      lastSweepAt: null, events: [], accounts: [],
    },
    riskPolicy: {
      templates: [{ id: 'tpl-owner-1', name: 'Owner 1 limits' }],
      bindings: {
        'account-1': { accountId: 'account-1', templateId: 'tpl-owner-1', appliedAt: '2026-12-02T00:00:00.000Z' },
      },
      sessionLockStarted: true,
      sessionStartMs: 1,
    },
    alertRecovery: {
      configurationVersion: 3,
      webhookUrl: { iv: 'aa'.repeat(12), tag: 'bb'.repeat(16), ciphertext: 'cc' },
      telegramBotToken: null,
      telegramChatId: null,
      smsPhoneNumber: { iv: '11'.repeat(12), tag: '22'.repeat(16), ciphertext: '33' },
      enableTwilioVoice: false,
    },
    updatedAt: '2026-12-02T00:00:00.000Z',
  };
}

test('persists owner-scoped runtime snapshots with optimistic versions', async () => {
  const repository = new FirebaseTenantRuntimeRepository(new FakeFirestore());
  const first = await repository.save(snapshot(), 0);
  assert.equal(first.version, 1);
  assert.equal((await repository.load('owner-1'))?.brokerRecovery.accountSpec, 'SIM-1');
  assert.equal((await repository.load('owner-1'))?.brokerRecovery.encryptedToken?.ciphertext, 'cc');
  assert.deepEqual((await repository.load('owner-1'))?.riskPolicy?.templates[0], { id: 'tpl-owner-1', name: 'Owner 1 limits' });
  assert.deepEqual((await repository.load('owner-1'))?.riskPolicy?.bindings['account-1'], {
    accountId: 'account-1', templateId: 'tpl-owner-1', appliedAt: '2026-12-02T00:00:00.000Z',
  });
  assert.equal((await repository.load('owner-1'))?.riskPolicy?.sessionLockStarted, true);
  assert.equal((await repository.load('owner-1'))?.alertRecovery?.webhookUrl?.ciphertext, 'cc');
  assert.equal((await repository.load('owner-1'))?.alertRecovery?.configurationVersion, 3);
  assert.equal((await repository.load('owner-1'))?.alertRecovery?.smsPhoneNumber?.ciphertext, '33');
  assert.equal(await repository.load('owner-2'), null);
  await assert.rejects(() => repository.save(snapshot(), 0), TenantRuntimeVersionConflictError);
  assert.equal((await repository.save({ ...snapshot(), updatedAt: '2026-12-02T00:01:00.000Z' }, 1)).version, 2);
});

test('rejects malformed or oversized persisted risk policy state', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseTenantRuntimeRepository(firestore);
  const saved = await repository.save(snapshot(), 0);
  firestore.documents.set('users/owner-1/runtime/tenant', {
    ...saved,
    riskPolicy: { ...saved.riskPolicy, sessionStartMs: Number.NaN },
  });
  await assert.rejects(() => repository.load('owner-1'), /snapshot is invalid/);

  firestore.documents.set('users/owner-1/runtime/tenant', {
    ...saved,
    riskPolicy: {
      ...saved.riskPolicy,
      bindings: Object.fromEntries(Array.from({ length: 1_001 }, (_, index) => [`account-${index}`, {}])),
    },
  });
  await assert.rejects(() => repository.load('owner-1'), /snapshot is invalid/);
});

test('rejects malformed encrypted alert recovery state', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseTenantRuntimeRepository(firestore);
  const saved = await repository.save(snapshot(), 0);
  firestore.documents.set('users/owner-1/runtime/tenant', {
    ...saved,
    alertRecovery: { ...saved.alertRecovery, webhookUrl: { iv: 'short', tag: 'bad', ciphertext: 'zz' } },
  });
  await assert.rejects(() => repository.load('owner-1'), /snapshot is invalid/);
});

test('leases exclude another process until expiry and allow holder renewal', async () => {
  const repository = new FirebaseTenantRuntimeRepository(new FakeFirestore());
  const now = new Date('2026-12-02T12:00:00.000Z');
  assert.equal((await repository.acquireLease('owner-1', 'safety-sweep', 'process-a', now, 30_000)).acquired, true);
  assert.equal((await repository.acquireLease('owner-1', 'safety-sweep', 'process-b', now, 30_000)).acquired, false);
  assert.equal((await repository.acquireLease('owner-1', 'safety-sweep', 'process-a', now, 30_000)).acquired, true);
  assert.equal((await repository.acquireLease(
    'owner-1', 'safety-sweep', 'process-b', new Date(now.getTime() + 31_000), 30_000
  )).acquired, true);
});
