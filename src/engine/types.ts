export type DrawdownType = 'static' | 'trailing_intraday' | 'trailing_eod';
export type DailyBasis = 'equity' | 'balance';
export type CopierPolicy = 'allowed' | 'conditional' | 'banned' | 'unknown';
export type BrokerKind =
  | 'Simulated'
  | 'TradovateDemo'
  | 'TradovateLive'
  | 'Rithmic'
  | 'ProjectX'
  | 'NinjaTrader'
  | 'MetaTrader5'
  | 'MetaTrader4'
  | 'cTrader'
  | 'InteractiveBrokers'
  | 'DXtrade'
  | 'TradeLocker'
  | 'MatchTrader'
  | 'TradingView'
  | 'SierraChart'
  | 'CQG'
  | 'TradeStation'
  | 'OANDA'
  | 'Alpaca'
  | 'Ironbeam'
  | 'Quantower'
  | 'MultiCharts'
  | 'CryptoExchange'
  | 'FIX44';
export type AccountStatus = 'protected' | 'warning' | 'emergency' | 'closed' | 'quarantined';
export type PlanTier = 'free' | 'starter' | 'funded_pro' | 'desk';
export type BillingCycle = 'monthly' | 'annual';
export type CopierMode = 'cloud' | 'local';

export enum RiskLevel {
  OK = 0,
  WARNING = 1,
  EMERGENCY = 2,
  FINAL = 3,
  HARD = 4,
}

export interface Rules {
  startBalance: number;
  maxDrawdown: number;
  dailyLossLimit: number;
  ddType: DrawdownType;
  lockAtStart: boolean;
  dailyBasis: DailyBasis;
}

export interface AccountState {
  balance: number;
  equity: number;
  peakEquity: number;
  peakEodBalance: number;
  dayStartBalance: number;
}

export interface TradingAccount {
  id: string;
  accountName: string;
  firm: string;
  accountType: string;
  broker: BrokerKind;
  rules: Rules;
  state: AccountState;
  maxContracts: number;
  copierPolicy: CopierPolicy;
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
  status: AccountStatus;
  stopLoss?: number | null;
  takeProfit?: number | null;
}

export interface OrderRequest {
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  timeIso: string;
  stopTicks: number | null;
  tickValue: number;
  isExit: boolean;
  setup?: string;
  targetAccountIds?: string[];
}

export interface CopierAccountResult {
  accountId: string;
  accountName: string;
  decision: 'allow' | 'reduce' | 'block' | 'skip';
  qty: number;
  reason: string;
}

export interface LedgerEntryRecord {
  id: string;
  seq: number;
  kind: 'trade' | 'correction';
  recordedAt: number;
  prevHash: string;
  hash: string;
  accountId: string;
  propFirm: string;
  brokerOrderId: string;
  symbol: string;
  side: 'long' | 'short';
  qty: number;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  pointValue: number;
  marginUsed: number;
  commission: number;
  fees: number;
  grossPnl: number;
  netPnl: number;
  result: 'win' | 'loss' | 'breakeven';
  setup: string;
  correctsSeq?: number;
  reason?: string;
}

export interface PayoutRecord {
  id: string;
  firm: string;
  kind: 'expense' | 'payout';
  category: string;
  amount: number;
  recordedDate: string;
  note: string;
}

export interface FirmRuleRecord {
  id: string;
  firm: string;
  accountType: string;
  startBalance: number;
  maxDrawdown: number;
  dailyLossLimit: number;
  ddType: DrawdownType;
  lockAtStart: boolean;
  dailyBasis: DailyBasis;
  maxContracts: number;
  copierPolicy: CopierPolicy;
  newsBlackoutMin: number;
  consistencyPct: number | null;
  minTradingDays: number;
  profitTarget: number | null;
  sourceUrl: string;
  verifiedOn: string | null;
  copierAck: boolean;
  quarantined: boolean;
  lastDiffSummary: string;
}

export interface EconomicEvent {
  id: string;
  timeIso: string;
  displayTime: string;
  name: string;
  currency: string;
  impact: 'high' | 'medium';
  forecast: string;
  previous: string;
}

