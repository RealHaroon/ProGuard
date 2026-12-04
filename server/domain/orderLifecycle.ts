export type PaperOrderState =
  | 'RECEIVED'
  | 'RISK_APPROVED'
  | 'SENT'
  | 'ACKNOWLEDGED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'REJECTED'
  | 'CANCELED';

export type PaperOrderSide = 'buy' | 'sell';

export interface PaperOrder {
  id: string;
  ownerUid: string;
  idempotencyKey: string;
  accountId: string;
  symbol: string;
  side: PaperOrderSide;
  quantity: number;
  requestedPrice: number;
  reduceOnly?: boolean;
  approvedPrice?: number;
  filledQuantity: number;
  averageFillPrice?: number;
  state: PaperOrderState;
  rejectionReason?: string;
  cancellationReason?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  appliedEventIds: string[];
}

export interface PaperOrderEvent {
  id: string;
  orderId: string;
  ownerUid: string;
  type: PaperOrderState;
  occurredAt: string;
  filledQuantity?: number;
  price?: number;
  reason?: string;
}

const ALLOWED_TRANSITIONS: Record<PaperOrderState, readonly PaperOrderState[]> = {
  RECEIVED: ['RISK_APPROVED', 'REJECTED', 'CANCELED'],
  RISK_APPROVED: ['SENT', 'REJECTED', 'CANCELED'],
  SENT: ['ACKNOWLEDGED', 'PARTIALLY_FILLED', 'FILLED', 'REJECTED', 'CANCELED'],
  ACKNOWLEDGED: ['PARTIALLY_FILLED', 'FILLED', 'REJECTED', 'CANCELED'],
  PARTIALLY_FILLED: ['PARTIALLY_FILLED', 'FILLED', 'CANCELED'],
  FILLED: [],
  REJECTED: [],
  CANCELED: [],
};

export function canTransitionOrder(from: PaperOrderState, to: PaperOrderState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function applyPaperOrderEvent(order: PaperOrder, event: PaperOrderEvent): PaperOrder {
  if (event.ownerUid !== order.ownerUid || event.orderId !== order.id) {
    throw new Error('Order event ownership mismatch.');
  }
  if (order.appliedEventIds.includes(event.id)) return order;
  if (!canTransitionOrder(order.state, event.type)) {
    throw new Error(`Invalid order transition: ${order.state} -> ${event.type}.`);
  }

  const nextFilled = event.filledQuantity ?? order.filledQuantity;
  if (!Number.isSafeInteger(nextFilled) || nextFilled < order.filledQuantity || nextFilled > order.quantity) {
    throw new Error('Filled quantity is outside the valid cumulative range.');
  }
  if (event.type === 'PARTIALLY_FILLED' && (nextFilled <= 0 || nextFilled >= order.quantity)) {
    throw new Error('Partial fills must be greater than zero and less than the order quantity.');
  }
  if (event.type === 'FILLED' && nextFilled !== order.quantity) {
    throw new Error('A filled order must report the full cumulative quantity.');
  }
  const isFill = event.type === 'PARTIALLY_FILLED' || event.type === 'FILLED';
  const fillPrice = event.price ?? order.approvedPrice;
  if (event.type === 'RISK_APPROVED' && (
    typeof event.price !== 'number' || !Number.isFinite(event.price) || event.price <= 0
  )) {
    throw new Error('Risk approval requires a valid server price.');
  }
  if (isFill && (
    typeof fillPrice !== 'number' || !Number.isFinite(fillPrice) || fillPrice <= 0
  )) {
    throw new Error('Fill events require a valid execution price.');
  }
  const fillDelta = nextFilled - order.filledQuantity;
  const averageFillPrice = isFill && fillDelta > 0
    ? ((order.averageFillPrice ?? 0) * order.filledQuantity + Number(fillPrice) * fillDelta) / nextFilled
    : order.averageFillPrice;

  const updated: PaperOrder = {
    ...order,
    state: event.type,
    filledQuantity: nextFilled,
    version: order.version + 1,
    updatedAt: event.occurredAt,
    appliedEventIds: [...order.appliedEventIds, event.id],
  };
  if (event.type === 'RISK_APPROVED') updated.approvedPrice = event.price;
  if (averageFillPrice !== undefined) updated.averageFillPrice = averageFillPrice;
  if (event.type === 'CANCELED' && event.reason) updated.cancellationReason = event.reason;
  if (event.type === 'REJECTED') updated.rejectionReason = event.reason || 'Order rejected.';
  return updated;
}
