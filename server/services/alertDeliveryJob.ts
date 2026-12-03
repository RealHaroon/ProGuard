export interface DueAlertDelivery {
  ownerUid: string;
  messageId: string;
}

export interface DueAlertDeliverySource {
  listDue(now: Date, limit: number): Promise<DueAlertDelivery[]>;
}

export interface AlertDeliveryProcessor {
  process(ownerUid: string, messageId: string): Promise<unknown>;
}

export interface AlertDeliveryJobResult {
  discovered: number;
  processed: number;
  skipped: number;
  failed: number;
}

export class AlertDeliveryJob {
  constructor(
    private readonly source: DueAlertDeliverySource,
    private readonly processor: AlertDeliveryProcessor,
    private readonly now: () => Date = () => new Date()
  ) {}

  async run(limit = 50): Promise<AlertDeliveryJobResult> {
    const safeLimit = Math.max(1, Math.min(10, Math.trunc(limit)));
    const due = await this.source.listDue(this.now(), safeLimit);
    const result: AlertDeliveryJobResult = {
      discovered: due.length,
      processed: 0,
      skipped: 0,
      failed: 0,
    };
    await Promise.all(due.map(async (item) => {
      try {
        const delivery = await this.processor.process(item.ownerUid, item.messageId);
        if (delivery) result.processed += 1;
        else result.skipped += 1;
      } catch {
        result.failed += 1;
      }
    }));
    return result;
  }
}