export interface ShareLinkRecord {
  id: string;
  tokenPreview: string;
  tokenHash: string;
  label: string;
  scopes: string[];
  expiresAt: number;
  revoked: boolean;
  createdAt: number;
}

export interface ShareAuditEvent {
  ts: number;
  linkId: string;
  action: 'create' | 'access_ok' | 'access_denied' | 'revoke';
  scope: string;
  actor: string;
}

export interface DisciplineRules {
  maxConsecutiveLosses: number;
  cooldownMin: number;
  maxTradesPerDay: number;
  dailyProfitLock: number | null;
  givebackPct: number;
  givebackMinPeak: number;
  revengeWindowMin: number;
}

export interface AuditLogRecord {
  id: string;
  category: 'flatten' | 'rule_quarantine' | 'rule_approve' | 'share_access' | 'broker_conformance' | 'legal_accept';
  summary: string;
  latencyUs?: number;
  headHash?: string;
  timestampIso: string;
}

export type ImmutableAuditCategory =
  | 'session'
  | 'order'
  | 'blocked_override'
  | 'flatten'
  | 'template_lock'
  | 'rule_change'
  | 'cloud_enforcer'
  | 'system';

export type ImmutableAuditOutcome = 'saved' | 'executed' | 'blocked' | 'enforced' | 'info';

export interface ImmutableAuditEntry {
  id: string;
  seq: number;
  prevHash: string;
  hash: string;
  category: ImmutableAuditCategory;
  outcome: ImmutableAuditOutcome;
  action: string;
  reason: string;
  accountName?: string;
  firm?: string;
  symbol?: string;
  side?: 'buy' | 'sell';
  qty?: number;
  estimatedSavedUsd?: number;
  latencyUs?: number;
  source: 'client_gate' | 'cloud_enforcer' | 'server_watchdog' | 'rule_watcher' | 'broker_adapter';
  timestampIso: string;
}

export interface CloudEnforcerStatus {
  ok: boolean;
  cloudEnforcerEnabled: boolean;
  desktopTerminalConnected: boolean;
  watchdogArmed: boolean;
  watchdogGraceSec: number;
  watchdogAgeMs: number;
  brokerMode: string;
  brokerTransport: string;
  boundAccountsCount: number;
  syncedAccountsCount: number;
  ticksEvaluated: number;
  lastSweepAt: string | null;
  lastMarketPrice: number;
  events: Array<{
    id: string;
    ts: string;
    accountId: string;
    accountName: string;
    trigger: string;
    detail: string;
    savedUsd: number;
    terminalWasOffline: boolean;
  }>;
}

export type AlertSeverity = 'warning' | 'emergency' | 'critical';

export interface AlertEscalationItem {
  id: string;
  accountName: string;
  severity: AlertSeverity;
  metricLabel?: string;
  message: string;
  createdAtMs: number;
  acked: boolean;
  channelsSent: ('popup' | 'push' | 'sms' | 'call')[];
}

export interface RiskAlertRule {
  id: string;
  label: string;
  accountId: string; // 'ALL' or TradingAccount['id']
  metric: 'limit_pct' | 'daily_loss_usd' | 'loss_velocity' | 'equity_floor';
  threshold: number;
  severity: AlertSeverity;
  enabled: boolean;
  cooldownSec: number;
  lastTriggeredMs?: number;
}

export interface LivePnlPoint {
  ts: number;
  timeLabel: string;
  sessionPnl: number;
  equity: number;
  marketPrice: number;
}

export interface LatencySnapshot {
  count: number;
  p50Us: number;
  p99Us: number;
  maxUs: number;
  lastTickIso: string;
}

export interface MarketTick {
  symbol: string;
  price: number;
  esPrice: number;
  regime: 'normal' | 'trend_up' | 'flash_drop' | 'volatile';
  ts: number;
  latencyUs: number;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  planTier: PlanTier;
  billingCycle: BillingCycle;
  subscriptionStatus: 'active' | 'trialing' | 'past_due';
  acceptedTermsVersion?: string;
}

