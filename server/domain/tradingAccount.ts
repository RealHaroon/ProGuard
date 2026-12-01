const BROKERS = [
  'Simulated', 'TradovateDemo', 'TradovateLive', 'Rithmic', 'ProjectX', 'NinjaTrader',
  'MetaTrader5', 'MetaTrader4', 'cTrader', 'InteractiveBrokers', 'DXtrade', 'TradeLocker',
  'MatchTrader', 'TradingView', 'SierraChart', 'CQG', 'TradeStation', 'OANDA', 'Alpaca',
  'Ironbeam', 'Quantower', 'MultiCharts', 'CryptoExchange', 'FIX44',
] as const;

const STATUSES = ['protected', 'warning', 'emergency', 'closed', 'quarantined'] as const;
const DRAWDOWN_TYPES = ['static', 'trailing_intraday', 'trailing_eod'] as const;
const DAILY_BASES = ['equity', 'balance'] as const;
const COPIER_POLICIES = ['allowed', 'conditional', 'banned', 'unknown'] as const;

export interface TradingAccountDocument {
  ownerId: string;
  accountName: string;
  firm: string;
  accountType: string;
  broker: typeof BROKERS[number];
  startBalance: number;
  balance: number;
  equity: number;
  peakEquity: number;
  peakEodBalance: number;
  dayStartBalance: number;
  maxDrawdown: number;
  dailyLossLimit: number;
  ddType: typeof DRAWDOWN_TYPES[number];
  lockAtStart: boolean;
  dailyBasis: typeof DAILY_BASES[number];
  maxContracts: number;
  copierPolicy: typeof COPIER_POLICIES[number];
  copierAck: boolean;
  newsBlackoutMin: number;
  consistencyPct: number | null;
  minTradingDays: number;
  profitTarget: number | null;
  verifiedOn: string | null;
  multiplier: number;
  symbol: string;
  position: number;
  avgPrice: number;
  pointValue: number;
  safetyPct: number;
  status: typeof STATUSES[number];
  createdAt: unknown;
  updatedAt: unknown;
  archivedAt?: unknown;
}

export interface ValidatedAccountInput {
  id: string;
  document: Omit<TradingAccountDocument, 'ownerId' | 'createdAt' | 'updatedAt' | 'archivedAt'>;
}

function finite(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
}

function text(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maximum;
}

