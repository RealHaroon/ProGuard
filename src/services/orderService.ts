import {
  brokerExecutionRouter,
  type BrokerExecutionDispatchResult,
  type BrokerFlattenResult,
  type BrokerOrderExecutionRequest,
} from './brokerAdapters.ts';
import type { OrderService } from './contracts.ts';

class DemoOrderService implements OrderService<
  BrokerOrderExecutionRequest,
  BrokerExecutionDispatchResult,
  BrokerFlattenResult
> {
  execute(request: BrokerOrderExecutionRequest) {
    return brokerExecutionRouter.executeCopierOrder(request);
  }

  flatten() {
    return brokerExecutionRouter.flattenAll();
  }
}

export const orderService = new DemoOrderService();
