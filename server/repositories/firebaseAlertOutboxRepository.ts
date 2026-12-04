import { MAX_ALERT_ATTEMPTS, recoverExhaustedAlert, type AlertDeliveryChannel, type AlertDeliveryMessage } from '../domain/alertOutbox.ts';
import { idempotencyDocumentId, type AdminFirestoreLike } from './firebaseOrderRepository.ts';
import {
  AlertIdempotencyConflictError,
  type AlertOutboxRepository,
} from './alertOutboxRepository.ts';

function readMessage(
  snapshot: { exists: boolean; data(): Record<string, unknown> | undefined },
  ownerUid: string,
  messageId: string
): AlertDeliveryMessage | null {
  if (!snapshot.exists) return null;
  const message = snapshot.data() as unknown as AlertDeliveryMessage;
  if (!message || message.ownerUid !== ownerUid || message.id !== messageId) {
    throw new Error('Stored alert delivery ownership mismatch.');
  }
  return message;
}

export class FirebaseAlertOutboxRepository implements AlertOutboxRepository {
  constructor(private readonly firestore: AdminFirestoreLike) {}

  private path(ownerUid: string, messageId: string): string {
    if (!ownerUid || ownerUid.length > 128 || ownerUid.includes('/')) {
      throw new Error('Invalid alert outbox owner UID.');
    }
    return `users/${ownerUid}/alertOutbox/${idempotencyDocumentId(messageId)}`;
  }

  async enqueue(message: AlertDeliveryMessage): Promise<AlertDeliveryMessage> {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    return this.firestore.runTransaction(async (transaction) => {
      const existing = readMessage(await transaction.get(reference), message.ownerUid, message.id);
      if (existing) {
        if (existing.payloadHash !== message.payloadHash) throw new AlertIdempotencyConflictError();
        return structuredClone(existing);
      }
      transaction.create(reference, message);
      return structuredClone(message);
    });
  }

  async find(ownerUid: string, messageId: string): Promise<AlertDeliveryMessage | null> {
    return readMessage(await this.firestore.doc(this.path(ownerUid, messageId)).get(), ownerUid, messageId);
  }

  async listDue(now: Date, limit: number): Promise<Array<{ ownerUid: string; messageId: string }>> {
    if (!this.firestore.collectionGroup) throw new Error('Firestore alert discovery is unavailable.');
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const [pendingSnapshot, expiredSnapshot] = await Promise.all([
      this.firestore.collectionGroup('alertOutbox')
        .where('status', '==', 'PENDING')
        .where('availableAt', '<=', now.toISOString())
        .orderBy('availableAt', 'asc')
        .limit(safeLimit)
        .get(),
      this.firestore.collectionGroup('alertOutbox')
        .where('status', '==', 'PROCESSING')
        .where('leaseUntil', '<=', now.toISOString())
        .orderBy('leaseUntil', 'asc')
        .limit(safeLimit)
        .get(),
    ]);
    const candidates = [...(pendingSnapshot.docs || []), ...(expiredSnapshot.docs || [])];
    const due: Array<{ ownerUid: string; messageId: string; dueAt: string }> = [];
    for (const document of candidates) {
      const message = document.data() as AlertDeliveryMessage;
      if (!message || typeof message.ownerUid !== 'string' || typeof message.id !== 'string') continue;
      if (!['PENDING', 'PROCESSING'].includes(message.status)) continue;
      if (Date.parse(message.availableAt) > now.getTime()) continue;
      if (message.status === 'PROCESSING'
        && (!message.leaseUntil || Date.parse(message.leaseUntil) > now.getTime())) continue;
      due.push({
        ownerUid: message.ownerUid,
        messageId: message.id,
        dueAt: message.status === 'PROCESSING' ? message.leaseUntil || message.availableAt : message.availableAt,
      });
    }
    return due
      .sort((left, right) => left.dueAt.localeCompare(right.dueAt))
      .slice(0, safeLimit)
      .map(({ ownerUid, messageId }) => ({ ownerUid, messageId }));
  }

  async claim(ownerUid: string, messageId: string, now: Date, leaseMs: number) {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 5_000 || leaseMs > 300_000) {
      throw new Error('Invalid alert delivery lease duration.');
    }
    const reference = this.firestore.doc(this.path(ownerUid, messageId));
    return this.firestore.runTransaction(async (transaction) => {
      const message = readMessage(await transaction.get(reference), ownerUid, messageId);
      if (!message || message.status === 'COMPLETED' || message.status === 'DEAD') return null;
      if (Date.parse(message.availableAt) > now.getTime()) return null;
      if (message.status === 'PROCESSING' && message.leaseUntil
        && Date.parse(message.leaseUntil) > now.getTime()) return null;
      const recovered = recoverExhaustedAlert(message, now);
      if (recovered) {
        transaction.set(reference, recovered);
        return null;
      }
      const claimed: AlertDeliveryMessage = {
        ...message,
        status: 'PROCESSING',
        attempts: message.attempts + 1,
        leaseUntil: new Date(now.getTime() + leaseMs).toISOString(),
        updatedAt: now.toISOString(),
      };
      transaction.set(reference, claimed);
      return claimed;
    });
  }

  async recordChannelResult(message: AlertDeliveryMessage, channel: AlertDeliveryChannel, now: Date, result: 'delivered' | 'rejected' = 'delivered') {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    return this.firestore.runTransaction(async (transaction) => {
      const current = readMessage(await transaction.get(reference), message.ownerUid, message.id);
      if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) {
        throw new Error('Alert delivery lease was lost.');
      }
      if (!current.channels.includes(channel)) throw new Error('Alert delivery channel is not part of this message.');
      const updated: AlertDeliveryMessage = {
        ...current,
        ...(result === 'rejected'
          ? { rejectedChannels: [...new Set([...(current.rejectedChannels || []), channel])] }
          : { deliveredChannels: [...new Set([...current.deliveredChannels, channel])] }),
        updatedAt: now.toISOString(),
      };
      transaction.set(reference, updated);
      return updated;
    });
  }

  async complete(message: AlertDeliveryMessage, now: Date): Promise<void> {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    await this.firestore.runTransaction(async (transaction) => {
      const current = readMessage(await transaction.get(reference), message.ownerUid, message.id);
      if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) {
        throw new Error('Alert delivery lease was lost before completion.');
      }
      if (current.channels.some((channel) => !current.deliveredChannels.includes(channel))) {
        throw new Error('Alert delivery cannot complete with pending channels.');
      }
      transaction.set(reference, { ...current, status: 'COMPLETED', leaseUntil: null, updatedAt: now.toISOString() });
    });
  }

  async fail(
    message: AlertDeliveryMessage,
    error: string,
    now: Date,
    retryable = true
  ): Promise<void> {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    await this.firestore.runTransaction(async (transaction) => {
      const current = readMessage(await transaction.get(reference), message.ownerUid, message.id);
      if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) return;
      const dead = !retryable || current.attempts >= MAX_ALERT_ATTEMPTS;
      transaction.set(reference, {
        ...current,
        status: dead ? 'DEAD' : 'PENDING',
        availableAt: dead
          ? current.availableAt
          : new Date(now.getTime() + Math.min(300_000, 2_000 * 2 ** (current.attempts - 1))).toISOString(),
        leaseUntil: null,
        lastError: error.slice(0, 500),
        updatedAt: now.toISOString(),
      });
    });
  }
}
