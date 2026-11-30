import crypto from 'node:crypto';
import { applyPaperOrderEvent, type PaperOrder, type PaperOrderEvent } from '../domain/orderLifecycle.ts';
import { createPaperExecutionMessage } from '../domain/orderOutbox.ts';
import {
  DuplicateOrderError,
  OrderVersionConflictError,
  type OrderRepository,
} from './orderRepository.ts';

interface FirestoreSnapshot {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

interface FirestoreTransaction {
  get(reference: unknown): Promise<FirestoreSnapshot>;
  create(reference: unknown, data: unknown): void;
  set(reference: unknown, data: unknown): void;
}

export interface AdminFirestoreLike {
  doc(path: string): {
    get(): Promise<FirestoreSnapshot>;
  };
  runTransaction<T>(handler: (transaction: FirestoreTransaction) => Promise<T>): Promise<T>;
}

function safeSegment(value: string, label: string): string {
  if (!value || value.length > 128 || value.includes('/')) throw new Error(`Invalid ${label}.`);
  return value;
}

export function idempotencyDocumentId(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function readOrder(snapshot: FirestoreSnapshot, ownerUid: string): PaperOrder | null {
  if (!snapshot.exists) return null;
  const order = snapshot.data() as unknown as PaperOrder;
  if (!order || order.ownerUid !== ownerUid) throw new Error('Stored order ownership mismatch.');
  return structuredClone(order);
}

export class FirebaseOrderRepository implements OrderRepository {
  constructor(private readonly firestore: AdminFirestoreLike) {}

  private orderPath(ownerUid: string, orderId: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/paperOrders/${safeSegment(orderId, 'order ID')}`;
  }

  private idempotencyPath(ownerUid: string, key: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/orderIdempotency/${idempotencyDocumentId(key)}`;
  }

  private eventPath(ownerUid: string, eventId: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/paperOrderEvents/${idempotencyDocumentId(eventId)}`;
  }

  private outboxPath(ownerUid: string, messageId: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/paperOrderOutbox/${idempotencyDocumentId(messageId)}`;
  }

  async create(order: PaperOrder): Promise<PaperOrder> {
    const orderReference = this.firestore.doc(this.orderPath(order.ownerUid, order.id));
    const idempotencyReference = this.firestore.doc(
      this.idempotencyPath(order.ownerUid, order.idempotencyKey)
    );
    const receivedEventReference = this.firestore.doc(
      this.eventPath(order.ownerUid, `received:${order.id}`)
    );

    return this.firestore.runTransaction(async (transaction) => {
      const [orderSnapshot, idempotencySnapshot] = await Promise.all([
        transaction.get(orderReference),
        transaction.get(idempotencyReference),
      ]);
      if (orderSnapshot.exists || idempotencySnapshot.exists) throw new DuplicateOrderError();
      transaction.create(orderReference, order);
      transaction.create(idempotencyReference, {
        ownerUid: order.ownerUid,
        orderId: order.id,
        keyHash: idempotencyDocumentId(order.idempotencyKey),
        createdAt: order.createdAt,
      });
      transaction.create(receivedEventReference, {
        id: `received:${order.id}`,
        orderId: order.id,
        ownerUid: order.ownerUid,
        type: 'RECEIVED',
        occurredAt: order.createdAt,
        sequence: 0,
      });
      return structuredClone(order);
    });
  }

  async findById(ownerUid: string, orderId: string): Promise<PaperOrder | null> {
    const snapshot = await this.firestore.doc(this.orderPath(ownerUid, orderId)).get();
    return readOrder(snapshot, ownerUid);
  }

  async findByIdempotencyKey(ownerUid: string, idempotencyKey: string): Promise<PaperOrder | null> {
    const snapshot = await this.firestore.doc(this.idempotencyPath(ownerUid, idempotencyKey)).get();
    if (!snapshot.exists) return null;
    const orderId = snapshot.data()?.orderId;
    if (typeof orderId !== 'string') throw new Error('Invalid idempotency record.');
    return this.findById(ownerUid, orderId);
  }

  async appendEvent(event: PaperOrderEvent, expectedVersion: number): Promise<PaperOrder> {
    const orderReference = this.firestore.doc(this.orderPath(event.ownerUid, event.orderId));
    const eventReference = this.firestore.doc(this.eventPath(event.ownerUid, event.id));
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(orderReference);
      const order = readOrder(snapshot, event.ownerUid);
      if (!order) throw new Error('Order not found.');
      if (order.appliedEventIds.includes(event.id)) return order;
      if (order.version !== expectedVersion) throw new OrderVersionConflictError();
      const updated = applyPaperOrderEvent(order, event);
      transaction.set(orderReference, updated);
      transaction.create(eventReference, { ...event, sequence: updated.version });
      if (event.type === 'RISK_APPROVED') {
        const message = createPaperExecutionMessage(updated, event.occurredAt);
        transaction.create(
          this.firestore.doc(this.outboxPath(event.ownerUid, message.id)),
          message
        );
      }
      return structuredClone(updated);
    });
  }
}
