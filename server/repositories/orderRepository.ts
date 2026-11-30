import type { PaperOrder, PaperOrderEvent } from '../domain/orderLifecycle.ts';
import { applyPaperOrderEvent } from '../domain/orderLifecycle.ts';

export interface OrderRepository {
  create(order: PaperOrder): Promise<PaperOrder>;
  findById(ownerUid: string, orderId: string): Promise<PaperOrder | null>;
  findByIdempotencyKey(ownerUid: string, idempotencyKey: string): Promise<PaperOrder | null>;
  appendEvent(event: PaperOrderEvent, expectedVersion: number): Promise<PaperOrder>;
}

export class DuplicateOrderError extends Error {
  constructor() {
    super('Duplicate order or idempotency key.');
    this.name = 'DuplicateOrderError';
  }
}

export class OrderVersionConflictError extends Error {
  constructor() {
    super('Order version conflict.');
    this.name = 'OrderVersionConflictError';
  }
}

export class InMemoryOrderRepository implements OrderRepository {
  private readonly orders = new Map<string, PaperOrder>();
  private readonly idempotencyIndex = new Map<string, string>();

  private key(ownerUid: string, value: string): string {
    return `${ownerUid}:${value}`;
  }

  async create(order: PaperOrder): Promise<PaperOrder> {
    const orderKey = this.key(order.ownerUid, order.id);
    const idempotencyKey = this.key(order.ownerUid, order.idempotencyKey);
    if (this.orders.has(orderKey) || this.idempotencyIndex.has(idempotencyKey)) {
      throw new DuplicateOrderError();
    }
    this.orders.set(orderKey, structuredClone(order));
    this.idempotencyIndex.set(idempotencyKey, order.id);
    return structuredClone(order);
  }

  async findById(ownerUid: string, orderId: string): Promise<PaperOrder | null> {
    const order = this.orders.get(this.key(ownerUid, orderId));
    return order ? structuredClone(order) : null;
  }

  async findByIdempotencyKey(ownerUid: string, idempotencyKey: string): Promise<PaperOrder | null> {
    const orderId = this.idempotencyIndex.get(this.key(ownerUid, idempotencyKey));
    return orderId ? this.findById(ownerUid, orderId) : null;
  }

  async appendEvent(event: PaperOrderEvent, expectedVersion: number): Promise<PaperOrder> {
    const orderKey = this.key(event.ownerUid, event.orderId);
    const order = this.orders.get(orderKey);
    if (!order) throw new Error('Order not found.');
    if (order.appliedEventIds.includes(event.id)) return structuredClone(order);
    if (order.version !== expectedVersion) throw new OrderVersionConflictError();
    const updated = applyPaperOrderEvent(order, event);
    this.orders.set(orderKey, structuredClone(updated));
    return structuredClone(updated);
  }
}
