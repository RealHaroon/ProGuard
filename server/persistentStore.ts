import fs from 'fs';
import path from 'path';
import {
  AccountTemplateBinding,
  PREBUILT_RISK_TEMPLATES,
  RiskTemplate,
} from '../src/engine/riskTemplates.ts';
import type {
  DailySessionRitualRecord,
  ImmutableAuditEntry,
  NewsAgentId,
  NewsAgentRuntimeState,
  NewsCustomQueryResult,
  NewsIntelligenceItem,
} from '../src/engine/types.ts';

// ---------------------------------------------------------------------------
// Durable Server-Side State Store (.proguard-server-state.json)
// Survives process restarts for Watchdog arming, Alert channels, Share links,
// Community Playbook posts, Support Tickets, and Mentor Cohort enrollments.
// ---------------------------------------------------------------------------

export interface PersistedCommunityPost {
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

export interface PersistedSupportTicket {
  id: string;
  subject: string;
  category: 'Broker API' | 'Firm Rules' | 'Billing & SLA' | 'Bug Report';
  priority: 'Normal' | 'Urgent';
  message: string;
  status: 'Open' | 'In Review' | 'Resolved';
  createdAt: string;
}

export interface PersistedMentorMember {
  id: string;
  name: string;
  shareToken: string;
  winRate: number;
  netPnl: number;
  ddEfficiency: number;
  maxLimitUsedPct: number;
  note: string;
  verifiedLive: boolean;
  updatedAt: string;
}

export interface PersistedShareRecord {
  tokenHash: string;
  label: string;
  ownerName: string;
  scopes: string[];
  expiresAt: number;
  revoked: boolean;
  headHash: string;
  snapshot: {
    summary?: Record<string, unknown>;
    history?: unknown[];
    payouts?: unknown[];
    accounts?: unknown[];
  };
}

export interface AlertChannelSettings {
  webhookUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
  smsPhoneNumber: string;
  enableTwilioVoice: boolean;
}

export interface PersistedWatchdogEvent {
  id: string;
  ts: string;
  reason: string;
  accountsFlattened: number;
  latencyUs: number;
}

export interface PersistedAgentDeliverable {
  id: string;
  agentId: string;
  agentName: string;
  roleTitle: string;
  department: 'executive' | 'engineering' | 'product_design' | 'growth_ops';
  trigger: 'manual' | 'autopilot' | 'directive';
  prompt: string;
  summary: string;
  decisions: string[];
  technicalOrDesignSpec: string;
  nextActions: string[];
  priority: 'critical' | 'high' | 'normal';
  estimatedImpact: string;
  createdAt: string;
  latencyMs: number;
}

export interface PersistedAgentRuntimeState {
  agentId: string;
  status: 'idle' | 'working' | 'completed' | 'error';
  tasksCompleted: number;
  lastRunAt: string | null;
  lastHeadline: string;
  lastError?: string;
}

export interface PersistedMeetingTurn {
  id: string;
  speakerRole: 'founder' | 'ceo' | 'cfo' | 'executive';
  speakerName: string;
  speakerTitle: string;
  message: string;
  createdAt: string;
}

export interface PersistedExecutiveMeeting {
  id: string;
  title: string;
  scheduledForIso: string;
  durationMin: number;
  organizerEmail: string;
  attendeeIds: string[];
  agendaItems: string[];
  status: 'scheduled' | 'in_session' | 'completed';
  resolutions: string[];
  transcript: PersistedMeetingTurn[];
  createdAt: string;
  updatedAt: string;
}

export interface PersistedAgentTeamState {
  autopilotEnabled: boolean;
  autopilotIntervalMin: 5 | 15 | 30 | 60;
  autopilotUseAi: boolean;
  lastAutopilotRunAt: string | null;
  lastSystemAuditSummary: string;
  agentStates: Record<string, PersistedAgentRuntimeState>;
  reports: PersistedAgentDeliverable[];
  meetings: PersistedExecutiveMeeting[];
  lastWorkspaceSnapshot: Record<string, unknown>;
}

export interface PersistedCloudEnforcerEvent {
  id: string;
  ts: string;
  accountId: string;
  accountName: string;
  trigger: string;
  detail: string;
  savedUsd: number;
  terminalWasOffline: boolean;
}

export interface PersistedNewsAgentsState {
  enabled247: boolean;
  scanIntervalMin: 5 | 15 | 30 | 60;
  activeAgentIds: NewsAgentId[];
  lastSweepAt: string | null;
  totalScansCompleted: number;
  totalHeadlinesProcessed: number;
  agentStates: Record<string, NewsAgentRuntimeState>;
  items: NewsIntelligenceItem[];
  customQueries: NewsCustomQueryResult[];
}

export interface DurableAppState {
  watchdogArmed: boolean;
  watchdogGraceSec: number;
  watchdogEvents: PersistedWatchdogEvent[];
  ruleSnapshotHashes: Record<string, { hash: string; scannedAt: string; fetchedLive: boolean; sourceUrl?: string }>;
  ruleLastHourlySweepAt: string | null;
  ruleNextHourlySweepAt: string | null;
  alertChannels: AlertChannelSettings;
  shares: Record<string, PersistedShareRecord>;
  communityPosts: PersistedCommunityPost[];
  supportTickets: PersistedSupportTicket[];
  mentorCohort: PersistedMentorMember[];
  agentTeam: PersistedAgentTeamState;
  newsAgents: PersistedNewsAgentsState;
  riskTemplates: RiskTemplate[];
  accountTemplateBindings: Record<string, AccountTemplateBinding>;
  sessionLockStarted: boolean;
  sessionStartMs: number;
  immutableAuditLog: ImmutableAuditEntry[];
  immutableAuditHeadHash: string;
  cloudEnforcerEnabled: boolean;
  desktopTerminalConnected: boolean;
  cloudEnforcerLastSweepAt: string | null;
  cloudEnforcerTicksEvaluated: number;
  cloudEnforcerEvents: PersistedCloudEnforcerEvent[];
  dailyRituals: Record<string, DailySessionRitualRecord>;
}

const DEFAULT_POSTS: PersistedCommunityPost[] = [
  {
    id: 'cp-1',
    author: 'Marcus V. · 4x Funded',
    badge: 'Apex & Topstep',
    symbol: 'NQ',
    bias: 'Bullish',
    title: 'NY Open ORB Reclaim above PDH (21,000 pivot)',
    body: 'Waiting for 15m close back above VWAP before deploying 2 NQ with automatic 85% trailing limit lock.',
    likes: 18,
    createdAt: 'Today · 9:14 AM ET',
  },
  {
    id: 'cp-2',
    author: 'Elena K. · FX Funded',
    badge: 'FTMO & The5ers',
    symbol: 'EURUSD',
    bias: 'Bearish',
    title: 'DXY strength into London/NY overlap',
    body: '2-lot short scaled across FTMO + The5ers using 0.5R risk per entry; CPI blackout window armed (+/-5m).',
    likes: 11,
    createdAt: 'Today · 8:05 AM ET',
  },
  {
    id: 'cp-3',
    author: 'Devon R. · Metals Desk',
    badge: 'Bulenox & MFFU',
    symbol: 'GC',
    bias: 'Review',
    title: 'How ProGuard EOD Auto-Flatten saved my XFA Friday afternoon',
    body: 'Turned on 4:55 PM ET automated close so I never accidentally hold through the 5:00 PM maintenance halt.',
    likes: 24,
    createdAt: 'Yesterday · 5:10 PM ET',
  },
];

const DEFAULT_COHORT: PersistedMentorMember[] = [
  {
    id: 'm-1',
    name: 'Jordan T. (Apex 50K PA)',
    shareToken: '',
    winRate: 61.4,
    netPnl: 3840,
    ddEfficiency: 88,
    maxLimitUsedPct: 34,
    note: 'Consistent ORB execution; eliminated afternoon FOMO entries.',
    verifiedLive: false,
    updatedAt: '2026-11-22T14:00:00Z',
  },
  {
    id: 'm-2',
    name: 'Sasha P. (Topstep Combine)',
    shareToken: '',
    winRate: 49.0,
    netPnl: 1620,
    ddEfficiency: 76,
    maxLimitUsedPct: 62,
    note: 'Needs tighter daily profit lock ($800) to avoid mid-day giveback.',
    verifiedLive: false,
    updatedAt: '2026-11-22T14:00:00Z',
  },
  {
    id: 'm-3',
    name: 'Liam W. (FTMO 100K FX)',
    shareToken: '',
    winRate: 57.8,
    netPnl: 5410,
    ddEfficiency: 92,
    maxLimitUsedPct: 21,
    note: 'Zero rule warnings for 14 consecutive sessions. Ready for scale-up.',
    verifiedLive: false,
    updatedAt: '2026-11-22T14:00:00Z',
  },
];

const STATE_FILE = path.resolve(process.cwd(), '.proguard-server-state.json');
const LEGACY_STATE_FILE = path.resolve(process.cwd(), '.propguard-server-state.json');

const DEFAULT_MEETINGS: PersistedExecutiveMeeting[] = [
  {
    id: 'mtg-ceo-cfo-exec-sync',
    title: 'Founder · CEO & CFO Executive Strategy & Treasury Sync',
    scheduledForIso: '2026-11-23T07:00:00-08:00',
    durationMin: 30,
    organizerEmail: 'ndoimyaan@gmail.com',
    attendeeIds: ['ceo', 'cfo'],
    agendaItems: [
      'Review live portfolio drawdown headroom, 24/7 Watchdog SLA, and broker uptime',
      'Audit prop-firm challenge expenses vs. verified payouts, net ROI, and SaaS pricing margins',
      'Align on top 2 engineering/design priorities and Q4 customer acquisition targets',
      'Sign off on overnight autonomous agent guardrails and capital allocation',
    ],
    status: 'scheduled',
    resolutions: [],
    transcript: [],
    createdAt: '2026-11-23T06:30:00-08:00',
    updatedAt: '2026-11-23T06:30:00-08:00',
  },
];

export function loadDurableState(): DurableAppState {
  const defaults: DurableAppState = {
    watchdogArmed: true,
    watchdogGraceSec: 8,
    watchdogEvents: [],
    ruleSnapshotHashes: {},
    ruleLastHourlySweepAt: null,
    ruleNextHourlySweepAt: null,
    alertChannels: {
      webhookUrl: process.env.ALERT_WEBHOOK_URL || '',
      telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
      telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
      smsPhoneNumber: '',
      enableTwilioVoice: false,
    },
    shares: {},
    communityPosts: [...DEFAULT_POSTS],
    supportTickets: [],
    mentorCohort: [...DEFAULT_COHORT],
    agentTeam: {
      autopilotEnabled: true,
      autopilotIntervalMin: 15,
      autopilotUseAi: true,
      lastAutopilotRunAt: null,
      lastSystemAuditSummary: '24/7 autonomous guard initialized and monitoring runtime health.',
      agentStates: {},
      reports: [],
      meetings: [...DEFAULT_MEETINGS],
      lastWorkspaceSnapshot: {},
    },
    newsAgents: {
      enabled247: true,
      scanIntervalMin: 15,
      activeAgentIds: [
        'macro-fed',
        'index-futures',
        'fx-rates',
        'commodities-energy',
        'crypto-liquidity',
        'prop-volatility-guard',
      ],
      lastSweepAt: null,
      totalScansCompleted: 0,
      totalHeadlinesProcessed: 0,
      agentStates: {},
      items: [],
      customQueries: [],
    },
    riskTemplates: [...PREBUILT_RISK_TEMPLATES],
    accountTemplateBindings: {},
    sessionLockStarted: false,
    sessionStartMs: Date.now(),
    immutableAuditLog: [],
    immutableAuditHeadHash: '0'.repeat(64),
    cloudEnforcerEnabled: true,
    desktopTerminalConnected: true,
    cloudEnforcerLastSweepAt: null,
    cloudEnforcerTicksEvaluated: 0,
    cloudEnforcerEvents: [],
    dailyRituals: {},
  };

  try {
    const sourceFile = fs.existsSync(STATE_FILE)
      ? STATE_FILE
      : fs.existsSync(LEGACY_STATE_FILE)
      ? LEGACY_STATE_FILE
      : null;
    if (!sourceFile) return defaults;
    const raw = fs.readFileSync(sourceFile, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DurableAppState>;
    return {
      ...defaults,
      ...parsed,
      watchdogEvents: Array.isArray(parsed.watchdogEvents) ? parsed.watchdogEvents : [],
      ruleSnapshotHashes: parsed.ruleSnapshotHashes || {},
      ruleLastHourlySweepAt: parsed.ruleLastHourlySweepAt ?? null,
      ruleNextHourlySweepAt: parsed.ruleNextHourlySweepAt ?? null,
      alertChannels: {
        ...defaults.alertChannels,
        ...(parsed.alertChannels || {}),
      },
      shares: parsed.shares || {},
      communityPosts:
        Array.isArray(parsed.communityPosts) && parsed.communityPosts.length > 0
          ? parsed.communityPosts
          : defaults.communityPosts,
      supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
      mentorCohort:
        Array.isArray(parsed.mentorCohort) && parsed.mentorCohort.length > 0
          ? parsed.mentorCohort
          : defaults.mentorCohort,
      agentTeam: {
        ...defaults.agentTeam,
        ...(parsed.agentTeam || {}),
        agentStates: parsed.agentTeam?.agentStates || {},
        reports: Array.isArray(parsed.agentTeam?.reports) ? parsed.agentTeam.reports : [],
        meetings:
          Array.isArray(parsed.agentTeam?.meetings) && parsed.agentTeam.meetings.length > 0
            ? parsed.agentTeam.meetings
            : defaults.agentTeam.meetings,
        lastWorkspaceSnapshot: parsed.agentTeam?.lastWorkspaceSnapshot || {},
      },
      newsAgents: {
        ...defaults.newsAgents,
        ...(parsed.newsAgents || {}),
        activeAgentIds:
          Array.isArray(parsed.newsAgents?.activeAgentIds) && parsed.newsAgents.activeAgentIds.length > 0
            ? parsed.newsAgents.activeAgentIds
            : defaults.newsAgents.activeAgentIds,
        agentStates: parsed.newsAgents?.agentStates || {},
        items: Array.isArray(parsed.newsAgents?.items) ? parsed.newsAgents.items : [],
        customQueries: Array.isArray(parsed.newsAgents?.customQueries) ? parsed.newsAgents.customQueries : [],
      },
      riskTemplates:
        Array.isArray(parsed.riskTemplates) && parsed.riskTemplates.length > 0
          ? parsed.riskTemplates
          : [...PREBUILT_RISK_TEMPLATES],
      accountTemplateBindings: parsed.accountTemplateBindings || {},
      sessionLockStarted: Boolean(parsed.sessionLockStarted),
      sessionStartMs:
        typeof parsed.sessionStartMs === 'number' && Number.isFinite(parsed.sessionStartMs)
          ? parsed.sessionStartMs
          : defaults.sessionStartMs,
      immutableAuditLog: Array.isArray(parsed.immutableAuditLog) ? parsed.immutableAuditLog : [],
      immutableAuditHeadHash:
        typeof parsed.immutableAuditHeadHash === 'string' && parsed.immutableAuditHeadHash.length === 64
          ? parsed.immutableAuditHeadHash
          : defaults.immutableAuditHeadHash,
      cloudEnforcerEnabled: parsed.cloudEnforcerEnabled !== undefined ? Boolean(parsed.cloudEnforcerEnabled) : true,
      desktopTerminalConnected:
        parsed.desktopTerminalConnected !== undefined ? Boolean(parsed.desktopTerminalConnected) : true,
      cloudEnforcerLastSweepAt: parsed.cloudEnforcerLastSweepAt ?? null,
      cloudEnforcerTicksEvaluated:
        typeof parsed.cloudEnforcerTicksEvaluated === 'number' ? parsed.cloudEnforcerTicksEvaluated : 0,
      cloudEnforcerEvents: Array.isArray(parsed.cloudEnforcerEvents) ? parsed.cloudEnforcerEvents : [],
      dailyRituals: parsed.dailyRituals && typeof parsed.dailyRituals === 'object' ? parsed.dailyRituals : {},
    };
  } catch {
    return defaults;
  }
}

let pendingSave: NodeJS.Timeout | null = null;
export function saveDurableState(state: DurableAppState): void {
  if (pendingSave) clearTimeout(pendingSave);
  pendingSave = setTimeout(() => {
    try {
      const tmp = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmp, STATE_FILE);
    } catch {
      // ignore non-writable filesystem edge cases
    }
  }, 50);
}
