import type { PaperOrder } from '../domain/orderLifecycle.ts';
import type { OrderRepository } from '../repositories/orderRepository.ts';
import type { OrderOutboxRepository } from '../repositories/orderOutboxRepository.ts';
import { PaperOrderService } from './paperOrderService.ts';

export class PaperOrderReconciliationWorker {
  private readonly orderService: PaperOrderService;

  constructor(
    private readonly orders: OrderRepository,
    private readonly outbox: OrderOutboxRepository,
    private readonly now: () => Date = () => new Date()
  ) {
    this.orderService = new PaperOrderService(orders, now);
  }

  async process(ownerUid: string, messageId: string): Promise<PaperOrder | null> {
    const message = await this.outbox.claim(ownerUid, messageId, this.now(), 30_000);
    if (!message) return null;
    try {
      let order = await this.orders.findById(ownerUid, message.orderId);
      if (!order) throw new Error('Outbox order not found.');
      if (order.state === 'RISK_APPROVED') order = await this.orderService.transition(order, 'SENT');
      if (order.state === 'SENT') order = await this.orderService.transition(order, 'ACKNOWLEDGED');
      if (order.state === 'ACKNOWLEDGED' || order.state === 'PARTIALLY_FILLED') {
        order = await this.orderService.transition(order, 'FILLED', undefined, order.quantity);
      }
      if (!['FILLED', 'REJECTED', 'CANCELED'].includes(order.state)) {
        throw new Error(`Order ${order.id} is not reconcilable from state ${order.state}.`);
      }
      await this.outbox.complete(message, this.now());
      return order;
    } catch (error) {
      await this.outbox.fail(
        message,
        error instanceof Error ? error.message : 'Unknown paper-order reconciliation failure.',
        this.now()
      );
      throw error;
    }
  }
}