export function validateTradingAccountInput(value: unknown):
  | { ok: true; value: ValidatedAccountInput }
  | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Account payload must be an object.' };
  }
  const input = value as Record<string, any>;
  if (typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.id)) {
    return { ok: false, error: 'Account ID has an invalid format.' };
  }
  if (!text(input.accountName, 80) || !text(input.firm, 64) || !text(input.accountType, 32)) {
    return { ok: false, error: 'Account name, firm, or account type is invalid.' };
  }
  if (!BROKERS.includes(input.broker)) return { ok: false, error: 'Broker is invalid.' };
  if (!input.rules || !input.state) return { ok: false, error: 'Account rules and state are required.' };
  const rules = input.rules as Record<string, unknown>;
  const state = input.state as Record<string, unknown>;
  if (
    !finite(rules.startBalance, 1, 1_000_000_000)
    || !finite(rules.maxDrawdown, 0, 100_000_000)
    || !finite(rules.dailyLossLimit, 0, 100_000_000)
    || !DRAWDOWN_TYPES.includes(rules.ddType as any)
    || typeof rules.lockAtStart !== 'boolean'
    || !DAILY_BASES.includes(rules.dailyBasis as any)
  ) return { ok: false, error: 'Account risk rules are invalid.' };
  if (
    !finite(state.balance, -1_000_000_000, 1_000_000_000)
    || !finite(state.equity, -1_000_000_000, 1_000_000_000)
    || !finite(state.peakEquity, -1_000_000_000, 1_000_000_000)
    || !finite(state.peakEodBalance, -1_000_000_000, 1_000_000_000)
    || !finite(state.dayStartBalance, -1_000_000_000, 1_000_000_000)
  ) return { ok: false, error: 'Account financial state is invalid.' };
  if (!Number.isSafeInteger(input.maxContracts) || input.maxContracts < 1 || input.maxContracts > 100) {
    return { ok: false, error: 'Maximum contracts must be an integer from 1 to 100.' };
  }
  if (!COPIER_POLICIES.includes(input.copierPolicy)) return { ok: false, error: 'Copier policy is invalid.' };
  if (typeof input.copierAck !== 'boolean' || !Number.isSafeInteger(input.newsBlackoutMin)) {
    return { ok: false, error: 'Account copier settings are invalid.' };
  }
  if (input.newsBlackoutMin < 0 || input.newsBlackoutMin > 1_440) {
    return { ok: false, error: 'News blackout must be from 0 to 1440 minutes.' };
  }
  if (input.consistencyPct !== null && !finite(input.consistencyPct, 0, 1)) {
    return { ok: false, error: 'Consistency percentage is invalid.' };
  }
  if (!Number.isSafeInteger(input.minTradingDays) || input.minTradingDays < 0 || input.minTradingDays > 365) {
    return { ok: false, error: 'Minimum trading days is invalid.' };
  }
  if (input.profitTarget !== null && !finite(input.profitTarget, 0, 100_000_000)) {
    return { ok: false, error: 'Profit target is invalid.' };
  }
  if (input.verifiedOn !== null && (typeof input.verifiedOn !== 'string' || input.verifiedOn.length > 30)) {
    return { ok: false, error: 'Rule verification timestamp is invalid.' };
  }
  if (!finite(input.multiplier, 0.01, 100) || !text(input.symbol, 16) || !/^[A-Za-z0-9._-]+$/.test(input.symbol)) {
    return { ok: false, error: 'Account instrument settings are invalid.' };
  }
  if (!Number.isSafeInteger(input.position) || !finite(input.avgPrice, 0, 100_000_000)) {
    return { ok: false, error: 'Account position is invalid.' };
  }
  if (!finite(input.pointValue, 0.000001, 1_000_000) || !finite(input.safetyPct, 0, 1)) {
    return { ok: false, error: 'Account risk sizing is invalid.' };
  }
  if (!STATUSES.includes(input.status)) return { ok: false, error: 'Account status is invalid.' };

  return {
    ok: true,
    value: {
      id: input.id,
      document: {
        accountName: input.accountName.trim(),
        firm: input.firm.trim(),
        accountType: input.accountType.trim(),
        broker: input.broker,
        startBalance: rules.startBalance,
        balance: state.balance,
        equity: state.equity,
        peakEquity: state.peakEquity,
        peakEodBalance: state.peakEodBalance,
        dayStartBalance: state.dayStartBalance,
        maxDrawdown: rules.maxDrawdown,
        dailyLossLimit: rules.dailyLossLimit,
        ddType: rules.ddType as TradingAccountDocument['ddType'],
        lockAtStart: rules.lockAtStart,
        dailyBasis: rules.dailyBasis as TradingAccountDocument['dailyBasis'],
        maxContracts: input.maxContracts,
        copierPolicy: input.copierPolicy,
        copierAck: input.copierAck,
        newsBlackoutMin: input.newsBlackoutMin,
        consistencyPct: input.consistencyPct,
        minTradingDays: input.minTradingDays,
        profitTarget: input.profitTarget,
        verifiedOn: input.verifiedOn,
        multiplier: input.multiplier,
        symbol: input.symbol.toUpperCase(),
        position: input.position,
        avgPrice: input.avgPrice,
        pointValue: input.pointValue,
        safetyPct: input.safetyPct,
        status: input.status,
      },
    },
  };
}

export function accountApiView(id: string, data: Record<string, any>) {
  return {
    id,
    accountName: data.accountName,
    firm: data.firm,
    accountType: data.accountType,
    broker: data.broker,
    rules: {
      startBalance: data.startBalance,
      maxDrawdown: data.maxDrawdown,
      dailyLossLimit: data.dailyLossLimit,
      ddType: data.ddType,
      lockAtStart: data.lockAtStart,
      dailyBasis: data.dailyBasis,
    },
    state: {
      balance: data.balance,
      equity: data.equity,
      peakEquity: data.peakEquity,
      peakEodBalance: data.peakEodBalance,
      dayStartBalance: data.dayStartBalance,
    },
    maxContracts: data.maxContracts,
    copierPolicy: data.copierPolicy,
    copierAck: data.copierAck,
    newsBlackoutMin: data.newsBlackoutMin,
    consistencyPct: data.consistencyPct,
    minTradingDays: data.minTradingDays,
    profitTarget: data.profitTarget,
    verifiedOn: data.verifiedOn,
    multiplier: data.multiplier,
    symbol: data.symbol,
    position: data.position,
    avgPrice: data.avgPrice,
    pointValue: data.pointValue,
    safetyPct: data.safetyPct,
    status: data.status,
  };
}
