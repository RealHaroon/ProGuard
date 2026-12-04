import type { AlertDeliveryChannel, AlertDeliveryMessage } from '../domain/alertOutbox.ts';
import type { AlertOutboxRepository } from '../repositories/alertOutboxRepository.ts';

export class NonRetryableAlertDeliveryError extends Error {}
export class RejectedAlertChannelError extends NonRetryableAlertDeliveryError {}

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
      let transientFailure: Error | undefined;
      for (const channel of message.channels) {
        if (message.deliveredChannels.includes(channel) || message.rejectedChannels?.includes(channel)) continue;
        try {
          await this.sender.send(message, channel);
        } catch (error) {
          if (error instanceof RejectedAlertChannelError) {
            message = await this.outbox.recordChannelResult(message, channel, this.now(), 'rejected');
          } else if (error instanceof NonRetryableAlertDeliveryError) {
            throw error;
          } else {
            transientFailure = error instanceof Error ? error : new Error('Provider unavailable.');
          }
          continue;
        }
        message = await this.outbox.recordChannelResult(message, channel, this.now());
      }
      if (transientFailure) throw transientFailure;
      if (message.rejectedChannels?.length) {
        throw new NonRetryableAlertDeliveryError('Rejected channels: ' + message.rejectedChannels.join(', '));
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
