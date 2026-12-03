export interface DurableEncryptedSecret {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface DurableBrokerRecovery {
  mode: string;
  accountSpec: string;
  accountId: number;
  baseUrl: string;
  encryptedToken: DurableEncryptedSecret | null;
  connectedAt: string;
  transport: string;
  bindings: Array<{
    tradingAccountId: string;
    accountName: string;
    mode: string;
    accountSpec: string;
    accountId: number;
    baseUrl: string;
    transport: string;
    encryptedToken: DurableEncryptedSecret | null;
    connectedAt: string;
  }>;
}

export interface DurableTenantRuntimeSnapshot {
  schemaVersion: 1;
  ownerUid: string;
  version: number;
  brokerRecovery: DurableBrokerRecovery;
  watchdog: {
    armed: boolean;
    graceSec: number;
    lastHeartbeatMs: number;
    openPositionsCount: number;
    autoFlattenTriggered: boolean;
    events: unknown[];
  };
  cloud: {
    enabled: boolean;
    desktopTerminalConnected: boolean;
    ticksEvaluated: number;
    lastSweepAt: string | null;
    events: unknown[];
    accounts: unknown[];
  };
  riskPolicy?: {
    templates: unknown[];
    bindings: Record<string, unknown>;
    sessionLockStarted: boolean;
    sessionStartMs: number;
  };
  alertRecovery?: {
    configurationVersion?: number;
    webhookUrl: DurableEncryptedSecret | null;
    telegramBotToken: DurableEncryptedSecret | null;
    telegramChatId: DurableEncryptedSecret | null;
    smsPhoneNumber: DurableEncryptedSecret | null;
    enableTwilioVoice: boolean;
  };
  updatedAt: string;
}

interface Snapshot {
  exists: boolean;
  data(): Record<string, any> | undefined;
}

interface FirestoreLike {
  doc(path: string): { get(): Promise<Snapshot> };
  runTransaction<T>(handler: (transaction: {
    get(reference: unknown): Promise<Snapshot>;
    set(reference: unknown, data: unknown): void;
  }) => Promise<T>): Promise<T>;
}

function safeSegment(value: string, label: string): string {
  if (!value || value.length > 128 || value.includes('/')) throw new Error(`Invalid ${label}.`);
  return value;
}

function runtimePath(ownerUid: string): string {
  return `users/${safeSegment(ownerUid, 'runtime owner')}/runtime/tenant`;
}

function leasePath(ownerUid: string, leaseName: string): string {
  return `users/${safeSegment(ownerUid, 'runtime owner')}/runtimeLeases/${safeSegment(leaseName, 'lease name')}`;
}

function validEncryptedSecret(value: unknown): boolean {
  if (value === null) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const envelope = value as Record<string, unknown>;
  return typeof envelope.iv === 'string'
    && /^[a-f0-9]{24}$/i.test(envelope.iv)
    && typeof envelope.tag === 'string'
    && /^[a-f0-9]{32}$/i.test(envelope.tag)
    && typeof envelope.ciphertext === 'string'
    && envelope.ciphertext.length <= 8_192
    && envelope.ciphertext.length % 2 === 0
    && /^[a-f0-9]*$/i.test(envelope.ciphertext);
}

export class TenantRuntimeVersionConflictError extends Error {}

export class FirebaseTenantRuntimeRepository {
  constructor(private readonly firestore: FirestoreLike) {}

  async load(ownerUid: string): Promise<DurableTenantRuntimeSnapshot | null> {
    const snapshot = await this.firestore.doc(runtimePath(ownerUid)).get();
    if (!snapshot.exists) return null;
    const value = snapshot.data() as DurableTenantRuntimeSnapshot | undefined;
    if (
      !value
      || value.ownerUid !== ownerUid
      || value.schemaVersion !== 1
      || !Number.isSafeInteger(value.version)
      || value.version < 1
      || !value.brokerRecovery
      || !Array.isArray(value.brokerRecovery.bindings)
      || value.brokerRecovery.bindings.length > 1_000
      || !value.watchdog
      || !Array.isArray(value.watchdog.events)
      || value.watchdog.events.length > 100
      || !value.cloud
      || !Array.isArray(value.cloud.events)
      || value.cloud.events.length > 100
      || !Array.isArray(value.cloud.accounts)
      || value.cloud.accounts.length > 1_000
      || (value.riskPolicy !== undefined && (
        !Array.isArray(value.riskPolicy.templates)
        || value.riskPolicy.templates.length > 200
        || !value.riskPolicy.bindings
        || typeof value.riskPolicy.bindings !== 'object'
        || Array.isArray(value.riskPolicy.bindings)
        || Object.keys(value.riskPolicy.bindings).length > 1_000
        || typeof value.riskPolicy.sessionLockStarted !== 'boolean'
        || !Number.isSafeInteger(value.riskPolicy.sessionStartMs)
        || value.riskPolicy.sessionStartMs < 0
      ))
      || (value.alertRecovery !== undefined && (
        !value.alertRecovery
        || (value.alertRecovery.configurationVersion !== undefined && (
          !Number.isSafeInteger(value.alertRecovery.configurationVersion)
          || value.alertRecovery.configurationVersion < 0
        ))
        || !validEncryptedSecret(value.alertRecovery.webhookUrl)
        || !validEncryptedSecret(value.alertRecovery.telegramBotToken)
        || !validEncryptedSecret(value.alertRecovery.telegramChatId)
        || !validEncryptedSecret(value.alertRecovery.smsPhoneNumber)
        || typeof value.alertRecovery.enableTwilioVoice !== 'boolean'
      ))
      || typeof value.updatedAt !== 'string'
      || !Number.isFinite(Date.parse(value.updatedAt))
    ) {
      throw new Error('Stored tenant runtime snapshot is invalid.');
    }
    return structuredClone(value);
  }

  async save(
    snapshot: Omit<DurableTenantRuntimeSnapshot, 'version'>,
    expectedVersion: number
  ): Promise<DurableTenantRuntimeSnapshot> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new Error('Invalid expected tenant runtime version.');
    }
    if (snapshot.schemaVersion !== 1 || !Number.isFinite(Date.parse(snapshot.updatedAt))) {
      throw new Error('Invalid tenant runtime snapshot.');
    }
    const reference = this.firestore.doc(runtimePath(snapshot.ownerUid));
    return this.firestore.runTransaction(async (transaction) => {
      const current = await transaction.get(reference);
      const currentVersion = current.exists ? Number(current.data()?.version) : 0;
      if (!Number.isSafeInteger(currentVersion) || currentVersion !== expectedVersion) {
        throw new TenantRuntimeVersionConflictError('Tenant runtime snapshot version conflict.');
      }
      const saved = { ...structuredClone(snapshot), version: currentVersion + 1 };
      transaction.set(reference, saved);
      return saved;
    });
  }

  async acquireLease(
    ownerUid: string,
    leaseName: string,
    holderId: string,
    now: Date,
    ttlMs: number
  ): Promise<{ acquired: boolean; expiresAt: string }> {
    if (!holderId || holderId.length > 128) throw new Error('Invalid runtime lease holder.');
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 5_000 || ttlMs > 300_000) {
      throw new Error('Runtime lease duration is invalid.');
    }
    const reference = this.firestore.doc(leasePath(ownerUid, leaseName));
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const current = snapshot.exists ? snapshot.data() : null;
      const currentExpiry = typeof current?.expiresAt === 'string' ? Date.parse(current.expiresAt) : 0;
      if (current && current.holderId !== holderId && currentExpiry > now.getTime()) {
        return { acquired: false, expiresAt: new Date(currentExpiry).toISOString() };
      }
      const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
      transaction.set(reference, {
        ownerUid,
        leaseName,
        holderId,
        acquiredAt: current?.holderId === holderId ? current.acquiredAt : now.toISOString(),
        renewedAt: now.toISOString(),
        expiresAt,
      });
      return { acquired: true, expiresAt };
    });
  }
}
