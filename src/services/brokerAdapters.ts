import { BrokerKind, CopierMode, OrderRequest } from '../engine/types';
import { DEMO_MODE } from '../config/runtime';
import { apiFetch } from './apiClient';
import type { BrokerAdapter } from './contracts.ts';

export interface BrokerConnectionConfig {
  environment: BrokerKind | 'RithmicPaper' | 'RithmicLive';
  accountSpec: string;
  accountId: number | string;
  accessToken?: string;
  username?: string;
  password?: string;
  bridgeUrl?: string;
  cid?: number;
  sec?: string;
  systemName?: string;
  fcmId?: string;
  ibId?: string;
  gatewayUrl?: string;
}

export interface BrokerConnectionResult {
  ok: boolean;
  mode: string;
  accountSpec?: string;
  transport?: string;
  latencyUs?: number;
  encryptedTokenPreview?: string;
  warning?: string;
  error?: string;
}

export interface BrokerCopierLeg {
  accountId: string;
  qty: number;
  broker?: BrokerKind;
}

export interface BrokerOrderExecutionRequest {
  order: OrderRequest;
  copierMode: CopierMode;
  localBridgeUrl?: string;
  legs?: BrokerCopierLeg[];
}

export interface BrokerExecutionDispatchResult {
  ok: boolean;
  partial?: boolean;
  copierMode: CopierMode;
  totalLatencyUs: number;
  dispatches: Array<{
    accountId: string;
    mode: string;
    transport: string;
    preview: string;
    latencyUs: number;
    executionSource: 'simulated' | 'broker_sandbox';
    confirmation: 'simulated_fill' | 'broker_acknowledged';
  }>;
  failures?: Array<{ accountId: string; error: string }>;
  bridgeDispatched?: boolean;
  error?: string;
}

export interface BrokerFlattenResult {
  ok: boolean;
  mode: string;
  latencyUs: number;
  boundAccountsFlattened?: number;
  error?: string;
}

export interface BrokerConformanceReport {
  allPassed: boolean;
  adapterMode: string;
  steps: Array<{ step: string; passed: boolean; detail: string; us: number }>;
}

export interface BrokerMetadata {
  kind: BrokerKind;
  label: string;
  category: 'Futures & Prop' | 'Forex & CFD' | 'Multi-Asset & FIX';
  protocolName: string;
  defaultEndpoint: string;
}

export interface BrokerConnector extends BrokerAdapter<
  BrokerConnectionConfig,
  BrokerOrderExecutionRequest,
  BrokerExecutionDispatchResult,
  { copierMode?: CopierMode; localBridgeUrl?: string },
  BrokerConformanceReport
> {
  readonly broker: BrokerKind;
  readonly protocolName: string;
  connect(config: BrokerConnectionConfig): Promise<BrokerConnectionResult>;
  executeOrder(req: BrokerOrderExecutionRequest): Promise<BrokerExecutionDispatchResult>;
  flattenAll(options?: {
    copierMode?: CopierMode;
    localBridgeUrl?: string;
  }): Promise<BrokerFlattenResult>;
  runConformance(): Promise<BrokerConformanceReport>;
}

