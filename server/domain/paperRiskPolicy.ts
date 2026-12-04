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
