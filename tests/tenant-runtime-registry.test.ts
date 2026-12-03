import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createScopedProxy,
  requiresTenantRuntime,
  TenantRuntimeRegistry,
} from '../server/tenantRuntimeRegistry.ts';

interface Runtime {
  counter: { value: number };
  bindings: Map<string, string>;
}

test('isolates object and map state across concurrent tenant contexts', async () => {
  const registry = new TenantRuntimeRegistry<Runtime>(() => ({
    counter: { value: 0 },
    bindings: new Map(),
  }));
  const counter = createScopedProxy(registry, (runtime) => runtime.counter);
  const bindings = createScopedProxy(registry, (runtime) => runtime.bindings);

  await Promise.all([
    registry.run('owner-a', async () => {
      await Promise.resolve();
      counter.value = 3;
      bindings.set('account', 'broker-a');
    }),
    registry.run('owner-b', async () => {
      counter.value = 7;
      await Promise.resolve();
      bindings.set('account', 'broker-b');
    }),
  ]);

  assert.equal(registry.run('owner-a', () => counter.value), 3);
  assert.equal(registry.run('owner-a', () => ({ ...counter }).value), 3);
  assert.equal(registry.run('owner-b', () => counter.value), 7);
  assert.equal(registry.run('owner-a', () => bindings.get('account')), 'broker-a');
  assert.equal(registry.run('owner-b', () => bindings.get('account')), 'broker-b');
});

test('limits runtime allocation to legacy runtime routes and the private event stream', () => {
  assert.equal(requiresTenantRuntime('/brokers/connect'), true);
  assert.equal(requiresTenantRuntime('/watchdog/status'), true);
  assert.equal(requiresTenantRuntime('/v2/runtime/events'), true);
  assert.equal(requiresTenantRuntime('/v2/runtime/events/'), true);
  assert.equal(requiresTenantRuntime('/v2/risk-templates'), true);
  assert.equal(requiresTenantRuntime('/v2/risk-templates/apply'), true);
  assert.equal(requiresTenantRuntime('/v2/alerts/config'), true);
  assert.equal(requiresTenantRuntime('/v2/alerts/dispatch'), true);
  assert.equal(requiresTenantRuntime('/v2/accounts'), false);
  assert.equal(requiresTenantRuntime('/v2/paper-orders'), false);
});

test('fails closed outside a tenant context and enforces bounded growth', () => {
  const registry = new TenantRuntimeRegistry(() => ({ value: 0 }), 1);
  const value = createScopedProxy(registry, (runtime) => runtime);
  assert.throws(() => value.value, /context is missing/);
  registry.get('owner-a');
  assert.throws(() => registry.get('owner-b'), /capacity/);
  assert.throws(() => registry.get('../owner'), /Invalid/);
});

test('sweeps only idle runtimes approved for deletion', () => {
  let now = 1_000;
  const registry = new TenantRuntimeRegistry(
    (ownerUid) => ({ ownerUid, connected: ownerUid === 'connected' }),
    10,
    () => now
  );
  registry.get('idle');
  registry.get('connected');
  now = 5_000;
  assert.equal(registry.sweepIdle(1_000, (runtime) => !runtime.connected), 1);
  assert.equal(registry.size, 1);
});
