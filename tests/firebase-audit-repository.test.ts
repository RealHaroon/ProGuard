import assert from 'node:assert/strict';
import test from 'node:test';
import { FirebaseAuditRepository } from '../server/repositories/firebaseAuditRepository.ts';

class FakeFirestore {
  readonly documents = new Map<string, Record<string, any>>();

  doc(path: string) {
    return { path, get: async () => this.snapshot(path) };
  }

  collection(path: string) {
    const query = (field: string, direction: 'asc' | 'desc' = 'asc') => ({
      kind: 'query',
      path,
      field,
      direction,
      get: async () => this.query(path, field, direction),
      limit: (limit: number) => ({ get: async () => this.query(path, field, direction, limit) }),
    });
    return { orderBy: query };
  }

  async runTransaction<T>(handler: (transaction: any) => Promise<T>): Promise<T> {
    const pending = new Map<string, Record<string, any>>();
    const result = await handler({
      get: async (reference: { path: string; kind?: string; field?: string; direction?: 'asc' | 'desc' }) => (
        reference.kind === 'query'
          ? this.query(reference.path, String(reference.field), reference.direction || 'asc')
          : this.snapshot(reference.path)
      ),
      create: (reference: { path: string }, value: Record<string, any>) => {
        if (this.documents.has(reference.path) || pending.has(reference.path)) throw new Error('Already exists.');
        pending.set(reference.path, structuredClone(value));
      },
      set: (reference: { path: string }, value: Record<string, any>) => pending.set(reference.path, structuredClone(value)),
    });
    for (const [path, value] of pending) this.documents.set(path, value);
    return result;
  }

  private snapshot(path: string) {
    const value = this.documents.get(path);
    return { exists: Boolean(value), data: () => value ? structuredClone(value) : undefined };
  }

  private query(path: string, field: string, direction: 'asc' | 'desc', limit?: number) {
    const prefix = `${path}/`;
    const values = [...this.documents.entries()]
      .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
      .map(([, value]) => structuredClone(value))
      .sort((left, right) => direction === 'asc' ? left[field] - right[field] : right[field] - left[field])
      .slice(0, limit);
    return { docs: values.map((value) => ({ data: () => structuredClone(value) })) };
  }
}

const baseInput = {
  category: 'system' as const,
  outcome: 'info' as const,
  action: 'Started audit chain',
  reason: 'Repository test',
  source: 'cloud_enforcer' as const,
  timestampIso: '2026-12-03T00:00:00.000Z',
};

test('appends owner-scoped entries transactionally and maintains chain totals', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseAuditRepository(firestore);
  const first = await repository.append('owner-1', baseInput);
  const second = await repository.append('owner-1', {
    ...baseInput,
    category: 'blocked_override',
    outcome: 'saved',
    action: 'Blocked unsafe override',
    estimatedSavedUsd: 125.456,
    timestampIso: '2026-12-03T00:01:00.000Z',
  });

  assert.equal(first.entry.seq, 0);
  assert.equal(second.entry.seq, 1);
  assert.equal(second.entry.prevHash, first.entry.hash);
  assert.deepEqual(second.summary, {
    totalCount: 2,
    blockedOverridesCount: 1,
    totalSavedUsd: 125.46,
    headHash: second.entry.hash,
  });
  assert.deepEqual((await repository.list('owner-1')).map((entry) => entry.seq), [1, 0]);
  assert.deepEqual(await repository.verify('owner-1'), {
    valid: true, brokenIndex: null, headHash: second.entry.hash, count: 2,
  });
  assert.deepEqual(await repository.list('owner-2'), []);
  assert.equal((await repository.summary('owner-2')).totalCount, 0);
});

test('detects entry tampering and head divergence', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseAuditRepository(firestore);
  await repository.append('owner-1', baseInput);
  const entryPath = 'users/owner-1/immutableAudit/0000000000000000';
  firestore.documents.get(entryPath)!.reason = 'tampered';
  assert.deepEqual(await repository.verify('owner-1'), {
    valid: false,
    brokenIndex: 0,
    headHash: '0'.repeat(64),
    count: 1,
  });
});

test('rejects invalid owner paths and malformed stored heads', async () => {
  const firestore = new FakeFirestore();
  const repository = new FirebaseAuditRepository(firestore);
  await assert.rejects(() => repository.append('../owner', baseInput), /Invalid audit owner UID/);
  firestore.documents.set('users/owner-1/auditChain/head', {
    ownerUid: 'owner-2', totalCount: 1, blockedOverridesCount: 0, totalSavedUsd: 0, headHash: '0'.repeat(64),
  });
  await assert.rejects(() => repository.summary('owner-1'), /head is invalid/);
});

test('bounds numeric metadata and rejects forged classifications', async () => {
  const repository = new FirebaseAuditRepository(new FakeFirestore());
  const saved = await repository.append('owner-1', {
    ...baseInput,
    qty: Number.MAX_VALUE,
    estimatedSavedUsd: Number.MAX_VALUE,
    latencyUs: Number.MAX_VALUE,
  });
  assert.equal(saved.entry.qty, 1_000_000);
  assert.equal(saved.entry.estimatedSavedUsd, 100_000_000);
  assert.equal(saved.entry.latencyUs, 1_000_000_000);
  await assert.rejects(() => repository.append('owner-1', {
    ...baseInput,
    source: 'forged_source' as any,
  }), /Invalid audit classification/);
});
