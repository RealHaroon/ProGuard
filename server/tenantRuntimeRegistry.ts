import { AsyncLocalStorage } from 'node:async_hooks';

function validOwnerKey(value: string): boolean {
  return value.length >= 1 && value.length <= 128 && !value.includes('/');
}

export function requiresTenantRuntime(path: string): boolean {
  return !path.startsWith('/v2/')
    || /^\/v2\/runtime\/events\/?$/.test(path)
    || /^\/v2\/risk-templates(?:\/|$)/.test(path)
    || /^\/v2\/alerts(?:\/|$)/.test(path);
}

export class TenantRuntimeRegistry<T extends object> {
  private readonly runtimes = new Map<string, { runtime: T; touchedAtMs: number }>();
  private readonly context = new AsyncLocalStorage<string>();

  constructor(
    private readonly factory: (ownerUid: string) => T,
    private readonly maximumEntries = 10_000,
    private readonly now: () => number = () => Date.now()
  ) {
    if (!Number.isSafeInteger(maximumEntries) || maximumEntries < 1) {
      throw new Error('Tenant runtime registry requires a positive entry limit.');
    }
  }

  get(ownerUid: string): T {
    if (!validOwnerKey(ownerUid)) throw new Error('Invalid tenant runtime owner.');
    const existing = this.runtimes.get(ownerUid);
    if (existing) {
      existing.touchedAtMs = this.now();
      return existing.runtime;
    }
    if (this.runtimes.size >= this.maximumEntries) {
      throw new Error('Tenant runtime registry capacity reached.');
    }
    const runtime = this.factory(ownerUid);
    this.runtimes.set(ownerUid, { runtime, touchedAtMs: this.now() });
    return runtime;
  }

  run<R>(ownerUid: string, handler: () => R): R {
    this.get(ownerUid);
    return this.context.run(ownerUid, handler);
  }

  current(): T {
    const ownerUid = this.context.getStore();
    if (!ownerUid) throw new Error('Tenant runtime context is missing.');
    return this.get(ownerUid);
  }

  entries(): Array<[string, T]> {
    return [...this.runtimes.entries()].map(([ownerUid, value]) => [ownerUid, value.runtime]);
  }

  delete(ownerUid: string): boolean {
    return this.runtimes.delete(ownerUid);
  }

  sweepIdle(maxIdleMs: number, canDelete: (runtime: T) => boolean = () => true): number {
    if (!Number.isFinite(maxIdleMs) || maxIdleMs < 0) throw new Error('Invalid tenant idle duration.');
    const cutoff = this.now() - maxIdleMs;
    let removed = 0;
    for (const [ownerUid, value] of this.runtimes) {
      if (value.touchedAtMs <= cutoff && canDelete(value.runtime)) {
        this.runtimes.delete(ownerUid);
        removed += 1;
      }
    }
    return removed;
  }

  get size(): number {
    return this.runtimes.size;
  }
}

export function createScopedProxy<R extends object, T extends object>(
  registry: TenantRuntimeRegistry<R>,
  select: (runtime: R) => T
): T {
  const target = {} as T;
  return new Proxy(target, {
    get: (_unused, property) => {
      const selected = select(registry.current());
      const value = Reflect.get(selected, property, selected);
      return typeof value === 'function' ? value.bind(selected) : value;
    },
    set: (_unused, property, value) => {
      const selected = select(registry.current());
      return Reflect.set(selected, property, value, selected);
    },
    deleteProperty: (_unused, property) => Reflect.deleteProperty(select(registry.current()), property),
    has: (_unused, property) => Reflect.has(select(registry.current()), property),
    ownKeys: () => Reflect.ownKeys(select(registry.current())),
    getOwnPropertyDescriptor: (_unused, property) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(select(registry.current()), property);
      return descriptor ? { ...descriptor, configurable: true } : undefined;
    },
  });
}