export const BROKER_ADAPTER_REGISTRY: readonly BrokerMetadata[] = [
  { kind: 'Simulated', label: 'Simulated Engine', category: 'Multi-Asset & FIX', protocolName: 'In-Memory Paper Engine', defaultEndpoint: 'local://simulated' },
  { kind: 'TradovateDemo', label: 'Tradovate Demo', category: 'Futures & Prop', protocolName: 'Tradovate REST v1 + WSS (Demo)', defaultEndpoint: 'https://demo.tradovateapi.com/v1' },
  { kind: 'TradovateLive', label: 'Tradovate Live', category: 'Futures & Prop', protocolName: 'Tradovate REST v1 + WSS (Live)', defaultEndpoint: 'https://live.tradovateapi.com/v1' },
  { kind: 'Rithmic', label: 'Rithmic R|API+', category: 'Futures & Prop', protocolName: 'Rithmic R|Protocol + R|API+', defaultEndpoint: 'wss://rituz00100.rithmic.com:443' },
  { kind: 'ProjectX', label: 'ProjectX / TopstepX', category: 'Futures & Prop', protocolName: 'ProjectX Gateway REST + SignalR', defaultEndpoint: 'https://api.topstepx.com' },
  { kind: 'NinjaTrader', label: 'NinjaTrader 8', category: 'Futures & Prop', protocolName: 'NinjaTrader 8 ATI TCP 36973', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'SierraChart', label: 'Sierra Chart DTC', category: 'Futures & Prop', protocolName: 'Sierra Chart DTC TCP 11099', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'CQG', label: 'CQG WebAPI', category: 'Futures & Prop', protocolName: 'CQG WebAPI WebSocket', defaultEndpoint: 'wss://demoapi.cqg.com' },
  { kind: 'TradeStation', label: 'TradeStation v3', category: 'Futures & Prop', protocolName: 'TradeStation REST v3', defaultEndpoint: 'https://sim-api.tradestation.com/v3' },
  { kind: 'Ironbeam', label: 'Ironbeam Futures', category: 'Futures & Prop', protocolName: 'Ironbeam Futures REST v2', defaultEndpoint: 'https://demo.ironbeamapi.com/v2' },
  { kind: 'Quantower', label: 'Quantower', category: 'Futures & Prop', protocolName: 'Quantower Local Bridge', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'MultiCharts', label: 'MultiCharts', category: 'Futures & Prop', protocolName: 'MultiCharts / TradeManager Bridge', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'MetaTrader5', label: 'MetaTrader 5 (MT5)', category: 'Forex & CFD', protocolName: 'MetaTrader 5 MQL5 EA Bridge', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'MetaTrader4', label: 'MetaTrader 4 (MT4)', category: 'Forex & CFD', protocolName: 'MetaTrader 4 MQL4 EA Bridge', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'cTrader', label: 'cTrader OpenAPI', category: 'Forex & CFD', protocolName: 'cTrader Open API ProtoOA WSS', defaultEndpoint: 'wss://demo.ctraderapi.com:5036' },
  { kind: 'MatchTrader', label: 'Match-Trader', category: 'Forex & CFD', protocolName: 'Match-Trader Broker REST API', defaultEndpoint: 'https://broker-api.match-trader.com' },
  { kind: 'DXtrade', label: 'DXtrade', category: 'Forex & CFD', protocolName: 'DXtrade REST API', defaultEndpoint: 'https://demo.dx.trade/dxsca-web' },
  { kind: 'TradeLocker', label: 'TradeLocker', category: 'Forex & CFD', protocolName: 'TradeLocker Brand JWT API', defaultEndpoint: 'https://demo.tradelocker.com/backend-api' },
  { kind: 'OANDA', label: 'OANDA v20 FX', category: 'Forex & CFD', protocolName: 'OANDA v20 REST API', defaultEndpoint: 'https://api-fxpractice.oanda.com/v3' },
  { kind: 'TradingView', label: 'TradingView', category: 'Multi-Asset & FIX', protocolName: 'TradingView Webhook & Broker Bridge', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'InteractiveBrokers', label: 'Interactive Brokers', category: 'Multi-Asset & FIX', protocolName: 'IBKR Client Portal / TWS', defaultEndpoint: 'http://127.0.0.1:8787' },
  { kind: 'Alpaca', label: 'Alpaca Markets', category: 'Multi-Asset & FIX', protocolName: 'Alpaca Trading REST v2', defaultEndpoint: 'https://paper-api.alpaca.markets/v2' },
  { kind: 'CryptoExchange', label: 'Binance / Bybit', category: 'Multi-Asset & FIX', protocolName: 'HMAC-SHA256 Futures REST', defaultEndpoint: 'https://fapi.binance.com' },
  { kind: 'FIX44', label: 'FIX 4.4 Gateway', category: 'Multi-Asset & FIX', protocolName: 'Universal FIX 4.4 Protocol', defaultEndpoint: 'http://127.0.0.1:8787' },
] as const;

export const ALL_BROKER_KINDS: BrokerKind[] = BROKER_ADAPTER_REGISTRY.map((b) => b.kind);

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

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const resp = await apiFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await resp.json()) as T;
}

abstract class BaseBrokerConnector implements BrokerConnector {
  abstract readonly broker: BrokerKind;
  abstract readonly protocolName: string;

  protected connectEndpoint = '/api/brokers/connect';
  protected flattenEndpoint = '/api/brokers/flatten-all';

