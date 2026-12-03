import crypto from 'node:crypto';
import type {
  ImmutableAuditCategory,
  ImmutableAuditEntry,
  ImmutableAuditOutcome,
} from '../../src/engine/types.ts';

const AUDIT_GENESIS_HASH = '0'.repeat(64);
const MAX_LIST_LIMIT = 1_000;

export interface AuditAppendInput {
  category: ImmutableAuditCategory;
  outcome: ImmutableAuditOutcome;
  action: string;
  reason: string;
  accountName?: string;
  firm?: string;
  symbol?: string;
  side?: 'buy' | 'sell';
  qty?: number;
  estimatedSavedUsd?: number;
  latencyUs?: number;
  source: ImmutableAuditEntry['source'];
  timestampIso?: string;
}

export interface AuditChainSummary {
  totalCount: number;
  blockedOverridesCount: number;
  totalSavedUsd: number;
  headHash: string;
}

interface Snapshot {
  exists: boolean;
  data(): Record<string, any> | undefined;
}

interface QuerySnapshot {
  docs: Array<{ data(): Record<string, any> }>;
}

interface FirestoreLike {
  doc(path: string): { get(): Promise<Snapshot> };
  collection(path: string): {
    orderBy(field: string, direction?: 'asc' | 'desc'): {
      limit(limit: number): { get(): Promise<QuerySnapshot> };
      get(): Promise<QuerySnapshot>;
    };
  };
  runTransaction<T>(handler: (transaction: {
    get(reference: unknown): Promise<Snapshot>;
    create(reference: unknown, data: unknown): void;
    set(reference: unknown, data: unknown): void;
  }) => Promise<T>): Promise<T>;
}

function safeOwnerUid(value: string): string {
  if (!value || value.length > 128 || value.includes('/')) throw new Error('Invalid audit owner UID.');
  return value;
}

function entryDocumentId(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('Invalid audit sequence.');
  return String(sequence).padStart(16, '0');
}

function computeAuditHash(payload: Omit<ImmutableAuditEntry, 'hash'>, prevHash: string): string {
  const canonical = JSON.stringify({
    id: payload.id,
    seq: payload.seq,
    prevHash,
    category: payload.category,
    outcome: payload.outcome,
    action: payload.action,
    reason: payload.reason,
    accountName: payload.accountName ?? '',
    firm: payload.firm ?? '',
    symbol: payload.symbol ?? '',
    side: payload.side ?? '',
    qty: payload.qty ?? 0,
    estimatedSavedUsd: payload.estimatedSavedUsd ?? 0,
    latencyUs: payload.latencyUs ?? 0,
    source: payload.source,
    timestampIso: payload.timestampIso,
  });
  return crypto.createHash('sha256').update(`${prevHash}|${canonical}`, 'utf8').digest('hex');
}

function sanitizeInput(input: AuditAppendInput, sequence: number, prevHash: string): ImmutableAuditEntry {
  const validCategories: ImmutableAuditCategory[] = [
    'session', 'order', 'blocked_override', 'flatten', 'template_lock', 'rule_change', 'cloud_enforcer', 'system',
  ];
  const validOutcomes: ImmutableAuditOutcome[] = ['saved', 'executed', 'blocked', 'enforced', 'info'];
  const validSources: ImmutableAuditEntry['source'][] = [
    'client_gate', 'cloud_enforcer', 'server_watchdog', 'rule_watcher', 'broker_adapter',
  ];
  if (!validCategories.includes(input.category)
    || !validOutcomes.includes(input.outcome)
    || !validSources.includes(input.source)) {
    throw new Error('Invalid audit classification.');
  }
  const timestampIso = input.timestampIso || new Date().toISOString();
  if (!Number.isFinite(Date.parse(timestampIso))) throw new Error('Invalid audit timestamp.');
  const action = String(input.action || '').trim().slice(0, 120);
  const reason = String(input.reason || '').trim().slice(0, 320);
  if (!action || !reason) throw new Error('Audit action and reason are required.');
  const draft: Omit<ImmutableAuditEntry, 'hash'> = {
    id: `ima-${entryDocumentId(sequence)}`,
    seq: sequence,
    prevHash,
    category: input.category,
    outcome: input.outcome,
    action,
    reason,
    ...(input.accountName ? { accountName: String(input.accountName).slice(0, 80) } : {}),
    ...(input.firm ? { firm: String(input.firm).slice(0, 64) } : {}),
    ...(input.symbol ? { symbol: String(input.symbol).slice(0, 16) } : {}),
    ...(input.side === 'buy' || input.side === 'sell' ? { side: input.side } : {}),
    ...(Number.isFinite(input.qty) && Number(input.qty) > 0
      ? { qty: Math.min(1_000_000, Number(input.qty)) }
      : {}),
    ...(Number.isFinite(input.estimatedSavedUsd) && Number(input.estimatedSavedUsd) > 0
      ? { estimatedSavedUsd: Math.round(Math.min(100_000_000, Number(input.estimatedSavedUsd)) * 100) / 100 }
      : {}),
    ...(Number.isFinite(input.latencyUs) && Number(input.latencyUs) >= 0
      ? { latencyUs: Math.round(Math.min(1_000_000_000, Number(input.latencyUs)) * 10) / 10 }
      : {}),
    source: input.source,
    timestampIso,
  };
  return { ...draft, hash: computeAuditHash(draft, prevHash) };
}

