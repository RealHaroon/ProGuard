import type { OrderOutboxMessage } from '../domain/orderOutbox.ts';

export interface OrderOutboxRepository {
  enqueue(message: OrderOutboxMessage): Promise<void>;
  claim(ownerUid: string, messageId: string, now: Date, leaseMs: number): Promise<OrderOutboxMessage | null>;
  complete(message: OrderOutboxMessage, now: Date): Promise<void>;
  fail(message: OrderOutboxMessage, error: string, now: Date): Promise<void>;
}

export class InMemoryOrderOutboxRepository implements OrderOutboxRepository {
  private readonly messages = new Map<string, OrderOutboxMessage>();

  private key(ownerUid: string, messageId: string): string {
    return `${ownerUid}:${messageId}`;
  }

  async enqueue(message: OrderOutboxMessage): Promise<void> {
    const key = this.key(message.ownerUid, message.id);
    if (!this.messages.has(key)) this.messages.set(key, structuredClone(message));
  }

  async claim(ownerUid: string, messageId: string, now: Date, leaseMs: number) {
    const key = this.key(ownerUid, messageId);
    const message = this.messages.get(key);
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
    this.messages.set(key, claimed);
    return structuredClone(claimed);
  }

  async complete(message: OrderOutboxMessage, now: Date): Promise<void> {
    this.messages.set(this.key(message.ownerUid, message.id), {
      ...message,
      status: 'COMPLETED',
      leaseUntil: null,
      updatedAt: now.toISOString(),
    });
  }

  async fail(message: OrderOutboxMessage, error: string, now: Date): Promise<void> {
    const dead = message.attempts >= 5;
    this.messages.set(this.key(message.ownerUid, message.id), {
      ...message,
      status: dead ? 'DEAD' : 'PENDING',
      availableAt: dead
        ? message.availableAt
        : new Date(now.getTime() + Math.min(60_000, 1_000 * 2 ** message.attempts)).toISOString(),
      leaseUntil: null,
      lastError: error.slice(0, 500),
      updatedAt: now.toISOString(),
    });
  }

  async find(ownerUid: string, messageId: string): Promise<OrderOutboxMessage | null> {
    const message = this.messages.get(this.key(ownerUid, messageId));
    return message ? structuredClone(message) : null;
  }
}
