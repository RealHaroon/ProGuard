export interface DuePaperExecution {
  ownerUid: string;
  messageId: string;
}

export interface DuePaperExecutionSource {
  listDue(now: Date, limit: number): Promise<DuePaperExecution[]>;
}

export interface PaperExecutionProcessor {
  process(ownerUid: string, messageId: string): Promise<unknown>;
}

export interface ReconciliationJobResult {
  discovered: number;
  processed: number;
  skipped: number;
  failed: number;
}

export class PaperOrderReconciliationJob {
  constructor(
    private readonly source: DuePaperExecutionSource,
    private readonly processor: PaperExecutionProcessor,
    private readonly now: () => Date = () => new Date()
  ) {}

  async run(limit = 50): Promise<ReconciliationJobResult> {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const due = await this.source.listDue(this.now(), safeLimit);
    const result: ReconciliationJobResult = {
      discovered: due.length,
      processed: 0,
      skipped: 0,
      failed: 0,
    };
    for (const item of due) {
      try {
        const order = await this.processor.process(item.ownerUid, item.messageId);
        if (order) result.processed += 1;
        else result.skipped += 1;
      } catch {
        result.failed += 1;
      }
    }
    return result;
  }
}
