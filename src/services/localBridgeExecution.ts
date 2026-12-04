import type { BrokerKind } from '../engine/types.ts';
import type { BrokerCopierLeg, BrokerExecutionDispatchResult, BrokerOrderExecutionRequest, BrokerFlattenResult } from './brokerAdapters.ts';

export interface BridgeBinding {
  tradingAccountId: string;
  mode: BrokerKind;
  accountSpec: string;
}

function getLocalBridgeOrderPath(broker: BrokerKind): string | null {
  switch (broker) {
    case 'Rithmic':
      return '/rithmic/order';
    case 'MetaTrader5':
      return '/mt5/order';
    case 'MetaTrader4':
      return '/mt4/order';
    case 'cTrader':
      return '/ctrader/order';
    case 'SierraChart':
      return '/sierra/order';
    case 'InteractiveBrokers':
      return '/ibkr/order';
    case 'CQG':
      return '/cqg/order';
    case 'TradingView':
      return '/tradingview/order';
    case 'Quantower':
      return '/quantower/order';
    case 'MultiCharts':
      return '/multicharts/order';
    case 'FIX44':
      return '/fix44/order';
    case 'NinjaTrader':
      return '/order';
    default:
      return null;
  }
}

function getLocalBridgeFlattenPath(broker: BrokerKind): string | null {
  switch (broker) {
    case 'Rithmic':
      return '/rithmic/liquidate';
    case 'MetaTrader5':
      return '/mt5/positions/close-all';
    case 'MetaTrader4':
      return '/mt4/positions/close-all';
    case 'cTrader':
      return '/ctrader/flatten';
    case 'SierraChart':
      return '/sierra/flatten';
    case 'InteractiveBrokers':
      return '/ibkr/flatten';
    case 'CQG':
      return '/cqg/flatten';
    case 'TradingView':
      return '/tradingview/flatten';
    case 'Quantower':
      return '/quantower/flatten';
    case 'MultiCharts':
      return '/multicharts/flatten';
    case 'FIX44':
      return '/fix44/flatten';
    case 'NinjaTrader':
      return '/flatten';
    default:
      return null;
  }
}

type Target = Pick<BrokerCopierLeg, 'accountId' | 'broker'>;

async function sendCommands(
  bridgeUrl: string | undefined,
  targets: Target[],
  loadBindings: () => Promise<BridgeBinding[]>,
  order?: BrokerOrderExecutionRequest
) {
  const pending: string[] = [];
  const failures: Array<{ accountId: string; error: string }> = [];
  try {
    if (!targets.length) throw new Error('Select a bound account for local execution.');
    const base = new URL(bridgeUrl || '');
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
      throw new Error('Invalid local bridge URL.');
    }
    const bindings = await loadBindings();
    const destinations = new Set<string>();
    const commands = targets.flatMap((target, index) => {
      const binding = bindings.find((item) => item.tradingAccountId === target.accountId && item.mode === target.broker);
      const path = binding && (order ? getLocalBridgeOrderPath(binding.mode) : getLocalBridgeFlattenPath(binding.mode));
      if (!binding || !path || !/^[a-zA-Z0-9._ -]{1,128}$/.test(binding.accountSpec)) {
        failures.push({ accountId: target.accountId, error: 'Missing supported local broker binding.' });
        return [];
      }
      const destination = JSON.stringify([path, binding.accountSpec]);
      if (destinations.has(destination)) {
        if (order) throw new Error('Multiple targets resolve to the same local broker account.');
        return [];
      }
      destinations.add(destination);
      const orderId = order && `${order.order.id}-${target.accountId}`;
      return {
        url: base.href.replace(/\/$/, '') + path,
        accountId: target.accountId,
        body: {
          accountSpec: binding.accountSpec,
          ...(order && { id: orderId, orderId, symbol: order.order.symbol, side: order.order.side, qty: order.legs![index].qty }),
        },
      };
    });
    await Promise.all(commands.map(async (command) => {
      try {
        const response = await fetch(command.url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(command.body), redirect: 'error', signal: AbortSignal.timeout(5000),
        });
        const receipt = await response.json();
        if (response.status < 500 && (!response.ok || receipt.ok === false
          || receipt.sentToNt8 === false || receipt.sentToSierra === false)) {
          failures.push({ accountId: command.accountId, error: receipt.error || 'Bridge declined the command.' });
          return;
        }
      } catch {
        // A missing response can follow a successful workstation write.
      }
      pending.push(command.accountId);
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Local command preparation failed.';
    failures.length = 0;
    failures.push(...(targets.length ? targets : [{ accountId: 'primary' }]).map(({ accountId }) => ({ accountId, error: message })));
  }
  return { pending, failures };
}

export async function localOrders(request: BrokerOrderExecutionRequest, loadBindings: () => Promise<BridgeBinding[]>): Promise<BrokerExecutionDispatchResult> {
  const start = performance.now();
  const { pending, failures } = await sendCommands(request.localBridgeUrl, request.legs ?? [], loadBindings, request);
  return { copierMode: 'local', ok: false, dispatches: [], pending, failures, totalLatencyUs: Math.round((performance.now() - start) * 1000) };
}

export async function localFlatten(bridgeUrl: string | undefined, targets: Target[], loadBindings: () => Promise<BridgeBinding[]>): Promise<BrokerFlattenResult> {
  const start = performance.now();
  const { pending, failures } = await sendCommands(bridgeUrl, targets, loadBindings);
  const details = failures.map((item) => `${item.accountId}: ${item.error}`);
  if (pending.length) details.push(`Verify flat positions at the workstation for ${pending.join(', ')}.`);
  return { ok: false, mode: 'local', latencyUs: Math.round((performance.now() - start) * 1000), error: details.join(' ') };
}
