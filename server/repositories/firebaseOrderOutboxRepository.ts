import type { OrderOutboxMessage } from '../domain/orderOutbox.ts';
import { idempotencyDocumentId, type AdminFirestoreLike } from './firebaseOrderRepository.ts';
import type { OrderOutboxRepository } from './orderOutboxRepository.ts';

function readMessage(
  snapshot: { exists: boolean; data(): Record<string, unknown> | undefined },
  ownerUid: string,
  messageId: string
) {
  if (!snapshot.exists) return null;
  const message = snapshot.data() as unknown as OrderOutboxMessage;
  if (!message || message.ownerUid !== ownerUid || message.id !== messageId) {
    throw new Error('Stored outbox message ownership mismatch.');
  }
  return message;
}

export class FirebaseOrderOutboxRepository implements OrderOutboxRepository {
  constructor(private readonly firestore: AdminFirestoreLike) {}

  private path(ownerUid: string, messageId: string): string {
    if (!ownerUid || ownerUid.includes('/')) throw new Error('Invalid outbox owner UID.');
    return `users/${ownerUid}/paperOrderOutbox/${idempotencyDocumentId(messageId)}`;
  }

  async enqueue(message: OrderOutboxMessage): Promise<void> {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) transaction.create(reference, message);
    });
  }

  async claim(ownerUid: string, messageId: string, now: Date, leaseMs: number) {
    const reference = this.firestore.doc(this.path(ownerUid, messageId));
    return this.firestore.runTransaction(async (transaction) => {
      const message = readMessage(await transaction.get(reference), ownerUid, messageId);
      if (!message || message.status === 'COMPLETED' || message.status === 'DEAD') return null;
      if (new Date(message.availableAt).getTime() > now.getTime()) return null;
      if (message.status === 'PROCESSING' && message.leaseUntil
        && new Date(message.leaseUntil).getTime() > now.getTime()) return null;
      const claimed: OrderOutboxMessage = {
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

  async complete(message: OrderOutboxMessage, now: Date): Promise<void> {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    await this.firestore.runTransaction(async (transaction) => {
      const current = readMessage(await transaction.get(reference), message.ownerUid, message.id);
      if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) {
        throw new Error('Outbox lease was lost before completion.');
      }
      transaction.set(reference, {
        ...current,
        status: 'COMPLETED',
        leaseUntil: null,
        updatedAt: now.toISOString(),
      });
    });
  }

  async fail(message: OrderOutboxMessage, error: string, now: Date): Promise<void> {
    const reference = this.firestore.doc(this.path(message.ownerUid, message.id));
    await this.firestore.runTransaction(async (transaction) => {
      const current = readMessage(await transaction.get(reference), message.ownerUid, message.id);
      if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) return;
      const dead = current.attempts >= 5;
      transaction.set(reference, {
        ...current,
        status: dead ? 'DEAD' : 'PENDING',
        availableAt: dead
          ? current.availableAt
          : new Date(now.getTime() + Math.min(60_000, 1_000 * 2 ** current.attempts)).toISOString(),
        leaseUntil: null,
        lastError: error.slice(0, 500),
        updatedAt: now.toISOString(),
      });
    });
  }
}
