import { MAX_ALERT_ATTEMPTS, recoverExhaustedAlert, type AlertDeliveryChannel, type AlertDeliveryMessage } from '../domain/alertOutbox.ts';

export class AlertIdempotencyConflictError extends Error {}

export interface AlertOutboxRepository {
  enqueue(message: AlertDeliveryMessage): Promise<AlertDeliveryMessage>;
  find(ownerUid: string, messageId: string): Promise<AlertDeliveryMessage | null>;
  claim(ownerUid: string, messageId: string, now: Date, leaseMs: number): Promise<AlertDeliveryMessage | null>;
  recordChannelResult(
    message: AlertDeliveryMessage,
    channel: AlertDeliveryChannel,
    now: Date,
    result?: 'delivered' | 'rejected'
  ): Promise<AlertDeliveryMessage>;
  complete(message: AlertDeliveryMessage, now: Date): Promise<void>;
  fail(message: AlertDeliveryMessage, error: string, now: Date, retryable?: boolean): Promise<void>;
}

export class InMemoryAlertOutboxRepository implements AlertOutboxRepository {
  private readonly messages = new Map<string, AlertDeliveryMessage>();

  private key(ownerUid: string, messageId: string): string {
    return `${ownerUid}:${messageId}`;
  }

  async enqueue(message: AlertDeliveryMessage): Promise<AlertDeliveryMessage> {
    const key = this.key(message.ownerUid, message.id);
    const existing = this.messages.get(key);
    if (existing) {
      if (existing.payloadHash !== message.payloadHash) throw new AlertIdempotencyConflictError();
      return structuredClone(existing);
    }
    this.messages.set(key, structuredClone(message));
    return structuredClone(message);
  }

  async find(ownerUid: string, messageId: string): Promise<AlertDeliveryMessage | null> {
    const message = this.messages.get(this.key(ownerUid, messageId));
    return message ? structuredClone(message) : null;
  }

  async claim(ownerUid: string, messageId: string, now: Date, leaseMs: number) {
    const key = this.key(ownerUid, messageId);
    const message = this.messages.get(key);
    if (!message || message.status === 'COMPLETED' || message.status === 'DEAD') return null;
    if (Date.parse(message.availableAt) > now.getTime()) return null;
    if (message.status === 'PROCESSING' && message.leaseUntil
      && Date.parse(message.leaseUntil) > now.getTime()) return null;
    const recovered = recoverExhaustedAlert(message, now);
    if (recovered) {
      this.messages.set(key, recovered);
      return null;
    }
    const claimed: AlertDeliveryMessage = {
      ...message,
      status: 'PROCESSING',
      attempts: message.attempts + 1,
      leaseUntil: new Date(now.getTime() + leaseMs).toISOString(),
      updatedAt: now.toISOString(),
    };
    this.messages.set(key, claimed);
    return structuredClone(claimed);
  }

  async recordChannelResult(message: AlertDeliveryMessage, channel: AlertDeliveryChannel, now: Date, result: 'delivered' | 'rejected' = 'delivered') {
    const key = this.key(message.ownerUid, message.id);
    const current = this.messages.get(key);
    if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) {
      throw new Error('Alert delivery lease was lost.');
    }
    if (!current.channels.includes(channel)) throw new Error('Alert delivery channel is not part of this message.');
    const updated = {
      ...current,
      ...(result === 'rejected'
          ? { rejectedChannels: [...new Set([...(current.rejectedChannels || []), channel])] }
          : { deliveredChannels: [...new Set([...current.deliveredChannels, channel])] }),
      updatedAt: now.toISOString(),
    };
    this.messages.set(key, updated);
    return structuredClone(updated);
  }

  async complete(message: AlertDeliveryMessage, now: Date): Promise<void> {
    const key = this.key(message.ownerUid, message.id);
    const current = this.messages.get(key);
    if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) {
      throw new Error('Alert delivery lease was lost before completion.');
    }
    if (current.channels.some((channel) => !current.deliveredChannels.includes(channel))) {
      throw new Error('Alert delivery cannot complete with pending channels.');
    }
    this.messages.set(key, { ...current, status: 'COMPLETED', leaseUntil: null, updatedAt: now.toISOString() });
  }

  async fail(
    message: AlertDeliveryMessage,
    error: string,
    now: Date,
    retryable = true
  ): Promise<void> {
    const key = this.key(message.ownerUid, message.id);
    const current = this.messages.get(key);
    if (!current || current.status !== 'PROCESSING' || current.attempts !== message.attempts) return;
    const dead = !retryable || current.attempts >= MAX_ALERT_ATTEMPTS;
    this.messages.set(key, {
      ...current,
      status: dead ? 'DEAD' : 'PENDING',
      availableAt: dead
        ? current.availableAt
        : new Date(now.getTime() + Math.min(300_000, 2_000 * 2 ** (current.attempts - 1))).toISOString(),
      leaseUntil: null,
      lastError: error.slice(0, 500),
      updatedAt: now.toISOString(),
    });
  }
}
