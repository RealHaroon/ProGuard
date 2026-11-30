import type { PaperOrder } from './orderLifecycle.ts';

export type OrderOutboxStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'DEAD';

export interface OrderOutboxMessage {
  id: string;
  ownerUid: string;
  orderId: string;
  type: 'EXECUTE_PAPER_ORDER';
  status: OrderOutboxStatus;
  attempts: number;
  availableAt: string;
  leaseUntil: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createPaperExecutionMessage(order: PaperOrder, timestamp: string): OrderOutboxMessage {
  return {
    id: `execute:${order.id}`,
    ownerUid: order.ownerUid,
    orderId: order.id,
    type: 'EXECUTE_PAPER_ORDER',
    status: 'PENDING',
    attempts: 0,
    availableAt: timestamp,
    leaseUntil: null,
    lastError: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
