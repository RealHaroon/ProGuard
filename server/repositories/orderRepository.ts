import type { PaperOrder, PaperOrderEvent } from '../domain/orderLifecycle.ts';
import { applyPaperOrderEvent } from '../domain/orderLifecycle.ts';
import { applyPaperFill, rejectUnsafeExit, type PaperFillRecord, type PaperPosition } from '../domain/paperPosition.ts';

export interface OrderRepository {
  create(order: PaperOrder): Promise<PaperOrder>;
  findById(ownerUid: string, orderId: string): Promise<PaperOrder | null>;
  findByIdempotencyKey(ownerUid: string, idempotencyKey: string): Promise<PaperOrder | null>;
  findPosition(ownerUid: string, accountId: string, symbol: string): Promise<PaperPosition | null>;
  findFill(ownerUid: string, fillId: string): Promise<PaperFillRecord | null>;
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
  private readonly positions = new Map<string, PaperPosition>();
  private readonly fills = new Map<string, PaperFillRecord>();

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

  async findPosition(ownerUid: string, accountId: string, symbol: string): Promise<PaperPosition | null> {
    const position = this.positions.get(this.key(ownerUid, `${accountId}:${symbol}`));
    return position ? structuredClone(position) : null;
  }

  async findFill(ownerUid: string, fillId: string): Promise<PaperFillRecord | null> {
    const fill = this.fills.get(this.key(ownerUid, fillId));
    return fill ? structuredClone(fill) : null;
  }

  async appendEvent(event: PaperOrderEvent, expectedVersion: number): Promise<PaperOrder> {
    const orderKey = this.key(event.ownerUid, event.orderId);
    const order = this.orders.get(orderKey);
    if (!order) throw new Error('Order not found.');
    if (order.appliedEventIds.includes(event.id)) return structuredClone(order);
    if (order.version !== expectedVersion) throw new OrderVersionConflictError();
    const updated = applyPaperOrderEvent(order, event);
    const isFill = event.type === 'PARTIALLY_FILLED' || event.type === 'FILLED';
    if (isFill && (event.filledQuantity ?? order.filledQuantity) > order.filledQuantity) {
      const positionKey = this.key(order.ownerUid, `${order.accountId}:${order.symbol}`);
      const position = this.positions.get(positionKey) ?? null;
      const rejection = rejectUnsafeExit(position, order, event);
      if (rejection) {
        const rejected = applyPaperOrderEvent(order, rejection);
        this.orders.set(orderKey, rejected);
        return structuredClone(rejected);
      }
      const result = applyPaperFill(position, order, event);
      this.positions.set(positionKey, structuredClone(result.position));
      this.fills.set(this.key(order.ownerUid, result.fill.id), structuredClone(result.fill));
    }
    this.orders.set(orderKey, structuredClone(updated));
    return structuredClone(updated);
  }
}
