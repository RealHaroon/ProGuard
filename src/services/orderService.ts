import { DEMO_MODE } from '../config/runtime';
import { apiFetch } from './apiClient';
import {
  brokerExecutionRouter,
  type BrokerExecutionDispatchResult,
  type BrokerOrderExecutionRequest,
} from './brokerAdapters.ts';

async function execute(request: BrokerOrderExecutionRequest, requestedPrice: number): Promise<BrokerExecutionDispatchResult> {
  const legs = request.legs ?? [];
  if (DEMO_MODE || request.copierMode !== 'cloud' || !legs.some((leg) => leg.broker === 'Simulated')) {
    return brokerExecutionRouter.executeCopierOrder(request);
  }

  const started = performance.now();
  const paperLegs = legs.filter((leg) => leg.broker === 'Simulated');
  const brokerLegs = legs.filter((leg) => leg.broker !== 'Simulated');
  const brokerResult = brokerLegs.length
    ? brokerExecutionRouter.executeCopierOrder({ ...request, legs: brokerLegs })
    : null;
  const results = await Promise.all(paperLegs.map(async (leg) => {
    try {
      const identity = JSON.stringify([request.order.id, leg.accountId]);
      const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
      const key = Array.from(new Uint8Array(keyBytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const response = await apiFetch('/api/v2/paper-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({
          accountId: leg.accountId, symbol: request.order.symbol, side: request.order.side,
          quantity: leg.qty, requestedPrice, reduceOnly: request.order.isExit,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json();
      if (response.ok && body.order?.state === 'FILLED') {
        return { accountId: leg.accountId, orderId: String(body.order.id) };
      }
      if (response.status >= 500 || (response.ok && body.order?.state !== 'CANCELED')) {
        return { accountId: leg.accountId, pending: true };
      }
      return { accountId: leg.accountId, error: body.order?.rejectionReason || body.order?.cancellationReason || body.error
        || `Paper order ${body.order?.id} is ${body.order?.state}. Check recent paper orders.` };
    } catch {
      return { accountId: leg.accountId, pending: true };
    }
  }));
  const legacy = await brokerResult;
  const totalLatencyUs = Math.round((performance.now() - started) * 1000);
  const dispatches = legacy?.dispatches.slice() ?? [];
  const failures = legacy?.failures?.slice() ?? [];
  if (legacy && !legacy.ok && !failures.length) {
    for (const leg of brokerLegs) failures.push({ accountId: leg.accountId, error: legacy.error || 'Broker dispatch failed.' });
  }
  const pending: string[] = [];
  for (const result of results) {
    if (result.orderId) {
      dispatches.push({
        accountId: result.accountId, mode: 'Simulated', transport: 'paper_order_api',
        preview: result.orderId, latencyUs: totalLatencyUs, executionSource: 'simulated', confirmation: 'simulated_fill',
      });
    } else if (result.pending) {
      pending.push(result.accountId);
    } else {
      failures.push({ accountId: result.accountId, error: result.error || 'Paper order rejected.' });
    }
  }
  return { ok: !failures.length && !pending.length, partial: Boolean(dispatches.length && failures.length),
    copierMode: request.copierMode, totalLatencyUs, dispatches, failures, pending };
}

export const orderService = { execute, flatten: () => brokerExecutionRouter.flattenAll() };
