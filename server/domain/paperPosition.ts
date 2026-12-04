import type { PaperOrder, PaperOrderEvent } from './orderLifecycle.ts';

export interface PaperPosition {
  ownerUid: string;
  accountId: string;
  symbol: string;
  quantity: number;
  averagePrice: number;
  realizedPnlPoints: number;
  version: number;
  appliedFillIds: string[];
  updatedAt: string;
}

export interface PaperFillRecord {
  id: string;
  ownerUid: string;
  orderId: string;
  accountId: string;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  price: number;
  positionBefore: number;
  positionAfter: number;
  averagePriceAfter: number;
  realizedPnlPoints: number;
  occurredAt: string;
}

export function declinePaperFill(order: PaperOrder, event: PaperOrderEvent, reason: string): PaperOrderEvent {
  return {
    id: event.id, orderId: order.id, ownerUid: order.ownerUid, occurredAt: event.occurredAt,
    type: order.filledQuantity > 0 ? 'CANCELED' : 'REJECTED', reason,
  };
}

export function rejectUnsafeExit(
  position: PaperPosition | null, order: PaperOrder, event: PaperOrderEvent
): PaperOrderEvent | null {
  if (!order.reduceOnly) return null;
  const held = position?.quantity ?? 0;
  const delta = (event.filledQuantity ?? order.filledQuantity) - order.filledQuantity;
  if (Math.abs(held) >= delta && (order.side === 'buy' ? held < 0 : held > 0)) return null;
  return declinePaperFill(order, event, 'Exit would open or reverse the stored position.');
}

export function applyPaperFill(
  current: PaperPosition | null,
  order: PaperOrder,
  event: PaperOrderEvent
): { position: PaperPosition; fill: PaperFillRecord } {
  const cumulativeQuantity = event.filledQuantity ?? order.filledQuantity;
  const fillQuantity = cumulativeQuantity - order.filledQuantity;
  const price = event.price ?? order.approvedPrice;
  if (!Number.isSafeInteger(fillQuantity) || fillQuantity <= 0) {
    throw new Error('Position updates require a positive incremental fill quantity.');
  }
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    throw new Error('Position updates require a valid fill price.');
  }
  if (current && (
    current.ownerUid !== order.ownerUid
    || current.accountId !== order.accountId
    || current.symbol !== order.symbol
  )) {
    throw new Error('Stored position ownership mismatch.');
  }

  const previousQuantity = current?.quantity ?? 0;
  const previousAverage = current?.averagePrice ?? 0;
  const signedFill = order.side === 'buy' ? fillQuantity : -fillQuantity;
  const nextQuantity = previousQuantity + signedFill;
  const sameDirection = previousQuantity === 0 || Math.sign(previousQuantity) === Math.sign(signedFill);
  const closingQuantity = sameDirection ? 0 : Math.min(Math.abs(previousQuantity), fillQuantity);
  const realizedDelta = closingQuantity * (Number(price) - previousAverage) * Math.sign(previousQuantity);

  let averagePrice: number;
  if (nextQuantity === 0) averagePrice = 0;
  else if (sameDirection) {
    averagePrice = (
      Math.abs(previousQuantity) * previousAverage + fillQuantity * Number(price)
    ) / Math.abs(nextQuantity);
  } else if (Math.sign(nextQuantity) === Math.sign(previousQuantity)) averagePrice = previousAverage;
  else averagePrice = Number(price);

  const position: PaperPosition = {
    ownerUid: order.ownerUid,
    accountId: order.accountId,
    symbol: order.symbol,
    quantity: nextQuantity,
    averagePrice,
    realizedPnlPoints: (current?.realizedPnlPoints ?? 0) + realizedDelta,
    version: (current?.version ?? 0) + 1,
    appliedFillIds: [...(current?.appliedFillIds ?? []), event.id],
    updatedAt: event.occurredAt,
  };
  return {
    position,
    fill: {
      id: event.id,
      ownerUid: order.ownerUid,
      orderId: order.id,
      accountId: order.accountId,
      symbol: order.symbol,
      side: order.side,
      quantity: fillQuantity,
      price: Number(price),
      positionBefore: previousQuantity,
      positionAfter: nextQuantity,
      averagePriceAfter: averagePrice,
      realizedPnlPoints: realizedDelta,
      occurredAt: event.occurredAt,
    },
  };
}
