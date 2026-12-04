import type { PaperFillRecord } from './paperPosition.ts';

export function paperAccountLocked(status: unknown): boolean {
  return status !== 'protected' && status !== 'warning';
}

export function paperFillRejection(account: Record<string, unknown>, fill: PaperFillRecord): string | null {
  if (account.archivedAt) return 'Account was archived before execution.';
  if (paperAccountLocked(account.status)) return 'Account is locked at execution.';
  if (typeof account.symbol !== 'string' || account.symbol.toUpperCase() !== fill.symbol) {
    return 'Account instrument changed before execution.';
  }
  if ((account.position ?? 0) !== fill.positionBefore) return 'Account and paper position disagree.';
  const limit = account.maxContracts;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return 'Invalid account contract limit at execution.';
  }
  const reducing = Math.sign(fill.positionAfter) === Math.sign(fill.positionBefore)
    && Math.abs(fill.positionAfter) < Math.abs(fill.positionBefore);
  if (Math.abs(fill.positionAfter) > limit && !reducing) {
    return `Fill would exceed the current position limit of ${limit} contracts.`;
  }
  return null;
}

export interface PaperRiskRequest {
  quantity: number;
  requestedPrice: number;
  quotePrice: number;
  quoteTimestampMs: number;
  nowMs: number;
  maxQuantity: number;
  maxQuoteAgeMs: number;
  maxPriceDeviationBps: number;
  killSwitchLocked: boolean;
  sessionOpen: boolean;
}

export type PaperRiskDecision =
  | { approved: true }
  | { approved: false; reason: string };

export function evaluatePaperOrderRisk(request: PaperRiskRequest): PaperRiskDecision {
  if (request.killSwitchLocked) return { approved: false, reason: 'Kill switch is locked.' };
  if (!request.sessionOpen) return { approved: false, reason: 'Trading session is closed.' };
  if (!Number.isSafeInteger(request.maxQuantity) || request.maxQuantity < 1
    || !Number.isFinite(request.maxQuoteAgeMs) || request.maxQuoteAgeMs < 0
    || !Number.isFinite(request.maxPriceDeviationBps) || request.maxPriceDeviationBps < 0) {
    return { approved: false, reason: 'Invalid paper risk limits.' };
  }
  if (!Number.isSafeInteger(request.quantity) || request.quantity < 1 || request.quantity > request.maxQuantity) {
    return { approved: false, reason: `Quantity exceeds the configured limit of ${request.maxQuantity}.` };
  }
  if (
    !Number.isFinite(request.quotePrice)
    || request.quotePrice <= 0
    || !Number.isFinite(request.requestedPrice)
    || request.requestedPrice <= 0
  ) {
    return { approved: false, reason: 'A valid positive quote and requested price are required.' };
  }
  const quoteAgeMs = request.nowMs - request.quoteTimestampMs;
  if (!Number.isFinite(quoteAgeMs)) return { approved: false, reason: 'Invalid quote timestamp or clock.' };
  if (quoteAgeMs < 0 || quoteAgeMs > request.maxQuoteAgeMs) {
    return { approved: false, reason: `Quote is stale (${Math.max(0, quoteAgeMs)}ms old).` };
  }
  const deviationBps = Math.abs(request.requestedPrice - request.quotePrice) / request.quotePrice * 10_000;
  if (deviationBps > request.maxPriceDeviationBps) {
    return { approved: false, reason: `Requested price exceeds the ${request.maxPriceDeviationBps} bps collar.` };
  }
  return { approved: true };
}