function emptySummary(): AuditChainSummary {
  return { totalCount: 0, blockedOverridesCount: 0, totalSavedUsd: 0, headHash: AUDIT_GENESIS_HASH };
}

function readSummary(snapshot: Snapshot, ownerUid: string): AuditChainSummary {
  if (!snapshot.exists) return emptySummary();
  const value = snapshot.data();
  if (
    !value
    || value.ownerUid !== ownerUid
    || !Number.isSafeInteger(value.totalCount)
    || value.totalCount < 0
    || !Number.isSafeInteger(value.blockedOverridesCount)
    || value.blockedOverridesCount < 0
    || !Number.isFinite(value.totalSavedUsd)
    || typeof value.headHash !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.headHash)
  ) {
    throw new Error('Stored audit chain head is invalid.');
  }
  return {
    totalCount: value.totalCount,
    blockedOverridesCount: value.blockedOverridesCount,
    totalSavedUsd: value.totalSavedUsd,
    headHash: value.headHash,
  };
}

export class FirebaseAuditRepository {
  constructor(private readonly firestore: FirestoreLike) {}

  private headPath(ownerUid: string): string {
    return `users/${safeOwnerUid(ownerUid)}/auditChain/head`;
  }

  private entriesPath(ownerUid: string): string {
    return `users/${safeOwnerUid(ownerUid)}/immutableAudit`;
  }

  private entryPath(ownerUid: string, sequence: number): string {
    return `${this.entriesPath(ownerUid)}/${entryDocumentId(sequence)}`;
  }

  async append(ownerUid: string, input: AuditAppendInput): Promise<{
    entry: ImmutableAuditEntry;
    summary: AuditChainSummary;
  }> {
    const headReference = this.firestore.doc(this.headPath(ownerUid));
    return this.firestore.runTransaction(async (transaction) => {
      const current = readSummary(await transaction.get(headReference), ownerUid);
      const entry = sanitizeInput(input, current.totalCount, current.headHash);
      const blocked = entry.category === 'blocked_override' || entry.outcome === 'saved';
      const summary: AuditChainSummary = {
        totalCount: current.totalCount + 1,
        blockedOverridesCount: current.blockedOverridesCount + (blocked ? 1 : 0),
        totalSavedUsd: Math.round((current.totalSavedUsd + (entry.estimatedSavedUsd || 0)) * 100) / 100,
        headHash: entry.hash,
      };
      transaction.create(this.firestore.doc(this.entryPath(ownerUid, entry.seq)), { ownerUid, ...entry });
      transaction.set(headReference, { ownerUid, ...summary, updatedAt: entry.timestampIso });
      return { entry: structuredClone(entry), summary };
    });
  }

  async summary(ownerUid: string): Promise<AuditChainSummary> {
    return readSummary(await this.firestore.doc(this.headPath(ownerUid)).get(), ownerUid);
  }

  async list(ownerUid: string, limit = 500): Promise<ImmutableAuditEntry[]> {
    const boundedLimit = Math.min(MAX_LIST_LIMIT, Math.max(1, Math.round(limit)));
    const snapshot = await this.firestore.collection(this.entriesPath(ownerUid))
      .orderBy('seq', 'desc')
      .limit(boundedLimit)
      .get();
    return snapshot.docs.map((document) => {
      const { ownerUid: storedOwnerUid, ...entry } = document.data();
      if (storedOwnerUid !== ownerUid) throw new Error('Stored audit entry ownership mismatch.');
      return structuredClone(entry) as ImmutableAuditEntry;
    });
  }

  async verify(ownerUid: string): Promise<{
    valid: boolean;
    brokenIndex: number | null;
    headHash: string;
    count: number;
  }> {
    const headReference = this.firestore.doc(this.headPath(ownerUid));
    const entriesQuery = this.firestore.collection(this.entriesPath(ownerUid)).orderBy('seq', 'asc');
    return this.firestore.runTransaction(async (transaction) => {
      const [headSnapshot, entriesSnapshot] = await Promise.all([
        transaction.get(headReference),
        transaction.get(entriesQuery),
      ]);
      const head = readSummary(headSnapshot, ownerUid);
      const snapshot = entriesSnapshot as unknown as QuerySnapshot;
      let previousHash = AUDIT_GENESIS_HASH;
      let blockedOverridesCount = 0;
      let totalSavedUsd = 0;
      for (let index = 0; index < snapshot.docs.length; index += 1) {
        const value = snapshot.docs[index].data();
        const { ownerUid: storedOwnerUid, hash, ...draft } = value;
        if (
          storedOwnerUid !== ownerUid
          || draft.seq !== index
          || draft.prevHash !== previousHash
          || hash !== computeAuditHash(draft as Omit<ImmutableAuditEntry, 'hash'>, previousHash)
        ) {
          return { valid: false, brokenIndex: index, headHash: previousHash, count: snapshot.docs.length };
        }
        previousHash = hash;
        if (draft.category === 'blocked_override' || draft.outcome === 'saved') blockedOverridesCount += 1;
        totalSavedUsd = Math.round((totalSavedUsd + (Number(draft.estimatedSavedUsd) || 0)) * 100) / 100;
      }
      const valid = snapshot.docs.length === head.totalCount
        && previousHash === head.headHash
        && blockedOverridesCount === head.blockedOverridesCount
        && totalSavedUsd === head.totalSavedUsd;
      return {
        valid,
        brokenIndex: valid ? null : snapshot.docs.length,
        headHash: previousHash,
        count: snapshot.docs.length,
      };
    });
  }
}
