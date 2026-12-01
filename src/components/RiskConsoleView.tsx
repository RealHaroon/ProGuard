import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  ChevronDown,
  ChevronUp,
  Layers,
  Lock,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { formatEtHmInPrefs, formatTime12h, formatTimeWithTz, useTimePrefs } from '../engine/timeFormat';
import { ASSET_CLASSES, getInstrumentSpec, INSTRUMENTS } from '../engine/instruments';
import { calcUsage, computeHotTrigger, dailyFloor, drawdownFloor, levelFor, predictiveClose } from '../engine/riskEngine';
import { AccountTemplateBinding, RiskTemplate } from '../engine/riskTemplates';
import {
  AlertEscalationItem,
  AlertSeverity,
  BrokerKind,
  LatencySnapshot,
  LivePnlPoint,
  RiskAlertRule,
  RiskLevel,
  TradingAccount,
} from '../engine/types';
import { BROKER_ADAPTER_REGISTRY } from '../services/brokerAdapters';

interface RiskConsoleViewProps {
  accounts: TradingAccount[];
  marketPrice: number;
  esPrice: number;
  symbolPrices: Record<string, number>;
  dailyPnlTarget: number;
  eodFlattenEnabled: boolean;
  eodCutoffEt: string;
  alertWebhookUrl: string;
  streaming: boolean;
  regime: 'normal' | 'trend_up' | 'flash_drop' | 'volatile';
  lossSpeedPerSec: number;
  latency: LatencySnapshot;
  alerts: AlertEscalationItem[];
  alertRules: RiskAlertRule[];
  pnlHistory: LivePnlPoint[];
  soundEnabled: boolean;
  browserNotifyEnabled: boolean;
  planTier?: string;
  maxAccountsQuota?: number;
  banner: { text: string; tone: 'ok' | 'warn' | 'hot' | 'bad' };
  onOpenBilling?: () => void;
  onChangeDailyPnlTarget: (target: number) => void;
  onToggleEodFlatten: (enabled: boolean) => void;
  onChangeEodCutoffEt: (cutoff: string) => void;
  onSaveAlertWebhook: (url: string, extra?: { telegramBotToken?: string; telegramChatId?: string; smsPhoneNumber?: string }) => Promise<boolean>;
  onManualPrice: (price: number) => void;
  onChangeRegime: (regime: 'normal' | 'trend_up' | 'flash_drop' | 'volatile') => void;
  onToggleStream: () => void;
  onReplayDrop: () => void;
  onResetAccounts: () => void;
  onFlattenAccount: (id: string) => void;
  onClosePosition: (id: string) => void;
  onSetBrackets: (id: string, stopLoss: number | null, takeProfit: number | null) => void;
  onAckAlert: (id: string) => void;
  onAckAllAlerts: () => void;
  onClearAckedAlerts: () => void;
  onTriggerTestAlert: () => void;
  onToggleSound: () => void;
  onToggleBrowserNotify: () => void;
  onAddAlertRule: (rule: Omit<RiskAlertRule, 'id'>) => void;
  onToggleAlertRule: (id: string) => void;
  onDeleteAlertRule: (id: string) => void;
  riskTemplates?: RiskTemplate[];
  templateBindings?: Record<string, AccountTemplateBinding>;
  sessionLockStarted?: boolean;
  dailyRulesLocked?: boolean;
  onOpenDailyRitual?: () => void;
  onQuickApplyTemplate?: (
    templateId: string,
    accountIds: string[]
  ) => Promise<{ ok: boolean; applied: number; blocked: number; message?: string }>;
  onOpenTemplatesTab?: () => void;
  onAddAccount: (acct: {
    accountName: string;
    firm: string;
    broker: BrokerKind;
    symbol: string;
    pointValue: number;
    startBalance: number;
    maxDrawdown: number;
    dailyLossLimit: number;
  }) => Promise<void>;
}

type PortionId = 'summary' | 'accounts' | 'goal_chart' | 'alerts' | 'simulator';

const DEFAULT_PORTION_ORDER: PortionId[] = ['summary', 'accounts', 'goal_chart', 'alerts', 'simulator'];

const PORTION_META: Record<PortionId, { shortTitle: string; title: string; helper: string }> = {
  summary: {
    shortTitle: 'Summary',
    title: 'Your Money & Safety Summary',
    helper: 'Quick snapshot of all your money, open trades, and safety status right now.',
  },
  accounts: {
    shortTitle: 'Accounts',
    title: 'Your Prop Accounts',
    helper: 'Each account has a safety bar. Stay in the green zone and ProGuard stops losses early.',
  },
  goal_chart: {
    shortTitle: 'Goal & Chart',
    title: "Today's Goal & Profit Chart",
    helper: 'Track how close you are to your daily profit target and check your live curve.',
  },
  alerts: {
    shortTitle: 'Alerts',
    title: 'Safety Alerts & Reminders',
    helper: 'Warnings when any account gets close to a limit, plus sound and phone alert settings.',
  },
  simulator: {
    shortTitle: 'Practice',
    title: 'Practice Market Simulator',
    helper: 'Test a sudden price drop safely to see how ProGuard protects your accounts.',
  },
};

const ORDER_STORAGE_KEY = 'proguard_home_portion_order_v1';
const COLLAPSED_STORAGE_KEY = 'proguard_home_portion_collapsed_v1';