export type TradeEmotion = 'Disciplined' | 'FOMO' | 'Revenge' | 'Hesitated' | 'Overtraded';
export type TradeGrade = 'A+' | 'A' | 'B' | 'C';
export type TradeMistakeTag =
  | 'None'
  | 'Moved Stop'
  | 'Early Exit'
  | 'Oversized'
  | 'Chased Entry'
  | 'Ignored News';

export interface TradeAnnotation {
  tradeId: string;
  grade: TradeGrade;
  emotion: TradeEmotion;
  riskUsd: number;
  notes: string;
  maeUsd?: number;
  mfeUsd?: number;
  mistakeTag?: TradeMistakeTag;
  followedPlan?: boolean;
  lessonLearned?: string;
}

export interface ReadinessCheckItem {
  id: string;
  label: string;
  checked: boolean;
}

export interface CommunityPost {
  id: string;
  author: string;
  badge: string;
  symbol: string;
  bias: 'Bullish' | 'Bearish' | 'Neutral' | 'Review';
  title: string;
  body: string;
  likes: number;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  subject: string;
  category: 'Broker API' | 'Firm Rules' | 'Billing & SLA' | 'Bug Report';
  priority: 'Normal' | 'Urgent';
  message: string;
  status: 'Open' | 'In Review' | 'Resolved';
  createdAt: string;
}

export interface MentorCohortMember {
  id: string;
  name: string;
  shareToken?: string;
  winRate: number;
  netPnl: number;
  ddEfficiency: number;
  maxLimitUsedPct: number;
  note: string;
  verifiedLive: boolean;
  updatedAt: string;
}

export type NewsAgentId =
  | 'macro-fed'
  | 'index-futures'
  | 'fx-rates'
  | 'commodities-energy'
  | 'crypto-liquidity'
  | 'prop-volatility-guard';

export type NewsImpactLevel = 'high' | 'medium' | 'low';
export type NewsBias = 'bullish' | 'bearish' | 'volatile' | 'neutral';

export interface NewsSourceCitation {
  title: string;
  url: string;
}

export interface NewsAgentDefinition {
  id: NewsAgentId;
  name: string;
  deskLabel: string;
  coverage: string;
  watchSymbols: string[];
  searchFocus: string;
}

export interface NewsIntelligenceItem {
  id: string;
  agentId: NewsAgentId;
  agentName: string;
  deskLabel: string;
  headline: string;
  summary: string;
  traderTakeaway: string;
  impact: NewsImpactLevel;
  bias: NewsBias;
  symbols: string[];
  publishedHint: string;
  publishedAtIso?: string;
  sourceLabel?: string;
  propBlackoutRecommended: boolean;
  blackoutWindowText?: string;
  citations: NewsSourceCitation[];
  pinnedAsBlackout?: boolean;
  scannedAt: string;
  latencyMs: number;
}

export interface NewsAgentRuntimeState {
  agentId: NewsAgentId;
  enabled: boolean;
  status: 'idle' | 'scanning' | 'ready' | 'error';
  scansCompleted: number;
  headlinesLogged: number;
  lastRunAt: string | null;
  lastError?: string;
}

export interface NewsCustomQueryResult {
  id: string;
  query: string;
  headline: string;
  executiveBrief: string;
  marketImpact: NewsImpactLevel;
  directionalBias: NewsBias;
  affectedSymbols: string[];
  propRiskAdvisory: string;
  citations: NewsSourceCitation[];
  createdAt: string;
  latencyMs: number;
}

export type DailyShieldRuleId =
  | 'daily_max_loss'
  | 'daily_profit_lock'
  | 'max_trades_per_day'
  | 'loss_streak_cooldown'
  | 'trailing_giveback_guard'
  | 'eod_auto_flatten'
  | 'news_blackout_shield'
  | 'anti_revenge_window';

export interface DailySessionRitualRecord {
  dateKey: string;
  status: 'active_locked' | 'day_off';
  lockedAtIso: string;
  timeZone: string;
  preSessionChecklist: string[];
  dailyProfitGoalUsd: number;
  dailyMaxLossUsd: number;
  enabledRuleIds: DailyShieldRuleId[];
  disciplineRules: DisciplineRules;
  eodFlattenEnabled: boolean;
  eodCutoffEt: string;
  newsBlackoutShield: boolean;
}
