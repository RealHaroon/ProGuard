import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from './services/apiClient';
import {
  BarChart3,
  BookCheck,
  Bot,
  Calculator,
  CalendarOff,
  CopyCheck,
  FileCheck2,
  Lock,
  Menu,
  Moon,
  Newspaper,
  NotebookPen,
  Radio,
  Server,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingUp,
  Trophy,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { signInWithGoogle, signOutUser } from './firebase';
import {
  DEFAULT_DISCIPLINE_RULES,
  DEFAULT_RISK_ALERT_RULES,
  ECONOMIC_EVENTS,
  INITIAL_ACCOUNTS,
  INITIAL_PAYOUTS,
  INITIAL_RAW_TRADES,
  INITIAL_TRADE_ANNOTATIONS,
  nowVerifiedTimestampIso,
  REAL_FIRM_RULEBOOK,
  TODAY_ISO,
} from './engine/defaultData';
import { dispatchBrowserRiskNotification, playRiskAlertChime } from './engine/alertSound';
import { evaluateDiscipline } from './engine/copierAndDiscipline';
import { deriveSymbolPrices, getInstrumentSpec } from './engine/instruments';
import { buildChainedLedger, computeEntryHash, GENESIS_HASH, sha256Hex, verifyLedgerChain } from './engine/ledger';
import { calcUsage, SpeedTracker } from './engine/riskEngine';
import { formatEtHmInPrefs, formatTime12h, useTimePrefs } from './engine/timeFormat';
import {
  AccountTemplateBinding,
  evaluateTemplateTickGuard,
  PREBUILT_RISK_TEMPLATES,
  RiskTemplate,
} from './engine/riskTemplates';
import {
  AccountStatus,
  AlertEscalationItem,
  AlertSeverity,
  AuditLogRecord,
  BillingCycle,
  BrokerKind,
  CopierAccountResult,
  CopierMode,
  DailySessionRitualRecord,
  DisciplineRules,
  EconomicEvent,
  FirmRuleRecord,
  ImmutableAuditCategory,
  ImmutableAuditEntry,
  ImmutableAuditOutcome,
  LatencySnapshot,
  LedgerEntryRecord,
  LivePnlPoint,
  OrderRequest,
  PayoutRecord,
  PlanTier,
  RiskAlertRule,
  RiskLevel,
  ShareAuditEvent,
  ShareLinkRecord,
  TradeAnnotation,
  TradingAccount,
  UserProfileRecord,
} from './engine/types';
import {
  appendAuditLogCloud,
  appendLedgerEntryCloud,
  createPayoutCloud,
  saveAccountCloud,
  saveFirmRuleCloud,
  saveShareLinkCloud,
  updateUserProfileCloud,
} from './services/firestoreSync';
import { brokerExecutionRouter, getBrokerConnector } from './services/brokerAdapters';
import { orderService } from './services/orderService';
import { riskService } from './services/riskService';
import { useFirestoreConnection, useOwnerWorkspace } from './hooks/useOwnerWorkspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { TimezoneClockMenu } from './components/TimezoneClockMenu';
import { RiskConsoleView } from './components/RiskConsoleView';
import { CopierView } from './components/CopierView';
import { MarketAndReplayView } from './components/MarketAndReplayView';
import { LedgerAndSharingView } from './components/LedgerAndSharingView';
import { JournalAndPayoutsView, ManualTradeDraft } from './components/JournalAndPayoutsView';
import { RulesAndWatcherView } from './components/RulesAndWatcherView';
import { InfraAndBrokersView } from './components/InfraAndBrokersView';
import { AccountBillingLegalView } from './components/AccountBillingLegalView';
import { PerformanceOverview } from './components/PerformanceOverview';
import { TraderToolkitView } from './components/TraderToolkitView';
import { FirmLeaderboardView } from './components/FirmLeaderboardView';
import { PublicSharePortal } from './components/PublicSharePortal';
import { CommunityMentorView } from './components/CommunityMentorView';
import { AgentTeamView } from './components/AgentTeamView';
import { AICopilotModal } from './components/AICopilotModal';
import { RiskTemplatesView } from './components/RiskTemplatesView';
import { ImmutableAuditLogView } from './components/ImmutableAuditLogView';
import { NewsAgentsView } from './components/NewsAgentsView';
import { TradeZellaJournalView } from './components/TradeZellaJournalView';
import { DailySessionRitualModal } from './components/DailySessionRitualModal';
import { DemoSafetyProvider, useDemoSafety } from './providers/DemoSafetyProvider';

function getTodayDateKeyInTz(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

type TabKey =
  | 'console'
  | 'templates'
  | 'performance'
  | 'copier'
  | 'toolkit'
  | 'journaling'
  | 'market'
  | 'news'
  | 'ledger'
  | 'audit'
  | 'journal'
  | 'rules'
  | 'leaderboard'
  | 'infra'
  | 'agents'
  | 'community'
  | 'account';
type SectionKey = 'home' | 'trading' | 'journaling' | 'news_market' | 'history' | 'setup';

interface NavSection {
  key: SectionKey;
  num: string;
  label: string;
  shortLabel: string;
  subtitle: string;
  defaultTab: TabKey;
  icon: React.ComponentType<{ className?: string }>;
}

const PLAN_ACCOUNT_LIMITS: Record<PlanTier, number> = {
  free: 1,
  starter: 3,
  funded_pro: 15,
  desk: 999,
};

const NAV_SECTIONS: NavSection[] = [
  {
    key: 'home',
    num: '01',
    label: 'Home Overview',
    shortLabel: 'Home',
    subtitle: 'Money, accounts & daily goal',
    defaultTab: 'console',
    icon: ShieldAlert,
  },
  {
    key: 'trading',
    num: '02',
    label: 'Trade & Protect',
    shortLabel: 'Trade',
    subtitle: 'Copier, presets & calculators',
    defaultTab: 'copier',
    icon: CopyCheck,
  },
  {
    key: 'journaling',
    num: '03',
    label: 'Journaling',
    shortLabel: 'Journal',
    subtitle: 'Calendar, notes & playbooks',
    defaultTab: 'journaling',
    icon: NotebookPen,
  },
  {
    key: 'news_market',
    num: '04',
    label: 'News & Market',
    shortLabel: 'News',
    subtitle: '24/7 news & calendar',
    defaultTab: 'news',
    icon: Newspaper,
  },
  {
    key: 'history',
    num: '05',
    label: 'Results & History',
    shortLabel: 'Stats',
    subtitle: 'Charts, payouts & proof log',
    defaultTab: 'performance',
    icon: TrendingUp,
  },
  {
    key: 'setup',
    num: '06',
    label: 'Rules & Setup',
    shortLabel: 'Setup',
    subtitle: 'Firms, brokers, AI & profile',
    defaultTab: 'rules',
    icon: SlidersHorizontal,
  },
];

const NAV_ITEMS: Array<{
  key: TabKey;
  section: SectionKey;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'console',
    section: 'home',
    label: 'Home Dashboard',
    shortLabel: 'Home',
    description: 'Check your total money, see how safe each account is, and arrange your page sections.',
    icon: ShieldAlert,
  },
  {
    key: 'copier',
    section: 'trading',
    label: 'Trade Copier',
    shortLabel: 'Copier',
    description: 'Place one trade and copy it safely across all selected prop accounts at once.',
    icon: CopyCheck,
  },
  {
    key: 'templates',
    section: 'trading',
    label: 'Safety Presets',
    shortLabel: 'Presets',
    description: 'Pick ready-made safety rules so you never lose too much or over-trade in a day.',
    icon: SlidersHorizontal,
  },
  {
    key: 'toolkit',
    section: 'trading',
    label: 'Trade Calculators',
    shortLabel: 'Tools',
    description: 'Find out the exact safe contract size before you enter any trade.',
    icon: Calculator,
  },
  {
    key: 'journaling',
    section: 'journaling',
    label: 'Trade Journaling',
    shortLabel: 'Journal',
    description: 'Interactive profit calendar, daily reflection notebook, trade reviews, playbooks, and mistake tracking.',
    icon: NotebookPen,
  },
  {
    key: 'news',
    section: 'news_market',
    label: '24/7 News Agents',
    shortLabel: 'News',
    description: 'Live market headlines ranked by impact so sudden news never surprises you.',
    icon: Newspaper,
  },
  {
    key: 'market',
    section: 'news_market',
    label: 'Calendar & Replay',
    shortLabel: 'Market',
    description: 'Check upcoming economic news times and replay price moves step by step.',
    icon: Radio,
  },
  {
    key: 'performance',
    section: 'history',
    label: 'Charts & Stats',
    shortLabel: 'Charts',
    description: 'Easy-to-read graphs showing win rate, best trading hours, and profit growth.',
    icon: TrendingUp,
  },
  {
    key: 'journal',
    section: 'history',
    label: 'Payouts & Pass Odds',
    shortLabel: 'Payouts',
    description: 'Track prop-firm payouts, challenge expenses, and probability of passing.',
    icon: BarChart3,
  },
  {
    key: 'ledger',
    section: 'history',
    label: 'Verified Ledger',
    shortLabel: 'Ledger',
    description: 'Tamper-proof trade record that you can share with mentors or investors.',
    icon: ShieldCheck,
  },
  {
    key: 'audit',
    section: 'history',
    label: 'Safety Audit Log',
    shortLabel: 'Audit Log',
    description: 'Permanent record showing every blocked rule break and money saved.',
    icon: FileCheck2,
  },
  {
    key: 'rules',
    section: 'setup',
    label: 'Prop Firm Rules',
    shortLabel: 'Firm Rules',
    description: 'Live checklist of Apex, Topstep, FTMO, and other firm rules monitored hourly.',
    icon: BookCheck,
  },
  {
    key: 'leaderboard',
    section: 'setup',
    label: 'Compare Prop Firms',
    shortLabel: 'Compare',
    description: 'Side-by-side comparison of prop firm payouts, rules, and pass rates.',
    icon: Trophy,
  },
  {
    key: 'infra',
    section: 'setup',
    label: 'Brokers & Cloud',
    shortLabel: 'Brokers',
    description: 'Connect your broker accounts so safety protection works even if your PC shuts off.',
    icon: Server,
  },
  {
    key: 'agents',
    section: 'setup',
    label: 'AI Helpers (20)',
    shortLabel: 'AI Team',
    description: 'Specialized AI team members that review risk, payouts, and daily plans.',
    icon: Bot,
  },
  {
    key: 'community',
    section: 'setup',
    label: 'Mentor & Community',
    shortLabel: 'Community',
    description: 'Step-by-step checklists, mentor reviews, and trader discipline guides.',
    icon: Users,
  },
  {
    key: 'account',
    section: 'setup',
    label: 'My Account & Plan',
    shortLabel: 'Account',
    description: 'Manage your sign-in, subscription plan, and legal preferences.',
    icon: UserCircle2,
  },
];

function ProGuardApp() {
  const { demoMode, marketDataLabel } = useDemoSafety();
  const timePrefs = useTimePrefs();
  const [dayClockMs, setDayClockMs] = useState(() => Date.now());
  const todayDateKey = (() => {
    void dayClockMs;
    return getTodayDateKeyInTz(timePrefs.timeZone);
  })();
  const [publicShareToken, setPublicShareToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('share');
  });
  const [dailyRitual, setDailyRitual] = useState<DailySessionRitualRecord | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const key = getTodayDateKeyInTz(timePrefs.timeZone);
      const raw = localStorage.getItem(`proguard_daily_ritual_v1_${key}`);
      return raw ? (JSON.parse(raw) as DailySessionRitualRecord) : null;
    } catch {
      return null;
    }
  });
  const [ritualModalOpen, setRitualModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('console');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [newsFlashTs, setNewsFlashTs] = useState(0);
  const [sessionLockoutUntilMs, setSessionLockoutUntilMs] = useState<number | null>(null);

  // Firebase Auth + Firestore state
  const [profile, setProfile] = useState<UserProfileRecord>({
    uid: 'local-session',
    email: '',
    displayName: 'ProGuard Trader',
    planTier: 'free',
    billingCycle: 'monthly',
    subscriptionStatus: 'active',
  });

  // Core trading & risk state
  const [accounts, setAccounts] = useState<TradingAccount[]>(INITIAL_ACCOUNTS);
  const [firmRules, setFirmRules] = useState<FirmRuleRecord[]>(REAL_FIRM_RULEBOOK);
  const [payouts, setPayouts] = useState<PayoutRecord[]>(INITIAL_PAYOUTS);
  const [ledger, setLedger] = useState<LedgerEntryRecord[]>([]);
  const [originalLedgerSnapshot, setOriginalLedgerSnapshot] = useState<LedgerEntryRecord[]>([]);
  const [chainValid, setChainValid] = useState(true);
  const [brokenIndex, setBrokenIndex] = useState<number | null>(null);
  const [headHash, setHeadHash] = useState(GENESIS_HASH);

  // Market stream & latency telemetry
  const [marketPrice, setMarketPrice] = useState(21000.0);
  const [esPrice, setEsPrice] = useState(5980.0);
  const [streaming, setStreaming] = useState(true);
  const [marketDataSource, setMarketDataSource] = useState(marketDataLabel);
  const [lastMarketTickIso, setLastMarketTickIso] = useState(() => new Date().toISOString());
  const [regime, setRegime] = useState<'normal' | 'trend_up' | 'flash_drop' | 'volatile'>('normal');
  const [priceHistory, setPriceHistory] = useState<Array<{ ts: number; price: number }>>([
    { ts: Date.now() - 4000, price: 20998.5 },
    { ts: Date.now() - 3000, price: 20999.25 },
    { ts: Date.now() - 2000, price: 21000.75 },
    { ts: Date.now() - 1000, price: 21000.0 },
  ]);
  const [latency, setLatency] = useState<LatencySnapshot>({
    count: 0,
    p50Us: 1.4,
    p99Us: 3.1,
    maxUs: 6.8,
    lastTickIso: new Date().toISOString(),
  });
  const [lossSpeedPerSec, setLossSpeedPerSec] = useState(0);
  const speedTrackerRef = useRef(new SpeedTracker(5));

  // Copier, Discipline, Alerts, Live P&L History, Share Links, Audit Log
  const [killSwitchLocked, setKillSwitchLocked] = useState(false);
  const [copierMode, setCopierMode] = useState<CopierMode>('cloud');
  const [localBridgeUrl, setLocalBridgeUrl] = useState('http://127.0.0.1:8787');
  const [eodFlattenEnabled, setEodFlattenEnabled] = useState(true);
  const [eodCutoffEt, setEodCutoffEt] = useState('16:55');
  const [alertWebhookUrl, setAlertWebhookUrl] = useState('');
  const externalAlertsReady = useRef(false);
  const [economicEvents, setEconomicEvents] = useState<EconomicEvent[]>(ECONOMIC_EVENTS);
  const [calendarSource, setCalendarSource] = useState<'live_feed' | 'fallback_schedule' | 'default'>('default');
  const [disciplineRules, setDisciplineRules] = useState<DisciplineRules>(DEFAULT_DISCIPLINE_RULES);
  const [lastCopierResults, setLastCopierResults] = useState<CopierAccountResult[]>([]);
  const [alerts, setAlerts] = useState<AlertEscalationItem[]>([]);
  const [alertRules, setAlertRules] = useState<RiskAlertRule[]>(DEFAULT_RISK_ALERT_RULES);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [browserNotifyEnabled, setBrowserNotifyEnabled] = useState(false);
  const [dailyPnlTarget, setDailyPnlTarget] = useState(1000);
  const [annotations, setAnnotations] = useState<Record<string, TradeAnnotation>>(() => {
    try {
      const saved = localStorage.getItem('proguard_trade_annotations');
      const parsed = saved ? (JSON.parse(saved) as Record<string, TradeAnnotation>) : {};
      return { ...INITIAL_TRADE_ANNOTATIONS, ...parsed };
    } catch {
      return { ...INITIAL_TRADE_ANNOTATIONS };
    }
  });
  const [pnlHistory, setPnlHistory] = useState<LivePnlPoint[]>(() => {
    const startEq = INITIAL_ACCOUNTS.reduce((s, a) => s + a.state.equity, 0);
    const startDay = INITIAL_ACCOUNTS.reduce((s, a) => s + a.state.dayStartBalance, 0);
    const now = Date.now();
    return [
      {
        ts: now,
        timeLabel: formatTime12h(now, { includeSeconds: true }),
        sessionPnl: Math.round((startEq - startDay) * 100) / 100,
        equity: startEq,
        marketPrice: 21000.0,
      },
    ];
  });
  const [banner, setBanner] = useState<{ text: string; tone: 'ok' | 'warn' | 'hot' | 'bad' }>({
    text: 'All accounts protected inside firm drawdown & daily limits.',
    tone: 'ok',
  });
  const [shareLinks, setShareLinks] = useState<ShareLinkRecord[]>([]);
  const [shareAudit, setShareAudit] = useState<ShareAuditEvent[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([
    {
      id: 'aud-init',
      category: 'broker_conformance',
      summary: 'Initialized ProGuard Risk Engine & Verified 6 Firm Rulesets',
      latencyUs: 2.1,
      timestampIso: new Date().toISOString(),
    },
  ]);

  const ledgerRef = useRef<LedgerEntryRecord[]>(ledger);
  const dropTimerRef = useRef<number | null>(null);
  const localFlattenRequests = useRef(new Set<string>());
  const accountsRef = useRef<TradingAccount[]>(accounts);
  const firmRulesRef = useRef<FirmRuleRecord[]>(firmRules);
  const alertRulesRef = useRef<RiskAlertRule[]>(alertRules);
  const soundEnabledRef = useRef(soundEnabled);
  const browserNotifyEnabledRef = useRef(browserNotifyEnabled);
  const dailyPnlTargetRef = useRef(dailyPnlTarget);
  const dailyTargetAlertedRef = useRef(false);
  const esPriceRef = useRef(esPrice);
  const eodTriggeredDateRef = useRef('');
  const streamingRef = useRef(streaming);
  const ruleVerifyInFlightRef = useRef(false);
  const [lastHourlyRuleVerifyAt, setLastHourlyRuleVerifyAt] = useState<string | null>(null);
  const [autoHourlyRuleVerify, setAutoHourlyRuleVerify] = useState(true);

  // Reusable Risk Templates & Mid-Session Lock state
  const [riskTemplates, setRiskTemplates] = useState<RiskTemplate[]>(PREBUILT_RISK_TEMPLATES);
  const [templateBindings, setTemplateBindings] = useState<Record<string, AccountTemplateBinding>>({});
  const [sessionLockStarted, setSessionLockStarted] = useState(false);
  const [sessionStartMs, setSessionStartMs] = useState<number>(() => Date.now());
  const riskTemplatesRef = useRef<RiskTemplate[]>(riskTemplates);
  const templateBindingsRef = useRef<Record<string, AccountTemplateBinding>>(templateBindings);
  const sessionLockStartedRef = useRef(sessionLockStarted);
  const sessionStartMsRef = useRef(sessionStartMs);

  // Permanent Append-Only SHA-256 Immutable Audit Log state
  const [immutableAudit, setImmutableAudit] = useState<ImmutableAuditEntry[]>([]);
  const [immutableAuditChainValid, setImmutableAuditChainValid] = useState(true);
  const [immutableAuditBrokenIndex, setImmutableAuditBrokenIndex] = useState<number | null>(null);
  const [immutableAuditHeadHash, setImmutableAuditHeadHash] = useState(GENESIS_HASH);
  const [immutableAuditSavedUsd, setImmutableAuditSavedUsd] = useState(0);
  const firestoreStatus = useFirestoreConnection();
  const user = useOwnerWorkspace({
    onIdentity: (owner) => setProfile((prev) => ({
      ...prev,
      uid: owner.uid,
      email: owner.email || '',
      displayName: owner.displayName || owner.email || 'ProGuard Trader',
    })),
    onProfile: (value) => setProfile((prev) => ({ ...prev, ...value })),
    onAccounts: setAccounts,
    onLedger: (cloudLedger) => {
      setLedger(cloudLedger);
      setOriginalLedgerSnapshot(cloudLedger);
      void verifyLedgerChain(cloudLedger).then((result) => {
        setChainValid(result.valid);
        setBrokenIndex(result.brokenIndex);
        setHeadHash(result.headHash);
      });
    },
    onPayouts: setPayouts,
    onFirmRules: setFirmRules,
  });

  useEffect(() => {
    riskTemplatesRef.current = riskTemplates;
  }, [riskTemplates]);

  useEffect(() => {
    templateBindingsRef.current = templateBindings;
  }, [templateBindings]);

  useEffect(() => {
    sessionLockStartedRef.current = sessionLockStarted;
  }, [sessionLockStarted]);

  useEffect(() => {
    sessionStartMsRef.current = sessionStartMs;
  }, [sessionStartMs]);

  useEffect(() => {
    streamingRef.current = streaming;
  }, [streaming]);

  useEffect(() => {
    ledgerRef.current = ledger;
  }, [ledger]);

  useEffect(() => {
    accountsRef.current = accounts;
  }, [accounts]);

  useEffect(() => {
    firmRulesRef.current = firmRules;
  }, [firmRules]);

  useEffect(() => {
    alertRulesRef.current = alertRules;
  }, [alertRules]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    browserNotifyEnabledRef.current = browserNotifyEnabled;
  }, [browserNotifyEnabled]);

  useEffect(() => {
    dailyPnlTargetRef.current = dailyPnlTarget;
    dailyTargetAlertedRef.current = false;
  }, [dailyPnlTarget]);

  useEffect(() => {
    esPriceRef.current = esPrice;
  }, [esPrice]);

  // Sync theme class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Global Ctrl+K / Cmd+K shortcut for AI Portfolio Copilot & Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCopilotOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const fetchImmutableAuditLog = useCallback(async () => {
    try {
      const resp = await apiFetch('/api/v2/audit-log');
      if (!resp.ok) return;
      const d = (await resp.json()) as {
        ok?: boolean;
        entries?: ImmutableAuditEntry[];
        chainValid?: boolean;
        brokenIndex?: number | null;
        headHash?: string;
        totalSavedUsd?: number;
      };
      if (Array.isArray(d.entries)) setImmutableAudit(d.entries);
      if (typeof d.chainValid === 'boolean') setImmutableAuditChainValid(d.chainValid);
      setImmutableAuditBrokenIndex(d.brokenIndex ?? null);
      if (d.headHash) setImmutableAuditHeadHash(d.headHash);
      if (typeof d.totalSavedUsd === 'number') setImmutableAuditSavedUsd(d.totalSavedUsd);
    } catch {
      // Ignore offline transient fetch errors
    }
  }, []);

  const recordImmutableAudit = useCallback(
    async (input: {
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
      source?: ImmutableAuditEntry['source'];
    }) => {
      try {
        const resp = await apiFetch('/api/v2/audit-log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        if (resp.ok) {
          void fetchImmutableAuditLog();
        }
      } catch {
        // Non-blocking audit persistence
      }
    },
    [fetchImmutableAuditLog]
  );

  // Track calendar day changes in active timezone so every new day triggers Pre-Session Check-In
  useEffect(() => {
    const id = window.setInterval(() => setDayClockMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (publicShareToken) return;
    let cancelled = false;
    const storageKey = `proguard_daily_ritual_v1_${todayDateKey}`;
    let localRecord: DailySessionRitualRecord | null = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) localRecord = JSON.parse(raw) as DailySessionRitualRecord;
    } catch {
      localRecord = null;
    }

    const applyLockedRecord = (rec: DailySessionRitualRecord) => {
      setDailyRitual(rec);
      if (rec.status === 'active_locked') {
        setDailyPnlTarget(rec.dailyProfitGoalUsd);
        setDisciplineRules(rec.disciplineRules);
        setEodFlattenEnabled(rec.eodFlattenEnabled);
        setEodCutoffEt(rec.eodCutoffEt);
      }
    };

    if (localRecord) {
      applyLockedRecord(localRecord);
    } else {
      setDailyRitual(null);
    }

    apiFetch(`/api/daily-ritual?dateKey=${encodeURIComponent(todayDateKey)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; ritual?: DailySessionRitualRecord | null } | null) => {
        if (cancelled) return;
        if (d?.ritual) {
          try {
            localStorage.setItem(storageKey, JSON.stringify(d.ritual));
          } catch {
            // Ignore quota errors
          }
          applyLockedRecord(d.ritual);
          setRitualModalOpen(false);
        } else if (!localRecord) {
          setDailyRitual(null);
          setRitualModalOpen(true);
        }
      })
      .catch(() => {
        if (!cancelled && !localRecord) {
          setRitualModalOpen(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [publicShareToken, todayDateKey]);

  const handleLockDailySession = useCallback(
    async (payload: Omit<DailySessionRitualRecord, 'lockedAtIso'>) => {
      const resp = await apiFetch('/api/daily-ritual/lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        ritual?: DailySessionRitualRecord;
      } | null;

      if (resp.status === 409 && data?.ritual) {
        setDailyRitual(data.ritual);
        try {
          localStorage.setItem(
            `proguard_daily_ritual_v1_${data.ritual.dateKey}`,
            JSON.stringify(data.ritual)
          );
        } catch {
          // Ignore quota errors
        }
        if (data.ritual.status === 'active_locked') {
          setDailyPnlTarget(data.ritual.dailyProfitGoalUsd);
          setDisciplineRules(data.ritual.disciplineRules);
          setEodFlattenEnabled(data.ritual.eodFlattenEnabled);
          setEodCutoffEt(data.ritual.eodCutoffEt);
        }
        throw new Error(
          data.error || "Today's rules are already permanently locked until tomorrow."
        );
      }

      if (!resp.ok || !data?.ritual) {
        throw new Error(data?.error || 'Could not lock session rules.');
      }

      const locked = data.ritual;
      setDailyRitual(locked);
      try {
        localStorage.setItem(
          `proguard_daily_ritual_v1_${locked.dateKey}`,
          JSON.stringify(locked)
        );
      } catch {
        // Ignore quota errors
      }

      if (locked.status === 'active_locked') {
        setDailyPnlTarget(locked.dailyProfitGoalUsd);
        setDisciplineRules(locked.disciplineRules);
        setEodFlattenEnabled(locked.eodFlattenEnabled);
        setEodCutoffEt(locked.eodCutoffEt);
        setBanner({
          text: `Session locked for ${locked.dateKey}: $${locked.dailyProfitGoalUsd.toLocaleString()} goal & ${locked.enabledRuleIds.length} Shield rules active until tomorrow.`,
          tone: 'ok',
        });
      } else {
        setBanner({
          text: `Day Off locked for ${locked.dateKey}. New entries disabled until tomorrow.`,
          tone: 'warn',
        });
      }
      void fetchImmutableAuditLog();
    },
    [fetchImmutableAuditLog]
  );

  const handleChangeDailyPnlTarget = useCallback(
    (target: number) => {
      if (dailyRitual) {
        setBanner({
          text: "Today's profit goal is permanently locked until tomorrow. No modifications allowed.",
          tone: 'warn',
        });
        return;
      }
      setDailyPnlTarget(target);
    },
    [dailyRitual]
  );

  const handleToggleEodFlatten = useCallback(
    (enabled: boolean) => {
      if (dailyRitual) {
        setBanner({
          text: "Today's Auto-Stop rule is permanently locked until tomorrow. No modifications allowed.",
          tone: 'warn',
        });
        return;
      }
      setEodFlattenEnabled(enabled);
    },
    [dailyRitual]
  );

  const handleChangeEodCutoffEt = useCallback(
    (cutoff: string) => {
      if (dailyRitual) {
        setBanner({
          text: "Today's Auto-Stop cutoff is permanently locked until tomorrow. No modifications allowed.",
          tone: 'warn',
        });
        return;
      }
      setEodCutoffEt(cutoff);
    },
    [dailyRitual]
  );

  const handleUpdateDisciplineRules = useCallback(
    (rules: DisciplineRules) => {
      if (dailyRitual) {
        setBanner({
          text: "Today's Shield rules are permanently locked until tomorrow. No modifications allowed.",
          tone: 'warn',
        });
        return;
      }
      setDisciplineRules(rules);
    },
    [dailyRitual]
  );

  const handleSetSessionLockout = useCallback(
    (minutes: number | null) => {
      if (minutes === null || minutes <= 0) {
        setSessionLockoutUntilMs(null);
        setBanner({ text: 'Session cool-down lockout cleared. Copier entries re-enabled.', tone: 'ok' });
        void recordImmutableAudit({
          category: 'session',
          outcome: 'info',
          action: 'Personal Cool-Down Cleared',
          reason: 'Trader cleared manual cool-down lockout timer.',
          source: 'client_gate',
        });
        return;
      }
      const until = Date.now() + minutes * 60_000;
      setSessionLockoutUntilMs(until);
      setBanner({
        text: `Personal session cool-down lockout engaged for ${minutes}m. New entries blocked; exits & flatten active.`,
        tone: 'warn',
      });
      void recordImmutableAudit({
        category: 'session',
        outcome: 'enforced',
        action: `Engaged ${minutes}m Session Cool-Down Lockout`,
        reason: `New entries locked for ${minutes} minute(s) while exits & flatten remain active.`,
        source: 'client_gate',
      });
    },
    [recordImmutableAudit]
  );

  // Boot: test Firestore connection, initialize SHA-256 ledger, sync live economic calendar, hydrate Risk Templates + Audit Log
  const syncLiveCalendar = useCallback(async (force = false) => {
    try {
      const resp = await apiFetch(`/api/calendar/live${force ? '?force=1' : ''}`);
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data.events) && data.events.length > 0) {
          setEconomicEvents(data.events);
          setCalendarSource(data.source === 'live_feed' ? 'live_feed' : 'fallback_schedule');
        }
      }
    } catch {
      // Keep default preset events offline
    }
  }, []);

  useEffect(() => {
    buildChainedLedger(INITIAL_RAW_TRADES).then((built) => {
      setLedger(built);
      setOriginalLedgerSnapshot(built);
      setHeadHash(built[built.length - 1]?.hash ?? GENESIS_HASH);
    });
    void syncLiveCalendar(false);
    void fetchImmutableAuditLog();
    apiFetch('/api/v2/risk-templates')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok) {
          if (Array.isArray(d.templates)) setRiskTemplates(d.templates);
          if (d.bindings && typeof d.bindings === 'object') setTemplateBindings(d.bindings);
          if (typeof d.sessionLockStarted === 'boolean') setSessionLockStarted(d.sessionLockStarted);
          if (typeof d.sessionStartMs === 'number') setSessionStartMs(d.sessionStartMs);
        }
      })
      .catch(() => {});
    apiFetch('/api/v2/alerts/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && (d.webhookConfigured || d.telegramConfigured || d.smsConfigured)) {
          externalAlertsReady.current = true;
        }
      })
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') === 'success') {
      apiFetch('/api/v2/billing/entitlement')
        .then((r) => r.json())
        .then((d) => {
          const entitlement = d?.entitlement;
          if (d?.ok && entitlement?.planTier) {
            setProfile((prev) => ({
              ...prev,
              planTier: entitlement.planTier,
              billingCycle: entitlement.billingCycle,
              subscriptionStatus: ['active', 'trialing', 'past_due'].includes(entitlement.subscriptionStatus)
                ? entitlement.subscriptionStatus
                : 'active',
            }));
            setBanner({
              text: entitlement.planTier === 'free'
                ? 'Checkout returned successfully. Subscription activation is still being confirmed.'
                : `Subscription confirmed: ${String(entitlement.planTier).replace('_', ' ')} (${entitlement.billingCycle}) active.`,
              tone: entitlement.planTier === 'free' ? 'warn' : 'ok',
            });
          }
          window.history.replaceState({}, '', window.location.pathname);
        })
        .catch(() => {});
    }
  }, [fetchImmutableAuditLog, syncLiveCalendar]);

  // Keep server-side Cloud Enforcer synced with live account positions & limits
  useEffect(() => {
    const syncTimer = window.setTimeout(() => {
      void apiFetch('/api/cloud-enforcer/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accounts: accounts.map((a) => ({
            id: a.id,
            accountName: a.accountName,
            firm: a.firm,
            broker: a.broker,
            symbol: a.symbol,
            position: a.position,
            avgPrice: a.avgPrice,
            pointValue: a.pointValue,
            rules: { dailyLossLimit: a.rules.dailyLossLimit, maxDrawdown: a.rules.maxDrawdown },
            state: {
              balance: a.state.balance,
              equity: a.state.equity,
              dayStartBalance: a.state.dayStartBalance,
              peakEquity: a.state.peakEquity,
            },
            safetyPct: a.safetyPct,
            status: a.status,
          })),
        }),
      }).catch(() => {});
    }, 350);
    return () => window.clearTimeout(syncTimer);
  }, [accounts]);

  const recordAudit = useCallback(
    (category: AuditLogRecord['category'], summary: string, latencyUs?: number) => {
      const log: AuditLogRecord = {
        id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        category,
        summary,
        latencyUs,
        headHash,
        timestampIso: new Date().toISOString(),
      };
      setAuditLogs((prev) => [log, ...prev].slice(0, 50));
      if (user && user.emailVerified) {
        void appendAuditLogCloud(user.uid, log);
      }
    },
    [headHash, user]
  );

  const appendVerifiedTrade = useCallback(
    async (draftInput: Omit<LedgerEntryRecord, 'hash' | 'seq' | 'prevHash'>) => {
      const current = ledgerRef.current;
      const prevHash = current[current.length - 1]?.hash ?? GENESIS_HASH;
      const seq = current.length;
      const draft: Omit<LedgerEntryRecord, 'hash'> = {
        ...draftInput,
        seq,
        prevHash,
      };
      const hash = await computeEntryHash(draft, prevHash);
      const full: LedgerEntryRecord = { ...draft, hash };
      const next = [...ledgerRef.current, full];
      ledgerRef.current = next;
      setLedger(next);
      setOriginalLedgerSnapshot(next);
      setHeadHash(hash);
      if (user && user.emailVerified) void appendLedgerEntryCloud(user.uid, full);
    },
    [user]
  );

  // Process a market price tick through RiskEngine
  const applyMarketTick = useCallback(
    (nextPx: number, nextEs?: number, tickLatencyUs?: number, source?: string) => {
      const now = Date.now();
      setMarketPrice(nextPx);
      setLastMarketTickIso(new Date(now).toISOString());
      if (source) setMarketDataSource(source.replace(/[_-]+/g, ' ').toUpperCase());
      if (nextEs !== undefined) setEsPrice(nextEs);
      setPriceHistory((prev) => [...prev.slice(-79), { ts: now, price: nextPx }]);
      if (tickLatencyUs !== undefined) {
        setLatency((prev) => ({
          count: prev.count + 1,
          p50Us: tickLatencyUs,
          p99Us: Math.max(prev.p99Us, tickLatencyUs),
          maxUs: Math.max(prev.maxUs, tickLatencyUs),
          lastTickIso: new Date().toISOString(),
        }));
      }

      const prevAccounts = accountsRef.current;
      const tickPrices = deriveSymbolPrices(nextPx, nextEs ?? esPriceRef.current);
      let totalEq = 0;
      let totalDayStart = 0;
      let worstBanner: { text: string; tone: 'ok' | 'warn' | 'hot' | 'bad' } | null = null;
      const newlyTriggered: TradingAccount[] = [];
      const newAlerts: AlertEscalationItem[] = [];

      const requestLocalGuardFlatten = (acct: TradingAccount): TradingAccount => {
        const key = JSON.stringify([user?.uid, acct.id]);
        if (!localFlattenRequests.current.has(key)) {
          localFlattenRequests.current.add(key);
          setKillSwitchLocked(true);
          void getBrokerConnector(acct.broker).flattenAll({ copierMode, localBridgeUrl, accountId: acct.id })
            .then((result) => setBanner({ text: result.error || 'Verify the position at the workstation.', tone: 'warn' }));
        }
        totalEq += acct.state.equity;
        totalDayStart += acct.state.dayStartBalance;
        return { ...acct, status: 'emergency' };
      };
      const updated = prevAccounts.map((acct) => {
        if (acct.position === 0) localFlattenRequests.current.delete(JSON.stringify([user?.uid, acct.id]));
        const prevStatus = acct.status;
        const acctPx = tickPrices[acct.symbol] ?? (acct.symbol === 'NQ' ? nextPx : acct.avgPrice);

        // Live Bracket SL / TP Auto-Trigger before marking tick
        if (acct.position !== 0 && acct.status !== 'closed') {
          const isLong = acct.position > 0;
          const hitSl =
            acct.stopLoss != null &&
            ((isLong && acctPx <= acct.stopLoss) || (!isLong && acctPx >= acct.stopLoss));
          const hitTp =
            acct.takeProfit != null &&
            ((isLong && acctPx >= acct.takeProfit) || (!isLong && acctPx <= acct.takeProfit));

          if (hitSl || hitTp) {
            if (copierMode === 'local') return requestLocalGuardFlatten(acct);
            const fillPx = hitSl ? acct.stopLoss! : acct.takeProfit!;
            const qty = Math.abs(acct.position);
            const realizedNet =
              Math.round(
                ((fillPx - acct.avgPrice) * acct.position * acct.pointValue - 4.5) * 100
              ) / 100;
            const newBal = Math.round((acct.state.balance + realizedNet) * 100) / 100;
            const closedAcct: TradingAccount = {
              ...acct,
              position: 0,
              stopLoss: null,
              takeProfit: null,
              state: {
                ...acct.state,
                balance: newBal,
                equity: newBal,
                peakEquity: Math.max(acct.state.peakEquity, newBal),
              },
            };
            totalEq += closedAcct.state.equity;
            totalDayStart += closedAcct.state.dayStartBalance;
            const triggerLabel = hitTp ? 'TAKE PROFIT' : 'STOP LOSS';
            newAlerts.push({
              id: `al-${now}-${acct.id}-${hitTp ? 'tp' : 'sl'}`,
              accountName: acct.accountName,
              severity: 'warning',
              metricLabel: `${triggerLabel} ${acct.symbol}`,
              message: `${triggerLabel} FILLED on ${acct.accountName} (${qty} ${acct.symbol} @ ${fillPx}): ${realizedNet >= 0 ? '+' : ''}$${realizedNet.toFixed(2)} logged to ledger.`,
              createdAtMs: now,
              acked: false,
              channelsSent: ['popup'],
            });
            void appendVerifiedTrade({
              id: `tr-brk-${now}-${acct.id}`,
              kind: 'trade',
              recordedAt: Math.floor(now / 1000),
              accountId: acct.accountName,
              propFirm: acct.firm,
              brokerOrderId: `BRK-${now}`,
              symbol: acct.symbol,
              side: isLong ? 'long' : 'short',
              qty,
              entryTime: new Date(now - 300_000).toISOString(),
              exitTime: new Date(now).toISOString(),
              entryPrice: acct.avgPrice,
              exitPrice: fillPx,
              pointValue: acct.pointValue,
              marginUsed: qty * 1000,
              commission: 3.0,
              fees: 1.5,
              grossPnl: realizedNet + 4.5,
              netPnl: realizedNet,
              result: realizedNet > 0 ? 'win' : realizedNet < 0 ? 'loss' : 'breakeven',
              setup: hitTp ? 'Bracket TP' : 'Bracket SL',
            });
            return closedAcct;
          }
        }

        // Bound Risk Template Per-Position SL/TP & Session Loss Cap enforcement before tick step
        const tBinding = templateBindingsRef.current[acct.id];
        const boundTpl = tBinding
          ? riskTemplatesRef.current.find((t) => t.id === tBinding.templateId)
          : undefined;
        if (boundTpl && acct.position !== 0 && acct.status !== 'closed') {
          const tplGuard = evaluateTemplateTickGuard(acct, boundTpl, acctPx);
          const floatPnl = tplGuard.positionPnl;
          if (tplGuard.trigger) {
            if (copierMode === 'local') return requestLocalGuardFlatten(acct);
            const qty = Math.abs(acct.position);
            const realizedNet = Math.round((floatPnl - 4.5) * 100) / 100;
            const newBal = Math.round((acct.state.balance + realizedNet) * 100) / 100;
            const hitCap = tplGuard.trigger === 'session_loss_cap';
            const guardedAcct: TradingAccount = {
              ...acct,
              position: 0,
              stopLoss: null,
              takeProfit: null,
              status: hitCap ? 'closed' : acct.status,
              state: {
                ...acct.state,
                balance: newBal,
                equity: newBal,
                peakEquity: Math.max(acct.state.peakEquity, newBal),
              },
            };
            totalEq += guardedAcct.state.equity;
            totalDayStart += guardedAcct.state.dayStartBalance;
            newlyTriggered.push(guardedAcct);
            const label =
              tplGuard.trigger === 'per_position_tp'
                ? 'Template Per-Position TP'
                : tplGuard.trigger === 'per_position_sl'
                ? 'Template Per-Position SL'
                : 'Template Session Loss Cap';
            const guardReason =
              tplGuard.trigger === 'per_position_tp'
                ? `Template [${boundTpl.name}] per-position TP hit (+$${Math.round(tplGuard.positionPnl)}) on ${acct.accountName}.`
                : tplGuard.trigger === 'per_position_sl'
                ? `Template [${boundTpl.name}] per-position SL hit (-$${Math.abs(Math.round(tplGuard.positionPnl))}) on ${acct.accountName}.`
                : `Template [${boundTpl.name}] session loss cap hit ($${Math.round(tplGuard.sessionLoss)}) on ${acct.accountName}.`;
            worstBanner = { text: guardReason, tone: hitCap ? 'bad' : 'warn' };
            newAlerts.push({
              id: `al-${now}-${acct.id}-${tplGuard.trigger}`,
              accountName: acct.accountName,
              severity: hitCap ? 'critical' : 'warning',
              metricLabel: label,
              message: guardReason,
              createdAtMs: now,
              acked: false,
              channelsSent: hitCap ? ['popup', 'push'] : ['popup'],
            });
            void appendVerifiedTrade({
              id: `tr-tpl-${now}-${acct.id}`,
              kind: 'trade',
              recordedAt: Math.floor(now / 1000),
              accountId: acct.accountName,
              propFirm: acct.firm,
              brokerOrderId: `TPL-${now}`,
              symbol: acct.symbol,
              side: acct.position > 0 ? 'long' : 'short',
              qty,
              entryTime: new Date(now - 240_000).toISOString(),
              exitTime: new Date(now).toISOString(),
              entryPrice: acct.avgPrice,
              exitPrice: acctPx,
              pointValue: acct.pointValue,
              marginUsed: qty * 1000,
              commission: 3.0,
              fees: 1.5,
              grossPnl: realizedNet + 4.5,
              netPnl: realizedNet,
              result: realizedNet > 0 ? 'win' : realizedNet < 0 ? 'loss' : 'breakeven',
              setup: label,
            });
            void recordImmutableAudit({
              category: 'flatten',
              outcome: 'saved',
              action: label,
              reason: guardReason,
              accountName: acct.accountName,
              firm: acct.firm,
              symbol: acct.symbol,
              qty,
              estimatedSavedUsd: hitCap ? Math.max(150, Math.round(acct.rules.dailyLossLimit * 0.4)) : undefined,
              source: 'client_gate',
            });
            return guardedAcct;
          }
        }

        const res = riskService.evaluateTick(acct, acctPx);
        if (copierMode === 'local' && res.triggeredAutoClose) return requestLocalGuardFlatten(acct);
        totalEq += res.updated.state.equity;
        totalDayStart += res.updated.state.dayStartBalance;

        if (res.triggeredAutoClose) {
          newlyTriggered.push(res.updated);
          void recordImmutableAudit({
            category: 'flatten',
            outcome: 'saved',
            action: `85% Limit Auto-Flatten (${Math.round(res.usageData.worst * 100)}%)`,
            reason: `Auto-flattened ${acct.accountName} at $${res.updated.state.equity.toFixed(0)} preserving $${Math.round(res.usageData.roomDollars)} firm headroom.`,
            accountName: acct.accountName,
            firm: acct.firm,
            symbol: acct.symbol,
            estimatedSavedUsd: Math.max(200, Math.round(res.usageData.roomDollars)),
            latencyUs: tickLatencyUs ?? 1.8,
            source: 'client_gate',
          });
          worstBanner = {
            text: `${res.updated.accountName} auto-flattened at ${Math.round(res.usageData.worst * 100)}% limit ($${res.updated.state.equity.toLocaleString()}).`,
            tone: 'bad',
          };
          newAlerts.push({
            id: `al-${now}-${acct.id}-crit`,
            accountName: acct.accountName,
            severity: 'critical',
            metricLabel: `${Math.round(res.usageData.worst * 100)}% Limit`,
            message: `FINAL AUTO-CLOSE: ${acct.accountName} flattened at ${Math.round(res.usageData.worst * 100)}% limit.`,
            createdAtMs: now,
            acked: false,
            channelsSent: ['popup', 'push'],
          });
        } else if (res.level === RiskLevel.EMERGENCY && prevStatus !== 'emergency') {
          worstBanner = {
            text: `Emergency Notice: ${acct.accountName} reached 80% of limit. New entries blocked.`,
            tone: 'hot',
          };
          newAlerts.push({
            id: `al-${now}-${acct.id}-emerg`,
            accountName: acct.accountName,
            severity: 'emergency',
            metricLabel: `${Math.round(res.usageData.worst * 100)}% Limit`,
            message: `80% EMERGENCY: ${acct.accountName} new entries blocked ($${Math.round(res.usageData.roomDollars)} room left).`,
            createdAtMs: now,
            acked: false,
            channelsSent: ['popup'],
          });
        } else if (res.level === RiskLevel.WARNING && prevStatus === 'protected') {
          worstBanner = {
            text: `Warning: ${acct.accountName} crossed 70% of limit ($${Math.round(res.usageData.roomDollars)} room left).`,
            tone: 'warn',
          };
          newAlerts.push({
            id: `al-${now}-${acct.id}-warn`,
            accountName: acct.accountName,
            severity: 'warning',
            metricLabel: `${Math.round(res.usageData.worst * 100)}% Limit`,
            message: `70% WARNING: ${acct.accountName} crossed warning threshold ($${Math.round(res.usageData.roomDollars)} room left).`,
            createdAtMs: now,
            acked: false,
            channelsSent: ['popup'],
          });
        }
        return res.updated;
      });

      const speed = speedTrackerRef.current.update(now, totalEq);
      setLossSpeedPerSec(speed);

      // Evaluate user-defined custom risk alert rules
      const ruleUpdates: Record<string, number> = {};
      for (const rule of alertRulesRef.current) {
        if (!rule.enabled) continue;
        if (rule.lastTriggeredMs && now - rule.lastTriggeredMs < rule.cooldownSec * 1000) continue;

        if (rule.metric === 'loss_velocity') {
          if (speed >= rule.threshold) {
            ruleUpdates[rule.id] = now;
            newAlerts.push({
              id: `al-${now}-${rule.id}`,
              accountName: 'Portfolio Velocity',
              severity: rule.severity,
              metricLabel: `$${speed.toFixed(1)}/s`,
              message: `${rule.label}: Loss speed reached $${speed.toFixed(1)}/s (threshold $${rule.threshold}/s).`,
              createdAtMs: now,
              acked: false,
              channelsSent: ['popup'],
            });
          }
          continue;
        }

        for (const acct of updated) {
          if (rule.accountId !== 'ALL' && rule.accountId !== acct.id) continue;
          if (acct.status === 'closed') continue;
          const u = calcUsage(acct.rules, acct.state);
          const pctUsed = Math.round(u.worst * 100);
          const dailyLossUsd = Math.max(0, Math.round(acct.state.dayStartBalance - acct.state.equity));

          const hit =
            (rule.metric === 'limit_pct' && pctUsed >= rule.threshold && rule.threshold !== 70 && rule.threshold !== 80) ||
            (rule.metric === 'daily_loss_usd' && dailyLossUsd >= rule.threshold) ||
            (rule.metric === 'equity_floor' && acct.state.equity <= rule.threshold);

          if (hit) {
            ruleUpdates[rule.id] = now;
            newAlerts.push({
              id: `al-${now}-${rule.id}-${acct.id}`,
              accountName: acct.accountName,
              severity: rule.severity,
              metricLabel:
                rule.metric === 'daily_loss_usd'
                  ? `-$${dailyLossUsd}`
                  : rule.metric === 'equity_floor'
                  ? `$${Math.round(acct.state.equity).toLocaleString()}`
                  : `${pctUsed}% Limit`,
              message: `${rule.label} triggered on ${acct.accountName}.`,
              createdAtMs: now,
              acked: false,
              channelsSent: ['popup'],
            });
            break;
          }
        }
      }

      accountsRef.current = updated;
      setAccounts(updated);

      const sessionPnl = Math.round((totalEq - totalDayStart) * 100) / 100;
      if (
        dailyPnlTargetRef.current > 0 &&
        sessionPnl >= dailyPnlTargetRef.current &&
        !dailyTargetAlertedRef.current
      ) {
        dailyTargetAlertedRef.current = true;
        newAlerts.push({
          id: `al-${now}-daily-target`,
          accountName: 'Combined Portfolio',
          severity: 'warning',
          metricLabel: `Target $${dailyPnlTargetRef.current.toLocaleString()}`,
          message: `DAILY P&L TARGET HIT: Session profit reached +$${sessionPnl.toFixed(0)} (Target $${dailyPnlTargetRef.current.toLocaleString()}).`,
          createdAtMs: now,
          acked: false,
          channelsSent: ['popup'],
        });
      }
      const timeLabel = formatTime12h(now, { includeSeconds: true });
      setPnlHistory((prev) => [
        ...prev.slice(-79),
        { ts: now, timeLabel, sessionPnl, equity: Math.round(totalEq * 100) / 100, marketPrice: nextPx },
      ]);

      if (Object.keys(ruleUpdates).length > 0) {
        setAlertRules((prev) =>
          prev.map((r) => (ruleUpdates[r.id] ? { ...r, lastTriggeredMs: ruleUpdates[r.id] } : r))
        );
      }

      if (newAlerts.length > 0) {
        setAlerts((prev) => [...newAlerts, ...prev].slice(0, 30));
        const topSeverity: AlertSeverity = newAlerts.some((a) => a.severity === 'critical')
          ? 'critical'
          : newAlerts.some((a) => a.severity === 'emergency')
          ? 'emergency'
          : 'warning';
        if (soundEnabledRef.current) {
          playRiskAlertChime(topSeverity);
        }
        if (browserNotifyEnabledRef.current) {
          dispatchBrowserRiskNotification(
            `ProGuard ${topSeverity.toUpperCase()} Alert`,
            newAlerts[0].message
          );
        }
        if (externalAlertsReady.current) {
          void apiFetch('/api/v2/alerts/dispatch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': `risk-${newAlerts[0].id}-initial`,
            },
            body: JSON.stringify({
              severity: topSeverity,
              accountName: newAlerts[0].accountName,
              message: newAlerts[0].message,
            }),
          }).catch(() => {});
        }
      }

      if (worstBanner) {
        setBanner(worstBanner);
      }
      if (newlyTriggered.length > 0) {
        void Promise.allSettled(
          newlyTriggered.map((tr) =>
            getBrokerConnector(tr.broker).flattenAll({ copierMode, localBridgeUrl })
          )
        );
        for (const tr of newlyTriggered) {
          recordAudit('flatten', `Auto-flattened ${tr.accountName} (${tr.broker}) at $${tr.state.equity.toFixed(0)}`, tickLatencyUs ?? 1.8);
          if (user && user.emailVerified) {
            void saveAccountCloud(user.uid, tr, false);
          }
        }
      }
    },
    [appendVerifiedTrade, copierMode, localBridgeUrl, recordAudit, user]
  );

  // Connect to Express SSE Live Stream (/api/stream) + Watchdog Heartbeat
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'tick' && streamingRef.current) {
          applyMarketTick(msg.price, msg.esPrice, msg.latencyUs, msg.source);
        } else if (msg.type === 'webhook_order' && msg.order) {
          const o: OrderRequest = {
            id: msg.order.id,
            symbol: msg.order.symbol,
            side: msg.order.action === 'sell' || msg.order.action === 'exit_long' ? 'sell' : 'buy',
            qty: msg.order.qty,
            timeIso: msg.order.receivedAt,
            stopTicks: msg.order.stopTicks,
            tickValue: msg.order.tickValue,
            isExit: msg.order.action.startsWith('exit_'),
            setup: 'TV-Webhook',
          };
          handleExecuteMasterOrder(o);
        } else if (msg.type === 'watchdog_flatten') {
          setKillSwitchLocked(true);
          setAccounts((prev) =>
            prev.map((a) => (a.position === 0 ? a : { ...a, position: 0, status: 'closed', stopLoss: null, takeProfit: null }))
          );
          setBanner({ text: msg.reason || 'Server watchdog flattened open positions after heartbeat loss.', tone: 'bad' });
          const wdAlert: AlertEscalationItem = {
            id: `al-wd-${Date.now()}`,
            accountName: 'Server Watchdog',
            severity: 'critical',
            metricLabel: 'Heartbeat Lost',
            message: String(msg.reason || 'Server watchdog flattened open positions.'),
            createdAtMs: Date.now(),
            acked: false,
            channelsSent: ['popup', 'push'],
          };
          setAlerts((prev) => [wdAlert, ...prev].slice(0, 30));
          recordAudit('flatten', 'Server Watchdog auto-flatten executed after client disconnect');
          void fetchImmutableAuditLog();
        } else if (msg.type === 'cloud_flatten') {
          setAccounts((prev) =>
            prev.map((a) => (a.id === msg.accountId ? { ...a, position: 0, status: 'closed', stopLoss: null, takeProfit: null } : a))
          );
          setBanner({ text: msg.reason || `Cloud Enforcer flattened ${msg.accountName}`, tone: 'bad' });
          void fetchImmutableAuditLog();
        } else if (msg.type === 'news_flash') {
          setNewsFlashTs(Date.now());
          if (msg.impact === 'high' && msg.headline) {
            setBanner({
              text: `24/7 News Desk (${msg.deskLabel || 'Macro'}): ${msg.headline}`,
              tone: 'warn',
            });
          }
        }
      } catch {
        // ignore malformed SSE frame
      }
    };

    const hb = window.setInterval(() => {
      const openCount = accountsRef.current.filter((a) => a.position !== 0).length;
      apiFetch('/api/watchdog/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ openPositionsCount: openCount }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data?.latency) setLatency(data.latency);
        })
        .catch(() => {});
    }, 3500);

    return () => {
      es.close();
      window.clearInterval(hb);
    };
  }, [applyMarketTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Automated End-of-Session Flatten Scheduler (America/New_York ET)
  useEffect(() => {
    if (!eodFlattenEnabled) return;
    const t = window.setInterval(() => {
      const now = new Date();
      const etDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
      const etTime = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/New_York',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(now);
      if (etTime === eodCutoffEt && eodTriggeredDateRef.current !== etDate) {
        const hasOpen = accountsRef.current.some((a) => a.position !== 0 && a.status !== 'closed');
        if (hasOpen) {
          eodTriggeredDateRef.current = etDate;
          void handleFlattenAll();
          setBanner({
            text: `Scheduled EOD flatten requested at ${formatEtHmInPrefs(eodCutoffEt, { includeTz: true })}.`,
            tone: 'warn',
          });
        }
      }
    }, 15_000);
    return () => window.clearInterval(t);
  }, [eodFlattenEnabled, eodCutoffEt, copierMode, localBridgeUrl, user]); // eslint-disable-line react-hooks/exhaustive-deps

  // Alert Escalation Timer (popup 0s -> push 15s -> sms 45s -> call 90s)
  const dispatchedEscalationsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now();
      setAlerts((prev) =>
        prev.map((al) => {
          if (al.acked) return al;
          const ageSec = (now - al.createdAtMs) / 1000;
          const next = new Set<'popup' | 'push' | 'sms' | 'call'>(al.channelsSent);
          if (ageSec >= 15) next.add('push');
          if (ageSec >= 45) {
            next.add('sms');
            const smsKey = `${al.id}:sms`;
            if (!dispatchedEscalationsRef.current.has(smsKey)) {
              dispatchedEscalationsRef.current.add(smsKey);
              void apiFetch('/api/v2/alerts/dispatch', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Idempotency-Key': `risk-${al.id}-sms`,
                },
                body: JSON.stringify({ severity: al.severity, accountName: al.accountName, message: al.message, escalationStage: 'sms' }),
              }).catch(() => {});
            }
          }
          if (ageSec >= 90) {
            next.add('call');
            const callKey = `${al.id}:call`;
            if (!dispatchedEscalationsRef.current.has(callKey)) {
              dispatchedEscalationsRef.current.add(callKey);
              void apiFetch('/api/v2/alerts/dispatch', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Idempotency-Key': `risk-${al.id}-call`,
                },
                body: JSON.stringify({ severity: al.severity, accountName: al.accountName, message: al.message, escalationStage: 'call' }),
              }).catch(() => {});
            }
          }
          const arr = Array.from(next);
          return arr.length === al.channelsSent.length ? al : { ...al, channelsSent: arr };
        })
      );
    }, 3000);
    return () => window.clearInterval(t);
  }, []);

  const handleFlattenAll = async () => {
    const t0 = performance.now();
    try {
      navigator.vibrate?.(80);
    } catch {
      // ignore if vibrate unsupported
    }
    setKillSwitchLocked(true);
    const result = await brokerExecutionRouter.flattenAll({
      copierMode,
      localBridgeUrl,
      targets: accountsRef.current.map((account) => ({ accountId: account.id, broker: account.broker })),
    });
    if (!result.ok) {
      setBanner({ text: result.error || 'Flatten was not confirmed. Verify open positions.', tone: 'bad' });
      return;
    }
    const elapsedUs = Math.round((performance.now() - t0) * 1000);

    setAccounts((prev) =>
      prev.map((a) => {
        const closed: TradingAccount = {
          ...a,
          state: { ...a.state, balance: a.state.equity },
          position: 0,
          status: 'closed',
        };
        if (user && user.emailVerified) void saveAccountCloud(user.uid, closed, false);
        return closed;
      })
    );
    setBanner({ text: 'All accounts flattened immediately by emergency stop.', tone: 'bad' });
    recordAudit('flatten', 'Manual 1-click Flatten All executed concurrently across all bound accounts', elapsedUs);
    void recordImmutableAudit({
      category: 'flatten',
      outcome: 'enforced',
      action: 'Manual 1-Click Flatten All',
      reason: 'Trader executed concurrent emergency flatten across all protected accounts.',
      latencyUs: elapsedUs,
      source: 'client_gate',
    });
  };

  const handleFlattenSingle = async (id: string) => {
    const target = accountsRef.current.find((a) => a.id === id);
    if (!target) return;
    const result = await getBrokerConnector(target.broker).flattenAll({ copierMode, localBridgeUrl, accountId: id });
    if (!result.ok) {
      setBanner({ text: result.error || 'Flatten was not confirmed. Verify the position.', tone: 'bad' });
      return;
    }
    setAccounts((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const closed: TradingAccount = {
          ...a,
          state: { ...a.state, balance: a.state.equity },
          position: 0,
          stopLoss: null,
          takeProfit: null,
          status: 'closed',
        };
        if (user && user.emailVerified) void saveAccountCloud(user.uid, closed, false);
        return closed;
      })
    );
    recordAudit('flatten', `Manual flatten executed on ${id}`);
  };

  const handleClosePosition = (id: string) => {
    const tickPrices = deriveSymbolPrices(marketPrice, esPrice);
    const now = Date.now();
    const target = accounts.find((a) => a.id === id);
    if (!target || target.position === 0 || target.status === 'closed') return;
    if (copierMode === 'local') {
      void handleFlattenSingle(id);
      return;
    }

    const exitPx = tickPrices[target.symbol] ?? (target.symbol === 'NQ' ? marketPrice : target.avgPrice);
    const qty = Math.abs(target.position);
    const netPnl =
      Math.round(((exitPx - target.avgPrice) * target.position * target.pointValue - 4.5) * 100) / 100;
    const newBal = Math.round((target.state.balance + netPnl) * 100) / 100;

    setAccounts((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const updated: TradingAccount = {
          ...a,
          position: 0,
          stopLoss: null,
          takeProfit: null,
          state: {
            ...a.state,
            balance: newBal,
            equity: newBal,
            peakEquity: Math.max(a.state.peakEquity, newBal),
          },
        };
        if (user && user.emailVerified) void saveAccountCloud(user.uid, updated, false);
        return updated;
      })
    );

    void appendVerifiedTrade({
      id: `tr-close-${now}`,
      kind: 'trade',
      recordedAt: Math.floor(now / 1000),
      accountId: target.accountName,
      propFirm: target.firm,
      brokerOrderId: `CLS-${now}`,
      symbol: target.symbol,
      side: target.position > 0 ? 'long' : 'short',
      qty,
      entryTime: new Date(now - 300_000).toISOString(),
      exitTime: new Date(now).toISOString(),
      entryPrice: target.avgPrice,
      exitPrice: exitPx,
      pointValue: target.pointValue,
      marginUsed: qty * 1000,
      commission: 3.0,
      fees: 1.5,
      grossPnl: netPnl + 4.5,
      netPnl,
      result: netPnl > 0 ? 'win' : netPnl < 0 ? 'loss' : 'breakeven',
      setup: 'Manual Close',
    });
  };

  const handleSetBrackets = (id: string, stopLoss: number | null, takeProfit: number | null) => {
    setAccounts((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const next = { ...a, stopLoss, takeProfit };
        if (user && user.emailVerified) void saveAccountCloud(user.uid, next, false);
        return next;
      })
    );
  };

  const handleUpdateAnnotation = (tradeId: string, patch: Partial<TradeAnnotation>) => {
    setAnnotations((prev) => {
      const existing = prev[tradeId] ?? {
        tradeId,
        grade: 'A',
        emotion: 'Disciplined',
        riskUsd: 250,
        notes: '',
      };
      const next = { ...prev, [tradeId]: { ...existing, ...patch } };
      try {
        localStorage.setItem('proguard_trade_annotations', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const handleLogManualTrades = async (drafts: ManualTradeDraft[]) => {
    const batchTs = Date.now();
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      const spec = getInstrumentSpec(d.symbol);
      const rawGross =
        (d.exitPrice - d.entryPrice) * d.qty * spec.pointValue * (d.side === 'long' ? 1 : -1);
      const netPnl =
        d.netPnlOverride !== undefined
          ? Math.round(d.netPnlOverride * 100) / 100
          : Math.round((rawGross - d.fees) * 100) / 100;
      const tradeId = `tr-man-${batchTs}-${i}-${Math.floor(Math.random() * 10000)}`;
      const exitIso = d.exitTimeIso || `${d.date}T14:52:00Z`;
      const entryIso = d.entryTimeIso || `${d.date}T14:30:00Z`;
      const exitEpochSec = Math.floor(new Date(exitIso).getTime() / 1000);

      await appendVerifiedTrade({
        id: tradeId,
        kind: 'trade',
        recordedAt: Number.isFinite(exitEpochSec) ? exitEpochSec : Math.floor(batchTs / 1000),
        accountId: d.accountName,
        propFirm: d.propFirm,
        brokerOrderId: `MAN-${batchTs}-${i}`,
        symbol: d.symbol.toUpperCase(),
        side: d.side,
        qty: d.qty,
        entryTime: entryIso,
        exitTime: exitIso,
        entryPrice: d.entryPrice,
        exitPrice: d.exitPrice,
        pointValue: spec.pointValue,
        marginUsed: d.qty * 1000,
        commission: Math.round(d.fees * 0.7 * 100) / 100,
        fees: Math.round(d.fees * 0.3 * 100) / 100,
        grossPnl: netPnl + d.fees,
        netPnl,
        result: netPnl > 0 ? 'win' : netPnl < 0 ? 'loss' : 'breakeven',
        setup: d.setup || 'Manual',
      });

      if (
        d.notes ||
        d.grade ||
        d.emotion ||
        d.mistakeTag ||
        d.riskUsd !== undefined ||
        d.maeUsd !== undefined ||
        d.mfeUsd !== undefined
      ) {
        handleUpdateAnnotation(tradeId, {
          ...(d.grade ? { grade: d.grade } : {}),
          ...(d.emotion ? { emotion: d.emotion } : {}),
          ...(d.mistakeTag ? { mistakeTag: d.mistakeTag } : {}),
          ...(d.riskUsd !== undefined ? { riskUsd: d.riskUsd } : {}),
          ...(d.maeUsd !== undefined ? { maeUsd: d.maeUsd } : {}),
          ...(d.mfeUsd !== undefined ? { mfeUsd: d.mfeUsd } : {}),
          ...(d.notes ? { notes: d.notes } : {}),
        });
      }
    }
  };

  const handleToggleTemplateSessionLock = useCallback(
    async (locked: boolean, resetWindow = false) => {
      try {
        const resp = await apiFetch('/api/v2/risk-templates/session-state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ locked, resetWindow }),
        });
        if (resp.ok) {
          const d = await resp.json();
          setSessionLockStarted(Boolean(d.sessionLockStarted));
          if (typeof d.sessionStartMs === 'number') setSessionStartMs(d.sessionStartMs);
        } else {
          setSessionLockStarted(locked);
          if (resetWindow || !locked) setSessionStartMs(Date.now());
        }
      } catch {
        setSessionLockStarted(locked);
        if (resetWindow || !locked) setSessionStartMs(Date.now());
      }
      void fetchImmutableAuditLog();
    },
    [fetchImmutableAuditLog]
  );

  const handleSaveRiskTemplate = useCallback(
    async (tpl: RiskTemplate): Promise<{ ok: boolean; error?: string }> => {
      try {
        const activeIds = accountsRef.current.filter((a) => a.position !== 0).map((a) => a.id);
        const resp = await apiFetch('/api/v2/risk-templates/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ template: tpl, activeAccountIds: activeIds }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          void fetchImmutableAuditLog();
          return { ok: false, error: data.error || 'Failed to save template.' };
        }
        if (Array.isArray(data.templates)) setRiskTemplates(data.templates);
        setBanner({ text: `Saved Risk Template "${tpl.name}".`, tone: 'ok' });
        void fetchImmutableAuditLog();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Save failed.' };
      }
    },
    [fetchImmutableAuditLog]
  );

  const handleDeleteRiskTemplate = useCallback(
    async (templateId: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const resp = await apiFetch(`/api/v2/risk-templates/${encodeURIComponent(templateId)}`, {
          method: 'DELETE',
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          void fetchImmutableAuditLog();
          return { ok: false, error: data.error || 'Cannot delete locked template.' };
        }
        if (Array.isArray(data.templates)) setRiskTemplates(data.templates);
        if (data.bindings) setTemplateBindings(data.bindings);
        void fetchImmutableAuditLog();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Delete failed.' };
      }
    },
    [fetchImmutableAuditLog]
  );

  const handleApplyRiskTemplate = useCallback(
    async (
      templateId: string,
      accountIds: string[]
    ): Promise<{ ok: boolean; applied: number; blocked: number; message?: string }> => {
      const tpl = riskTemplatesRef.current.find((t) => t.id === templateId);
      if (!tpl) return { ok: false, applied: 0, blocked: accountIds.length, message: 'Template not found.' };
      const activeIds = accountsRef.current.filter((a) => a.position !== 0).map((a) => a.id);
      try {
        const resp = await apiFetch('/api/v2/risk-templates/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ templateId, accountIds, activeAccountIds: activeIds }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          void fetchImmutableAuditLog();
          return { ok: false, applied: 0, blocked: accountIds.length, message: data.error || 'Apply failed.' };
        }
        const appliedIds: string[] = Array.isArray(data.appliedAccountIds) ? data.appliedAccountIds : [];
        const blockedIds: string[] = Array.isArray(data.blockedAccountIds) ? data.blockedAccountIds : [];
        if (data.bindings) setTemplateBindings(data.bindings);

        if (appliedIds.length > 0) {
          const appliedSet = new Set(appliedIds);
          setAccounts((prev) =>
            prev.map((a) => {
              if (!appliedSet.has(a.id)) return a;
              const updated: TradingAccount = {
                ...a,
                maxContracts: Math.max(1, Math.min(100, tpl.maxContractsPerPosition)),
                rules: {
                  ...a.rules,
                  dailyLossLimit: Math.min(a.rules.dailyLossLimit, tpl.dailyLossLimitUsd),
                },
              };
              if (user && user.emailVerified) {
                void saveAccountCloud(user.uid, updated, false);
              }
              return updated;
            })
          );
        }

        const msg =
          blockedIds.length > 0
            ? `Applied "${tpl.name}" to ${appliedIds.length} account(s); ${blockedIds.length} locked mid-session.`
            : `Applied "${tpl.name}" in 1 click to ${appliedIds.length} account(s).`;
        setBanner({ text: msg, tone: blockedIds.length > 0 ? 'warn' : 'ok' });
        void fetchImmutableAuditLog();
        return { ok: true, applied: appliedIds.length, blocked: blockedIds.length, message: msg };
      } catch (err) {
        return { ok: false, applied: 0, blocked: accountIds.length, message: err instanceof Error ? err.message : 'Apply failed.' };
      }
    },
    [fetchImmutableAuditLog, user]
  );

  const handleUnapplyRiskTemplate = useCallback(
    async (accountIds: string[]): Promise<{ ok: boolean; message?: string }> => {
      const activeIds = accountsRef.current.filter((a) => a.position !== 0).map((a) => a.id);
      try {
        const resp = await apiFetch('/api/v2/risk-templates/unapply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountIds, activeAccountIds: activeIds }),
        });
        const data = await resp.json();
        if (data.bindings) setTemplateBindings(data.bindings);
        const removedCount = Array.isArray(data.removedAccountIds) ? data.removedAccountIds.length : 0;
        const blockedCount = Array.isArray(data.blockedAccountIds) ? data.blockedAccountIds.length : 0;
        const msg =
          blockedCount > 0
            ? `Removed ${removedCount} binding(s); ${blockedCount} locked mid-session.`
            : `Removed template binding from ${removedCount} account(s).`;
        void fetchImmutableAuditLog();
        return { ok: true, message: msg };
      } catch {
        return { ok: false, message: 'Failed to remove binding.' };
      }
    },
    [fetchImmutableAuditLog]
  );

  const handleResetSession = () => {
    if (dropTimerRef.current) {
      window.clearInterval(dropTimerRef.current);
      dropTimerRef.current = null;
    }
    speedTrackerRef.current.reset();
    setLossSpeedPerSec(0);
    setKillSwitchLocked(false);
    dailyTargetAlertedRef.current = false;
    accountsRef.current = INITIAL_ACCOUNTS;
    setAccounts(INITIAL_ACCOUNTS);
    setMarketPrice(21000.0);
    setRegime('normal');
    setAlertRules((prev) => prev.map((r) => ({ ...r, lastTriggeredMs: undefined })));
    const startEq = INITIAL_ACCOUNTS.reduce((s, a) => s + a.state.equity, 0);
    const startDay = INITIAL_ACCOUNTS.reduce((s, a) => s + a.state.dayStartBalance, 0);
    const now = Date.now();
    setPnlHistory([
      {
        ts: now,
        timeLabel: formatTime12h(now, { includeSeconds: true }),
        sessionPnl: Math.round((startEq - startDay) * 100) / 100,
        equity: startEq,
        marketPrice: 21000.0,
      },
    ]);
    setBanner({ text: 'Session reset. All accounts protected inside limits & templates unlocked.', tone: 'ok' });
    void handleToggleTemplateSessionLock(false, true);
    void apiFetch('/api/feed/regime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ regime: 'normal', price: 21000.0, streaming: true }),
    });
    setStreaming(true);
  };

  const handleToggleBrowserNotify = async () => {
    if (browserNotifyEnabled) {
      setBrowserNotifyEnabled(false);
      return;
    }
    try {
      if (typeof Notification !== 'undefined') {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          setBrowserNotifyEnabled(true);
          dispatchBrowserRiskNotification('ProGuard Alerts Enabled', 'Desktop risk notifications are now active.');
        }
      }
    } catch {
      // Fallback safely if Notification API is unavailable
    }
  };

  const handleTriggerTestAlert = () => {
    const now = Date.now();
    const targetAcct = accounts[0]?.accountName || 'Apex PA · 50K #1';
    const testAlert: AlertEscalationItem = {
      id: `al-test-${now}`,
      accountName: targetAcct,
      severity: 'emergency',
      metricLabel: 'Manual Test',
      message: `TEST RISK ALERT: Escalation test triggered for ${targetAcct} (Popup → Push → SMS → Call).`,
      createdAtMs: now,
      acked: false,
      channelsSent: ['popup'],
    };
    setAlerts((prev) => [testAlert, ...prev].slice(0, 30));
    if (soundEnabled) playRiskAlertChime('emergency');
    if (browserNotifyEnabled) {
      dispatchBrowserRiskNotification('ProGuard Test Risk Alert', testAlert.message);
    }
  };

  const handleReplayFastDrop = () => {
    handleResetSession();
    setStreaming(false);
    let p = 21000.0;
    dropTimerRef.current = window.setInterval(() => {
      p -= 1.25;
      applyMarketTick(p, undefined, 1.9);
      if (p <= 20945) {
        if (dropTimerRef.current) window.clearInterval(dropTimerRef.current);
        dropTimerRef.current = null;
      }
    }, 80);
  };

  const handleExecuteMasterOrder = (order: OrderRequest) => {
    const blockEntryWithReason = (reason: string, actionSuffix: string) => {
      setLastCopierResults(
        accounts.map((a) => ({
          accountId: a.id,
          accountName: a.accountName,
          decision: 'block',
          qty: 0,
          reason,
        }))
      );
      setBanner({
        text: `Blocked entry on ${order.symbol}: ${reason}`,
        tone: 'warn',
      });
      void recordImmutableAudit({
        category: 'blocked_override',
        outcome: 'saved',
        action: `Blocked ${order.side.toUpperCase()} ${order.symbol} x${order.qty} (${actionSuffix})`,
        reason,
        symbol: order.symbol,
        side: order.side,
        qty: order.qty,
        estimatedSavedUsd: Math.max(100, (order.stopTicks || 20) * order.tickValue * order.qty),
        source: 'client_gate',
      });
    };

    if (!order.isExit && dailyRitual?.status === 'day_off') {
      blockEntryWithReason(
        `Day Off contract locked for ${dailyRitual.dateKey} — new entries disabled until tomorrow.`,
        'Day Off Contract'
      );
      return;
    }

    if (!order.isExit && dailyRitual?.status === 'active_locked') {
      const enabled = dailyRitual.enabledRuleIds;
      const sessionPnl = accounts.reduce(
        (s, a) => s + (a.state.equity - a.state.dayStartBalance),
        0
      );
      if (enabled.includes('daily_max_loss') && sessionPnl <= -dailyRitual.dailyMaxLossUsd) {
        blockEntryWithReason(
          `Locked Daily Max Loss (-$${dailyRitual.dailyMaxLossUsd.toLocaleString()}) reached (Session P&L $${sessionPnl.toFixed(0)}).`,
          'Daily Max Loss'
        );
        return;
      }

      const liveIsoDay = new Date().toISOString().slice(0, 10);
      const disc = evaluateDiscipline(ledger, dailyRitual.disciplineRules, liveIsoDay);

      if (
        enabled.includes('max_trades_per_day') &&
        disc.dayTrades >= dailyRitual.disciplineRules.maxTradesPerDay
      ) {
        blockEntryWithReason(
          `Locked Max Trades / Day cap (${disc.dayTrades}/${dailyRitual.disciplineRules.maxTradesPerDay}) reached.`,
          'Max Trades Cap'
        );
        return;
      }

      if (
        enabled.includes('daily_profit_lock') &&
        dailyRitual.disciplineRules.dailyProfitLock &&
        Math.max(disc.dayPnl, sessionPnl) >= dailyRitual.disciplineRules.dailyProfitLock
      ) {
        blockEntryWithReason(
          `Locked Daily Profit Lock ($${dailyRitual.disciplineRules.dailyProfitLock.toLocaleString()}) hit — green day protected.`,
          'Profit Lock'
        );
        return;
      }

      if (
        enabled.includes('trailing_giveback_guard') &&
        disc.dayPeak >= dailyRitual.disciplineRules.givebackMinPeak &&
        disc.dayPnl <= disc.dayPeak * (1 - dailyRitual.disciplineRules.givebackPct)
      ) {
        blockEntryWithReason(
          `Trailing profit giveback guard (${Math.round(dailyRitual.disciplineRules.givebackPct * 100)}% of $${disc.dayPeak.toFixed(0)} peak) active.`,
          'Giveback Guard'
        );
        return;
      }

      if (
        enabled.includes('loss_streak_cooldown') &&
        disc.cooldownActive &&
        disc.lastLossTs > 0 &&
        disc.lastLossTs + dailyRitual.disciplineRules.cooldownMin * 60_000 > Date.now()
      ) {
        const minsLeft = Math.max(
          1,
          Math.ceil(
            (disc.lastLossTs + dailyRitual.disciplineRules.cooldownMin * 60_000 - Date.now()) /
              60_000
          )
        );
        blockEntryWithReason(
          `Loss streak cool-down timer active (${minsLeft}m left after ${disc.lossStreak} consecutive losses).`,
          'Loss Streak Cool-Down'
        );
        return;
      }

      if (
        enabled.includes('anti_revenge_window') &&
        disc.lastLossTs > 0 &&
        disc.lastLossTs + dailyRitual.disciplineRules.revengeWindowMin * 60_000 > Date.now()
      ) {
        const minsLeft = Math.max(
          1,
          Math.ceil(
            (disc.lastLossTs +
              dailyRitual.disciplineRules.revengeWindowMin * 60_000 -
              Date.now()) /
              60_000
          )
        );
        blockEntryWithReason(
          `Anti-revenge window active (${minsLeft}m left after losing trade).`,
          'Anti-Revenge Window'
        );
        return;
      }
    }

    if (!order.isExit && sessionLockoutUntilMs && Date.now() < sessionLockoutUntilMs) {
      const minsLeft = Math.max(1, Math.ceil((sessionLockoutUntilMs - Date.now()) / 60_000));
      setLastCopierResults(
        accounts.map((a) => ({
          accountId: a.id,
          accountName: a.accountName,
          decision: 'block',
          qty: 0,
          reason: `Personal Cool-Down Lockout active (${minsLeft}m left)`,
        }))
      );
      setBanner({
        text: `Blocked entry on ${order.symbol}: Personal cool-down lockout active (${minsLeft}m remaining).`,
        tone: 'warn',
      });
      void recordImmutableAudit({
        category: 'blocked_override',
        outcome: 'saved',
        action: `Blocked ${order.side.toUpperCase()} ${order.symbol} x${order.qty} (Cool-Down Lockout)`,
        reason: `Personal cool-down lockout active (${minsLeft}m left) prevented tilt entry.`,
        symbol: order.symbol,
        side: order.side,
        qty: order.qty,
        estimatedSavedUsd: Math.max(100, (order.stopTicks || 20) * order.tickValue * order.qty),
        source: 'client_gate',
      });
      return;
    }
    const t0 = performance.now();
    const currentSymbolPrices = deriveSymbolPrices(marketPrice, esPrice);
    const { results, updatedAccounts } = riskService.evaluateOrder({
      order,
      accounts,
      events: economicEvents,
      killSwitchLocked,
      nowIso: new Date().toISOString(),
      marketPrice,
      symbolPrices: currentSymbolPrices,
      templateContext: {
        templates: riskTemplates,
        bindings: templateBindings,
        ledger,
        sessionStartMs,
      },
    });
    const gateUs = Math.max(0.4, Math.round((performance.now() - t0) * 1000 * 10) / 10);
    setLatency((prev) => ({
      count: prev.count + 1,
      p50Us: Math.min(prev.p50Us || gateUs, gateUs),
      p99Us: Math.max(prev.p99Us, gateUs),
      maxUs: Math.max(prev.maxUs, gateUs),
      lastTickIso: new Date().toISOString(),
    }));
    setLastCopierResults(results);

    // Non-blocking concurrent fan-out via standard BrokerConnector router (Tradovate / Rithmic / multi-broker / Local Bridge)
    const allowedLegs = results
      .filter((r) => (r.decision === 'allow' || r.decision === 'reduce') && r.qty > 0)
      .map((r) => ({
        accountId: r.accountId,
        qty: r.qty,
        broker: accounts.find((a) => a.id === r.accountId)?.broker,
      }));
    let executionPromise: ReturnType<typeof orderService.execute> | null = null;
    if (allowedLegs.length > 0) {
      executionPromise = orderService.execute({
        order,
        copierMode,
        localBridgeUrl,
        legs: allowedLegs,
      }, currentSymbolPrices[order.symbol]);
      void executionPromise.then((dispatchResult) => {
        const confirmedAccountIds = new Set(dispatchResult.dispatches
          .filter((dispatch) => dispatch.transport !== 'paper_order_api')
          .map((dispatch) => dispatch.accountId));
        const confirmedAccounts = accountsRef.current.map((account) =>
          confirmedAccountIds.has(account.id)
            ? updatedAccounts.find((updated) => updated.id === account.id) || account
            : account
        );
        if (confirmedAccountIds.size) {
          accountsRef.current = confirmedAccounts;
          setAccounts(confirmedAccounts);
        }
        if (user && user.emailVerified) {
          confirmedAccounts
            .filter((account) => confirmedAccountIds.has(account.id))
            .forEach((account) => void saveAccountCloud(user.uid, account, false));
        }
        const simulatedCount = dispatchResult.dispatches.filter(
          (dispatch) => dispatch.confirmation === 'simulated_fill'
        ).length;
        const acknowledgedCount = dispatchResult.dispatches.length - simulatedCount;
        if (dispatchResult.pending?.length) {
          setBanner({
            text: `${dispatchResult.dispatches.length} confirmed, ${dispatchResult.failures?.length || 0} failed, ${dispatchResult.pending.length} awaiting confirmation. ${dispatchResult.copierMode === 'local' ? 'Verify workstation positions before resubmitting.' : 'Check recent paper orders before resubmitting.'}`,
            tone: 'warn',
          });
        } else if (!dispatchResult.ok) {
          const failedCount = dispatchResult.failures?.length || allowedLegs.length;
          setBanner({
            text: dispatchResult.partial
              ? `Partial dispatch: ${dispatchResult.dispatches.length} accepted, ${failedCount} failed.`
              : `Order dispatch failed: ${dispatchResult.error || dispatchResult.failures?.[0]?.error || 'No broker acknowledgement.'}`,
            tone: 'bad',
          });
          void recordImmutableAudit({
            category: 'system',
            outcome: 'blocked',
            action: dispatchResult.partial ? 'Partial order dispatch' : 'Order dispatch failed',
            reason: dispatchResult.error || dispatchResult.failures?.map((failure) => `${failure.accountId}: ${failure.error}`).join('; ') || 'No broker acknowledgement.',
            symbol: order.symbol,
            side: order.side,
            qty: allowedLegs.reduce((sum, leg) => sum + leg.qty, 0),
            latencyUs: dispatchResult.totalLatencyUs,
            source: 'broker_adapter',
          });
        } else {
          setBanner({
            text: `${simulatedCount ? `${simulatedCount} simulated fill${simulatedCount === 1 ? '' : 's'}` : ''}${simulatedCount && acknowledgedCount ? '; ' : ''}${acknowledgedCount ? `${acknowledgedCount} sandbox broker acknowledgement${acknowledgedCount === 1 ? '' : 's'}` : ''}.`,
            tone: 'ok',
          });
        }
        for (const dispatch of dispatchResult.dispatches) {
          void recordImmutableAudit({
            category: 'order',
            outcome: 'executed',
            action: dispatch.confirmation === 'simulated_fill'
              ? `Simulated fill ${order.side.toUpperCase()} ${order.symbol}`
              : `Sandbox broker acknowledged ${order.side.toUpperCase()} ${order.symbol}`,
            reason: `${dispatch.mode} via ${dispatch.transport}; source=${dispatch.executionSource}.`,
            accountName: accounts.find((account) => account.id === dispatch.accountId)?.accountName,
            symbol: order.symbol,
            side: order.side,
            qty: allowedLegs.find((leg) => leg.accountId === dispatch.accountId)?.qty,
            latencyUs: dispatch.latencyUs,
            source: 'broker_adapter',
          });
        }
        if (dispatchResult.dispatches.length > 0 && !order.isExit && !sessionLockStarted) {
          void handleToggleTemplateSessionLock(true, false);
        }
      });
    }

    // Permanently log every allowed/reduced order & blocked override into the Immutable Audit Log
    for (const r of results) {
      if (r.decision === 'skip') continue;
      const acct = accounts.find((a) => a.id === r.accountId);
      if (r.decision === 'block') {
        void recordImmutableAudit({
          category: 'blocked_override',
          outcome: 'saved',
          action: `Blocked ${order.side.toUpperCase()} ${order.symbol} x${order.qty}`,
          reason: r.reason,
          accountName: r.accountName,
          firm: acct?.firm,
          symbol: order.symbol,
          side: order.side,
          qty: order.qty,
          estimatedSavedUsd: Math.max(125, (order.stopTicks || 20) * order.tickValue * Math.max(1, order.qty)),
          latencyUs: gateUs,
          source: 'client_gate',
        });
      } else {
        void recordImmutableAudit({
          category: 'order',
          outcome: 'info',
          action: `${r.decision === 'reduce' ? 'Sized Down' : 'Allowed'} ${order.side.toUpperCase()} ${order.symbol} x${r.qty}`,
          reason: `${r.reason} Awaiting execution acknowledgement.`,
          accountName: r.accountName,
          firm: acct?.firm,
          symbol: order.symbol,
          side: order.side,
          qty: r.qty,
          latencyUs: gateUs,
          source: 'client_gate',
        });
      }
    }

    // If exit closed trades, append verified trade records sequentially for every filled follower into the SHA-256 ledger
    if (order.isExit && executionPromise) {
      void executionPromise.then((dispatchResult) => {
        const confirmedAccountIds = new Set(dispatchResult.dispatches
          .filter((dispatch) => dispatch.transport !== 'paper_order_api')
          .map((dispatch) => dispatch.accountId));
        const filledExits = results.filter(
          (r) => confirmedAccountIds.has(r.accountId)
            && (r.decision === 'allow' || r.decision === 'reduce')
            && r.qty > 0
        );
      if (filledExits.length > 0) {
        const preOrderAccounts = accounts;
        void (async () => {
          const baseTs = Date.now();
          for (let idx = 0; idx < filledExits.length; idx += 1) {
            const filled = filledExits[idx];
            const acct = preOrderAccounts.find((a) => a.id === filled.accountId);
            if (!acct) continue;
            const exitPx =
              currentSymbolPrices[acct.symbol] ?? (acct.symbol === 'NQ' ? marketPrice : acct.avgPrice);
            const netPnl =
              Math.round(
                ((exitPx - acct.avgPrice) * filled.qty * acct.pointValue * (acct.position > 0 ? 1 : -1) - 4.5) * 100
              ) / 100;
            await appendVerifiedTrade({
              id: `tr-${baseTs}-${idx}-${filled.accountId}`,
              kind: 'trade',
              recordedAt: Math.floor(baseTs / 1000),
              accountId: acct.accountName,
              propFirm: acct.firm,
              brokerOrderId: `${order.id}-${filled.accountId}`,
              symbol: acct.symbol || order.symbol,
              side: acct.position > 0 ? 'long' : 'short',
              qty: filled.qty,
              entryTime: order.timeIso,
              exitTime: new Date().toISOString(),
              entryPrice: acct.avgPrice,
              exitPrice: exitPx,
              pointValue: acct.pointValue,
              marginUsed: filled.qty * 16500,
              commission: 3.0,
              fees: 1.5,
              grossPnl: netPnl + 4.5,
              netPnl,
              result: netPnl > 0 ? 'win' : netPnl < 0 ? 'loss' : 'breakeven',
              setup: order.setup || 'Copier',
            });
          }
        })();
      }
      });
    }
  };

  const handleAddAccount = async (input: {
    accountName: string;
    firm: string;
    broker?: BrokerKind;
    symbol: string;
    pointValue: number;
    startBalance: number;
    maxDrawdown: number;
    dailyLossLimit: number;
  }) => {
    const quota = PLAN_ACCOUNT_LIMITS[profile.planTier] ?? 15;
    if (accounts.length >= quota) {
      setBanner({
        text: `Account quota reached (${accounts.length}/${quota}) on ${profile.planTier.replace('_', ' ')} plan. Upgrade in Account & Legal.`,
        tone: 'warn',
      });
      setActiveTab('account');
      return;
    }
    const liveSymbolPrices = deriveSymbolPrices(marketPrice, esPrice);
    const spec = getInstrumentSpec(input.symbol);
    const newAcct: TradingAccount = {
      id: `acct-${Date.now()}`,
      accountName: input.accountName,
      firm: input.firm,
      accountType: `${spec.assetClass} · Custom`,
      broker: input.broker || 'Simulated',
      rules: {
        startBalance: input.startBalance,
        maxDrawdown: input.maxDrawdown,
        dailyLossLimit: input.dailyLossLimit,
        ddType: 'trailing_eod',
        lockAtStart: true,
        dailyBasis: 'equity',
      },
      state: {
        balance: input.startBalance,
        equity: input.startBalance,
        peakEquity: input.startBalance,
        peakEodBalance: input.startBalance,
        dayStartBalance: input.startBalance,
      },
      maxContracts: 5,
      copierPolicy: 'allowed',
      copierAck: true,
      newsBlackoutMin: 5,
      consistencyPct: 0.3,
      minTradingDays: 5,
      profitTarget: input.startBalance * 0.06,
      verifiedOn: nowVerifiedTimestampIso(),
      multiplier: 1,
      symbol: input.symbol,
      position: 0,
      avgPrice: liveSymbolPrices[input.symbol] ?? spec.basePrice,
      pointValue: input.pointValue,
      safetyPct: 0.85,
      status: 'protected',
    };
    if (!user?.emailVerified) {
      setBanner({ text: 'Verify your email before adding a trading account.', tone: 'warn' });
      return;
    }
    try {
      await saveAccountCloud(user.uid, newAcct, true);
      setAccounts((prev) => prev.some((account) => account.id === newAcct.id) ? prev : [...prev, newAcct]);
      setBanner({ text: `${newAcct.accountName} was added and protected.`, tone: 'good' });
    } catch (error) {
      let message = 'The account could not be added.';
      if (error instanceof Error) {
        try {
          const parsed = JSON.parse(error.message);
          message = parsed.error || message;
        } catch {
          message = error.message || message;
        }
      }
      setBanner({ text: message, tone: 'warn' });
    }
  };

  const handleVerifyLedger = async () => {
    const res = await verifyLedgerChain(ledger);
    setChainValid(res.valid);
    setBrokenIndex(res.brokenIndex);
    setHeadHash(res.headHash);
  };

  const handleSimulateTamper = async () => {
    if (ledger.length < 3) return;
    const tampered = ledger.map((e, i) => (i === 2 ? { ...e, netPnl: 9999.0 } : e));
    setLedger(tampered);
    const res = await verifyLedgerChain(tampered);
    setChainValid(res.valid);
    setBrokenIndex(res.brokenIndex);
  };

  const handleRestoreLedger = async () => {
    setLedger(originalLedgerSnapshot);
    const res = await verifyLedgerChain(originalLedgerSnapshot);
    setChainValid(res.valid);
    setBrokenIndex(res.brokenIndex);
    setHeadHash(res.headHash);
  };

  const handleAppendCorrection = async (seq: number, reason: string, netPnlDelta: number) => {
    const prevHash = ledger[ledger.length - 1]?.hash ?? GENESIS_HASH;
    const nextSeq = ledger.length;
    const target = ledger[seq] ?? ledger[0];
    const draft: Omit<LedgerEntryRecord, 'hash'> = {
      id: `corr-${Date.now()}`,
      seq: nextSeq,
      kind: 'correction',
      recordedAt: Math.floor(Date.now() / 1000),
      prevHash,
      accountId: target?.accountId || 'Apex PA · 50K #1',
      propFirm: target?.propFirm || 'Apex Trader Funding',
      brokerOrderId: `CORR-${nextSeq}`,
      symbol: target?.symbol || 'NQ',
      side: target?.side || 'long',
      qty: target?.qty || 1,
      entryTime: new Date().toISOString(),
      exitTime: new Date().toISOString(),
      entryPrice: target?.entryPrice || 21000,
      exitPrice: target?.exitPrice || 21000,
      pointValue: 20,
      marginUsed: 0,
      commission: 0,
      fees: 0,
      grossPnl: netPnlDelta,
      netPnl: netPnlDelta,
      result: netPnlDelta >= 0 ? 'win' : 'loss',
      setup: 'Correction',
      correctsSeq: seq,
      reason,
    };
    const hash = await computeEntryHash(draft, prevHash);
    const full = { ...draft, hash };
    const updated = [...ledger, full];
    setLedger(updated);
    setOriginalLedgerSnapshot(updated);
    setHeadHash(hash);
    if (user && user.emailVerified) void appendLedgerEntryCloud(user.uid, full);
  };

  const handleQuarantineFirm = (firm: string, summary: string) => {
    setFirmRules((prev) =>
      prev.map((r) => {
        if (r.firm !== firm) return r;
        const next = { ...r, quarantined: true, verifiedOn: null, lastDiffSummary: summary };
        if (user && user.emailVerified) void saveFirmRuleCloud(user.uid, next, false);
        return next;
      })
    );
    setAccounts((prev) =>
      prev.map((a) => {
        if (a.firm !== firm) return a;
        const next: TradingAccount = { ...a, verifiedOn: null, status: 'quarantined' as AccountStatus };
        if (user && user.emailVerified) void saveAccountCloud(user.uid, next, false);
        return next;
      })
    );
    setBanner({ text: `${firm} quarantined after rule diff detected. New entries paused; exits remain active.`, tone: 'warn' });
    recordAudit('rule_quarantine', `${firm} quarantined: ${summary}`);
  };

  const handleApproveRule = (ruleId: string, updates: Partial<FirmRuleRecord>, reviewer: string) => {
    const verifiedStamp = nowVerifiedTimestampIso();
    let firmName = '';
    setFirmRules((prev) =>
      prev.map((r) => {
        if (r.id !== ruleId) return r;
        firmName = r.firm;
        const next = { ...r, ...updates, quarantined: false, verifiedOn: verifiedStamp };
        if (user && user.emailVerified) void saveFirmRuleCloud(user.uid, next, false);
        return next;
      })
    );
    if (firmName) {
      setAccounts((prev) =>
        prev.map((a) => {
          if (a.firm !== firmName) return a;
          const next: TradingAccount = {
            ...a,
            verifiedOn: verifiedStamp,
            maxContracts: updates.maxContracts ?? a.maxContracts,
            status: a.status === 'quarantined' ? 'protected' : a.status,
          };
          if (user && user.emailVerified) void saveAccountCloud(user.uid, next, false);
          return next;
        })
      );
      recordAudit('rule_approve', `${firmName} rules confirmed by ${reviewer}`);
      setBanner({ text: `${firmName} rules verified by ${reviewer}. Trading resumed.`, tone: 'ok' });
    }
  };

  const handleRunHourlyRuleVerification = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (ruleVerifyInFlightRef.current) return null;
      ruleVerifyInFlightRef.current = true;
      try {
        const seen = new Set<string>();
        const uniqueFirms = firmRulesRef.current
          .filter((r) => {
            if (seen.has(r.firm)) return false;
            seen.add(r.firm);
            return true;
          })
          .map((r) => ({ firm: r.firm, sourceUrl: r.sourceUrl }));

        const resp = await apiFetch('/api/rules/scan-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ firms: uniqueFirms }),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as {
          ok: boolean;
          lastSweepAt?: string;
          nextSweepAt?: string;
          results?: Array<{ firm: string; changed: boolean; hash: string; scannedAt: string }>;
        };
        const results = Array.isArray(data.results) ? data.results : [];
        const changedMap = new Map<string, string>();
        const verifiedFirms = new Set<string>();
        for (const r of results) {
          if (r.changed) {
            changedMap.set(r.firm, r.hash);
          } else {
            verifiedFirms.add(r.firm);
          }
        }

        const verifiedStamp = nowVerifiedTimestampIso();
        setFirmRules((prev) =>
          prev.map((rule) => {
            if (changedMap.has(rule.firm)) {
              const next: FirmRuleRecord = {
                ...rule,
                quarantined: true,
                verifiedOn: null,
                lastDiffSummary: `Hourly watcher hash change (${changedMap.get(rule.firm)})`,
              };
              if (user && user.emailVerified) void saveFirmRuleCloud(user.uid, next, false);
              return next;
            }
            if (verifiedFirms.has(rule.firm) && !rule.quarantined) {
              const next: FirmRuleRecord = { ...rule, verifiedOn: verifiedStamp };
              if (user && user.emailVerified) void saveFirmRuleCloud(user.uid, next, false);
              return next;
            }
            return rule;
          })
        );

        setAccounts((prev) =>
          prev.map((acct) => {
            if (changedMap.has(acct.firm)) {
              const next: TradingAccount = { ...acct, verifiedOn: null, status: 'quarantined' as AccountStatus };
              if (user && user.emailVerified) void saveAccountCloud(user.uid, next, false);
              return next;
            }
            if (verifiedFirms.has(acct.firm) && acct.status !== 'quarantined') {
              const next: TradingAccount = { ...acct, verifiedOn: verifiedStamp };
              if (user && user.emailVerified) void saveAccountCloud(user.uid, next, false);
              return next;
            }
            return acct;
          })
        );

        setLastHourlyRuleVerifyAt(data.lastSweepAt || verifiedStamp);

        if (changedMap.size > 0) {
          const changedNames = Array.from(changedMap.keys()).join(', ');
          setBanner({
            text: `Hourly Rule Watcher quarantined ${changedNames} after detecting live rules change.`,
            tone: 'warn',
          });
          recordAudit('rule_quarantine', `Hourly rule sweep quarantined: ${changedNames}`);
        } else if (!opts?.silent) {
          setBanner({
            text: `1-Hour Rule Verification complete: ${results.length} prop firms matched baseline.`,
            tone: 'ok',
          });
          recordAudit('rule_approve', `1-Hour Rule Watcher verified ${results.length} firms against live rules`);
        }

        return {
          scanned: results.length,
          changed: changedMap.size,
          lastSweepAt: data.lastSweepAt ?? verifiedStamp,
          nextSweepAt: data.nextSweepAt ?? null,
        };
      } catch {
        return null;
      } finally {
        ruleVerifyInFlightRef.current = false;
      }
    },
    [recordAudit, user]
  );

  useEffect(() => {
    if (!autoHourlyRuleVerify) return;
    void handleRunHourlyRuleVerification({ silent: true });
    const intervalId = window.setInterval(() => {
      void handleRunHourlyRuleVerification({ silent: true });
    }, 3_600_000);
    return () => window.clearInterval(intervalId);
  }, [autoHourlyRuleVerify, handleRunHourlyRuleVerification]);

  const handleAddFirmRule = (input: Omit<FirmRuleRecord, 'id'>) => {
    const created: FirmRuleRecord = {
      ...input,
      id: `rule-${Date.now()}`,
    };
    setFirmRules((prev) => [created, ...prev]);
    if (user && user.emailVerified) {
      void saveFirmRuleCloud(user.uid, created, true);
    }
    recordAudit('rule_approve', `Added custom prop firm rulebook: ${created.firm} (${created.accountType})`);
    setBanner({ text: `Added ${created.firm} rulebook to Watcher.`, tone: 'ok' });
  };

  const handleCreateShareLink = (
    label: string,
    scopes: string[],
    ttlHours: number,
    tokenHash: string,
    rawToken: string
  ) => {
    const expiresAt = Date.now() + ttlHours * 3600 * 1000;
    const newLink: ShareLinkRecord = {
      id: `shr-${Date.now()}`,
      tokenPreview: rawToken.slice(0, 14) + '...',
      tokenHash,
      label,
      scopes,
      expiresAt,
      revoked: false,
      createdAt: Date.now(),
    };
    setShareLinks((prev) => [newLink, ...prev]);
    setShareAudit((prev) => [
      { ts: Date.now(), linkId: newLink.id, action: 'create', scope: scopes.join(','), actor: profile.displayName },
      ...prev,
    ]);
    if (user && user.emailVerified) void saveShareLinkCloud(user.uid, newLink, false);

    // Publish scoped snapshot to Express Public Investor Portal API
    const trades = ledger.filter((t) => t.kind === 'trade');
    const wins = trades.filter((t) => t.netPnl > 0);
    const losses = trades.filter((t) => t.netPnl < 0);
    const grossWin = wins.reduce((s, t) => s + t.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
    void apiFetch('/api/share/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tokenHash,
        label,
        ownerName: profile.displayName,
        scopes,
        expiresAt,
        headHash,
        snapshot: {
          summary: {
            netPnl: ledger.reduce((s, t) => s + t.netPnl, 0),
            winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
            totalTrades: trades.length,
            profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0,
          },
          history: ledger,
          payouts,
          accounts: accounts.map((a) => ({
            id: a.id,
            accountName: a.accountName,
            firm: a.firm,
            equity: a.state.equity,
            status: a.status,
            symbol: a.symbol,
          })),
        },
      }),
    }).catch(() => {});
  };

  const handleTestShareAccess = async (token: string, scope: string, actor: string) => {
    const h = await sha256Hex(token.trim());
    const match = shareLinks.find((l) => l.tokenHash === h);
    const ok = Boolean(match && !match.revoked && Date.now() < match.expiresAt && match.scopes.includes(scope));
    setShareAudit((prev) => [
      {
        ts: Date.now(),
        linkId: match?.id || 'unknown',
        action: ok ? 'access_ok' : 'access_denied',
        scope,
        actor,
      },
      ...prev,
    ]);
    recordAudit('share_access', `Share token ${ok ? 'GRANTED' : 'DENIED'} for scope '${scope}' (${actor})`);
  };

  const handleRevokeShareLink = (id: string) => {
    setShareLinks((prev) => prev.map((l) => (l.id === id ? { ...l, revoked: true } : l)));
    setShareAudit((prev) => [{ ts: Date.now(), linkId: id, action: 'revoke', scope: 'all', actor: profile.displayName }, ...prev]);
    const target = shareLinks.find((l) => l.id === id);
    if (target) {
      void apiFetch(`/api/share/${encodeURIComponent(target.tokenHash)}/revoke`, { method: 'POST' }).catch(() => {});
      if (user && user.emailVerified) void saveShareLinkCloud(user.uid, target, true);
    }
  };

  if (publicShareToken) {
    return (
      <ErrorBoundary>
        <PublicSharePortal
          token={publicShareToken}
          onExitShare={() => {
            setPublicShareToken(null);
            if (window.location.search.includes('share=')) {
              window.history.replaceState({}, '', window.location.pathname);
            }
          }}
        />
      </ErrorBoundary>
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.key === activeTab) ?? NAV_ITEMS[0];
  const activeSection = NAV_SECTIONS.find((s) => s.key === activeNav.section) ?? NAV_SECTIONS[0];
  const sectionSubItems = NAV_ITEMS.filter((n) => n.section === activeSection.key);
  const lastQuoteMs = Date.parse(lastMarketTickIso);
  const quoteAgeSec = Number.isFinite(lastQuoteMs)
    ? Math.max(0, Math.floor((dayClockMs - lastQuoteMs) / 1000))
    : null;
  const lastQuoteTime = Number.isFinite(lastQuoteMs)
    ? new Date(lastQuoteMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : 'UNKNOWN';

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#F5F4F0] dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex pt-7">
        {demoMode && (
          <div
            className="fixed inset-x-0 top-0 z-[70] h-7 bg-amber-400 text-amber-950 flex items-center justify-center gap-3 px-3 text-[11px] font-bold tracking-wide"
            role="status"
          >
            <span>PROGUARD DEMO MODE</span>
            <span aria-hidden="true">·</span>
            <span>{marketDataSource}</span>
            <span aria-hidden="true">·</span>
            <span>QUOTE {lastQuoteTime} ({quoteAgeSec === null ? 'UNKNOWN AGE' : `${quoteAgeSec}s OLD`})</span>
            <span aria-hidden="true">·</span>
            <span>LIVE EXECUTION BLOCKED</span>
          </div>
        )}
        {/* Obsidian & Limestone Architectural Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-68 lg:fixed lg:inset-y-0 border-r border-zinc-900/[0.08] dark:border-white/[0.08] bg-white/95 dark:bg-[#0C0C0F]">
          <div className="h-16 px-5 flex items-center justify-between border-b border-zinc-900/[0.08] dark:border-white/[0.08]">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setActiveTab('console');
              }}
              className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-zinc-950 dark:text-white whitespace-nowrap shrink-0 font-display"
            >
              <img src="/icon.svg" alt="ProGuard logo" className="w-8 h-8 rounded-xl ring-1 ring-zinc-900/10 dark:ring-white/10" />
              <span>ProGuard</span>
            </a>
          </div>

          <nav className="flex-1 px-3 py-5 space-y-1.5 overflow-y-auto" aria-label="Main sections">
            <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider uppercase text-zinc-400 dark:text-zinc-500">
              Workspace
            </div>
            {NAV_SECTIONS.map((sec) => {
              const Icon = sec.icon;
              const active = activeSection.key === sec.key;
              const unreadCount = sec.key === 'home' ? alerts.filter((a) => !a.acked).length : 0;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setActiveTab(sec.defaultTab)}
                  className={`relative w-full text-left flex items-start gap-3 px-3.5 py-3 rounded-xl transition-colors border ${
                    active
                      ? 'bg-zinc-900/[0.05] dark:bg-white/[0.06] border-zinc-900/[0.08] dark:border-white/[0.08] text-zinc-950 dark:text-white'
                      : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-900/[0.03] dark:hover:bg-white/[0.03] hover:text-zinc-950 dark:hover:text-zinc-100'
                  }`}
                >
                  <span
                    className={`absolute left-1.5 top-3 bottom-3 w-[3px] rounded-full transition-colors ${
                      active ? 'bg-emerald-500' : 'bg-transparent'
                    }`}
                    aria-hidden="true"
                  />
                  <Icon
                    className={`w-4 h-4 mt-1 shrink-0 ${
                      active ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400 dark:text-zinc-500'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold tracking-tight truncate">
                        <span
                          className={`font-mono text-[11px] mr-1.5 ${
                            active ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400 dark:text-zinc-500'
                          }`}
                        >
                          {sec.num}.
                        </span>
                        {sec.label}
                      </span>
                      {unreadCount > 0 && (
                        <span className="text-xs font-mono font-bold text-rose-500 tabular-nums shrink-0">
                          {unreadCount}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">{sec.subtitle}</div>
                  </div>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-3">
            <PWAInstallButton />
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <button
                type="button"
                onClick={() => setActiveTab('account')}
                className="truncate hover:text-zinc-950 dark:hover:text-white text-left font-medium"
              >
                {user ? user.email : 'Guest Mode · Sign In'}
              </button>
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] text-xs font-medium text-zinc-700 dark:text-zinc-300"
                aria-label="Toggle color theme"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{darkMode ? 'Light' : 'Dark'}</span>
              </button>
            </div>
          </div>
        </aside>

        {/* Main Content Shell */}
        <div className="flex-1 lg:pl-68 flex flex-col min-w-0">
          {/* Translucent Architectural Top Bar */}
          <header className="sticky top-0 z-30 h-16 px-4 lg:px-8 border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-[#F5F4F0]/80 dark:bg-[#09090B]/80 backdrop-blur-xl flex items-center justify-between gap-6">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06]"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <span className="hidden xl:inline text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                  {activeSection.num}. {activeSection.label}
                </span>
                <span className="hidden xl:inline text-zinc-300 dark:text-zinc-700" aria-hidden="true">/</span>
                <h1 className="text-base lg:text-lg font-bold text-zinc-950 dark:text-white truncate font-display">
                  {activeNav.label}
                </h1>
              </div>
            </div>

            <div className="hidden md:flex items-center gap-3 text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
              <span className={streaming ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                {streaming ? 'Live' : 'Paused'}
              </span>
              <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">|</span>
              <span>NQ {marketPrice.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
              <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">|</span>
              <span>ES {esPrice.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <TimezoneClockMenu />
              <button
                type="button"
                onClick={() => setRitualModalOpen(true)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 min-h-[40px] transition-colors ${
                  dailyRitual?.status === 'day_off'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : dailyRitual?.status === 'active_locked'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-900/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111114] hover:bg-zinc-50 dark:hover:bg-[#18181C] text-zinc-800 dark:text-zinc-200'
                }`}
              >
                {dailyRitual?.status === 'day_off' ? (
                  <>
                    <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Day Off</span>
                  </>
                ) : dailyRitual?.status === 'active_locked' ? (
                  <>
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline font-mono tabular-nums">
                      Locked · ${dailyRitual.dailyProfitGoalUsd.toLocaleString()}
                    </span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="hidden sm:inline">Check-In</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111114] hover:bg-zinc-50 dark:hover:bg-[#18181C] px-3 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap shrink-0 min-h-[40px] transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="hidden sm:inline">AI Helper</span>
              </button>
              <button
                type="button"
                onClick={() => void handleFlattenAll()}
                className="rounded-xl border border-rose-500/35 bg-rose-500/12 hover:bg-rose-600 px-3.5 lg:px-4 py-2 text-xs lg:text-sm font-semibold text-rose-700 dark:text-rose-300 hover:text-white whitespace-nowrap shrink-0 min-h-[40px] transition-colors"
              >
                Stop All Trades
              </button>
            </div>
          </header>

          {/* Active View Viewport */}
          <main className="flex-1 px-4 py-5 lg:px-8 lg:py-6 pb-24 lg:pb-10 max-w-7xl w-full mx-auto space-y-5">
            {/* Simple Plain-English Header & Ordered Sub-Portion Bar */}
            <div className="space-y-3">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                {activeNav.description}
              </p>
              {sectionSubItems.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-white/85 dark:bg-[#111114] border border-zinc-900/[0.08] dark:border-white/[0.08]">
                  {sectionSubItems.map((sub, idx) => {
                    const SubIcon = sub.icon;
                    const isSubActive = activeTab === sub.key;
                    return (
                      <button
                        key={sub.key}
                        type="button"
                        onClick={() => setActiveTab(sub.key)}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          isSubActive
                            ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                            : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.04] hover:text-zinc-950 dark:hover:text-white'
                        }`}
                      >
                        <span className={`font-mono text-[11px] ${isSubActive ? 'opacity-70' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {idx + 1}.
                        </span>
                        <SubIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>{sub.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {(() => {
              const unreadAlerts = alerts.filter((a) => !a.acked);
              if (unreadAlerts.length === 0) return null;
              const latest = unreadAlerts[0];
              const toneCls =
                latest.severity === 'critical'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-200'
                  : latest.severity === 'emergency'
                  ? 'border-orange-500/35 bg-orange-500/10 text-orange-700 dark:text-orange-200'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-200';
              return (
                <div
                  role="alert"
                  className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${toneCls}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span className="font-semibold capitalize shrink-0">{latest.severity}:</span>
                    <span className="font-medium truncate">{latest.message}</span>
                    {unreadAlerts.length > 1 && (
                      <span className="font-mono tabular-nums opacity-80 shrink-0">
                        (+{unreadAlerts.length - 1} more)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {activeTab !== 'console' && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('console')}
                        className="rounded-lg border border-current/30 px-2.5 py-1 font-semibold hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
                      >
                        Go to Home
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAlerts((prev) => prev.map((a) => (a.id === latest.id ? { ...a, acked: true } : a)))}
                      className="rounded-lg border border-current/30 px-2.5 py-1 font-semibold hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
                    >
                      Got it
                    </button>
                  </div>
                </div>
              );
            })()}

            {activeTab === 'console' && (
              <RiskConsoleView
                accounts={accounts}
                marketPrice={marketPrice}
                esPrice={esPrice}
                symbolPrices={deriveSymbolPrices(marketPrice, esPrice)}
                dailyPnlTarget={dailyPnlTarget}
                eodFlattenEnabled={eodFlattenEnabled}
                eodCutoffEt={eodCutoffEt}
                alertWebhookUrl={alertWebhookUrl}
                streaming={streaming}
                regime={regime}
                lossSpeedPerSec={lossSpeedPerSec}
                latency={latency}
                alerts={alerts}
                alertRules={alertRules}
                pnlHistory={pnlHistory}
                soundEnabled={soundEnabled}
                browserNotifyEnabled={browserNotifyEnabled}
                planTier={profile.planTier}
                maxAccountsQuota={PLAN_ACCOUNT_LIMITS[profile.planTier]}
                banner={banner}
                onOpenBilling={() => setActiveTab('account')}
                onChangeDailyPnlTarget={handleChangeDailyPnlTarget}
                onToggleEodFlatten={handleToggleEodFlatten}
                onChangeEodCutoffEt={handleChangeEodCutoffEt}
                onSaveAlertWebhook={async (url, extra) => {
                  try {
                    const resp = await apiFetch('/api/v2/alerts/config', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        webhookUrl: url,
                        telegramBotToken: extra?.telegramBotToken,
                        telegramChatId: extra?.telegramChatId,
                        smsPhoneNumber: extra?.smsPhoneNumber,
                      }),
                    });
                    if (resp.ok) {
                      const config = await resp.json();
                      externalAlertsReady.current = Boolean(config.webhookConfigured || config.telegramConfigured || config.smsConfigured);
                      setAlertWebhookUrl(url);
                    }
                    return resp.ok;
                  } catch {
                    return false;
                  }
                }}
                onManualPrice={(p) => {
                  setStreaming(false);
                  applyMarketTick(p, undefined, 1.5);
                }}
                onChangeRegime={(r) => {
                  setRegime(r);
                  setStreaming(true);
                  void apiFetch('/api/feed/regime', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ regime: r, streaming: true }),
                  });
                }}
                onToggleStream={() => {
                  const next = !streaming;
                  setStreaming(next);
                  void apiFetch('/api/feed/regime', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ streaming: next }),
                  });
                }}
                onReplayDrop={handleReplayFastDrop}
                onResetAccounts={handleResetSession}
                onFlattenAccount={handleFlattenSingle}
                onClosePosition={handleClosePosition}
                onSetBrackets={handleSetBrackets}
                onAckAlert={(id) => setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, acked: true } : a)))}
                onAckAllAlerts={() => setAlerts((prev) => prev.map((a) => ({ ...a, acked: true })))}
                onClearAckedAlerts={() => setAlerts((prev) => prev.filter((a) => !a.acked))}
                onTriggerTestAlert={handleTriggerTestAlert}
                onToggleSound={() => setSoundEnabled((s) => !s)}
                onToggleBrowserNotify={() => void handleToggleBrowserNotify()}
                onAddAlertRule={(rule) =>
                  setAlertRules((prev) => [{ ...rule, id: `rule-${Date.now()}` }, ...prev])
                }
                onToggleAlertRule={(id) =>
                  setAlertRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)))
                }
                onDeleteAlertRule={(id) =>
                  setAlertRules((prev) => prev.filter((r) => r.id !== id))
                }
                riskTemplates={riskTemplates}
                templateBindings={templateBindings}
                sessionLockStarted={sessionLockStarted}
                dailyRulesLocked={Boolean(dailyRitual)}
                onOpenDailyRitual={() => setRitualModalOpen(true)}
                onQuickApplyTemplate={handleApplyRiskTemplate}
                onOpenTemplatesTab={() => setActiveTab('templates')}
                onAddAccount={handleAddAccount}
              />
            )}

            {activeTab === 'templates' && (
              <RiskTemplatesView
                templates={riskTemplates}
                bindings={templateBindings}
                accounts={accounts}
                ledger={ledger}
                sessionLockStarted={sessionLockStarted}
                sessionStartMs={sessionStartMs}
                onSaveTemplate={handleSaveRiskTemplate}
                onDeleteTemplate={handleDeleteRiskTemplate}
                onApplyTemplate={handleApplyRiskTemplate}
                onUnapplyAccounts={handleUnapplyRiskTemplate}
                onToggleSessionLock={handleToggleTemplateSessionLock}
              />
            )}

            {activeTab === 'performance' && (
              <PerformanceOverview
                ledger={ledger}
                accounts={accounts}
                dailyPnlTarget={dailyPnlTarget}
                onChangeDailyPnlTarget={handleChangeDailyPnlTarget}
              />
            )}

            {activeTab === 'copier' && (
              <CopierView
                ownerUid={user?.emailVerified ? user.uid : undefined}
                accounts={accounts}
                ledger={ledger}
                marketPrice={marketPrice}
                symbolPrices={deriveSymbolPrices(marketPrice, esPrice)}
                killSwitchLocked={killSwitchLocked}
                sessionLockoutUntilMs={sessionLockoutUntilMs}
                copierMode={copierMode}
                localBridgeUrl={localBridgeUrl}
                disciplineRules={disciplineRules}
                lastResults={lastCopierResults}
                riskTemplates={riskTemplates}
                templateBindings={templateBindings}
                sessionLockStarted={sessionLockStarted}
                dailyRulesLocked={Boolean(dailyRitual)}
                onOpenDailyRitual={() => setRitualModalOpen(true)}
                onOpenTemplatesTab={() => setActiveTab('templates')}
                onExecuteMasterOrder={handleExecuteMasterOrder}
                onUnlockKillSwitch={() => setKillSwitchLocked(false)}
                onSetSessionLockout={handleSetSessionLockout}
                onChangeCopierMode={setCopierMode}
                onChangeLocalBridgeUrl={setLocalBridgeUrl}
                onUpdateDisciplineRules={handleUpdateDisciplineRules}
              />
            )}

            {activeTab === 'toolkit' && (
              <TraderToolkitView
                accounts={accounts}
                symbolPrices={deriveSymbolPrices(marketPrice, esPrice)}
                onSendToCopier={(symbol, side, qty, stopTicks, setup) => {
                  const spec = getInstrumentSpec(symbol);
                  handleExecuteMasterOrder({
                    id: `ord-tk-${crypto.randomUUID()}`,
                    symbol,
                    side,
                    qty,
                    timeIso: new Date().toISOString(),
                    stopTicks,
                    tickValue: spec.tickValue,
                    isExit: false,
                    setup,
                  });
                  setActiveTab('copier');
                }}
              />
            )}

            {activeTab === 'market' && (
              <MarketAndReplayView
                priceHistory={priceHistory}
                currentPrice={marketPrice}
                esPrice={esPrice}
                symbolPrices={deriveSymbolPrices(marketPrice, esPrice)}
                streaming={streaming}
                economicEvents={economicEvents}
                calendarSource={calendarSource}
                ledger={ledger}
                onToggleStream={() => setStreaming((s) => !s)}
                onAddEconomicEvent={(ev) => setEconomicEvents((prev) => [...prev, ev])}
                onSyncLiveCalendar={() => syncLiveCalendar(true)}
              />
            )}

            {activeTab === 'news' && (
              <NewsAgentsView
                externalFlashTs={newsFlashTs}
                onPinBlackoutEvent={(ev, headline) => {
                  setEconomicEvents((prev) => [ev, ...prev]);
                  setBanner({
                    text: `Pinned breaking catalyst to Copier News Blackout Guard: ${headline}`,
                    tone: 'warn',
                  });
                  void fetchImmutableAuditLog();
                }}
              />
            )}

            {activeTab === 'ledger' && (
              <LedgerAndSharingView
                ledger={ledger}
                chainValid={chainValid}
                brokenIndex={brokenIndex}
                headHash={headHash}
                shareLinks={shareLinks}
                shareAudit={shareAudit}
                ownerName={profile.displayName}
                onVerifyChain={() => void handleVerifyLedger()}
                onSimulateTamper={() => void handleSimulateTamper()}
                onRestoreLedger={() => void handleRestoreLedger()}
                onAppendCorrection={(seq, reason, delta) => void handleAppendCorrection(seq, reason, delta)}
                onCreateShareLink={handleCreateShareLink}
                onTestShareAccess={(tok, sc, actor) => void handleTestShareAccess(tok, sc, actor)}
                onRevokeShareLink={handleRevokeShareLink}
                onOpenPublicShare={(raw) => {
                  window.history.replaceState({}, '', `/?share=${encodeURIComponent(raw)}`);
                  setPublicShareToken(raw);
                }}
              />
            )}

            {activeTab === 'audit' && (
              <ImmutableAuditLogView
                entries={immutableAudit}
                chainValid={immutableAuditChainValid}
                brokenIndex={immutableAuditBrokenIndex}
                headHash={immutableAuditHeadHash}
                totalSavedUsd={immutableAuditSavedUsd}
                onVerifyChain={fetchImmutableAuditLog}
              />
            )}

            {activeTab === 'journaling' && (
              <TradeZellaJournalView
                ledger={ledger}
                accounts={accounts}
                annotations={annotations}
                onUpdateAnnotation={handleUpdateAnnotation}
                onLogManualTrades={handleLogManualTrades}
              />
            )}

            {activeTab === 'journal' && (
              <JournalAndPayoutsView
                ledger={ledger}
                accounts={accounts}
                dailyPnlTarget={dailyPnlTarget}
                onChangeDailyPnlTarget={setDailyPnlTarget}
                payouts={payouts}
                firmRules={firmRules}
                annotations={annotations}
                onUpdateAnnotation={handleUpdateAnnotation}
                onLogManualTrades={handleLogManualTrades}
                onAddPayoutRecord={(rec) => {
                  const full: PayoutRecord = { ...rec, id: `pay-${Date.now()}` };
                  setPayouts((prev) => [full, ...prev]);
                  if (user && user.emailVerified) void createPayoutCloud(user.uid, full);
                }}
              />
            )}

            {activeTab === 'rules' && (
              <RulesAndWatcherView
                firmRules={firmRules}
                onQuarantineFirm={handleQuarantineFirm}
                onApproveRule={handleApproveRule}
                onAddFirmRule={handleAddFirmRule}
                autoHourlyVerify={autoHourlyRuleVerify}
                onToggleAutoHourlyVerify={setAutoHourlyRuleVerify}
                lastHourlyRuleVerifyAt={lastHourlyRuleVerifyAt}
                onVerifyAllRulesNow={() => handleRunHourlyRuleVerification({ silent: false })}
              />
            )}

            {activeTab === 'leaderboard' && (
              <FirmLeaderboardView
                firmRules={firmRules}
                accounts={accounts}
                payouts={payouts}
                ledger={ledger}
              />
            )}

            {activeTab === 'infra' && (
              <InfraAndBrokersView
                accounts={accounts}
                latency={latency}
                firestoreStatus={firestoreStatus}
                chainValid={chainValid}
                onLogAudit={recordAudit}
                onRefreshImmutableAudit={() => void fetchImmutableAuditLog()}
              />
            )}

            {activeTab === 'agents' && (
              <AgentTeamView
                accounts={accounts}
                ledger={ledger}
                payouts={payouts}
                chainValid={chainValid}
                dailyPnlTarget={dailyPnlTarget}
                copierMode={copierMode}
                userEmail={user?.email || profile.email || 'ndoimyaan@gmail.com'}
              />
            )}

            {activeTab === 'community' && (
              <CommunityMentorView
                accounts={accounts}
                ledger={ledger}
                dailyPnlTarget={dailyPnlTarget}
                copierMode={copierMode}
                eodAutoFlattenEnabled={eodFlattenEnabled}
                brokerAuditDone={auditLogs.some((l) => l.category === 'broker_conformance')}
                onJumpToTab={(t) => setActiveTab(t)}
              />
            )}

            {activeTab === 'account' && (
              <AccountBillingLegalView
                user={user}
                profile={profile}
                auditLogs={auditLogs}
                headHash={headHash}
                onSignIn={() => void signInWithGoogle()}
                onSignOut={() => void signOutUser()}
                onAcceptLegal={(version) => {
                  setProfile((prev) => ({ ...prev, acceptedTermsVersion: version }));
                  if (user && user.emailVerified) void updateUserProfileCloud(user.uid, { acceptedTermsVersion: version });
                  recordAudit('legal_accept', `Accepted Terms of Service & Protection Guarantee SLA v${version}`);
                }}
              />
            )}
          </main>
        </div>

        {/* Mobile Slide-Over Drawer Organized by Section */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-black/65 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-80 max-w-[85vw] bg-white dark:bg-[#111114] h-full flex flex-col border-r border-zinc-900/[0.08] dark:border-white/[0.08] z-10">
              <div className="h-14 px-4 flex items-center justify-between border-b border-zinc-900/[0.08] dark:border-white/[0.08]">
                <span className="font-bold text-zinc-950 dark:text-white font-display">ProGuard Workspace</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-900/[0.05] dark:hover:bg-white/[0.06]"
                  aria-label="Close navigation menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
                {NAV_SECTIONS.map((sec) => (
                  <div key={sec.key} className="space-y-1">
                    <div className="px-3 text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {sec.num}. {sec.label}
                    </div>
                    {NAV_ITEMS.filter((n) => n.section === sec.key).map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setActiveTab(item.key);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium min-h-[44px] ${
                            active
                              ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 font-semibold'
                              : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.04]'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
              <div className="p-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] flex items-center justify-between gap-2">
                <PWAInstallButton compact />
                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="min-h-[40px] px-3 rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] text-xs flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200"
                >
                  {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>{darkMode ? 'Light' : 'Dark'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile One-Tap Emergency Stop Control */}
        <button
          type="button"
          onClick={() => void handleFlattenAll()}
          className="lg:hidden fixed bottom-20 right-4 z-40 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white shadow-lg shadow-rose-950/50 px-4 py-3 text-xs font-bold tracking-wide inline-flex items-center gap-1.5 min-h-[44px]"
          aria-label="Emergency stop all trades"
        >
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>STOP ALL</span>
        </button>

        {/* Mobile Bottom 5-Section Thumb Tab Bar */}
        <nav
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#F5F4F0]/90 dark:bg-[#09090B]/90 backdrop-blur-xl border-t border-zinc-900/[0.08] dark:border-white/[0.08] pb-safe"
          aria-label="Mobile quick tabs"
        >
          <div className="grid grid-cols-5 h-16">
            {NAV_SECTIONS.filter((sec) => sec.key !== 'history').map((sec) => {
              const Icon = sec.icon;
              const active = activeSection.key === sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setActiveTab(sec.defaultTab)}
                  className={`flex flex-col items-center justify-center min-h-[44px] ${
                    active ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[10px] mt-1 leading-none">{sec.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <AICopilotModal
          open={copilotOpen}
          onClose={() => setCopilotOpen(false)}
          accounts={accounts}
          ledger={ledger}
          payouts={payouts}
          firmRules={firmRules}
          navItems={NAV_ITEMS.map((n) => ({ key: n.key, label: n.label }))}
          darkMode={darkMode}
          streaming={streaming}
          onSelectTab={(key) => setActiveTab(key as TabKey)}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onToggleStream={() => setStreaming((s) => !s)}
          onLockoutMinutes={(mins) => handleSetSessionLockout(mins)}
          onFlattenAll={() => void handleFlattenAll()}
        />

        <DailySessionRitualModal
          open={ritualModalOpen}
          dateKey={todayDateKey}
          existingRitual={dailyRitual}
          initialGoalUsd={dailyPnlTarget}
          initialDisciplineRules={disciplineRules}
          initialEodFlattenEnabled={eodFlattenEnabled}
          initialEodCutoffEt={eodCutoffEt}
          onClose={() => {
            if (dailyRitual) setRitualModalOpen(false);
          }}
          onLockSession={handleLockDailySession}
        />

        <OfflineIndicator />
      </div>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <DemoSafetyProvider>
      <ProGuardApp />
    </DemoSafetyProvider>
  );
}
