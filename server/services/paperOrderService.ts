import crypto from 'node:crypto';
import type { PaperOrder, PaperOrderEvent, PaperOrderSide, PaperOrderState } from '../domain/orderLifecycle.ts';
import { evaluatePaperOrderRisk, type PaperRiskRequest } from '../domain/paperRiskPolicy.ts';
import {
  DuplicateOrderError,
  OrderVersionConflictError,
  type OrderRepository,
} from '../repositories/orderRepository.ts';

export interface ReceivePaperOrderInput extends PaperRiskRequest {
  ownerUid: string;
  idempotencyKey: string;
  accountId: string;
  reduceOnly?: boolean;
  symbol: string;
  side: PaperOrderSide;
}

export class PaperOrderKeyConflict extends Error {}

export class PaperOrderService {
  constructor(
    private readonly repository: OrderRepository,
    private readonly now: () => Date = () => new Date(),
    private readonly createId: () => string = () => crypto.randomUUID()
  ) {}

  async receive(input: ReceivePaperOrderInput): Promise<PaperOrder> {
    const existing = await this.repository.findByIdempotencyKey(input.ownerUid, input.idempotencyKey);
    if (existing) return this.completeRiskEvaluation(existing, input);

    const timestamp = this.now().toISOString();
    let order: PaperOrder;
    try {
      order = await this.repository.create({
        id: this.createId(),
        ownerUid: input.ownerUid,
        idempotencyKey: input.idempotencyKey,
        accountId: input.accountId,
        symbol: input.symbol,
        side: input.side,
        quantity: input.quantity,
        ...(input.reduceOnly ? { reduceOnly: true } : {}),
        requestedPrice: input.requestedPrice,
        filledQuantity: 0,
        state: 'RECEIVED',
        version: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
        appliedEventIds: [],
      });
    } catch (error) {
      if (!(error instanceof DuplicateOrderError)) throw error;
      const duplicate = await this.repository.findByIdempotencyKey(input.ownerUid, input.idempotencyKey);
      if (!duplicate) throw error;
      return this.completeRiskEvaluation(duplicate, input);
    }

    return this.completeRiskEvaluation(order, input);
  }

  private async completeRiskEvaluation(
    order: PaperOrder,
    input: ReceivePaperOrderInput
  ): Promise<PaperOrder> {
    if (order.accountId !== input.accountId || order.symbol !== input.symbol || order.side !== input.side
      || Boolean(order.reduceOnly) !== Boolean(input.reduceOnly) || order.quantity !== input.quantity || order.requestedPrice !== input.requestedPrice) {
      throw new PaperOrderKeyConflict('Idempotency key already belongs to a different order.');
    }
    if (order.state !== 'RECEIVED') return order;
    const decision = evaluatePaperOrderRisk(input);
    try {
      return await this.transition(
        order,
        decision.approved ? 'RISK_APPROVED' : 'REJECTED',
        decision.approved ? undefined : decision.reason,
        undefined,
        decision.approved ? input.quotePrice : undefined
      );
    } catch (error) {
      if (!(error instanceof OrderVersionConflictError)) throw error;
      const current = await this.repository.findById(order.ownerUid, order.id);
      if (!current) throw error;
      return current;
    }
  }

  async transition(
    order: PaperOrder,
    type: PaperOrderState,
    reason?: string,
    filledQuantity?: number,
    price?: number
  ): Promise<PaperOrder> {
    const event: PaperOrderEvent = {
      id: this.createId(),
      orderId: order.id,
      ownerUid: order.ownerUid,
      type,
      occurredAt: this.now().toISOString(),
    };
    if (reason !== undefined) event.reason = reason;
    if (filledQuantity !== undefined) event.filledQuantity = filledQuantity;
    const eventPrice = price ?? (
      type === 'PARTIALLY_FILLED' || type === 'FILLED' ? order.approvedPrice : undefined
    );
    if (eventPrice !== undefined) event.price = eventPrice;
    return this.repository.appendEvent(event, order.version);
  }
}