  async connect(config: BrokerConnectionConfig): Promise<BrokerConnectionResult> {
    try {
      return await postJson<BrokerConnectionResult>(this.connectEndpoint, {
        ...config,
        environment: this.broker,
      });
    } catch (err) {
      return {
        ok: false,
        mode: this.broker,
        error: err instanceof Error ? err.message : `${this.broker} connect failed`,
      };
    }
  }

  async executeOrder(req: BrokerOrderExecutionRequest): Promise<BrokerExecutionDispatchResult> {
    const t0 = performance.now();
    if (!DEMO_MODE && req.copierMode === 'local' && req.localBridgeUrl?.startsWith('http')) {
      const route = getLocalBridgeOrderPath(this.broker);
      if (route) void fetch(`${req.localBridgeUrl.replace(/\/$/, '')}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...req.order, legs: req.legs }),
      }).catch(() => {});
    }
    try {
      if (req.legs && req.legs.length > 0) {
        return await postJson<BrokerExecutionDispatchResult>('/api/brokers/copier/dispatch', {
          orderId: req.order.id,
          symbol: req.order.symbol,
          side: req.order.side,
          copierMode: req.copierMode,
          legs: req.legs.map((l) => ({ accountId: l.accountId, qty: l.qty })),
        });
      }
      const single = await postJson<{
        ok: boolean;
        mode: string;
        transport?: string;
        binaryFrameHex?: string;
        protocolPreview?: string;
        latencyUs?: number;
        executionSource?: 'simulated' | 'broker_sandbox';
        confirmation?: 'simulated_fill' | 'broker_acknowledged';
        error?: string;
      }>('/api/brokers/order', {
        orderId: req.order.id,
        symbol: req.order.symbol,
        side: req.order.side,
        qty: req.order.qty,
        copierMode: req.copierMode,
      });
      return {
        ok: Boolean(single.ok),
        copierMode: req.copierMode,
        totalLatencyUs: single.latencyUs ?? Math.round((performance.now() - t0) * 1000),
        dispatches: [
          {
            accountId: 'primary',
            mode: single.mode || this.broker,
            transport: single.transport || 'bridge_http',
            preview:
              single.binaryFrameHex
                ? `R|API:${single.binaryFrameHex.slice(0, 16)}`
                : single.protocolPreview || `${this.broker}:${req.order.side}:${req.order.symbol}`,
            latencyUs: single.latencyUs ?? 0,
            executionSource: single.executionSource ?? 'simulated',
            confirmation: single.confirmation ?? 'simulated_fill',
          },
        ],
        error: single.error,
      };
    } catch (err) {
      return {
        ok: false,
        copierMode: req.copierMode,
        totalLatencyUs: Math.round((performance.now() - t0) * 1000),
        dispatches: [],
        error: err instanceof Error ? err.message : `${this.broker} execution failed`,
      };
    }
  }

  async flattenAll(options?: { copierMode?: CopierMode; localBridgeUrl?: string }): Promise<BrokerFlattenResult> {
    const t0 = performance.now();
    if (!DEMO_MODE && options?.copierMode === 'local' && options.localBridgeUrl?.startsWith('http')) {
      const route = getLocalBridgeFlattenPath(this.broker);
      if (route) void fetch(`${options.localBridgeUrl.replace(/\/$/, '')}${route}`, { method: 'POST' }).catch(() => {});
    }
    try {
      return await postJson<BrokerFlattenResult>(this.flattenEndpoint, {});
    } catch (err) {
      return {
        ok: false,
        mode: this.broker,
        latencyUs: Math.round((performance.now() - t0) * 1000),
        error: err instanceof Error ? err.message : `${this.broker} flatten failed`,
      };
    }
  }

  async runConformance(): Promise<BrokerConformanceReport> {
    return postJson<BrokerConformanceReport>('/api/brokers/conformance', { mode: this.broker });
  }
}

export class SimulatedConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'Simulated';
  readonly protocolName = 'In-Memory Paper Engine';
}

export class TradovateConnector extends BaseBrokerConnector {
  readonly broker: 'TradovateDemo' | 'TradovateLive';
  readonly protocolName = 'Tradovate REST v1 + WSS';
  protected override connectEndpoint = '/api/brokers/tradovate/connect';
  protected override flattenEndpoint = '/api/brokers/tradovate/flatten';

  constructor(environment: 'TradovateDemo' | 'TradovateLive' = 'TradovateDemo') {
    super();
    this.broker = environment;
  }
}

export class RithmicConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'Rithmic';
  readonly protocolName = 'Rithmic R|Protocol + R|API+';
  protected override connectEndpoint = '/api/brokers/rithmic/connect';
  protected override flattenEndpoint = '/api/brokers/rithmic/flatten';

  override async connect(config: BrokerConnectionConfig): Promise<BrokerConnectionResult> {
    try {
      return await postJson<BrokerConnectionResult>(this.connectEndpoint, {
        ...config,
        environment: config.environment === 'RithmicLive' ? 'RithmicLive' : 'RithmicPaper',
        userId: config.username,
      });
    } catch (err) {
      return {
        ok: false,
        mode: this.broker,
        error: err instanceof Error ? err.message : 'Rithmic connect failed',
      };
    }
  }
}

export class ProjectXConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'ProjectX';
  readonly protocolName = 'ProjectX / TopstepX REST + SignalR';
}

export class NinjaTraderConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'NinjaTrader';
  readonly protocolName = 'NinjaTrader 8 ATI TCP 36973';
}

export class MetaTrader5Connector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'MetaTrader5';
  readonly protocolName = 'MetaTrader 5 MQL5 EA Bridge';
}

export class MetaTrader4Connector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'MetaTrader4';
  readonly protocolName = 'MetaTrader 4 MQL4 EA Bridge';
}

export class CTraderConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'cTrader';
  readonly protocolName = 'cTrader Open API ProtoOA WSS';
}

export class InteractiveBrokersConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'InteractiveBrokers';
  readonly protocolName = 'IBKR Client Portal / TWS';
}

export class DXtradeConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'DXtrade';
  readonly protocolName = 'DXtrade REST API';
}

export class TradeLockerConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'TradeLocker';
  readonly protocolName = 'TradeLocker Brand JWT API';
}

export class MatchTraderConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'MatchTrader';
  readonly protocolName = 'Match-Trader Broker REST API';
}

export class TradingViewConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'TradingView';
  readonly protocolName = 'TradingView Webhook & Broker Bridge';
}

export class SierraChartConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'SierraChart';
  readonly protocolName = 'Sierra Chart DTC TCP 11099';
}

export class CQGConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'CQG';
  readonly protocolName = 'CQG WebAPI WebSocket';
}

export class TradeStationConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'TradeStation';
  readonly protocolName = 'TradeStation REST v3';
}

export class OandaConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'OANDA';
  readonly protocolName = 'OANDA v20 REST API';
}

export class AlpacaConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'Alpaca';
  readonly protocolName = 'Alpaca Trading REST v2';
}

export class IronbeamConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'Ironbeam';
  readonly protocolName = 'Ironbeam Futures REST v2';
}

export class QuantowerConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'Quantower';
  readonly protocolName = 'Quantower Local Bridge';
}

export class MultiChartsConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'MultiCharts';
  readonly protocolName = 'MultiCharts / TradeManager Bridge';
}

export class CryptoExchangeConnector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'CryptoExchange';
  readonly protocolName = 'HMAC-SHA256 Futures REST (Binance / Bybit)';
}

export class Fix44Connector extends BaseBrokerConnector {
  readonly broker: BrokerKind = 'FIX44';
  readonly protocolName = 'Universal FIX 4.4 Protocol';
}

export const simulatedConnector = new SimulatedConnector();
export const tradovateDemoConnector = new TradovateConnector('TradovateDemo');
export const tradovateLiveConnector = new TradovateConnector('TradovateLive');
export const rithmicConnector = new RithmicConnector();
export const projectXConnector = new ProjectXConnector();
export const ninjaTraderConnector = new NinjaTraderConnector();
export const metaTrader5Connector = new MetaTrader5Connector();
export const metaTrader4Connector = new MetaTrader4Connector();
export const cTraderConnector = new CTraderConnector();
export const interactiveBrokersConnector = new InteractiveBrokersConnector();
export const dxtradeConnector = new DXtradeConnector();
export const tradeLockerConnector = new TradeLockerConnector();
export const matchTraderConnector = new MatchTraderConnector();
export const tradingViewConnector = new TradingViewConnector();
export const sierraChartConnector = new SierraChartConnector();
export const cqgConnector = new CQGConnector();
export const tradeStationConnector = new TradeStationConnector();
export const oandaConnector = new OandaConnector();
export const alpacaConnector = new AlpacaConnector();
export const ironbeamConnector = new IronbeamConnector();
export const quantowerConnector = new QuantowerConnector();
export const multiChartsConnector = new MultiChartsConnector();
export const cryptoExchangeConnector = new CryptoExchangeConnector();
export const fix44Connector = new Fix44Connector();

export const ALL_BROKER_ADAPTERS: Record<BrokerKind, BrokerConnector> = {
  Simulated: simulatedConnector,
  TradovateDemo: tradovateDemoConnector,
  TradovateLive: tradovateLiveConnector,
  Rithmic: rithmicConnector,
  ProjectX: projectXConnector,
  NinjaTrader: ninjaTraderConnector,
  MetaTrader5: metaTrader5Connector,
  MetaTrader4: metaTrader4Connector,
  cTrader: cTraderConnector,
  InteractiveBrokers: interactiveBrokersConnector,
  DXtrade: dxtradeConnector,
  TradeLocker: tradeLockerConnector,
  MatchTrader: matchTraderConnector,
  TradingView: tradingViewConnector,
  SierraChart: sierraChartConnector,
  CQG: cqgConnector,
  TradeStation: tradeStationConnector,
  OANDA: oandaConnector,
  Alpaca: alpacaConnector,
  Ironbeam: ironbeamConnector,
  Quantower: quantowerConnector,
  MultiCharts: multiChartsConnector,
  CryptoExchange: cryptoExchangeConnector,
  FIX44: fix44Connector,
};

export function getBrokerConnector(kind: BrokerKind): BrokerConnector {
  return ALL_BROKER_ADAPTERS[kind] ?? simulatedConnector;
}

export const brokerExecutionRouter = {
  async executeCopierOrder(req: BrokerOrderExecutionRequest): Promise<BrokerExecutionDispatchResult> {
    const t0 = performance.now();
    const legs = req.legs ?? [];
    let bridgeDispatched = false;

    if (!DEMO_MODE && req.copierMode === 'local' && req.localBridgeUrl?.startsWith('http')) {
      const base = req.localBridgeUrl.replace(/\/$/, '');
      const uniquePaths = new Set<string>();
      for (const leg of legs) {
        const route = leg.broker && getLocalBridgeOrderPath(leg.broker);
        if (route) uniquePaths.add(route);
      }
      bridgeDispatched = uniquePaths.size > 0;
      for (const route of uniquePaths) {
        void fetch(`${base}${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...req.order, legs }),
        }).catch(() => {});
      }
    }

    try {
      const res = await postJson<BrokerExecutionDispatchResult>('/api/brokers/copier/dispatch', {
        orderId: req.order.id,
        symbol: req.order.symbol,
        side: req.order.side,
        copierMode: req.copierMode,
        legs: legs.map((l) => ({ accountId: l.accountId, qty: l.qty })),
      });
      return { ...res, bridgeDispatched };
    } catch (err) {
      return {
        ok: false,
        copierMode: req.copierMode,
        totalLatencyUs: Math.round((performance.now() - t0) * 1000),
        dispatches: [],
        bridgeDispatched,
        error: err instanceof Error ? err.message : 'Copier dispatch failed',
      };
    }
  },

  async flattenAll(options?: {
    copierMode?: CopierMode;
    localBridgeUrl?: string;
    brokers?: BrokerKind[];
  }): Promise<BrokerFlattenResult> {
    const t0 = performance.now();
    if (!DEMO_MODE && options?.copierMode === 'local' && options.localBridgeUrl?.startsWith('http')) {
      const base = options.localBridgeUrl.replace(/\/$/, '');
      const uniquePaths = new Set<string>();
      for (const b of options.brokers ?? []) {
        const route = getLocalBridgeFlattenPath(b);
        if (route) uniquePaths.add(route);
      }
      for (const route of uniquePaths) {
        void fetch(`${base}${route}`, { method: 'POST' }).catch(() => {});
      }
    }
    try {
      return await postJson<BrokerFlattenResult>('/api/brokers/flatten-all', {});
    } catch (err) {
      return {
        ok: false,
        mode: 'Simulated',
        latencyUs: Math.round((performance.now() - t0) * 1000),
        error: err instanceof Error ? err.message : 'Flatten-all dispatch failed',
      };
    }
  },
};
