import { paperFillRejection } from '../domain/paperRiskPolicy.ts';
import crypto from 'node:crypto';
import { applyPaperOrderEvent, type PaperOrder, type PaperOrderEvent } from '../domain/orderLifecycle.ts';
import { createPaperExecutionMessage } from '../domain/orderOutbox.ts';
import { applyPaperFill, declinePaperFill, rejectUnsafeExit, type PaperFillRecord, type PaperPosition } from '../domain/paperPosition.ts';
import {
  projectAccountFinancials,
  type AccountFinancialSource,
} from '../domain/accountFinancialProjection.ts';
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
  set(reference: unknown, data: unknown, options?: unknown): void;
}

export interface AdminFirestoreLike {
  doc(path: string): {
    get(): Promise<FirestoreSnapshot>;
  };
  runTransaction<T>(handler: (transaction: FirestoreTransaction) => Promise<T>): Promise<T>;
  collection?(path: string): {
    orderBy(field: string, direction: 'desc'): {
      limit(count: number): { get(): Promise<{ docs: FirestoreSnapshot[] }> };
    };
  };
  collectionGroup?(collectionId: string): any;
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

function readPosition(snapshot: FirestoreSnapshot, ownerUid: string): PaperPosition | null {
  if (!snapshot.exists) return null;
  const position = snapshot.data() as unknown as PaperPosition;
  if (!position || position.ownerUid !== ownerUid) throw new Error('Stored position ownership mismatch.');
  return structuredClone(position);
}

export function paperPositionDocumentId(accountId: string, symbol: string): string {
  return idempotencyDocumentId(`${accountId}:${symbol}`);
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

  private positionPath(ownerUid: string, accountId: string, symbol: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/paperPositions/${paperPositionDocumentId(accountId, symbol)}`;
  }

  private fillPath(ownerUid: string, fillId: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/paperFills/${idempotencyDocumentId(fillId)}`;
  }

  private accountPath(ownerUid: string, accountId: string): string {
    return `users/${safeSegment(ownerUid, 'owner UID')}/accounts/${safeSegment(accountId, 'account ID')}`;
  }

  async recentOrders(ownerUid: string): Promise<PaperOrder[]> {
    if (!this.firestore.collection) throw new Error('Paper order history is unavailable.');
    const snapshot = await this.firestore.collection(`users/${safeSegment(ownerUid, 'owner UID')}/paperOrders`)
      .orderBy('createdAt', 'desc').limit(25).get();
    return snapshot.docs.map((doc) => {
      const order = readOrder(doc, ownerUid);
      if (!order) throw new Error('Missing stored order.');
      return order;
    });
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

  async findPosition(ownerUid: string, accountId: string, symbol: string): Promise<PaperPosition | null> {
    const snapshot = await this.firestore.doc(this.positionPath(ownerUid, accountId, symbol)).get();
    const position = readPosition(snapshot, ownerUid);
    if (position && (position.accountId !== accountId || position.symbol !== symbol)) {
      throw new Error('Stored position identity mismatch.');
    }
    return position;
  }

  async findFill(ownerUid: string, fillId: string): Promise<PaperFillRecord | null> {
    const snapshot = await this.firestore.doc(this.fillPath(ownerUid, fillId)).get();
    if (!snapshot.exists) return null;
    const fill = snapshot.data() as unknown as PaperFillRecord;
    if (!fill || fill.ownerUid !== ownerUid || fill.id !== fillId) {
      throw new Error('Stored fill ownership mismatch.');
    }
    return structuredClone(fill);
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
      const isFill = event.type === 'PARTIALLY_FILLED' || event.type === 'FILLED';
      const hasNewFill = isFill
        && (event.filledQuantity ?? order.filledQuantity) > order.filledQuantity;
      let fillResult: ReturnType<typeof applyPaperFill> | null = null;
      let positionReference: ReturnType<AdminFirestoreLike['doc']> | null = null;
      let accountReference: ReturnType<AdminFirestoreLike['doc']> | null = null;
      let accountProjection: ReturnType<typeof projectAccountFinancials> | null = null;
      if (hasNewFill) {
        positionReference = this.firestore.doc(
          this.positionPath(event.ownerUid, order.accountId, order.symbol)
        );
        accountReference = this.firestore.doc(this.accountPath(event.ownerUid, order.accountId));
        const [positionSnapshot, accountSnapshot] = await Promise.all([
          transaction.get(positionReference),
          transaction.get(accountReference),
        ]);
        const position = readPosition(positionSnapshot, event.ownerUid);
        const account = accountSnapshot.exists ? accountSnapshot.data() : null;
        if (account && account.ownerId !== event.ownerUid) throw new Error('Trading account ownership mismatch.');
        fillResult = applyPaperFill(position, order, event);
        const reason = rejectUnsafeExit(position, order, event)?.reason
          ?? (account ? paperFillRejection(account, fillResult.fill) : 'Trading account no longer exists.');
        if (reason || !account) {
          const rejection = declinePaperFill(order, event, reason || 'Trading account no longer exists.');
          const rejected = applyPaperOrderEvent(order, rejection);
          transaction.set(orderReference, rejected);
          transaction.create(eventReference, { ...rejection, sequence: rejected.version });
          return rejected;
        }
        accountProjection = projectAccountFinancials(
          account as unknown as AccountFinancialSource & {
            financialVersion?: unknown;
            lastPaperFillId?: unknown;
          },
          fillResult.fill
        );
      }
      transaction.set(orderReference, updated);
      transaction.create(eventReference, { ...event, sequence: updated.version });
      if (fillResult && positionReference) {
        transaction.set(positionReference, fillResult.position);
        transaction.create(
          this.firestore.doc(this.fillPath(event.ownerUid, fillResult.fill.id)),
          fillResult.fill
        );
        if (accountReference && accountProjection) {
          transaction.set(accountReference, accountProjection, { merge: true });
        }
      }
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
