import type { AlertDeliveryChannel, AlertDeliveryMessage } from '../domain/alertOutbox.ts';
import type { AlertOutboxRepository } from '../repositories/alertOutboxRepository.ts';

export class NonRetryableAlertDeliveryError extends Error {}

export interface AlertChannelSender {
  send(message: AlertDeliveryMessage, channel: AlertDeliveryChannel): Promise<void>;
}

export class AlertDeliveryWorker {
  constructor(
    private readonly outbox: AlertOutboxRepository,
    private readonly sender: AlertChannelSender,
    private readonly now: () => Date = () => new Date()
  ) {}

  async process(ownerUid: string, messageId: string): Promise<AlertDeliveryMessage | null> {
    let message = await this.outbox.claim(ownerUid, messageId, this.now(), 30_000);
    if (!message) return null;
    try {
      for (const channel of message.channels) {
        if (message.deliveredChannels.includes(channel)) continue;
        await this.sender.send(message, channel);
        message = await this.outbox.recordDelivered(message, channel, this.now());
      }
      await this.outbox.complete(message, this.now());
      return { ...message, status: 'COMPLETED', leaseUntil: null, updatedAt: this.now().toISOString() };
    } catch (error) {
      await this.outbox.fail(
        message,
        error instanceof Error ? error.message : 'Unknown alert delivery failure.',
        this.now(),
        !(error instanceof NonRetryableAlertDeliveryError)
      );
      throw error;
    }
  }
}