const fmtUsd = (n: number) =>
  (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

const fmtUsdSigned = (n: number) =>
  (n > 0 ? '+$' : n < 0 ? '-$' : '$') +
  Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtPx = (n: number, decimals = 2) =>
  n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

const METRIC_LABELS: Record<RiskAlertRule['metric'], string> = {
  limit_pct: 'Loss Limit Used (%)',
  daily_loss_usd: 'Daily Loss ($)',
  loss_velocity: 'Loss Speed ($/s)',
  equity_floor: 'Balance Drops Below ($)',
};

export const RiskConsoleView: React.FC<RiskConsoleViewProps> = ({
  accounts,
  marketPrice,
  esPrice,
  symbolPrices,
  dailyPnlTarget,
  eodFlattenEnabled,
  eodCutoffEt,
  alertWebhookUrl,
  streaming,
  regime,
  lossSpeedPerSec,
  latency,
  alerts,
  alertRules,
  pnlHistory,
  soundEnabled,
  browserNotifyEnabled,
  planTier = 'funded_pro',
  maxAccountsQuota = 15,
  banner,
  onOpenBilling,
  onChangeDailyPnlTarget,
  onToggleEodFlatten,
  onChangeEodCutoffEt,
  onSaveAlertWebhook,
  onManualPrice,
  onChangeRegime,
  onToggleStream,
  onReplayDrop,
  onResetAccounts,
  onFlattenAccount,
  onClosePosition,
  onSetBrackets,
  onAckAlert,
  onAckAllAlerts,
  onClearAckedAlerts,
  onTriggerTestAlert,
  onToggleSound,
  onToggleBrowserNotify,
  onAddAlertRule,
  onToggleAlertRule,
  onDeleteAlertRule,
  riskTemplates = [],
  templateBindings = {},
  sessionLockStarted = false,
  dailyRulesLocked = false,
  onOpenDailyRitual,
  onQuickApplyTemplate,
  onOpenTemplatesTab,
  onAddAccount,
}) => {
  const timePrefs = useTimePrefs();

  // Arrangeable, orderable home portions
  const [portionOrder, setPortionOrder] = useState<PortionId[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_PORTION_ORDER;
    try {
      const saved = JSON.parse(window.localStorage.getItem(ORDER_STORAGE_KEY) || 'null');
      if (Array.isArray(saved) && saved.length === DEFAULT_PORTION_ORDER.length) {
        const valid = saved.every((id) => DEFAULT_PORTION_ORDER.includes(id));
        if (valid) return saved as PortionId[];
      }
    } catch {
      // ignore
    }
    return DEFAULT_PORTION_ORDER;
  });

  const [collapsedPortions, setCollapsedPortions] = useState<Record<PortionId, boolean>>(() => {
    const defaults: Record<PortionId, boolean> = {
      summary: false,
      accounts: false,
      goal_chart: false,
      alerts: false,
      simulator: true, // Keep advanced test simulator tidy & collapsed until needed
    };
    if (typeof window === 'undefined') return defaults;
    try {
      const saved = JSON.parse(window.localStorage.getItem(COLLAPSED_STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        return { ...defaults, ...saved };
      }
    } catch {
      // ignore
    }
    return defaults;
  });

  const [arrangeMode, setArrangeMode] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(portionOrder));
    } catch {
      // ignore
    }
  }, [portionOrder]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(collapsedPortions));
    } catch {
      // ignore
    }
  }, [collapsedPortions]);

  const movePortion = (id: PortionId, dir: -1 | 1) => {
    setPortionOrder((prev) => {
      const idx = prev.indexOf(id);
      if (idx === -1) return prev;
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const togglePortionCollapsed = (id: PortionId) => {
    setCollapsedPortions((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetLayout = () => {
    setPortionOrder(DEFAULT_PORTION_ORDER);
    setCollapsedPortions({
      summary: false,
      accounts: false,
      goal_chart: false,
      alerts: false,
      simulator: true,
    });
  };

  // Account & template quick controls
  const [quickTemplateId, setQuickTemplateId] = useState<string>(riskTemplates[0]?.id || 'tpl-funded-micros');
  const [quickApplyMsg, setQuickApplyMsg] = useState<string>('');
  const [showTemplateBar, setShowTemplateBar] = useState(false);
  const [expandedAccountIds, setExpandedAccountIds] = useState<Record<string, boolean>>({});
  const [showAdd, setShowAdd] = useState(false);
  const quotaReached = accounts.length >= maxAccountsQuota;
  const [newName, setNewName] = useState('Apex Eval · 100K');
  const [newFirm, setNewFirm] = useState('Apex Trader Funding');
  const [newBroker, setNewBroker] = useState<BrokerKind>('Simulated');
  const [newSymbol, setNewSymbol] = useState('GC');
  const [customSymbol, setCustomSymbol] = useState('');
  const [customPointValue, setCustomPointValue] = useState(100);
  const [newBal, setNewBal] = useState(100000);
  const [newDd, setNewDd] = useState(3000);
  const [newDaily, setNewDaily] = useState(2000);
  const [bracketDrafts, setBracketDrafts] = useState<Record<string, { sl: string; tp: string }>>({});

  // Goal & chart controls
  const [liveChartMetric, setLiveChartMetric] = useState<'sessionPnl' | 'equity'>('sessionPnl');
  const [showChecklist, setShowChecklist] = useState(false);
  const [checklist, setChecklist] = useState([
    { id: 'c1', label: 'Checked important price levels before starting', checked: true },
    { id: 'c2', label: 'Checked today’s big economic news times', checked: true },
    { id: 'c3', label: 'Agreed on my daily loss limit', checked: true },
    { id: 'c4', label: 'Feeling calm and not rushing trades', checked: false },
    { id: 'c5', label: 'Know where my Stop Loss goes before entering', checked: true },
  ]);
  const [sessionBias, setSessionBias] = useState('Wait for clean setups only; never force trades.');

  // Alerts & external channels
  const [alertFilter, setAlertFilter] = useState<'all' | 'unread' | 'critical' | 'emergency' | 'warning'>('all');
  const [showAlertSetup, setShowAlertSetup] = useState(false);
  const [webhookDraft, setWebhookDraft] = useState(alertWebhookUrl);
  const [telegramTokenDraft, setTelegramTokenDraft] = useState('');
  const [telegramChatDraft, setTelegramChatDraft] = useState('');
  const [smsPhoneDraft, setSmsPhoneDraft] = useState('');
  const [webhookSavedMsg, setWebhookSavedMsg] = useState('');
  const [ruleLabel, setRuleLabel] = useState('Early 65% Warning');
  const [ruleAccountId, setRuleAccountId] = useState('ALL');
  const [ruleMetric, setRuleMetric] = useState<RiskAlertRule['metric']>('limit_pct');
  const [ruleThreshold, setRuleThreshold] = useState(65);
  const [ruleSeverity, setRuleSeverity] = useState<AlertSeverity>('warning');

  const readinessPct = Math.round((checklist.filter((c) => c.checked).length / checklist.length) * 100);
  const totalEquity = accounts.reduce((s, a) => s + a.state.equity, 0);
  const totalDayStart = accounts.reduce((s, a) => s + a.state.dayStartBalance, 0);
  const currentSessionPnl = Math.round((totalEquity - totalDayStart) * 100) / 100;
  const activeCount = accounts.filter((a) => a.status !== 'closed').length;
  const unreadAlertCount = alerts.filter((a) => !a.acked).length;

  const openPositionsSummary = useMemo(() => {
    const bySym: Record<string, number> = {};
    for (const a of accounts) {
      if (a.position !== 0 && a.status !== 'closed') {
        bySym[a.symbol] = (bySym[a.symbol] || 0) + a.position;
      }
    }
    const entries = Object.entries(bySym);
    if (entries.length === 0) return { headline: 'None (Flat)', detail: 'No money currently in trades' };
    return {
      headline: `${entries.length} Active ${entries.length === 1 ? 'Trade' : 'Trades'}`,
      detail: entries.map(([sym, qty]) => `${qty > 0 ? `+${qty}` : qty} ${sym}`).join(' · '),
    };
  }, [accounts]);

  const targetPct = dailyPnlTarget > 0 ? Math.max(0, Math.min(100, Math.round((currentSessionPnl / dailyPnlTarget) * 100))) : 0;
  const targetReached = dailyPnlTarget > 0 && currentSessionPnl >= dailyPnlTarget;

  const filteredAlerts = useMemo(() => {
    return alerts.filter((al) => {
      if (alertFilter === 'unread') return !al.acked;
      if (alertFilter === 'critical') return al.severity === 'critical';
      if (alertFilter === 'emergency') return al.severity === 'emergency';
      if (alertFilter === 'warning') return al.severity === 'warning';
      return true;
    });
  }, [alerts, alertFilter]);

  const bannerStyles =
    banner.tone === 'bad'
      ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-200'
      : banner.tone === 'hot'
      ? 'border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-200'
      : banner.tone === 'warn'
      ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-200'
      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200';

  const latestSessionPnl = pnlHistory[pnlHistory.length - 1]?.sessionPnl ?? currentSessionPnl;
  const chartPnlData = useMemo(
    () =>
      pnlHistory.map((pt) => ({
        ...pt,
        timeLabel: formatTime12h(pt.ts, {
          timeZone: timePrefs.timeZone,
          timeFormat: timePrefs.timeFormat,
          includeSeconds: true,
        }),
      })),
    [pnlHistory, timePrefs.timeFormat, timePrefs.timeZone]
  );

  const chartStrokeColor =
    liveChartMetric === 'equity'
      ? '#A1A1AA'
      : latestSessionPnl >= 0
      ? '#10B981'
      : '#F43F5E';

  const gcPx = symbolPrices['GC'] ?? 2680;
  const clPx = symbolPrices['CL'] ?? 70.5;
  const eurPx = symbolPrices['EURUSD'] ?? 1.085;
  const btcPx = symbolPrices['BTCUSD'] ?? 94500;

  const isDefaultOrder =
    portionOrder.every((id, i) => id === DEFAULT_PORTION_ORDER[i]) &&
    collapsedPortions.simulator === true &&
    !collapsedPortions.summary &&
    !collapsedPortions.accounts &&
    !collapsedPortions.goal_chart &&
    !collapsedPortions.alerts;

  const renderPortionHeader = (id: PortionId, stepIndex: number, rightSlot?: React.ReactNode) => {
    const meta = PORTION_META[id];
    const isCollapsed = Boolean(collapsedPortions[id]);
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === portionOrder.length - 1;

    return (
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {String(stepIndex + 1).padStart(2, '0')}.
            </span>
            <h2 className="text-base lg:text-lg font-bold text-zinc-950 dark:text-white tracking-tight font-display">
              {meta.title}
            </h2>
          </div>
          <p className="text-xs lg:text-sm text-zinc-500 dark:text-zinc-400 pl-7">
            {meta.helper}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {rightSlot}
          {arrangeMode && (
            <>
              <button
                type="button"
                disabled={isFirst}
                onClick={() => movePortion(id, -1)}
                title="Move section up"
                aria-label={`Move ${meta.shortTitle} up`}
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] disabled:opacity-30"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={isLast}
                onClick={() => movePortion(id, 1)}
                title="Move section down"
                aria-label={`Move ${meta.shortTitle} down`}
                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] disabled:opacity-30"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => togglePortionCollapsed(id)}
            aria-label={isCollapsed ? `Open ${meta.shortTitle}` : `Hide ${meta.shortTitle}`}
            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
          >
            {isCollapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Show</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Hide</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  };

  const renderPortion = (id: PortionId, stepIndex: number) => {
    const isCollapsed = Boolean(collapsedPortions[id]);

    if (id === 'summary') {
      return (
        <section key={id} id={`portion-${id}`} className="pg-surface p-5 lg:p-6 space-y-5">
          {renderPortionHeader(
            id,
            stepIndex,
            quotaReached && onOpenBilling ? (
              <button
                type="button"
                onClick={onOpenBilling}
                className="pg-btn-primary min-h-[36px] px-3.5 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                Upgrade Plan
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowAdd((v) => !v)}
                className="pg-btn-primary min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showAdd ? 'Close' : 'Add Account'}</span>
              </button>
            )
          )}

          {!isCollapsed && (
            <div className="space-y-4">
              {/* Asymmetric Architectural Hero Split */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-900/[0.08] dark:divide-white/[0.08] rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] overflow-hidden">
                {/* Left Monumental Equity Readout */}
                <div className="lg:col-span-5 p-5 lg:p-6 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Money</div>
                    <div className="mt-1.5 text-3xl lg:text-4xl font-extrabold pg-kpi-value text-zinc-950 dark:text-white">
                      {fmtUsd(totalEquity)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 pt-1">
                    <span>
                      Today{' '}
                      <strong className={currentSessionPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>
                        {fmtUsdSigned(currentSessionPnl)}
                      </strong>
                    </span>
                    <span>
                      {accounts.length}/{maxAccountsQuota === 999 ? '∞' : maxAccountsQuota} accounts
                    </span>
                  </div>
                </div>

                {/* Right 3 Hairline-Divided Operational KPIs */}
                <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-zinc-900/[0.08] dark:divide-white/[0.08]">
                  <div className="p-5 flex flex-col justify-between">
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Open Trades</div>
                    <div className="mt-2 text-xl lg:text-2xl font-extrabold pg-kpi-value text-zinc-950 dark:text-white truncate">
                      {openPositionsSummary.headline}
                    </div>
                    <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      {openPositionsSummary.detail}
                    </div>
                  </div>

                  <div className="p-5 flex flex-col justify-between">
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Loss Speed Check</div>
                    <div className={`mt-2 text-xl lg:text-2xl font-extrabold pg-kpi-value ${lossSpeedPerSec > 40 ? 'text-rose-500' : 'text-zinc-950 dark:text-white'}`}>
                      ${lossSpeedPerSec.toFixed(0)}/sec
                    </div>
                    <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {unreadAlertCount === 0 ? 'All calm right now' : `${unreadAlertCount} unread alert(s)`}
                    </div>
                  </div>

                  <div className="p-5 flex flex-col justify-between">
                    <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Protection Status</div>
                    <div className="mt-2 text-xl lg:text-2xl font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400">
                      {activeCount}/{accounts.length} Safe
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 truncate">
                      {latency.p99Us > 0 ? `${latency.p99Us} us` : '1.4 us'} · {planTier.replace('_', ' ')}
                    </div>
                  </div>
                </div>
              </div>

              {/* Plain-English status note */}
              <div className={`rounded-xl border px-4 py-3 text-xs lg:text-sm font-medium flex flex-wrap items-center justify-between gap-3 ${bannerStyles}`} role="status" aria-live="polite">
                <div className="flex items-center gap-2.5 min-w-0">
                  {banner.tone === 'ok' ? (
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">{banner.text}</span>
                </div>
                <span className="text-xs font-mono tabular-nums opacity-80">
                  {accounts.length}/{maxAccountsQuota === 999 ? 'Unlimited' : maxAccountsQuota} accounts
                </span>
              </div>

              {/* Add Account Panel */}
              {showAdd && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const chosenSym =
                      newSymbol === '__CUSTOM__'
                        ? customSymbol.trim().toUpperCase() || 'CUSTOM'
                        : newSymbol;
                    const spec = getInstrumentSpec(chosenSym);
                    await onAddAccount({
                      accountName: newName.trim() || 'New Prop Account',
                      firm: newFirm,
                      broker: newBroker,
                      symbol: chosenSym,
                      pointValue: newSymbol === '__CUSTOM__' ? Math.max(0.01, Number(customPointValue)) : spec.pointValue,
                      startBalance: Number(newBal),
                      maxDrawdown: Number(newDd),
                      dailyLossLimit: Number(newDaily),
                    });
                    setShowAdd(false);
                  }}
                  className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3 items-end"
                >
                  <div className="lg:col-span-2">
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">Account Name</label>
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-2 text-sm text-zinc-950 dark:text-white"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">Prop Firm</label>
                    <select
                      value={newFirm}
                      onChange={(e) => setNewFirm(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-2 text-sm text-zinc-950 dark:text-white"
                    >
                      <option>Apex Trader Funding</option>
                      <option>Topstep</option>
                      <option>MyFundedFutures</option>
                      <option>FTMO</option>
                      <option>FundedNext Futures</option>
                      <option>Tradeify</option>
                      <option>Interactive Brokers / Personal</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">Broker</label>
                    <select
                      value={newBroker}
                      onChange={(e) => setNewBroker(e.target.value as BrokerKind)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-2 text-sm text-zinc-950 dark:text-white"
                    >
                      {(['Futures & Prop', 'Forex & CFD', 'Multi-Asset & FIX'] as const).map((cat) => (
                        <optgroup key={cat} label={cat}>
                          {BROKER_ADAPTER_REGISTRY.filter((b) => b.category === cat).map((b) => (
                            <option key={b.kind} value={b.kind}>
                              {b.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">What You Trade</label>
                    <select
                      value={newSymbol}
                      onChange={(e) => setNewSymbol(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-2 text-sm text-zinc-950 dark:text-white"
                    >
                      {ASSET_CLASSES.map((cls) => (
                        <optgroup key={cls} label={cls}>
                          {INSTRUMENTS.filter((i) => i.assetClass === cls).map((inst) => (
                            <option key={inst.symbol} value={inst.symbol}>
                              {inst.symbol} · {inst.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                      <option value="__CUSTOM__">Custom Symbol...</option>
                    </select>
                  </div>
                  {newSymbol === '__CUSTOM__' && (
                    <div className="flex gap-1.5">
                      <div className="w-1/2">
                        <label className="block text-xs text-zinc-500 mb-1">Ticker</label>
                        <input
                          type="text"
                          placeholder="AAPL"
                          value={customSymbol}
                          onChange={(e) => setCustomSymbol(e.target.value)}
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-2 text-sm font-mono text-zinc-950 dark:text-white"
                          required
                        />
                      </div>
                      <div className="w-1/2">
                        <label className="block text-xs text-zinc-500 mb-1">$/Pt</label>
                        <input
                          type="number"
                          min={0.01}
                          step={0.01}
                          value={customPointValue}
                          onChange={(e) => setCustomPointValue(Number(e.target.value))}
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-2 text-sm font-mono text-zinc-950 dark:text-white"
                        />
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">Starting Money</label>
                    <input
                      type="number"
                      value={newBal}
                      onChange={(e) => setNewBal(Number(e.target.value))}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-2 text-sm font-mono text-zinc-950 dark:text-white"
                      min={5000}
                      step={5000}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1">Max Loss / Day Limit</label>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        value={newDd}
                        onChange={(e) => setNewDd(Number(e.target.value))}
                        className="w-1/2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-2 text-sm font-mono text-zinc-950 dark:text-white"
                        min={200}
                      />
                      <input
                        type="number"
                        value={newDaily}
                        onChange={(e) => setNewDaily(Number(e.target.value))}
                        className="w-1/2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-2 text-sm font-mono text-zinc-950 dark:text-white"
                        min={100}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="pg-btn-primary px-4 py-2 text-sm min-h-[40px] whitespace-nowrap shrink-0"
                  >
                    Create
                  </button>
                </form>
              )}
            </div>
          )}
        </section>
      );
    }

    if (id === 'accounts') {
      return (
        <section key={id} id={`portion-${id}`} className="pg-surface p-5 lg:p-6 space-y-5">
          {renderPortionHeader(
            id,
            stepIndex,
            riskTemplates.length > 0 && onQuickApplyTemplate ? (
              <button
                type="button"
                onClick={() => setShowTemplateBar((v) => !v)}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{showTemplateBar ? 'Hide Quick Rules' : 'Apply Safety Preset'}</span>
              </button>
            ) : undefined
          )}

          {!isCollapsed && (
            <div className="space-y-4">
              {/* Optional Quick Risk Template Drawer */}
              {showTemplateBar && riskTemplates.length > 0 && onQuickApplyTemplate && (
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/80 dark:bg-[#141418] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="text-xs font-semibold text-zinc-950 dark:text-white whitespace-nowrap">
                      Pick a Safety Preset:
                    </span>
                    <select
                      aria-label="Select safety preset"
                      value={riskTemplates.some((t) => t.id === quickTemplateId) ? quickTemplateId : riskTemplates[0]?.id || ''}
                      onChange={(e) => setQuickTemplateId(e.target.value)}
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-1.5 text-xs text-zinc-950 dark:text-white min-h-[36px]"
                    >
                      {riskTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} (Max {t.maxContractsPerPosition} contracts · Stop at ${t.sessionLossLimitUsd} loss)
                        </option>
                      ))}
                    </select>
                    {sessionLockStarted && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                        <Lock className="w-3.5 h-3.5" /> Locked for today
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {([1, 2, 3] as const).map((count) => {
                      const subset = accounts.slice(0, count).map((a) => a.id);
                      return (
                        <button
                          key={count}
                          type="button"
                          disabled={accounts.length < count}
                          onClick={async () => {
                            const tid = riskTemplates.some((t) => t.id === quickTemplateId)
                              ? quickTemplateId
                              : riskTemplates[0]?.id;
                            if (!tid) return;
                            const res = await onQuickApplyTemplate(tid, subset);
                            setQuickApplyMsg(res.message || `Applied to ${res.applied} account(s).`);
                          }}
                          className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] disabled:opacity-40 whitespace-nowrap min-h-[36px]"
                        >
                          First {count}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      disabled={accounts.length === 0}
                      onClick={async () => {
                        const tid = riskTemplates.some((t) => t.id === quickTemplateId)
                          ? quickTemplateId
                          : riskTemplates[0]?.id;
                        if (!tid) return;
                        const res = await onQuickApplyTemplate(
                          tid,
                          accounts.map((a) => a.id)
                        );
                        setQuickApplyMsg(res.message || `Applied to ${res.applied} account(s).`);
                      }}
                      className="pg-btn-primary px-3 py-1.5 text-xs disabled:opacity-40 whitespace-nowrap min-h-[36px]"
                    >
                      Apply to All ({accounts.length})
                    </button>
                    {onOpenTemplatesTab && (
                      <button
                        type="button"
                        onClick={onOpenTemplatesTab}
                        className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap min-h-[36px]"
                      >
                        Edit Presets
                      </button>
                    )}
                  </div>
                  {quickApplyMsg && (
                    <div className="w-full text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      {quickApplyMsg}
                    </div>
                  )}
                </div>
              )}

              {/* Clean 2-column grid of easy-to-read Account Cards */}
              <div className={`grid grid-cols-1 ${accounts.length > 1 ? 'xl:grid-cols-2' : ''} gap-4`}>
                {accounts.map((a) => {
                  const u = calcUsage(a.rules, a.state);
                  const lvl = levelFor(u.worst);
                  const pct = Math.min(100, Math.round(u.worst * 100));
                  const ddFl = drawdownFloor(a.rules, a.state);
                  const dFl = dailyFloor(a.rules, a.state);
                  const hotTrig = computeHotTrigger(a);
                  const predRisk = predictiveClose(u.roomDollars, lossSpeedPerSec, 10);
                  const spec = getInstrumentSpec(a.symbol);
                  const currentSymPx = symbolPrices[a.symbol] ?? a.avgPrice;
                  const binding = templateBindings[a.id];
                  const boundTpl = binding ? riskTemplates.find((t) => t.id === binding.templateId) : undefined;
                  const acctLocked = Boolean(boundTpl?.lockWhenTradingStarts && (sessionLockStarted || a.position !== 0));
                  const showDetails = Boolean(expandedAccountIds[a.id]);

                  const barColor =
                    a.status === 'closed' || u.worst >= 0.85
                      ? 'bg-rose-500'
                      : u.worst >= 0.8
                      ? 'bg-orange-500'
                      : u.worst >= 0.7
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';

                  const statusLabel =
                    a.status === 'closed'
                      ? 'Stopped for Today'
                      : a.status === 'quarantined'
                      ? 'Rule Check Needed'
                      : lvl === RiskLevel.EMERGENCY
                      ? 'Danger Zone (No New Trades)'
                      : lvl === RiskLevel.WARNING
                      ? 'Careful (70% Used)'
                      : 'Safe';

                  const statusTone =
                    a.status === 'closed'
                      ? 'text-rose-600 dark:text-rose-400'
                      : lvl === RiskLevel.EMERGENCY
                      ? 'text-orange-600 dark:text-orange-400'
                      : lvl === RiskLevel.WARNING
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400';

                  return (
                    <div
                      key={a.id}
                      className="rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-4 lg:p-5 space-y-4"
                    >
                      {/* Top Row: Name + Balance */}
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold text-zinc-950 dark:text-white truncate font-display">
                              {a.accountName}
                            </h3>
                            <span className={`text-xs font-semibold ${statusTone}`}>· {statusLabel}</span>
                          </div>
                          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-1.5">
                            <span>{a.firm}</span>
                            <span aria-hidden="true">·</span>
                            <span>{a.symbol} ({fmtPx(currentSymPx, spec.decimals)})</span>
                            {boundTpl && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                                  {acctLocked ? <Lock className="w-3 h-3 text-amber-500" /> : <Unlock className="w-3 h-3" />}
                                  <span>{boundTpl.name}</span>
                                </span>
                              </>
                            )}
                          </div>
                          {predRisk && a.status !== 'closed' && (
                            <div className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-rose-500">
                              <Zap className="w-3.5 h-3.5" /> Losing fast — auto-stop ready
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xl font-extrabold font-mono tabular-nums text-zinc-950 dark:text-white">
                            {fmtUsd(a.state.equity)}
                          </div>
                          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                            {a.position === 0
                              ? 'No open trade'
                              : `${a.position > 0 ? 'Long' : 'Short'} ${Math.abs(a.position)} ${a.symbol}`}
                          </div>
                        </div>
                      </div>

                      {/* Simple Safety Meter */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-700 dark:text-zinc-300">
                            Safety Room Left:{' '}
                            <strong className="font-mono tabular-nums text-zinc-950 dark:text-white">
                              {fmtUsd(u.roomDollars)}
                            </strong>
                          </span>
                          <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                            {pct}% limit used
                          </span>
                        </div>
                        <div className="relative h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-150 ${barColor}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      {/* Clean Action Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAccountIds((prev) => ({ ...prev, [a.id]: !prev[a.id] }))
                          }
                          className="text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-emerald-600 dark:hover:text-emerald-400 underline underline-offset-4 whitespace-nowrap"
                        >
                          {showDetails ? 'Hide Stop Loss & Details' : 'Stop Loss, Target & Details'}
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={a.status === 'closed' || a.position === 0}
                            onClick={() => onClosePosition(a.id)}
                            className="rounded-lg border border-emerald-500/35 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap min-h-[36px]"
                          >
                            Take Profit / Close
                          </button>
                          <button
                            type="button"
                            disabled={a.status === 'closed' || a.position === 0}
                            onClick={() => onFlattenAccount(a.id)}
                            className="rounded-lg border border-rose-500/35 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap min-h-[36px]"
                          >
                            Emergency Stop
                          </button>
                        </div>
                      </div>

                      {/* Optional Expandable Details (SL/TP + Exact Floors) */}
                      {showDetails && (
                        <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                            <span>Auto-Stop @ {fmtUsd(hotTrig)}</span>
                            <span>Max Drawdown Floor {fmtUsd(ddFl)}</span>
                            <span>Daily Floor {fmtUsd(dFl)}</span>
                          </div>

                          {a.position !== 0 && a.status !== 'closed' && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <span className="font-mono text-zinc-600 dark:text-zinc-300">
                                Entry {fmtPx(a.avgPrice, spec.decimals)}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="number"
                                  step={spec.tickSize}
                                  placeholder="Stop Loss"
                                  value={bracketDrafts[a.id]?.sl ?? (a.stopLoss != null ? String(a.stopLoss) : '')}
                                  onChange={(e) =>
                                    setBracketDrafts((prev) => ({
                                      ...prev,
                                      [a.id]: {
                                        sl: e.target.value,
                                        tp: prev[a.id]?.tp ?? (a.takeProfit != null ? String(a.takeProfit) : ''),
                                      },
                                    }))
                                  }
                                  className="w-24 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1 font-mono text-rose-500"
                                  aria-label={`Stop loss for ${a.accountName}`}
                                />
                                <input
                                  type="number"
                                  step={spec.tickSize}
                                  placeholder="Target"
                                  value={bracketDrafts[a.id]?.tp ?? (a.takeProfit != null ? String(a.takeProfit) : '')}
                                  onChange={(e) =>
                                    setBracketDrafts((prev) => ({
                                      ...prev,
                                      [a.id]: {
                                        sl: prev[a.id]?.sl ?? (a.stopLoss != null ? String(a.stopLoss) : ''),
                                        tp: e.target.value,
                                      },
                                    }))
                                  }
                                  className="w-24 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1 font-mono text-emerald-600 dark:text-emerald-400"
                                  aria-label={`Take profit for ${a.accountName}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const d = bracketDrafts[a.id];
                                    const slVal = d?.sl !== undefined ? (d.sl.trim() ? Number(d.sl) : null) : a.stopLoss ?? null;
                                    const tpVal = d?.tp !== undefined ? (d.tp.trim() ? Number(d.tp) : null) : a.takeProfit ?? null;
                                    onSetBrackets(a.id, Number.isFinite(slVal) ? slVal : null, Number.isFinite(tpVal) ? tpVal : null);
                                  }}
                                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
                                >
                                  Save SL/TP
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      );
    }

    if (id === 'goal_chart') {
      return (
        <section key={id} id={`portion-${id}`} className="pg-surface p-5 lg:p-6 space-y-5">
          {renderPortionHeader(
            id,
            stepIndex,
            <button
              type="button"
              onClick={() => setShowChecklist((v) => !v)}
              className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
            >
              <ShieldCheck className={`w-3.5 h-3.5 ${readinessPct >= 80 ? 'text-emerald-500' : 'text-amber-500'}`} />
              <span>Readiness {readinessPct}%</span>
            </button>
          )}

          {!isCollapsed && (
            <div className="space-y-4">
              {/* Goal controls & metric switch */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    <Target className="w-4 h-4 text-emerald-500" />
                    <span>Today&apos;s Profit Goal ($)</span>
                    <input
                      type="number"
                      min={50}
                      step={50}
                      disabled={dailyRulesLocked}
                      value={dailyPnlTarget}
                      onChange={(e) => {
                        if (!dailyRulesLocked) {
                          onChangeDailyPnlTarget(Math.max(0, Number(e.target.value)));
                        }
                      }}
                      className="w-24 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs font-mono text-zinc-950 dark:text-white disabled:opacity-65 disabled:cursor-not-allowed"
                    />
                  </label>
                  {dailyRulesLocked && (
                    <button
                      type="button"
                      onClick={() => onOpenDailyRitual?.()}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                    >
                      <Lock className="w-3 h-3" />
                      <span>Locked for today</span>
                    </button>
                  )}
                </div>

                <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
                  <button
                    type="button"
                    onClick={() => setLiveChartMetric('sessionPnl')}
                    className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors ${
                      liveChartMetric === 'sessionPnl'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-zinc-500 hover:text-zinc-950 dark:hover:text-white'
                    }`}
                  >
                    Today&apos;s Profit ($)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveChartMetric('equity')}
                    className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors ${
                      liveChartMetric === 'equity'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-zinc-500 hover:text-zinc-950 dark:hover:text-white'
                    }`}
                  >
                    Total Money ($)
                  </button>
                </div>
              </div>

              {/* Simple Visual Daily Goal Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="font-sans font-medium text-zinc-600 dark:text-zinc-300">
                    {targetReached
                      ? 'Goal Reached! Great job — protect your wins.'
                      : `Progress toward your ${fmtUsd(dailyPnlTarget)} goal`}
                  </span>
                  <span className={targetReached ? 'font-semibold text-emerald-600 dark:text-emerald-400' : 'text-zinc-700 dark:text-zinc-300'}>
                    {fmtUsdSigned(currentSessionPnl)} / {fmtUsd(dailyPnlTarget)} ({targetPct}%)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      currentSessionPnl < 0 ? 'bg-rose-500' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${currentSessionPnl <= 0 ? 0 : targetPct}%` }}
                  />
                </div>
              </div>

              {/* Live Chart */}
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartPnlData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <defs>
                      <linearGradient id="pgLivePnlFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={chartStrokeColor} stopOpacity={0.28} />
                        <stop offset="95%" stopColor={chartStrokeColor} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(161,161,170,0.16)" vertical={false} />
                    <XAxis
                      dataKey="timeLabel"
                      tick={{ fontSize: 11, fill: '#A1A1AA' }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      tickFormatter={(v) => fmtUsd(Number(v))}
                      tick={{ fontSize: 11, fill: '#A1A1AA' }}
                      axisLine={false}
                      tickLine={false}
                      width={62}
                      domain={['auto', 'auto']}
                    />
                    {liveChartMetric === 'sessionPnl' && (
                      <>
                        <ReferenceLine y={0} stroke="#71717A" strokeDasharray="3 3" strokeOpacity={0.6} />
                        {dailyPnlTarget > 0 && (
                          <ReferenceLine
                            y={dailyPnlTarget}
                            stroke="#10B981"
                            strokeDasharray="4 4"
                            strokeWidth={1.5}
                            label={{ value: `Goal $${dailyPnlTarget}`, position: 'insideTopRight', fill: '#10B981', fontSize: 10 }}
                          />
                        )}
                      </>
                    )}
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111114',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '12px',
                        fontSize: '12px',
                        color: '#FAFAFA',
                      }}
                      formatter={(value) => [
                        liveChartMetric === 'sessionPnl'
                          ? fmtUsdSigned(Number(value ?? 0))
                          : fmtUsd(Number(value ?? 0)),
                        liveChartMetric === 'sessionPnl' ? "Today's Profit" : 'Total Money',
                      ]}
                      labelFormatter={(label, payload) => {
                        const pt = payload?.[0]?.payload as LivePnlPoint | undefined;
                        if (!pt) return String(label);
                        return `${pt.timeLabel} · NQ ${fmtPx(pt.marketPrice)}`;
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey={liveChartMetric}
                      stroke={chartStrokeColor}
                      strokeWidth={2}
                      fill="url(#pgLivePnlFill)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Optional Pre-Trade Readiness Checklist */}
              {showChecklist && (
                <div className="pt-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-3">
                  <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    Before You Trade Today ({readinessPct}% Ready)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {checklist.map((item) => (
                      <label
                        key={item.id}
                        className="flex items-center gap-2 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-3 py-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={item.checked}
                          onChange={() =>
                            setChecklist((prev) =>
                              prev.map((c) => (c.id === item.id ? { ...c, checked: !c.checked } : c))
                            )
                          }
                          className="accent-emerald-600"
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={sessionBias}
                    onChange={(e) => setSessionBias(e.target.value)}
                    placeholder="Write your simple plan for today..."
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-zinc-950 dark:text-white"
                  />
                </div>
              )}
            </div>
          )}
        </section>
      );
    }

    if (id === 'alerts') {
      return (
        <section key={id} id={`portion-${id}`} className="pg-surface p-5 lg:p-6 space-y-4">
          {renderPortionHeader(
            id,
            stepIndex,
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleSound}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  soundEnabled
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300'
                }`}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
              </button>
              <button
                type="button"
                onClick={onToggleBrowserNotify}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  browserNotifyEnabled
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300'
                }`}
              >
                {browserNotifyEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                <span>{browserNotifyEnabled ? 'Alerts On' : 'Enable Alerts'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAlertSetup((v) => !v)}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{showAlertSetup ? 'Hide Setup' : 'Phone & Rules'}</span>
              </button>
            </div>
          )}

          {!isCollapsed && (
            <div className="space-y-4">
              {/* Filter strip + quick test */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap rounded-xl bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
                  {(['all', 'unread', 'critical', 'emergency', 'warning'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setAlertFilter(f)}
                      className={`px-2.5 py-1 rounded-lg font-medium capitalize whitespace-nowrap ${
                        alertFilter === f
                          ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {f === 'all' ? 'All' : f === 'unread' ? `Unread (${unreadAlertCount})` : f}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onTriggerTestAlert}
                    className="rounded-lg bg-amber-500/15 border border-amber-500/30 px-2.5 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap"
                  >
                    Test Alert
                  </button>
                  {unreadAlertCount > 0 && (
                    <button
                      type="button"
                      onClick={onAckAllAlerts}
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
                    >
                      Mark All Read
                    </button>
                  )}
                  {alerts.some((a) => a.acked) && (
                    <button
                      type="button"
                      onClick={onClearAckedAlerts}
                      className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 whitespace-nowrap"
                    >
                      Clear Read
                    </button>
                  )}
                </div>
              </div>

              {/* Clean Alert Feed */}
              {filteredAlerts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Everything looks safe! No alerts matching this filter right now.
                </div>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {filteredAlerts.map((al) => {
                    const sevColor =
                      al.severity === 'critical'
                        ? 'text-rose-600 dark:text-rose-400'
                        : al.severity === 'emergency'
                        ? 'text-orange-600 dark:text-orange-400'
                        : 'text-amber-600 dark:text-amber-400';
                    return (
                      <div
                        key={al.id}
                        className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                          al.acked
                            ? 'border-zinc-900/[0.06] dark:border-white/[0.06] bg-zinc-50/40 dark:bg-[#141418]/40 opacity-65'
                            : 'border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/80 dark:bg-[#141418]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${sevColor}`} />
                          <span className={`font-semibold capitalize ${sevColor}`}>{al.severity}</span>
                          <span className="text-zinc-800 dark:text-zinc-200 truncate">{al.message}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                            {formatTimeWithTz(al.createdAtMs, {
                              timeZone: timePrefs.timeZone,
                              timeFormat: timePrefs.timeFormat,
                            })}
                          </span>
                          {!al.acked && (
                            <button
                              type="button"
                              onClick={() => onAckAlert(al.id)}
                              className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2 py-1 font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05]"
                            >
                              Got it
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Collapsible Phone / Telegram / Custom Rules Setup */}
              {showAlertSetup && (
                <div className="pt-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-4">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const ok = await onSaveAlertWebhook(webhookDraft, {
                        telegramBotToken: telegramTokenDraft,
                        telegramChatId: telegramChatDraft,
                        smsPhoneNumber: smsPhoneDraft,
                      });
                      setWebhookSavedMsg(ok ? 'Saved phone & message settings' : 'Could not save settings');
                      setTimeout(() => setWebhookSavedMsg(''), 3000);
                    }}
                    className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                        Send Alerts to Your Phone or Chat App (Optional)
                      </span>
                      {webhookSavedMsg && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">{webhookSavedMsg}</span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <input
                        type="url"
                        value={webhookDraft}
                        onChange={(e) => setWebhookDraft(e.target.value)}
                        placeholder="Discord / Slack Webhook URL"
                        className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-zinc-950 dark:text-white"
                      />
                      <input
                        type="text"
                        value={telegramTokenDraft}
                        onChange={(e) => setTelegramTokenDraft(e.target.value)}
                        placeholder="Telegram Bot Token"
                        className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-zinc-950 dark:text-white"
                      />
                      <input
                        type="text"
                        value={telegramChatDraft}
                        onChange={(e) => setTelegramChatDraft(e.target.value)}
                        placeholder="Telegram Chat ID"
                        className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-zinc-950 dark:text-white"
                      />
                      <div className="flex gap-2">
                        <input
                          type="tel"
                          value={smsPhoneDraft}
                          onChange={(e) => setSmsPhoneDraft(e.target.value)}
                          placeholder="SMS +15551234567"
                          className="flex-1 min-w-0 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-zinc-950 dark:text-white"
                        />
                        <button
                          type="submit"
                          className="pg-btn-primary px-3 py-1.5 whitespace-nowrap shrink-0"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </form>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onAddAlertRule({
                        label: ruleLabel.trim() || `${METRIC_LABELS[ruleMetric]} >= ${ruleThreshold}`,
                        accountId: ruleAccountId,
                        metric: ruleMetric,
                        threshold: Number(ruleThreshold),
                        severity: ruleSeverity,
                        enabled: true,
                        cooldownSec: 20,
                      });
                      setRuleLabel('');
                    }}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs"
                  >
                    <div className="lg:col-span-2">
                      <label className="block text-zinc-500 dark:text-zinc-400 mb-1">Custom Alert Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Early 65% Warning"
                        value={ruleLabel}
                        onChange={(e) => setRuleLabel(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-zinc-950 dark:text-white"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-500 dark:text-zinc-400 mb-1">Which Account</label>
                      <select
                        value={ruleAccountId}
                        onChange={(e) => setRuleAccountId(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-zinc-950 dark:text-white"
                      >
                        <option value="ALL">All Accounts</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.accountName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-zinc-500 dark:text-zinc-400 mb-1">When to Trigger</label>
                      <select
                        value={ruleMetric}
                        onChange={(e) => setRuleMetric(e.target.value as RiskAlertRule['metric'])}
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-zinc-950 dark:text-white"
                      >
                        <option value="limit_pct">Loss Limit Used (%)</option>
                        <option value="daily_loss_usd">Daily Loss ($)</option>
                        <option value="loss_velocity">Loss Speed ($/s)</option>
                        <option value="equity_floor">Balance Below ($)</option>
                      </select>
                    </div>
                    <div className="flex gap-1.5">
                      <div className="w-1/2">
                        <label className="block text-zinc-500 dark:text-zinc-400 mb-1">Number</label>
                        <input
                          type="number"
                          value={ruleThreshold}
                          onChange={(e) => setRuleThreshold(Number(e.target.value))}
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-zinc-950 dark:text-white"
                        />
                      </div>
                      <div className="w-1/2">
                        <label className="block text-zinc-500 dark:text-zinc-400 mb-1">Level</label>
                        <select
                          value={ruleSeverity}
                          onChange={(e) => setRuleSeverity(e.target.value as AlertSeverity)}
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-zinc-950 dark:text-white"
                        >
                          <option value="warning">Warning</option>
                          <option value="emergency">Urgent</option>
                          <option value="critical">Critical</option>
                        </select>
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="pg-btn-primary px-3 py-1.5 min-h-[34px] whitespace-nowrap"
                    >
                      Add Alert Rule
                    </button>
                  </form>

                  {alertRules.length > 0 && (
                    <div className="space-y-1.5">
                      {alertRules.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#18181C] px-3 py-2 text-xs"
                        >
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={r.enabled}
                              onChange={() => onToggleAlertRule(r.id)}
                              className="accent-emerald-600"
                            />
                            <span className="font-medium text-zinc-800 dark:text-zinc-200">{r.label}</span>
                            <span className="text-zinc-500 font-mono">
                              ({METRIC_LABELS[r.metric]} ≥ {r.threshold})
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => onDeleteAlertRule(r.id)}
                            aria-label="Delete rule"
                            className="text-zinc-400 hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      );
    }

    // Portion 5: Practice Market Simulator
    return (
      <section key={id} id={`portion-${id}`} className="pg-surface p-5 lg:p-6 space-y-4">
        {renderPortionHeader(id, stepIndex)}

        {!isCollapsed && (
          <div className="space-y-4 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                <span className="font-sans font-semibold text-zinc-900 dark:text-zinc-100">Live Prices:</span>
                <span>NQ {fmtPx(marketPrice)}</span>
                <span>·</span>
                <span>ES {fmtPx(esPrice)}</span>
                <span>·</span>
                <span>Gold {fmtPx(gcPx)}</span>
                <span>·</span>
                <span>Oil {fmtPx(clPx)}</span>
                <span>·</span>
                <span>EUR {fmtPx(eurPx, 4)}</span>
                <span>·</span>
                <span>BTC {fmtUsd(btcPx)}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08]">
                  {(['normal', 'trend_up', 'flash_drop', 'volatile'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => onChangeRegime(r)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                        regime === r
                          ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                          : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white'
                      }`}
                    >
                      {r === 'normal'
                        ? 'Normal'
                        : r === 'trend_up'
                        ? 'Go Up'
                        : r === 'flash_drop'
                        ? 'Crash'
                        : 'Wild'}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={onToggleStream}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap min-h-[36px]"
                >
                  {streaming ? 'Pause Prices' : 'Resume Prices'}
                </button>
                <button
                  type="button"
                  onClick={onReplayDrop}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap min-h-[36px]"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Test Crash Protection</span>
                </button>
                <button
                  type="button"
                  onClick={onResetAccounts}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap min-h-[36px]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Practice Day</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-3.5">
              <span className="text-xs font-medium text-rose-600 dark:text-rose-400">Move Price Down</span>
              <input
                type="range"
                aria-label="Manual market price slider"
                min={20850}
                max={21050}
                step={0.25}
                value={Math.min(21050, Math.max(20850, marketPrice))}
                onChange={(e) => onManualPrice(Number(e.target.value))}
                className="flex-1 min-w-[160px] accent-emerald-500 cursor-pointer h-2"
              />
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Move Price Up</span>
              <div className="flex flex-wrap items-center gap-2 text-xs border-l border-zinc-900/[0.08] dark:border-white/[0.08] pl-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                  <input
                    type="checkbox"
                    disabled={dailyRulesLocked}
                    checked={eodFlattenEnabled}
                    onChange={(e) => {
                      if (!dailyRulesLocked) onToggleEodFlatten(e.target.checked);
                    }}
                    className="accent-emerald-600 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <span>Auto-Stop at Market Close</span>
                </label>
                <input
                  type="time"
                  disabled={dailyRulesLocked}
                  value={eodCutoffEt}
                  onChange={(e) => {
                    if (!dailyRulesLocked) onChangeEodCutoffEt(e.target.value);
                  }}
                  aria-label="End of session auto flatten time ET"
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-65 disabled:cursor-not-allowed"
                />
                <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                  {formatEtHmInPrefs(eodCutoffEt, {
                    includeTz: true,
                    timeZone: timePrefs.timeZone,
                    timeFormat: timePrefs.timeFormat,
                  })}
                </span>
                {dailyRulesLocked && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    <Lock className="w-3 h-3" />
                    <span>Locked</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-5">
      {/* Clean Order & Layout Bar ("Arrangeable & In Order") */}
      <div className="pg-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 mr-1">
            Sections in order:
          </span>
          {portionOrder.map((id, idx) => {
            const meta = PORTION_META[id];
            const isHidden = Boolean(collapsedPortions[id]);
            return (
              <a
                key={id}
                href={`#portion-${id}`}
                onClick={(e) => {
                  e.preventDefault();
                  if (isHidden) togglePortionCollapsed(id);
                  const el = document.getElementById(`portion-${id}`);
                  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  isHidden
                    ? 'text-zinc-400 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300'
                    : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-800 dark:text-zinc-200 hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-400'
                }`}
              >
                <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span>{meta.shortTitle}</span>
              </a>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setArrangeMode((v) => !v)}
            className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              arrangeMode
                ? 'border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                : 'border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{arrangeMode ? 'Done Arranging' : 'Arrange Order'}</span>
          </button>
          {!isDefaultOrder && (
            <button
              type="button"
              onClick={resetLayout}
              className="min-h-[34px] rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white whitespace-nowrap"
            >
              Reset Order
            </button>
          )}
        </div>
      </div>

      {/* Render Portions in User's Exact Chosen Order */}
      {portionOrder.map((id, idx) => renderPortion(id, idx))}
    </div>
  );
};
