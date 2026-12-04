import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { RithmicBrokerAdapter } from './server/rithmicAdapter.ts';
import {
  createBrokerAdapter,
  type ExtendedBrokerKind,
  type ProtocolAdapter,
} from './server/brokerAdapters.ts';
import {
  loadDurableState,
  type PersistedCloudEnforcerEvent,
  type PersistedCommunityPost,
  type PersistedExecutiveMeeting,
  type PersistedMentorMember,
  type PersistedSupportTicket,
  type PersistedWatchdogEvent,
  saveDurableState,
} from './server/persistentStore.ts';
import { generateLocalBridgeScript } from './server/localBridgeTemplate.ts';
import {
  AI_TEAM_ROSTER,
  buildDeterministicHealthScan,
  executeExecutiveMeetingTurnWithGemini,
  executeSingleAgentWithGemini,
  getAgentDefinition,
  type RuntimeContextSnapshot,
} from './server/aiAgentTeam.ts';
import { callGeminiWithRetry, extractGeminiErrorInfo, generateContentWithFallback } from './server/geminiUtils.ts';
import { formatDateTime12h, formatTime12h } from './src/engine/timeFormat.ts';
import {
  PREBUILT_RISK_TEMPLATES,
  type AccountTemplateBinding,
  type RiskTemplate,
} from './src/engine/riskTemplates.ts';
import type {
  DailySessionRitualRecord,
  ImmutableAuditCategory,
  ImmutableAuditEntry,
  ImmutableAuditOutcome,
  NewsAgentId,
  NewsIntelligenceItem,
} from './src/engine/types.ts';
import {
  askUnlimitedNewsAgentWithGemini,
  enrichOrScanDesksWithGemini,
  fetchLiveInstitutionalWires,
  getNewsAgentDef,
  NEWS_AGENT_DESK,
} from './server/newsAgents.ts';
import {
  apiRateLimit,
  DEMO_MODE,
  rejectLiveBrokerInDemo,
  requireDemoOwner,
} from './server/demoMode.ts';
import { validateCopierDispatch, validateOrderInput } from './server/requestValidation.ts';
import {
  redactPhoneNumber,
  validateAlertConfigPatch,
  validateAlertDispatch,
} from './server/alertChannels.ts';
import { registerTradingViewRoutes } from './server/routes/tradingViewRoutes.ts';
import { registerPaperOrderRoutes } from './server/routes/paperOrderRoutes.ts';
import { registerBillingRoutes, registerStripeWebhookRoute } from './server/routes/billingRoutes.ts';
import { registerOperationsRoutes } from './server/routes/operationsRoutes.ts';
import { registerAccountRoutes } from './server/routes/accountRoutes.ts';
import { ServiceTelemetry, structuredLog } from './server/observability.ts';
import { getAdminFirestore } from './server/firebaseAdmin.ts';
import {
  FirebaseAuditRepository,
  type AuditAppendInput,
  type AuditChainSummary,
} from './server/repositories/firebaseAuditRepository.ts';
import {
  createAlertDeliveryMessage,
  validateAlertIdempotencyKey,
  type AlertDeliveryChannel,
  type AlertDeliveryMessage,
} from './server/domain/alertOutbox.ts';
import { FirebaseAlertOutboxRepository } from './server/repositories/firebaseAlertOutboxRepository.ts';
import { AlertIdempotencyConflictError } from './server/repositories/alertOutboxRepository.ts';
import { AlertDeliveryWorker, NonRetryableAlertDeliveryError, RejectedAlertChannelError } from './server/services/alertDeliveryWorker.ts';
import { AlertDeliveryJob } from './server/services/alertDeliveryJob.ts';
import {
  FirebaseTenantRuntimeRepository,
  TenantRuntimeVersionConflictError,
  type DurableBrokerRecovery,
  type DurableEncryptedSecret,
  type DurableTenantRuntimeSnapshot,
} from './server/repositories/firebaseTenantRuntimeRepository.ts';
import {
  createScopedProxy,
  requiresTenantRuntime,
  TenantRuntimeRegistry,
} from './server/tenantRuntimeRegistry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const LEGACY_RUNTIME_OWNER = (process.env.PROGUARD_OWNER_UID || '').trim() || 'legacy-automation';

function asyncRoute(
  handler: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
): express.RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next);
  };
}

// ---------------------------------------------------------------------------
// 1. Gemini AI Server Client (User-Agent: 'aistudio-build')
// ---------------------------------------------------------------------------
function getGeminiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// ---------------------------------------------------------------------------
// 2. AES-256-GCM Vault & Security Helpers
// ---------------------------------------------------------------------------
function runtimeEncryptionKey(): Buffer {
  const configured = (process.env.PROGUARD_RUNTIME_ENCRYPTION_KEY || '').trim();
  const placeholder = /^(REPLACE|CHANGEME|MY_)/i.test(configured);
  if (configured && !placeholder) {
    const decoded = /^[a-fA-F0-9]{64}$/.test(configured)
      ? Buffer.from(configured, 'hex')
      : Buffer.from(configured, 'base64');
    if (decoded.length !== 32) throw new Error('PROGUARD_RUNTIME_ENCRYPTION_KEY must decode to exactly 32 bytes.');
    return decoded;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PROGUARD_RUNTIME_ENCRYPTION_KEY is required in production.');
  }
  return crypto.randomBytes(32);
}

const SESSION_AES_KEY = runtimeEncryptionKey();

function encryptSecret(plaintext: string): { iv: string; tag: string; ciphertext: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SESSION_AES_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

function decryptSecret(payload: { iv: string; tag: string; ciphertext: string }): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    SESSION_AES_KEY,
    Buffer.from(payload.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(payload.tag, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// ---------------------------------------------------------------------------
// 3. Durable State + Immutable Audit Log + Cloud Enforcer + Multi-Broker
// ---------------------------------------------------------------------------
const durableState = loadDurableState();
const AUDIT_GENESIS_HASH = '0'.repeat(64);

function computeServerAuditHash(
  payload: Omit<ImmutableAuditEntry, 'hash'>,
  prevHash: string
): string {
  const canonical = JSON.stringify({
    seq: payload.seq,
    prevHash,
    category: payload.category,
    outcome: payload.outcome,
    action: payload.action,
    reason: payload.reason,
    accountName: payload.accountName ?? '',
    firm: payload.firm ?? '',
    symbol: payload.symbol ?? '',
    side: payload.side ?? '',
    qty: payload.qty ?? 0,
    estimatedSavedUsd: payload.estimatedSavedUsd ?? 0,
    source: payload.source,
    timestampIso: payload.timestampIso,
  });
  return crypto.createHash('sha256').update(`${prevHash}|${canonical}`, 'utf8').digest('hex');
}

function appendLegacyServerAuditEntry(input: AuditAppendInput): ImmutableAuditEntry {
  const list = durableState.immutableAuditLog;
  const prevHash = list.length > 0 ? list[list.length - 1].hash : AUDIT_GENESIS_HASH;
  const seq = list.length;
  const draft: Omit<ImmutableAuditEntry, 'hash'> = {
    id: `ima-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 6)}`,
    seq,
    prevHash,
    category: input.category,
    outcome: input.outcome,
    action: String(input.action).slice(0, 120),
    reason: String(input.reason).slice(0, 320),
    ...(input.accountName ? { accountName: String(input.accountName).slice(0, 80) } : {}),
    ...(input.firm ? { firm: String(input.firm).slice(0, 64) } : {}),
    ...(input.symbol ? { symbol: String(input.symbol).slice(0, 16) } : {}),
    ...(input.side ? { side: input.side } : {}),
    ...(typeof input.qty === 'number' ? { qty: input.qty } : {}),
    ...(typeof input.estimatedSavedUsd === 'number' && input.estimatedSavedUsd > 0
      ? { estimatedSavedUsd: Math.round(input.estimatedSavedUsd * 100) / 100 }
      : {}),
    ...(typeof input.latencyUs === 'number' ? { latencyUs: Math.round(input.latencyUs * 10) / 10 } : {}),
    source: input.source,
    timestampIso: input.timestampIso || new Date().toISOString(),
  };
  const hash = computeServerAuditHash(draft, prevHash);
  const full: ImmutableAuditEntry = { ...draft, hash };
  list.push(full);
  if (list.length > 1000) {
    // Preserve chain consistency if capped, though 1000+ entries fit easily on disk; keep full chain intact
  }
  durableState.immutableAuditHeadHash = hash;
  saveDurableState(durableState);
  return full;
}

function verifyLegacyServerAuditChain(): { valid: boolean; brokenIndex: number | null; headHash: string } {
  const list = durableState.immutableAuditLog;
  let prev = AUDIT_GENESIS_HASH;
  for (let i = 0; i < list.length; i += 1) {
    const e = list[i];
    const { hash, ...draft } = e;
    const expected = computeServerAuditHash(draft, prev);
    if (e.prevHash !== prev || hash !== expected || e.seq !== i) {
      return { valid: false, brokenIndex: i, headHash: prev };
    }
    prev = hash;
  }
  return { valid: true, brokenIndex: null, headHash: prev };
}

if (DEMO_MODE && durableState.immutableAuditLog.length === 0) {
  appendLegacyServerAuditEntry({
    category: 'session',
    outcome: 'info',
    action: 'Cloud Risk Infrastructure Initialized',
    reason: 'ProGuard cloud enforcer & append-only SHA-256 discipline ledger booted on server infrastructure.',
    source: 'cloud_enforcer',
  });
}

interface SyncedCloudAccount {
  id: string;
  accountName: string;
  firm: string;
  broker: string;
  symbol: string;
  position: number;
  avgPrice: number;
  pointValue: number;
  balance: number;
  equity: number;
  dayStartBalance: number;
  peakEquity: number;
  dailyLossLimit: number;
  maxDrawdown: number;
  safetyPct: number;
  status: string;
}

type Regime = 'normal' | 'trend_up' | 'flash_drop' | 'volatile';

const marketState = {
  symbol: 'NQ',
  price: 21000.0,
  esPrice: 5980.0,
  regime: 'normal' as Regime,
  streaming: true,
  updatedAtMs: Date.now(),
};

const latencySamplesUs: number[] = [];
function recordLatencyUs(us: number) {
  latencySamplesUs.push(us);
  if (latencySamplesUs.length > 500) latencySamplesUs.shift();
}
function getLatencyReport() {
  if (latencySamplesUs.length === 0) {
    return { count: 0, p50Us: 0, p99Us: 0, maxUs: 0, lastTickIso: new Date().toISOString() };
  }
  const sorted = [...latencySamplesUs].sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  return {
    count: sorted.length,
    p50Us: Math.round(pick(50) * 10) / 10,
    p99Us: Math.round(pick(99) * 10) / 10,
    maxUs: Math.round(sorted[sorted.length - 1] * 10) / 10,
    lastTickIso: new Date().toISOString(),
  };
}

interface EncryptedBrokerSession {
  mode: ExtendedBrokerKind;
  accountSpec: string;
  accountId: number;
  baseUrl: string;
  encryptedToken: { iv: string; tag: string; ciphertext: string } | null;
  connectedAt: string;
  transport: string;
  sentOrderIds: Set<string>;
}

// Independent Per-Account Broker Session Registry (#12 true multi-account routing)
interface AccountBrokerBinding {
  tradingAccountId: string;
  accountName: string;
  mode: ExtendedBrokerKind;
  accountSpec: string;
  accountId: number;
  baseUrl: string;
  transport: string;
  encryptedToken: { iv: string; tag: string; ciphertext: string } | null;
  adapter: ProtocolAdapter | null;
  connectedAt: string;
}

class SimulatedAdapter {
  private pos: Record<string, number> = {};
  private sent = new Set<string>();

  place(symbol: string, side: 'buy' | 'sell', qty: number, orderId: string): boolean {
    if (this.sent.has(orderId)) return false;
    this.sent.add(orderId);
    this.pos[symbol] = (this.pos[symbol] || 0) + (side === 'buy' ? qty : -qty);
    return true;
  }

  position(symbol: string): number {
    return this.pos[symbol] || 0;
  }

  flatten(): void {
    this.pos = {};
  }
}

type ActiveAdapterRegistry = Record<Exclude<ExtendedBrokerKind, 'Simulated' | 'Rithmic'>, ProtocolAdapter>;

interface TenantRuntime {
  ownerUid: string;
  durableVersion: number;
  hydrated: boolean;
  brokerRecovery: DurableBrokerRecovery | null;
  watchdogState: {
    armed: boolean;
    graceSec: number;
    lastHeartbeatMs: number;
    openPositionsCount: number;
    autoFlattenTriggered: boolean;
  };
  watchdogEvents: PersistedWatchdogEvent[];
  brokerSession: EncryptedBrokerSession;
  accountBindings: Map<string, AccountBrokerBinding>;
  activeAdapters: ActiveAdapterRegistry | null;
  serverSimAdapter: SimulatedAdapter | null;
  rithmicAdapter: RithmicBrokerAdapter | null;
  syncedCloudAccounts: Map<string, SyncedCloudAccount>;
  cloud: {
    enabled: boolean;
    desktopTerminalConnected: boolean;
    ticksEvaluated: number;
    lastSweepAt: string | null;
    events: PersistedCloudEnforcerEvent[];
    sweepInFlight: boolean;
  };
  riskPolicy: {
    templates: RiskTemplate[];
    bindings: Record<string, AccountTemplateBinding>;
    sessionLockStarted: boolean;
    sessionStartMs: number;
  };
  alertRecovery: {
    configurationVersion: number;
    webhookUrl: DurableEncryptedSecret | null;
    telegramBotToken: DurableEncryptedSecret | null;
    telegramChatId: DurableEncryptedSecret | null;
    smsPhoneNumber: DurableEncryptedSecret | null;
    enableTwilioVoice: boolean;
  };
  eventClients: Set<express.Response>;
}

function createActiveAdapters(): ActiveAdapterRegistry {
  return {
    TradovateDemo: createBrokerAdapter('TradovateDemo'),
    TradovateLive: createBrokerAdapter('TradovateLive'),
    ProjectX: createBrokerAdapter('ProjectX'),
    NinjaTrader: createBrokerAdapter('NinjaTrader'),
    MetaTrader5: createBrokerAdapter('MetaTrader5'),
    MetaTrader4: createBrokerAdapter('MetaTrader4'),
    cTrader: createBrokerAdapter('cTrader'),
    InteractiveBrokers: createBrokerAdapter('InteractiveBrokers'),
    DXtrade: createBrokerAdapter('DXtrade'),
    TradeLocker: createBrokerAdapter('TradeLocker'),
    MatchTrader: createBrokerAdapter('MatchTrader'),
    TradingView: createBrokerAdapter('TradingView'),
    SierraChart: createBrokerAdapter('SierraChart'),
    CQG: createBrokerAdapter('CQG'),
    TradeStation: createBrokerAdapter('TradeStation'),
    OANDA: createBrokerAdapter('OANDA'),
    Alpaca: createBrokerAdapter('Alpaca'),
    Ironbeam: createBrokerAdapter('Ironbeam'),
    Quantower: createBrokerAdapter('Quantower'),
    MultiCharts: createBrokerAdapter('MultiCharts'),
    CryptoExchange: createBrokerAdapter('CryptoExchange'),
    FIX44: createBrokerAdapter('FIX44'),
  };
}

const tenantRuntimes = new TenantRuntimeRegistry<TenantRuntime>((ownerUid) => ({
  ownerUid,
  durableVersion: 0,
  hydrated: false,
  brokerRecovery: null,
  watchdogState: {
    armed: true,
    graceSec: 8,
    lastHeartbeatMs: Date.now(),
    openPositionsCount: 0,
    autoFlattenTriggered: false,
  },
  watchdogEvents: [],
  brokerSession: {
    mode: 'Simulated',
    accountSpec: 'SIM-DEMO-01',
    accountId: 7,
    baseUrl: '',
    encryptedToken: null,
    connectedAt: new Date().toISOString(),
    transport: 'simulated',
    sentOrderIds: new Set<string>(),
  },
  accountBindings: new Map(),
  activeAdapters: null,
  serverSimAdapter: null,
  rithmicAdapter: null,
  syncedCloudAccounts: new Map(),
  cloud: {
    enabled: true,
    desktopTerminalConnected: true,
    ticksEvaluated: 0,
    lastSweepAt: null,
    events: [],
    sweepInFlight: false,
  },
  riskPolicy: {
    templates: structuredClone(PREBUILT_RISK_TEMPLATES),
    bindings: {},
    sessionLockStarted: false,
    sessionStartMs: Date.now(),
  },
  alertRecovery: {
    configurationVersion: 0,
    webhookUrl: null,
    telegramBotToken: null,
    telegramChatId: null,
    smsPhoneNumber: null,
    enableTwilioVoice: false,
  },
  eventClients: new Set(),
}));

const watchdogState = createScopedProxy(tenantRuntimes, (runtime) => runtime.watchdogState);
const watchdogEvents = createScopedProxy(tenantRuntimes, (runtime) => runtime.watchdogEvents);
const brokerSession = createScopedProxy(tenantRuntimes, (runtime) => runtime.brokerSession);
const accountBindings = createScopedProxy(tenantRuntimes, (runtime) => runtime.accountBindings);
const activeAdapters = createScopedProxy(tenantRuntimes, (runtime) => (
  runtime.activeAdapters ||= createActiveAdapters()
));
const serverSimAdapter = createScopedProxy(tenantRuntimes, (runtime) => (
  runtime.serverSimAdapter ||= new SimulatedAdapter()
));
const rithmicAdapter = createScopedProxy(tenantRuntimes, (runtime) => (
  runtime.rithmicAdapter ||= new RithmicBrokerAdapter()
));
const syncedCloudAccounts = createScopedProxy(tenantRuntimes, (runtime) => runtime.syncedCloudAccounts);
const cloudRuntime = createScopedProxy(tenantRuntimes, (runtime) => runtime.cloud);
const tenantEventClients = createScopedProxy(tenantRuntimes, (runtime) => runtime.eventClients);
const riskTemplates = createScopedProxy(tenantRuntimes, (runtime) => runtime.riskPolicy.templates);
const accountTemplateBindings = createScopedProxy(tenantRuntimes, (runtime) => runtime.riskPolicy.bindings);
const riskSession = createScopedProxy(tenantRuntimes, (runtime) => runtime.riskPolicy);
const alertRecovery = createScopedProxy(tenantRuntimes, (runtime) => runtime.alertRecovery);

function validRiskAccountId(value: unknown): boolean {
  const accountId = String(value);
  return /^[A-Za-z0-9_-]{1,128}$/.test(accountId)
    && !['__proto__', 'prototype', 'constructor'].includes(accountId);
}

let tenantRuntimeRepositoryPromise: Promise<FirebaseTenantRuntimeRepository> | null = null;
let auditRepositoryPromise: Promise<FirebaseAuditRepository> | null = null;
let alertOutboxRepositoryPromise: Promise<FirebaseAlertOutboxRepository> | null = null;
const tenantRuntimeHydrations = new Map<string, Promise<void>>();
const tenantRuntimeCheckpoints = new Map<string, Promise<void>>();
const tenantRuntimeCheckpointTimes = new Map<string, number>();
const PROCESS_INSTANCE_ID = crypto.randomUUID();
const tenantLeaseExpiries = new Map<string, number>();
const tenantLeaseDenials = new Map<string, number>();
const alertDispatchBuckets = new Map<string, { count: number; resetAtMs: number }>();

function runtimeOwnerHash(ownerUid: string): string {
  return crypto.createHash('sha256').update(ownerUid).digest('hex').slice(0, 16);
}

interface DecryptedAlertChannels {
  webhookUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
  smsPhoneNumber: string;
  enableTwilioVoice: boolean;
}

function decryptAlertChannels(recovery: TenantRuntime['alertRecovery']): DecryptedAlertChannels {
  return {
    webhookUrl: recovery.webhookUrl ? decryptSecret(recovery.webhookUrl) : '',
    telegramBotToken: recovery.telegramBotToken ? decryptSecret(recovery.telegramBotToken) : '',
    telegramChatId: recovery.telegramChatId ? decryptSecret(recovery.telegramChatId) : '',
    smsPhoneNumber: recovery.smsPhoneNumber ? decryptSecret(recovery.smsPhoneNumber) : '',
    enableTwilioVoice: recovery.enableTwilioVoice,
  };
}

function decryptedAlertChannels(): DecryptedAlertChannels {
  return decryptAlertChannels(alertRecovery);
}

function consumeAlertDispatchQuota(ownerUid: string): boolean {
  const now = Date.now();
  const current = alertDispatchBuckets.get(ownerUid);
  const bucket = !current || current.resetAtMs <= now
    ? { count: 0, resetAtMs: now + 60_000 }
    : current;
  bucket.count += 1;
  alertDispatchBuckets.set(ownerUid, bucket);
  return bucket.count <= 30;
}

function configuredAlertChannels(
  channels: ReturnType<typeof decryptedAlertChannels>,
  request: ReturnType<typeof validateAlertDispatch>
): AlertDeliveryChannel[] {
  const configured: AlertDeliveryChannel[] = [];
  if (channels.webhookUrl) configured.push('webhook');
  if (channels.telegramBotToken && channels.telegramChatId) configured.push('telegram');
  if (channels.smsPhoneNumber
    && (request.escalationStage === 'sms' || request.escalationStage === 'call' || request.severity === 'critical')) {
    configured.push('twilioSms');
  }
  if (channels.smsPhoneNumber && channels.enableTwilioVoice && request.escalationStage === 'call') {
    configured.push('twilioVoice');
  }
  return configured;
}

function alertText(message: AlertDeliveryMessage): string {
  const { severity, accountName, message: detail } = message.request;
  return `[ProGuard ${severity.toUpperCase()}] ${accountName ? `${accountName}: ` : ''}${detail}`;
}

function providerResponseError(channel: AlertDeliveryChannel, status: number): Error {
  const description = `${channel} provider returned HTTP ${status}.`;
  return status === 408 || status === 429 || status >= 500
    ? new Error(description)
    : new RejectedAlertChannelError(description);
}

async function sendQueuedAlertChannel(
  message: AlertDeliveryMessage,
  channel: AlertDeliveryChannel,
  durableConfig: { configurationVersion: number; channels: DecryptedAlertChannels }
): Promise<void> {
  if (durableConfig.configurationVersion !== message.configurationVersion) {
    throw new NonRetryableAlertDeliveryError('Alert configuration changed after this delivery was queued.');
  }
  const channels = durableConfig.channels;
  const text = alertText(message);
  let response: Response;
  if (channel === 'webhook') {
    if (!channels.webhookUrl) throw new RejectedAlertChannelError('Webhook is no longer configured.');
    const webhookUrl = validateAlertConfigPatch(
      { webhookUrl: channels.webhookUrl },
      process.env.PROGUARD_ALERT_WEBHOOK_HOSTS
    ).webhookUrl;
    response = await fetch(String(webhookUrl), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: text,
        ...message.request,
        deliveryId: message.id,
        ts: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5_000),
    });
  } else if (channel === 'telegram') {
    if (!channels.telegramBotToken || !channels.telegramChatId) {
      throw new RejectedAlertChannelError('Telegram is no longer configured.');
    }
    response = await fetch(`https://api.telegram.org/bot${channels.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: channels.telegramChatId, text }),
      signal: AbortSignal.timeout(5_000),
    });
  } else {
    const twSid = process.env.TWILIO_ACCOUNT_SID;
    const twTok = process.env.TWILIO_AUTH_TOKEN;
    const twFrom = process.env.TWILIO_FROM_NUMBER;
    if (!twSid || !twTok || !twFrom || !channels.smsPhoneNumber) {
      throw new RejectedAlertChannelError('Twilio delivery is not fully configured.');
    }
    const authorization = 'Basic ' + Buffer.from(`${twSid}:${twTok}`).toString('base64');
    if (channel === 'twilioSms') {
      const params = new URLSearchParams({
        To: channels.smsPhoneNumber,
        From: twFrom,
        Body: text.slice(0, 320),
      });
      response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: AbortSignal.timeout(5_000),
      });
    } else {
      if (!channels.enableTwilioVoice) {
        throw new RejectedAlertChannelError('Twilio voice escalation is disabled.');
      }
      const spokenText = text.slice(0, 280).replace(/[<>&"']/g, (character) => ({
        '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
      })[character] || character);
      const params = new URLSearchParams({
        To: channels.smsPhoneNumber,
        From: twFrom,
        Twiml: `<Response><Say>${spokenText}</Say></Response>`,
      });
      response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Calls.json`, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: AbortSignal.timeout(5_000),
      });
    }
  }
  if (!response.ok) throw providerResponseError(channel, response.status);
}

async function loadDurableAlertConfig(ownerUid: string): Promise<{
  configurationVersion: number;
  channels: DecryptedAlertChannels;
}> {
  const snapshot = await (await tenantRuntimeRepository()).load(ownerUid);
  if (!snapshot?.alertRecovery || !alertRecoveryReadable({
    ...snapshot.alertRecovery,
    configurationVersion: snapshot.alertRecovery.configurationVersion ?? 0,
  })) {
    throw new NonRetryableAlertDeliveryError('Durable alert configuration is unavailable or unreadable.');
  }
  return {
    configurationVersion: snapshot.alertRecovery.configurationVersion ?? 0,
    channels: decryptAlertChannels({
      ...snapshot.alertRecovery,
      configurationVersion: snapshot.alertRecovery.configurationVersion ?? 0,
    }),
  };
}

async function processAlertDelivery(ownerUid: string, messageId: string) {
  const outbox = await alertOutboxRepository();
  let durableConfig: Promise<{ configurationVersion: number; channels: DecryptedAlertChannels }> | null = null;
  const loadDurableConfig = () => {
    durableConfig ||= loadDurableAlertConfig(ownerUid);
    return durableConfig!;
  };
  const worker = new AlertDeliveryWorker(outbox, {
    send: async (message, channel) => sendQueuedAlertChannel(message, channel, await loadDurableConfig()),
  });
  return worker.process(ownerUid, messageId);
}

async function runAlertDeliveryJob(limit: number) {
  const outbox = await alertOutboxRepository();
  return new AlertDeliveryJob(outbox, { process: processAlertDelivery }).run(limit);
}

async function tenantRuntimeRepository(): Promise<FirebaseTenantRuntimeRepository> {
  if (!tenantRuntimeRepositoryPromise) {
    tenantRuntimeRepositoryPromise = getAdminFirestore()
      .then((firestore) => new FirebaseTenantRuntimeRepository(firestore))
      .catch((error) => {
        tenantRuntimeRepositoryPromise = null;
        throw error;
      });
  }
  return tenantRuntimeRepositoryPromise;
}

async function auditRepository(): Promise<FirebaseAuditRepository> {
  if (!auditRepositoryPromise) {
    auditRepositoryPromise = getAdminFirestore()
      .then((firestore) => new FirebaseAuditRepository(firestore))
      .catch((error) => {
        auditRepositoryPromise = null;
        throw error;
      });
  }
  return auditRepositoryPromise;
}

async function alertOutboxRepository(): Promise<FirebaseAlertOutboxRepository> {
  if (!alertOutboxRepositoryPromise) {
    alertOutboxRepositoryPromise = getAdminFirestore()
      .then((firestore) => new FirebaseAlertOutboxRepository(firestore))
      .catch((error) => {
        alertOutboxRepositoryPromise = null;
        throw error;
      });
  }
  return alertOutboxRepositoryPromise;
}

function legacyAuditSummary(): AuditChainSummary {
  const blockedOverrides = durableState.immutableAuditLog.filter(
    (entry) => entry.category === 'blocked_override' || entry.outcome === 'saved'
  );
  return {
    totalCount: durableState.immutableAuditLog.length,
    blockedOverridesCount: blockedOverrides.length,
    totalSavedUsd: Math.round(blockedOverrides.reduce(
      (sum, entry) => sum + (entry.estimatedSavedUsd || 0), 0
    ) * 100) / 100,
    headHash: durableState.immutableAuditHeadHash,
  };
}

async function appendOwnerAuditEntry(ownerUid: string, input: AuditAppendInput): Promise<{
  entry: ImmutableAuditEntry;
  summary: AuditChainSummary;
}> {
  if (DEMO_MODE) {
    const entry = appendLegacyServerAuditEntry(input);
    return { entry, summary: legacyAuditSummary() };
  }
  return (await auditRepository()).append(ownerUid, input);
}

async function appendServerAuditEntry(input: AuditAppendInput): Promise<ImmutableAuditEntry> {
  const ownerUid = tenantRuntimes.current().ownerUid;
  return (await appendOwnerAuditEntry(ownerUid, input)).entry;
}

function recoveryEnvelopeReadable(recovery: DurableBrokerRecovery): boolean {
  const envelopes = [recovery.encryptedToken, ...recovery.bindings.map((binding) => binding.encryptedToken)];
  try {
    for (const envelope of envelopes) {
      if (envelope) decryptSecret(envelope);
    }
    return true;
  } catch {
    return false;
  }
}

function alertRecoveryReadable(recovery: TenantRuntime['alertRecovery']): boolean {
  try {
    for (const envelope of [
      recovery.webhookUrl,
      recovery.telegramBotToken,
      recovery.telegramChatId,
      recovery.smsPhoneNumber,
    ]) {
      if (envelope) decryptSecret(envelope);
    }
    return true;
  } catch {
    return false;
  }
}

function encryptedSecretEqual(
  left: DurableEncryptedSecret | null | undefined,
  right: DurableEncryptedSecret | null | undefined
): boolean {
  if (!left || !right) return left === right;
  return left.iv === right.iv && left.tag === right.tag && left.ciphertext === right.ciphertext;
}

function alertRecoveryMatches(
  stored: DurableTenantRuntimeSnapshot['alertRecovery'],
  expected: TenantRuntime['alertRecovery']
): boolean {
  return Boolean(stored)
    && (stored?.configurationVersion ?? 0) === expected.configurationVersion
    && stored?.enableTwilioVoice === expected.enableTwilioVoice
    && encryptedSecretEqual(stored?.webhookUrl, expected.webhookUrl)
    && encryptedSecretEqual(stored?.telegramBotToken, expected.telegramBotToken)
    && encryptedSecretEqual(stored?.telegramChatId, expected.telegramChatId)
    && encryptedSecretEqual(stored?.smsPhoneNumber, expected.smsPhoneNumber);
}

function applyDurableTenantRuntime(runtime: TenantRuntime, snapshot: DurableTenantRuntimeSnapshot): void {
  runtime.durableVersion = snapshot.version;
  const readableRecovery = recoveryEnvelopeReadable(snapshot.brokerRecovery);
  runtime.brokerRecovery = readableRecovery ? structuredClone(snapshot.brokerRecovery) : null;
  if (!readableRecovery) {
    structuredLog('WARN', 'tenant_runtime_recovery_key_mismatch', {
      ownerHash: runtimeOwnerHash(runtime.ownerUid),
    });
  }
  runtime.watchdogState = {
    armed: Boolean(snapshot.watchdog.armed),
    graceSec: Math.max(3, Math.min(60, Number(snapshot.watchdog.graceSec) || 10)),
    lastHeartbeatMs: Number(snapshot.watchdog.lastHeartbeatMs) || Date.now(),
    openPositionsCount: Math.max(0, Number(snapshot.watchdog.openPositionsCount) || 0),
    autoFlattenTriggered: Boolean(snapshot.watchdog.autoFlattenTriggered),
  };
  runtime.watchdogEvents = structuredClone(snapshot.watchdog.events) as PersistedWatchdogEvent[];
  runtime.cloud.enabled = Boolean(snapshot.cloud.enabled);
  runtime.cloud.desktopTerminalConnected = Boolean(snapshot.cloud.desktopTerminalConnected);
  runtime.cloud.ticksEvaluated = Math.max(0, Number(snapshot.cloud.ticksEvaluated) || 0);
  runtime.cloud.lastSweepAt = snapshot.cloud.lastSweepAt || null;
  runtime.cloud.events = structuredClone(snapshot.cloud.events) as PersistedCloudEnforcerEvent[];
  runtime.syncedCloudAccounts.clear();
  for (const account of snapshot.cloud.accounts as SyncedCloudAccount[]) {
    if (account && typeof account.id === 'string' && account.id) {
      runtime.syncedCloudAccounts.set(account.id, structuredClone(account));
    }
  }
  if (snapshot.riskPolicy) {
    runtime.riskPolicy.templates = structuredClone(snapshot.riskPolicy.templates) as RiskTemplate[];
    runtime.riskPolicy.bindings = structuredClone(snapshot.riskPolicy.bindings) as Record<string, AccountTemplateBinding>;
    runtime.riskPolicy.sessionLockStarted = Boolean(snapshot.riskPolicy.sessionLockStarted);
    runtime.riskPolicy.sessionStartMs = Number(snapshot.riskPolicy.sessionStartMs) || Date.now();
  }
  if (snapshot.alertRecovery) {
    if (alertRecoveryReadable(snapshot.alertRecovery)) {
      runtime.alertRecovery = {
        ...structuredClone(snapshot.alertRecovery),
        configurationVersion: snapshot.alertRecovery.configurationVersion ?? 0,
      };
    } else {
      runtime.alertRecovery = {
        configurationVersion: 0,
        webhookUrl: null,
        telegramBotToken: null,
        telegramChatId: null,
        smsPhoneNumber: null,
        enableTwilioVoice: false,
      };
      structuredLog('WARN', 'tenant_alert_recovery_key_mismatch', {
        ownerHash: runtimeOwnerHash(runtime.ownerUid),
      });
    }
  }
  // Network connections cannot survive a restart. Keep recovery metadata but fail closed.
  runtime.brokerSession.mode = 'Simulated';
  runtime.brokerSession.transport = !readableRecovery || snapshot.brokerRecovery.mode === 'Simulated'
    ? 'simulated'
    : 'reconnect_required';
  runtime.accountBindings.clear();
}

function activeBrokerRecovery(runtime: TenantRuntime): DurableBrokerRecovery {
  if (
    runtime.brokerRecovery
    && runtime.brokerSession.mode === 'Simulated'
    && runtime.accountBindings.size === 0
    && runtime.brokerSession.transport === 'reconnect_required'
  ) return structuredClone(runtime.brokerRecovery);
  return {
    mode: runtime.brokerSession.mode,
    accountSpec: runtime.brokerSession.accountSpec,
    accountId: runtime.brokerSession.accountId,
    baseUrl: runtime.brokerSession.baseUrl,
    encryptedToken: runtime.brokerSession.encryptedToken,
    connectedAt: runtime.brokerSession.connectedAt,
    transport: runtime.brokerSession.transport,
    bindings: [...runtime.accountBindings.values()].map((binding) => ({
      tradingAccountId: binding.tradingAccountId,
      accountName: binding.accountName,
      mode: binding.mode,
      accountSpec: binding.accountSpec,
      accountId: binding.accountId,
      baseUrl: binding.baseUrl,
      transport: binding.transport,
      encryptedToken: binding.encryptedToken,
      connectedAt: binding.connectedAt,
    })),
  };
}

function durableTenantRuntimeSnapshot(runtime: TenantRuntime): Omit<DurableTenantRuntimeSnapshot, 'version'> {
  return {
    schemaVersion: 1,
    ownerUid: runtime.ownerUid,
    brokerRecovery: activeBrokerRecovery(runtime),
    watchdog: {
      ...runtime.watchdogState,
      events: structuredClone(runtime.watchdogEvents),
    },
    cloud: {
      enabled: runtime.cloud.enabled,
      desktopTerminalConnected: runtime.cloud.desktopTerminalConnected,
      ticksEvaluated: runtime.cloud.ticksEvaluated,
      lastSweepAt: runtime.cloud.lastSweepAt,
      events: structuredClone(runtime.cloud.events),
      accounts: [...runtime.syncedCloudAccounts.values()].map((account) => structuredClone(account)),
    },
    riskPolicy: {
      templates: structuredClone(runtime.riskPolicy.templates),
      bindings: structuredClone(runtime.riskPolicy.bindings),
      sessionLockStarted: runtime.riskPolicy.sessionLockStarted,
      sessionStartMs: runtime.riskPolicy.sessionStartMs,
    },
    alertRecovery: structuredClone(runtime.alertRecovery),
    updatedAt: new Date().toISOString(),
  };
}

async function hydrateTenantRuntime(ownerUid: string): Promise<void> {
  const runtime = tenantRuntimes.get(ownerUid);
  if (runtime.hydrated) return;
  let hydration = tenantRuntimeHydrations.get(ownerUid);
  if (!hydration) {
    hydration = (async () => {
      const snapshot = await (await tenantRuntimeRepository()).load(ownerUid);
      if (snapshot) applyDurableTenantRuntime(runtime, snapshot);
      runtime.hydrated = true;
    })().finally(() => tenantRuntimeHydrations.delete(ownerUid));
    tenantRuntimeHydrations.set(ownerUid, hydration);
  }
  await hydration;
}

function checkpointTenantRuntime(ownerUid: string, minimumIntervalMs = 0): Promise<void> {
  if ((tenantRuntimeCheckpointTimes.get(ownerUid) || 0) > Date.now() - minimumIntervalMs) {
    return Promise.resolve();
  }
  const prior = tenantRuntimeCheckpoints.get(ownerUid) || Promise.resolve();
  const checkpoint = prior.catch(() => undefined).then(async () => {
    const runtime = tenantRuntimes.get(ownerUid);
    if (!runtime.hydrated) return;
    try {
      const saved = await (await tenantRuntimeRepository()).save(
        durableTenantRuntimeSnapshot(runtime),
        runtime.durableVersion
      );
      runtime.durableVersion = saved.version;
      runtime.brokerRecovery = structuredClone(saved.brokerRecovery);
      tenantRuntimeCheckpointTimes.set(ownerUid, Date.now());
    } catch (error) {
      if (error instanceof TenantRuntimeVersionConflictError) {
        structuredLog('WARN', 'tenant_runtime_checkpoint_conflict', { ownerHash: runtimeOwnerHash(ownerUid) });
        const latest = await (await tenantRuntimeRepository()).load(ownerUid).catch(() => null);
        if (latest) runtime.durableVersion = latest.version;
      } else {
        structuredLog('ERROR', 'tenant_runtime_checkpoint_failed', {
          ownerHash: runtimeOwnerHash(ownerUid),
          errorMessage: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error',
        });
      }
    }
  }).finally(() => {
    if (tenantRuntimeCheckpoints.get(ownerUid) === checkpoint) tenantRuntimeCheckpoints.delete(ownerUid);
  });
  tenantRuntimeCheckpoints.set(ownerUid, checkpoint);
  return checkpoint;
}

async function holdsTenantSafetyLease(ownerUid: string): Promise<boolean> {
  const cacheKey = `${ownerUid}:safety-sweep`;
  if ((tenantLeaseExpiries.get(cacheKey) || 0) > Date.now() + 5_000) return true;
  if ((tenantLeaseDenials.get(cacheKey) || 0) > Date.now()) return false;
  try {
    const result = await (await tenantRuntimeRepository()).acquireLease(
      ownerUid,
      'safety-sweep',
      PROCESS_INSTANCE_ID,
      new Date(),
      30_000
    );
    if (result.acquired) {
      tenantLeaseDenials.delete(cacheKey);
      tenantLeaseExpiries.set(cacheKey, Date.parse(result.expiresAt));
    } else {
      tenantLeaseDenials.set(cacheKey, Math.max(Date.now() + 1_000, Date.parse(result.expiresAt) - 1_000));
    }
    return result.acquired;
  } catch (error) {
    structuredLog('ERROR', 'tenant_runtime_lease_failed', {
      ownerHash: runtimeOwnerHash(ownerUid),
      errorMessage: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error',
    });
    if (DEMO_MODE) tenantLeaseExpiries.set(cacheKey, Date.now() + 10_000);
    return DEMO_MODE;
  }
}

// Live Economic Calendar cache (10 minute TTL)
interface NormalizedCalEvent {
  id: string;
  timeIso: string;
  displayTime: string;
  name: string;
  currency: string;
  impact: 'high' | 'medium';
  forecast: string;
  previous: string;
}
let calendarCache: { fetchedAtMs: number; source: 'live_feed' | 'fallback_schedule'; events: NormalizedCalEvent[] } | null = null;

// SSE client registry
const sseClients = new Set<express.Response>();

function stepMarketPrice() {
  const t0 = process.hrtime.bigint();
  let delta = 0;
  if (marketState.regime === 'normal') {
    delta = (Math.random() - 0.5) * 1.5;
  } else if (marketState.regime === 'trend_up') {
    delta = (Math.random() - 0.3) * 2.25;
  } else if (marketState.regime === 'flash_drop') {
    delta = -(1.5 + Math.random() * 3.5);
  } else if (marketState.regime === 'volatile') {
    delta = (Math.random() - 0.5) * 7.5;
  }
  marketState.price = Math.max(19500, Math.round((marketState.price + delta) * 4) / 4);
  marketState.esPrice = Math.max(5400, Math.round((marketState.esPrice + delta * 0.25) * 4) / 4);
  marketState.updatedAtMs = Date.now();
  const elapsedUs = Number(process.hrtime.bigint() - t0) / 1000;
  recordLatencyUs(Math.max(0.5, elapsedUs));

  const payload = JSON.stringify({
    type: 'tick',
    symbol: marketState.symbol,
    price: marketState.price,
    esPrice: marketState.esPrice,
    regime: marketState.regime,
    ts: Date.now(),
    latencyUs: Math.round(elapsedUs * 10) / 10,
  });
  for (const res of sseClients) {
    res.write(`data: ${payload}\n\n`);
  }
}

async function flattenActiveSessionAndBindings() {
  const tasks: Array<Promise<unknown>> = [];
  serverSimAdapter.flatten();

  if (brokerSession.mode === 'Rithmic') {
    const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
    tasks.push(rithmicAdapter.flattenAll(token));
  } else if (brokerSession.mode !== 'Simulated') {
    const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
    tasks.push(
      activeAdapters[brokerSession.mode].flattenAll(
        brokerSession.accountSpec,
        brokerSession.accountId,
        token,
        brokerSession.baseUrl
      )
    );
  }

  for (const binding of accountBindings.values()) {
    const token = binding.encryptedToken ? decryptSecret(binding.encryptedToken) : undefined;
    if (binding.mode === 'Rithmic') {
      tasks.push(rithmicAdapter.flattenAll(token));
    } else if (binding.adapter) {
      tasks.push(binding.adapter.flattenAll(binding.accountSpec, binding.accountId, token, binding.baseUrl));
    }
  }

  await Promise.allSettled(tasks);
}

async function executeServerWatchdogFlatten(customReason?: string) {
  const t0 = process.hrtime.bigint();
  watchdogState.autoFlattenTriggered = true;
  watchdogState.openPositionsCount = 0;
  await flattenActiveSessionAndBindings();
  const elapsedUs = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
  recordLatencyUs(elapsedUs);
  const reason = customReason || `Client heartbeat lost > ${watchdogState.graceSec}s; server watchdog flattened positions.`;
  const nextWatchdogEvents = [
    {
      id: `wd-${Date.now()}`,
      ts: new Date().toISOString(),
      reason,
      accountsFlattened: Math.max(1, accountBindings.size),
      latencyUs: elapsedUs,
    },
    ...watchdogEvents,
  ].slice(0, 25);
  watchdogEvents.splice(0, watchdogEvents.length, ...nextWatchdogEvents);

  const eventPayload = JSON.stringify({
    type: 'watchdog_flatten',
    reason,
    latencyUs: elapsedUs,
    ts: Date.now(),
  });
  for (const res of tenantEventClients) {
    res.write(`data: ${eventPayload}\n\n`);
  }
  await appendServerAuditEntry({
    category: 'cloud_enforcer',
    outcome: 'saved',
    action: 'Cloud Watchdog Auto-Flatten',
    reason,
    estimatedSavedUsd: 450,
    latencyUs: elapsedUs,
    source: 'server_watchdog',
  });
  return { reason, latencyUs: elapsedUs };
}

async function performCloudIndependentRiskSweep(manualTrigger: boolean): Promise<PersistedCloudEnforcerEvent[]> {
  cloudRuntime.ticksEvaluated += 1;
  cloudRuntime.lastSweepAt = new Date().toISOString();
  const triggeredEvents: PersistedCloudEnforcerEvent[] = [];

  for (const acct of syncedCloudAccounts.values()) {
    if (acct.position === 0 || acct.status === 'closed') continue;
    const markPx =
      acct.symbol === 'ES' || acct.symbol === 'MES'
        ? marketState.esPrice
        : acct.symbol === 'NQ' || acct.symbol === 'MNQ'
        ? marketState.price
        : acct.avgPrice;
    const floatPnl = (markPx - acct.avgPrice) * acct.position * acct.pointValue;
    const equity = acct.balance + floatPnl;
    const dailyUsed = Math.max(0, acct.dayStartBalance - equity) / Math.max(1, acct.dailyLossLimit);
    const ddUsed = Math.max(0, acct.peakEquity - equity) / Math.max(1, acct.maxDrawdown);
    const worst = Math.max(dailyUsed, ddUsed);

    const binding = accountTemplateBindings[acct.id];
    const tpl = binding ? riskTemplates.find((t) => t.id === binding.templateId) : undefined;
    const hitPerPosSl =
      tpl?.perPositionLossLimitUsd && tpl.perPositionLossLimitUsd > 0 && floatPnl <= -tpl.perPositionLossLimitUsd;
    const hitLimit = worst >= (acct.safetyPct || 0.85);

    if (hitLimit || hitPerPosSl) {
      acct.position = 0;
      acct.status = hitLimit ? 'closed' : acct.status;
      acct.balance = Math.round(equity * 100) / 100;
      acct.equity = acct.balance;
      await flattenActiveSessionAndBindings();
      const savedUsd = Math.max(
        150,
        Math.round(acct.dailyLossLimit * Math.max(0.15, 1 - worst))
      );
      const triggerName = hitPerPosSl
        ? `Cloud Template SL (-$${Math.abs(Math.round(floatPnl))})`
        : `Cloud ${Math.round(worst * 100)}% Limit Auto-Flatten`;
      const ev: PersistedCloudEnforcerEvent = {
        id: `ce-${Date.now()}-${acct.id}`,
        ts: new Date().toISOString(),
        accountId: acct.id,
        accountName: acct.accountName,
        trigger: triggerName,
        detail: `${triggerName} executed server-side (desktop terminal ${
          cloudRuntime.desktopTerminalConnected ? 'online' : 'CLOSED / offline'
        }).`,
        savedUsd,
        terminalWasOffline: !cloudRuntime.desktopTerminalConnected,
      };
      triggeredEvents.push(ev);
      cloudRuntime.events = [ev, ...cloudRuntime.events].slice(0, 40);
      await appendServerAuditEntry({
        category: 'cloud_enforcer',
        outcome: 'saved',
        action: triggerName,
        reason: ev.detail,
        accountName: acct.accountName,
        firm: acct.firm,
        symbol: acct.symbol,
        estimatedSavedUsd: savedUsd,
        source: 'cloud_enforcer',
      });
      for (const res of tenantEventClients) {
        res.write(
          `data: ${JSON.stringify({
            type: 'cloud_flatten',
            accountId: acct.id,
            accountName: acct.accountName,
            reason: ev.detail,
            ts: Date.now(),
          })}\n\n`
        );
      }
    }
  }

  if (manualTrigger && triggeredEvents.length === 0) {
    const ev: PersistedCloudEnforcerEvent = {
      id: `ce-ok-${Date.now()}`,
      ts: new Date().toISOString(),
      accountId: 'ALL',
      accountName: `${syncedCloudAccounts.size} Protected Accounts`,
      trigger: 'Cloud Sweep Verified',
      detail: `Server-side cloud risk check passed across ${syncedCloudAccounts.size} synced account(s) (Desktop terminal ${
        cloudRuntime.desktopTerminalConnected ? 'online' : 'CLOSED / OFFLINE'
      }).`,
      savedUsd: 0,
      terminalWasOffline: !cloudRuntime.desktopTerminalConnected,
    };
    cloudRuntime.events = [ev, ...cloudRuntime.events].slice(0, 40);
    triggeredEvents.push(ev);
  }
  return triggeredEvents;
}

async function runCloudIndependentRiskSweep(manualTrigger = false): Promise<PersistedCloudEnforcerEvent[]> {
  if (!cloudRuntime.enabled || cloudRuntime.sweepInFlight) return [];
  cloudRuntime.sweepInFlight = true;
  try {
    return await performCloudIndependentRiskSweep(manualTrigger);
  } finally {
    cloudRuntime.sweepInFlight = false;
  }
}

const scheduledSafetyOwners = new Set<string>();
setInterval(() => {
  if (marketState.streaming) {
    stepMarketPrice();
  }
  for (const [ownerUid, runtime] of tenantRuntimes.entries()) {
    const hasCloudWork = runtime.cloud.enabled && runtime.syncedCloudAccounts.size > 0;
    const hasWatchdogWork = runtime.watchdogState.armed
      && runtime.watchdogState.openPositionsCount > 0
      && !runtime.watchdogState.autoFlattenTriggered
      && Date.now() - runtime.watchdogState.lastHeartbeatMs > runtime.watchdogState.graceSec * 1000;
    if ((!hasCloudWork && !hasWatchdogWork) || scheduledSafetyOwners.has(ownerUid)) continue;
    scheduledSafetyOwners.add(ownerUid);
    void (async () => {
      if (!await holdsTenantSafetyLease(ownerUid)) return;
      await tenantRuntimes.run(ownerUid, async () => {
        if (hasCloudWork) await runCloudIndependentRiskSweep(false);
        if (hasWatchdogWork) await executeServerWatchdogFlatten();
      });
      await checkpointTenantRuntime(ownerUid, 10_000);
    })().finally(() => scheduledSafetyOwners.delete(ownerUid));
  }
}, 700);

const tenantRuntimeCleanup = setInterval(() => {
  tenantRuntimes.sweepIdle(30 * 60_000, (runtime) => (
    runtime.eventClients.size === 0
    && runtime.accountBindings.size === 0
    && runtime.brokerSession.mode === 'Simulated'
    && runtime.brokerSession.sentOrderIds.size === 0
    && runtime.syncedCloudAccounts.size === 0
    && runtime.watchdogState.openPositionsCount === 0
    && !runtime.cloud.sweepInFlight
    && !tenantRuntimeCheckpoints.has(runtime.ownerUid)
  ));
  const expiredBefore = Date.now() - 60_000;
  for (const [key, expiresAt] of tenantLeaseExpiries) {
    if (expiresAt < expiredBefore) tenantLeaseExpiries.delete(key);
  }
  for (const [key, retryAt] of tenantLeaseDenials) {
    if (retryAt < expiredBefore) tenantLeaseDenials.delete(key);
  }
  for (const [ownerUid, bucket] of alertDispatchBuckets) {
    if (bucket.resetAtMs <= Date.now()) alertDispatchBuckets.delete(ownerUid);
  }
}, 60_000);
tenantRuntimeCleanup.unref();

// ---------------------------------------------------------------------------
// 4. Express App & API Routes
// ---------------------------------------------------------------------------
async function startServer() {
  const app = express();
  const telemetry = new ServiceTelemetry();
  app.use(telemetry.requestMiddleware);
  registerStripeWebhookRoute(app, DEMO_MODE);
  app.use(express.json({ limit: '1mb' }));
  registerOperationsRoutes(app, telemetry, { runAlertDeliveryJob });
  app.use('/api', apiRateLimit, requireDemoOwner);
  app.use('/api', (req, res, next) => {
    const ownerUid = res.locals.auth?.uid;
    if (typeof ownerUid !== 'string' || !ownerUid) return next();
    if (!requiresTenantRuntime(req.path)) return next();
    void hydrateTenantRuntime(ownerUid)
      .then(() => tenantRuntimes.run(ownerUid, () => {
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
          res.once('finish', () => {
            if (res.statusCode < 500 && !res.locals.tenantRuntimeCheckpointed) {
              void checkpointTenantRuntime(ownerUid);
            }
          });
        }
        next();
      }))
      .catch(next);
  });
  registerBillingRoutes(app, DEMO_MODE);
  registerAccountRoutes(app, DEMO_MODE);
  registerPaperOrderRoutes(app, {
    enforceEntitlements: !DEMO_MODE,
    getQuote: (symbol) => {
      const normalized = symbol.toUpperCase();
      if (['NQ', 'MNQ', 'NAS100', 'US100'].includes(normalized)) {
        return { price: marketState.price, timestampMs: marketState.updatedAtMs, source: 'server_simulated_nq' };
      }
      if (['ES', 'MES', 'SPX500'].includes(normalized)) {
        return { price: marketState.esPrice, timestampMs: marketState.updatedAtMs, source: 'server_simulated_es' };
      }
      return null;
    },
  });

  app.get('/api/v2/runtime/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    tenantEventClients.add(res);
    res.write(`data: ${JSON.stringify({ type: 'runtime_connected', timestamp: new Date().toISOString() })}\n\n`);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      tenantEventClients.delete(res);
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      serverTime: new Date().toISOString(),
      latency: getLatencyReport(),
      brokerMode: 'tenant_scoped',
      boundAccountsCount: 0,
      durableStoreActive: true,
      demoMode: DEMO_MODE,
      executionPolicy: DEMO_MODE ? 'simulated_and_sandbox_only' : 'configured_environment',
      marketDataSource: 'simulated',
    });
  });

  // SSE Live Price Feed
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(
      `data: ${JSON.stringify({
        type: 'tick',
        symbol: marketState.symbol,
        price: marketState.price,
        esPrice: marketState.esPrice,
        regime: marketState.regime,
        source: 'simulated',
        ts: Date.now(),
        latencyUs: 1.2,
      })}\n\n`
    );

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  app.post('/api/feed/regime', (req, res) => {
    const { regime, price, streaming } = req.body || {};
    if (regime && ['normal', 'trend_up', 'flash_drop', 'volatile'].includes(regime)) {
      marketState.regime = regime;
    }
    if (typeof price === 'number' && price > 1000) {
      marketState.price = Math.round(price * 4) / 4;
    }
    if (typeof streaming === 'boolean') {
      marketState.streaming = streaming;
    }
    stepMarketPrice();
    res.json({ ok: true, marketState });
  });

  // Server Watchdog Heartbeat (Durable persistence across restarts)
  app.post('/api/watchdog/heartbeat', (req, res) => {
    const { openPositionsCount, armed, graceSec } = req.body || {};
    watchdogState.lastHeartbeatMs = Date.now();
    watchdogState.autoFlattenTriggered = false;
    if (typeof openPositionsCount === 'number') watchdogState.openPositionsCount = openPositionsCount;
    if (typeof armed === 'boolean') {
      watchdogState.armed = armed;
    }
    if (typeof graceSec === 'number' && graceSec >= 3 && graceSec <= 60) {
      watchdogState.graceSec = graceSec;
    }
    res.json({
      ok: true,
      watchdog: {
        ...watchdogState,
        ageMs: 0,
      },
      latency: getLatencyReport(),
    });
  });

  app.get('/api/watchdog/status', (_req, res) => {
    res.json({
      ...watchdogState,
      ageMs: Date.now() - watchdogState.lastHeartbeatMs,
      events: tenantRuntimes.current().watchdogEvents,
      latency: getLatencyReport(),
    });
  });

  app.post('/api/watchdog/test-flatten', async (_req, res) => {
    const out = await executeServerWatchdogFlatten('Manual server watchdog fail-safe self-test executed.');
    res.json({ ok: true, ...out, events: tenantRuntimes.current().watchdogEvents });
  });

  // Live Economic Calendar Feed (#23)
  app.get('/api/calendar/live', async (req, res) => {
    const force = req.query.force === '1';
    if (!force && calendarCache && Date.now() - calendarCache.fetchedAtMs < 600_000) {
      return res.json({ ok: true, source: calendarCache.source, events: calendarCache.events });
    }

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const resp = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);
      if (resp.ok) {
        const raw = (await resp.json()) as Array<{
          title?: string;
          country?: string;
          date?: string;
          impact?: string;
          forecast?: string;
          previous?: string;
        }>;
        const filtered = raw
          .filter((item) => item.country === 'USD' && (item.impact === 'High' || item.impact === 'Medium'))
          .slice(0, 12)
          .map((item, idx): NormalizedCalEvent => {
            const iso = item.date || new Date().toISOString();
            const dt = new Date(iso);
            const displayTime = Number.isNaN(dt.getTime())
              ? 'Scheduled'
              : `${new Intl.DateTimeFormat('en-US', {
                  timeZone: 'America/New_York',
                  weekday: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true,
                }).format(dt)} ET`;
            return {
              id: `ev-live-${idx}-${Date.now()}`,
              timeIso: iso,
              displayTime,
              name: String(item.title || 'Economic Release'),
              currency: String(item.country || 'USD'),
              impact: item.impact === 'High' ? 'high' : 'medium',
              forecast: String(item.forecast || '—'),
              previous: String(item.previous || '—'),
            };
          });
        if (filtered.length > 0) {
          calendarCache = { fetchedAtMs: Date.now(), source: 'live_feed', events: filtered };
          return res.json({ ok: true, source: 'live_feed', events: filtered });
        }
      }
    } catch {
      // graceful fallback below
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const fallback: NormalizedCalEvent[] = [
      { id: 'ev-fb-1', timeIso: `${todayStr}T13:30:00Z`, displayTime: '8:30 AM EST', name: 'US CPI / PPI Window', currency: 'USD', impact: 'high', forecast: '0.3%', previous: '0.3%' },
      { id: 'ev-fb-2', timeIso: `${todayStr}T14:45:00Z`, displayTime: '9:45 AM EST', name: 'S&P Global PMI', currency: 'USD', impact: 'medium', forecast: '54.8', previous: '55.0' },
      { id: 'ev-fb-3', timeIso: `${todayStr}T15:00:00Z`, displayTime: '10:00 AM EST', name: 'ISM Manufacturing PMI', currency: 'USD', impact: 'high', forecast: '48.2', previous: '47.6' },
      { id: 'ev-fb-4', timeIso: `${todayStr}T19:00:00Z`, displayTime: '2:00 PM EST', name: 'FOMC Rate / Minutes Window', currency: 'USD', impact: 'high', forecast: '—', previous: '—' },
    ];
    calendarCache = { fetchedAtMs: Date.now(), source: 'fallback_schedule', events: fallback };
    res.json({ ok: true, source: 'fallback_schedule', events: fallback });
  });

  // Downloadable Local Workstation Bridge (#32)
  app.get('/api/bridge/download', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="proguard-local-bridge.mjs"');
    res.send(generateLocalBridgeScript());
  });

  if (DEMO_MODE) {
    registerTradingViewRoutes(app, (eventData) => {
      for (const client of sseClients) {
        client.write(`data: ${JSON.stringify(eventData)}\n\n`);
      }
    });
  } else {
    // The demo webhook publishes to a shared stream without a tenant identity.
    app.post(['/api/webhook/tradingview', '/api/webhook/rotate-secret'], (_req, res) => {
      res.status(503).json({ status: 'rejected', reason: 'Tenant-scoped webhook delivery is unavailable.' });
    });
  }

  // Unified Multi-Broker Connect Endpoint (All 15 Platforms)
  app.post('/api/brokers/connect', async (req, res) => {
    const { environment, accountSpec, accountId, accessToken, username, password, bridgeUrl, cid, sec } = req.body || {};
    const demoEnvironment = environment === 'Rithmic' ? req.body?.rithmicEnvironment : environment;
    const demoRejection = rejectLiveBrokerInDemo(demoEnvironment);
    if (demoRejection) return res.status(403).json({ ok: false, error: demoRejection });
    const validModes: ExtendedBrokerKind[] = [
      'Simulated',
      'TradovateDemo',
      'TradovateLive',
      'Rithmic',
      'ProjectX',
      'NinjaTrader',
      'MetaTrader5',
      'MetaTrader4',
      'cTrader',
      'InteractiveBrokers',
      'DXtrade',
      'TradeLocker',
      'MatchTrader',
      'TradingView',
      'SierraChart',
      'CQG',
      'TradeStation',
      'OANDA',
      'Alpaca',
      'Ironbeam',
      'Quantower',
      'MultiCharts',
      'CryptoExchange',
      'FIX44',
    ];
    const mode: ExtendedBrokerKind = validModes.includes(environment) ? environment : 'Simulated';

    if (mode === 'Simulated') {
      brokerSession.mode = 'Simulated';
      brokerSession.encryptedToken = null;
      brokerSession.baseUrl = '';
      brokerSession.transport = 'simulated';
      brokerSession.accountSpec = accountSpec || 'SIM-DEMO-01';
      return res.json({ ok: true, mode: brokerSession.mode, accountSpec: brokerSession.accountSpec, encryptedAtRest: true });
    }

    if (mode === 'Rithmic') {
      const { systemName, fcmId, ibId, gatewayUrl, userId } = req.body || {};
      const secretPayload = String(accessToken || password || '').trim();
      if (!secretPayload && !username && !userId) {
        return res.status(400).json({ ok: false, error: 'Provide Rithmic User ID + Password or API/Bridge Token.' });
      }
      const cred = secretPayload || `${userId || username}:rithmic`;
      const result = await rithmicAdapter.connect(
        {
          environment: 'Rithmic',
          systemName: String(systemName || 'Rithmic Paper Trading'),
          fcmId: String(fcmId || 'Rithmic'),
          ibId: String(ibId || 'ProGuard'),
          accountSpec: String(accountSpec || 'RITHMIC-01'),
          accountId: String(accountId || '101'),
          gatewayUrl: String(gatewayUrl || bridgeUrl || ''),
          userId: String(userId || username || ''),
        },
        cred
      );
      brokerSession.mode = 'Rithmic';
      brokerSession.baseUrl = String(gatewayUrl || bridgeUrl || '').trim();
      brokerSession.accountSpec = result.accountSpec;
      brokerSession.accountId = Number(accountId || 101);
      brokerSession.encryptedToken = encryptSecret(cred);
      brokerSession.transport = result.gatewayMode;
      brokerSession.connectedAt = new Date().toISOString();
      brokerSession.sentOrderIds.clear();
      recordLatencyUs(result.connectLatencyUs);

      return res.json({
        ok: true,
        mode: brokerSession.mode,
        accountSpec: brokerSession.accountSpec,
        gatewayMode: result.gatewayMode,
        systemName: result.systemName,
        connectLatencyUs: result.connectLatencyUs,
        warning: result.warning,
        encryptedTokenPreview: brokerSession.encryptedToken.ciphertext.slice(0, 16) + '...',
        connectedAt: brokerSession.connectedAt,
      });
    }

    // Use dedicated protocol adapter for TradovateDemo, TradovateLive, ProjectX, NinjaTrader, MetaTrader5, cTrader
    const adapter = activeAdapters[mode];
    const conn = await adapter.connect({
      mode,
      accountSpec: String(accountSpec || `${mode.toUpperCase()}-01`),
      accountId: Number(accountId || 101),
      baseUrl: bridgeUrl ? String(bridgeUrl) : undefined,
      username: username ? String(username) : undefined,
      password: password ? String(password) : undefined,
      accessToken: accessToken ? String(accessToken) : undefined,
      cid: cid ? Number(cid) : undefined,
      sec: sec ? String(sec) : undefined,
    });

    if (!conn.ok || !conn.token) {
      return res.status(400).json({ ok: false, error: conn.error || `Unable to connect ${mode} adapter` });
    }

    brokerSession.mode = mode;
    brokerSession.baseUrl = conn.resolvedBaseUrl;
    brokerSession.accountSpec = String(accountSpec || `${mode.toUpperCase()}-01`);
    brokerSession.accountId = Number(accountId || 101);
    brokerSession.encryptedToken = encryptSecret(conn.token);
    brokerSession.transport = conn.transport;
    brokerSession.connectedAt = new Date().toISOString();
    brokerSession.sentOrderIds.clear();
    recordLatencyUs(conn.latencyUs);

    return res.json({
      ok: true,
      mode: brokerSession.mode,
      accountSpec: brokerSession.accountSpec,
      transport: conn.transport,
      connectLatencyUs: conn.latencyUs,
      warning: conn.warning,
      encryptedTokenPreview: brokerSession.encryptedToken.ciphertext.slice(0, 16) + '...',
      connectedAt: brokerSession.connectedAt,
    });
  });

  // Per-Account Independent Broker Session Binding (#12)
  app.post('/api/brokers/account/bind', async (req, res) => {
    const {
      tradingAccountId,
      accountName,
      environment,
      accountSpec,
      accountId,
      accessToken,
      username,
      password,
      bridgeUrl,
    } = req.body || {};
    if (!tradingAccountId) {
      return res.status(400).json({ ok: false, error: 'tradingAccountId is required.' });
    }
    const demoEnvironment = environment === 'Rithmic' ? req.body?.rithmicEnvironment : environment;
    const demoRejection = rejectLiveBrokerInDemo(demoEnvironment);
    if (demoRejection) return res.status(403).json({ ok: false, error: demoRejection });
    const mode = (environment || 'Simulated') as ExtendedBrokerKind;
    if (mode === 'Simulated') {
      accountBindings.delete(String(tradingAccountId));
      return res.json({ ok: true, tradingAccountId, mode: 'Simulated', totalBound: accountBindings.size });
    }

    const rawSecret = String(accessToken || password || `${username || accountSpec || 'acct'}:key`).trim();
    let transport = 'bridge_http';
    let resolvedUrl = String(bridgeUrl || '').trim();
    let adapter: ProtocolAdapter | null = null;
    let warning: string | undefined;

    if (mode === 'Rithmic') {
      const r = await rithmicAdapter.connect(
        {
          environment: 'Rithmic',
          systemName: String(req.body?.systemName || 'Rithmic Paper Trading'),
          fcmId: String(req.body?.fcmId || 'Rithmic'),
          ibId: String(req.body?.ibId || 'ProGuard'),
          accountSpec: String(accountSpec || 'RITHMIC-01'),
          accountId: String(accountId || '101'),
          gatewayUrl: resolvedUrl,
          userId: String(username || ''),
        },
        rawSecret
      );
      transport = r.gatewayMode;
      warning = r.warning;
    } else {
      adapter = createBrokerAdapter(mode);
      const r = await adapter.connect({
        mode,
        accountSpec: String(accountSpec || tradingAccountId),
        accountId: Number(accountId || 101),
        baseUrl: resolvedUrl || undefined,
        username: username ? String(username) : undefined,
        password: password ? String(password) : undefined,
        accessToken: accessToken ? String(accessToken) : undefined,
      });
      if (!r.ok) {
        return res.status(400).json({ ok: false, error: r.error || `Failed to bind ${mode}` });
      }
      transport = r.transport;
      resolvedUrl = r.resolvedBaseUrl;
      warning = r.warning;
    }

    accountBindings.set(String(tradingAccountId), {
      tradingAccountId: String(tradingAccountId),
      accountName: String(accountName || tradingAccountId),
      mode,
      accountSpec: String(accountSpec || 'ACCT-01'),
      accountId: Number(accountId || 101),
      baseUrl: resolvedUrl,
      transport,
      encryptedToken: encryptSecret(rawSecret),
      adapter,
      connectedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      tradingAccountId,
      mode,
      transport,
      warning,
      totalBound: accountBindings.size,
    });
  });

  app.get('/api/brokers/sessions', (_req, res) => {
    const runtime = tenantRuntimes.current();
    const bindings = Array.from(accountBindings.values()).map((b) => ({
      tradingAccountId: b.tradingAccountId,
      accountName: b.accountName,
      mode: b.mode,
      accountSpec: b.accountSpec,
      transport: b.transport,
      connectedAt: b.connectedAt,
      encrypted: Boolean(b.encryptedToken),
    }));
    res.json({
      ok: true,
      primarySession: {
        mode: brokerSession.mode,
        accountSpec: brokerSession.accountSpec,
        transport: brokerSession.transport,
        connectedAt: brokerSession.connectedAt,
      },
      accountBindings: bindings,
      recovery: runtime.brokerRecovery ? {
        available: runtime.brokerRecovery.mode !== 'Simulated' || runtime.brokerRecovery.bindings.length > 0,
        primaryMode: runtime.brokerRecovery.mode,
        primaryAccountSpec: runtime.brokerRecovery.accountSpec,
        bindingCount: runtime.brokerRecovery.bindings.length,
        requiresReconnect: brokerSession.transport === 'reconnect_required',
      } : null,
    });
  });

  // Concurrent Multi-Account Copier Dispatch (#12)
  app.post('/api/brokers/copier/dispatch', asyncRoute(async (req, res) => {
    const t0 = process.hrtime.bigint();
    const validated = validateCopierDispatch(req.body);
    if (!validated.ok) return res.status(400).json({ ok: false, error: validated.error });
    const { order, legs } = validated.value;
    const { orderId, symbol, side, copierMode } = order;

    const settledDispatches = await Promise.allSettled(
      legs.map(async (leg: { accountId: string; qty: number }) => {
        const binding = accountBindings.get(String(leg.accountId));
        const legOrderId = `${orderId}-${leg.accountId}`;
        if (brokerSession.sentOrderIds.has(legOrderId)) {
          return {
            accountId: leg.accountId,
            mode: binding?.mode || brokerSession.mode,
            transport: 'idempotency',
            preview: 'DEDUPLICATED',
            latencyUs: 0,
          };
        }
        if (!binding) {
          if (brokerSession.mode === 'Rithmic') {
            const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
            const out = await rithmicAdapter.placeOrder(
              { orderId: `${orderId}-${leg.accountId}`, symbol: String(symbol), side: side === 'sell' ? 'sell' : 'buy', qty: Number(leg.qty) },
              token
            );
            return { accountId: leg.accountId, mode: 'Rithmic', transport: rithmicAdapter.telemetry().gatewayMode, preview: out.binaryFrameHex.slice(0, 16), latencyUs: out.latencyUs };
          }
          if (brokerSession.mode !== 'Simulated') {
            const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
            const out = await activeAdapters[brokerSession.mode].placeOrder(
              { orderId: `${orderId}-${leg.accountId}`, symbol: String(symbol), side: side === 'sell' ? 'sell' : 'buy', qty: Number(leg.qty), accountSpec: brokerSession.accountSpec, accountId: brokerSession.accountId },
              token,
              brokerSession.baseUrl
            );
            return { accountId: leg.accountId, mode: brokerSession.mode, transport: out.transport, preview: out.protocolFramePreview, latencyUs: out.latencyUs };
          }
          serverSimAdapter.place(String(symbol), side === 'sell' ? 'sell' : 'buy', Number(leg.qty), `${orderId}-${leg.accountId}`);
          return { accountId: leg.accountId, mode: 'Simulated', transport: 'paper_fallback', preview: `SIM:${side}:${symbol}x${leg.qty}`, latencyUs: 1.4 };
        }

        const token = binding.encryptedToken ? decryptSecret(binding.encryptedToken) : undefined;
        if (binding.mode === 'Rithmic') {
          const out = await rithmicAdapter.placeOrder(
            { orderId: `${orderId}-${leg.accountId}`, symbol: String(symbol), side: side === 'sell' ? 'sell' : 'buy', qty: Number(leg.qty) },
            token
          );
          return { accountId: leg.accountId, mode: 'Rithmic', transport: binding.transport, preview: out.binaryFrameHex.slice(0, 16), latencyUs: out.latencyUs };
        }
        if (binding.adapter) {
          const out = await binding.adapter.placeOrder(
            { orderId: `${orderId}-${leg.accountId}`, symbol: String(symbol), side: side === 'sell' ? 'sell' : 'buy', qty: Number(leg.qty), accountSpec: binding.accountSpec, accountId: binding.accountId },
            token,
            binding.baseUrl
          );
          return { accountId: leg.accountId, mode: binding.mode, transport: out.transport, preview: out.protocolFramePreview, latencyUs: out.latencyUs };
        }
        return { accountId: leg.accountId, mode: binding.mode, transport: 'paper_fallback', preview: `${binding.mode}:${side}:${symbol}`, latencyUs: 2.0 };
      })
    );
    settledDispatches.forEach((item, index) => {
      if (item.status === 'fulfilled') {
        brokerSession.sentOrderIds.add(`${orderId}-${legs[index].accountId}`);
      }
    });

    const dispatches = settledDispatches.flatMap((item) => item.status === 'fulfilled'
      ? [{
          ...item.value,
          executionSource: item.value.mode === 'Simulated' ? 'simulated' : 'broker_sandbox',
          confirmation: item.value.mode === 'Simulated' ? 'simulated_fill' : 'broker_acknowledged',
        }]
      : []);
    const failures = settledDispatches
      .map((item, index) => ({ item, accountId: legs[index]?.accountId || 'unknown' }))
      .filter(({ item }) => item.status === 'rejected')
      .map(({ item, accountId }) => ({
        accountId,
        error: item.status === 'rejected' && item.reason instanceof Error
          ? item.reason.message
          : 'Broker dispatch failed.',
      }));
    const elapsedUs = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
    recordLatencyUs(elapsedUs);
    res.status(dispatches.length === 0 && failures.length > 0 ? 502 : 200).json({
      ok: failures.length === 0,
      partial: dispatches.length > 0 && failures.length > 0,
      copierMode,
      dispatches,
      failures,
      totalLatencyUs: elapsedUs,
    });
  }));

  // Dedicated Rithmic R|Protocol Endpoints
  app.post('/api/brokers/rithmic/connect', async (req, res) => {
    const { environment, systemName, fcmId, ibId, accountSpec, accountId, gatewayUrl, userId, username, password, accessToken } = req.body || {};
    const demoRejection = rejectLiveBrokerInDemo(environment);
    if (demoRejection) return res.status(403).json({ ok: false, error: demoRejection });
    const cred = String(accessToken || password || '').trim();
    if (!cred && !userId && !username) {
      return res.status(400).json({ ok: false, error: 'Provide Rithmic User ID + Password or an API / Bridge token.' });
    }
    const rawSecret = cred || `${userId || username}:rithmic`;
    const rEnv = environment === 'RithmicLive' ? 'RithmicLive' : environment === 'RithmicPaper' ? 'RithmicPaper' : 'Rithmic';
    const result = await rithmicAdapter.connect(
      {
        environment: rEnv,
        systemName: String(systemName || 'Rithmic Paper Trading'),
        fcmId: String(fcmId || 'Rithmic'),
        ibId: String(ibId || 'ProGuard'),
        accountSpec: String(accountSpec || 'RITHMIC-01'),
        accountId: String(accountId || '101'),
        gatewayUrl: String(gatewayUrl || ''),
        userId: String(userId || username || ''),
      },
      rawSecret
    );
    brokerSession.mode = 'Rithmic';
    brokerSession.baseUrl = String(gatewayUrl || '').trim();
    brokerSession.accountSpec = result.accountSpec;
    brokerSession.accountId = Number(accountId || 101);
    brokerSession.encryptedToken = encryptSecret(rawSecret);
    brokerSession.transport = result.gatewayMode;
    brokerSession.connectedAt = new Date().toISOString();
    brokerSession.sentOrderIds.clear();
    recordLatencyUs(result.connectLatencyUs);

    res.json({
      ok: true,
      mode: brokerSession.mode,
      environment: rEnv,
      accountSpec: brokerSession.accountSpec,
      systemName: result.systemName,
      gatewayMode: result.gatewayMode,
      connectLatencyUs: result.connectLatencyUs,
      warning: result.warning,
      encryptedTokenPreview: brokerSession.encryptedToken.ciphertext.slice(0, 16) + '...',
      connectedAt: brokerSession.connectedAt,
      telemetry: rithmicAdapter.telemetry(),
    });
  });

  app.get('/api/brokers/rithmic/telemetry', (_req, res) => {
    res.json({ ok: true, telemetry: rithmicAdapter.telemetry() });
  });

  app.post('/api/brokers/rithmic/flatten', async (_req, res) => {
    serverSimAdapter.flatten();
    const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
    const out = await rithmicAdapter.flattenAll(token);
    recordLatencyUs(out.latencyUs);
    res.json({
      ok: true,
      mode: brokerSession.mode,
      flattenedSymbols: out.flattenedSymbols,
      binaryFrameHex: out.binaryFrameHex,
      latencyUs: out.latencyUs,
    });
  });

  app.post('/api/brokers/tradovate/connect', async (req, res) => {
    const { environment, accountSpec, accountId, accessToken, username, password, cid, sec } = req.body || {};
    const demoRejection = rejectLiveBrokerInDemo(environment);
    if (demoRejection) return res.status(403).json({ ok: false, error: demoRejection });
    if (environment === 'Simulated') {
      brokerSession.mode = 'Simulated';
      brokerSession.encryptedToken = null;
      brokerSession.baseUrl = '';
      brokerSession.accountSpec = accountSpec || 'SIM-DEMO-01';
      return res.json({ ok: true, mode: brokerSession.mode, accountSpec: brokerSession.accountSpec, encryptedAtRest: true });
    }
    const mode: 'TradovateLive' | 'TradovateDemo' = environment === 'TradovateLive' ? 'TradovateLive' : 'TradovateDemo';
    const conn = await activeAdapters[mode].connect({
      mode,
      accountSpec: String(accountSpec || 'DEMO7'),
      accountId: Number(accountId || 7),
      accessToken,
      username,
      password,
      cid,
      sec,
    });
    if (!conn.ok || !conn.token) {
      return res.status(400).json({ ok: false, error: conn.error || 'Tradovate connection failed' });
    }
    brokerSession.mode = mode;
    brokerSession.baseUrl = conn.resolvedBaseUrl;
    brokerSession.accountSpec = String(accountSpec || 'DEMO7');
    brokerSession.accountId = Number(accountId || 7);
    brokerSession.encryptedToken = encryptSecret(conn.token);
    brokerSession.transport = conn.transport;
    brokerSession.connectedAt = new Date().toISOString();
    brokerSession.sentOrderIds.clear();

    res.json({
      ok: true,
      mode: brokerSession.mode,
      accountSpec: brokerSession.accountSpec,
      encryptedTokenPreview: brokerSession.encryptedToken.ciphertext.slice(0, 16) + '...',
      connectedAt: brokerSession.connectedAt,
    });
  });

  app.post('/api/brokers/order', asyncRoute(async (req, res) => {
    const t0 = process.hrtime.bigint();
    const validated = validateOrderInput(req.body);
    if (!validated.ok) return res.status(400).json({ ok: false, error: validated.error });
    const { orderId, symbol, side, qty, copierMode } = validated.value;
    const idempKey = String(orderId);
    if (brokerSession.sentOrderIds.has(idempKey)) {
      return res.json({
        ok: true,
        deduplicated: true,
        mode: brokerSession.mode,
        copierMode,
        executionSource: brokerSession.mode === 'Simulated' ? 'simulated' : 'broker_sandbox',
        confirmation: brokerSession.mode === 'Simulated' ? 'simulated_fill' : 'broker_acknowledged',
      });
    }

    let binaryFrameHex: string | undefined;
    let protocolPreview: string | undefined;
    let transport: string = 'simulated';

    if (brokerSession.mode === 'Simulated') {
      serverSimAdapter.place(symbol, side, qty, idempKey);
    } else if (brokerSession.mode === 'Rithmic') {
      const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
      const rithmicOut = await rithmicAdapter.placeOrder(
        { orderId: idempKey, symbol: String(symbol), side: side === 'sell' ? 'sell' : 'buy', qty: Number(qty), orderType: 'Market' },
        token
      );
      binaryFrameHex = rithmicOut.binaryFrameHex;
      protocolPreview = `R|API:${binaryFrameHex.slice(0, 16)}...`;
      transport = brokerSession.transport;
    } else if (brokerSession.mode !== 'Simulated') {
      const token = brokerSession.encryptedToken ? decryptSecret(brokerSession.encryptedToken) : undefined;
      const out = await activeAdapters[brokerSession.mode].placeOrder(
        {
          orderId: idempKey,
          symbol: String(symbol),
          side: side === 'sell' ? 'sell' : 'buy',
          qty: Number(qty),
          orderType: 'Market',
          accountSpec: brokerSession.accountSpec,
          accountId: brokerSession.accountId,
        },
        token,
        brokerSession.baseUrl
      );
      protocolPreview = out.protocolFramePreview;
      transport = out.transport;
    }
    brokerSession.sentOrderIds.add(idempKey);

    const elapsedUs = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
    recordLatencyUs(Math.max(0.8, elapsedUs));
    res.json({
      ok: true,
      mode: brokerSession.mode,
      transport,
      copierMode,
      executionSource: brokerSession.mode === 'Simulated' ? 'simulated' : 'broker_sandbox',
      confirmation: brokerSession.mode === 'Simulated' ? 'simulated_fill' : 'broker_acknowledged',
      binaryFrameHex,
      protocolPreview,
      latencyUs: elapsedUs,
    });
  }));

  app.post('/api/brokers/flatten-all', async (_req, res) => {
    const t0 = process.hrtime.bigint();
    await flattenActiveSessionAndBindings();
    const elapsedUs = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
    recordLatencyUs(elapsedUs);
    res.json({
      ok: true,
      mode: brokerSession.mode,
      boundAccountsFlattened: accountBindings.size,
      latencyUs: elapsedUs,
    });
  });

  app.post('/api/brokers/tradovate/flatten', async (_req, res) => {
    const t0 = process.hrtime.bigint();
    await flattenActiveSessionAndBindings();
    const elapsedUs = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
    recordLatencyUs(elapsedUs);
    res.json({ ok: true, mode: brokerSession.mode, latencyUs: elapsedUs });
  });

  // Public Investor Share Portal API (Persisted in durableState)
  app.post('/api/share/publish', (req, res) => {
    const { tokenHash, label, ownerName, scopes, expiresAt, headHash, snapshot } = req.body || {};
    if (!tokenHash || !Array.isArray(scopes)) {
      return res.status(400).json({ ok: false, error: 'tokenHash and scopes[] are required.' });
    }
    durableState.shares[String(tokenHash)] = {
      tokenHash: String(tokenHash),
      label: String(label || 'Investor Review'),
      ownerName: String(ownerName || 'ProGuard Trader'),
      scopes: scopes.map(String),
      expiresAt: Number(expiresAt || Date.now() + 86_400_000),
      revoked: false,
      headHash: String(headHash || ''),
      snapshot: snapshot || {},
    };
    saveDurableState(durableState);
    res.json({ ok: true });
  });

  app.post('/api/share/:tokenHash/revoke', (req, res) => {
    const rec = durableState.shares[req.params.tokenHash];
    if (rec) {
      rec.revoked = true;
      saveDurableState(durableState);
    }
    res.json({ ok: true });
  });

  app.get('/api/share/:rawToken', (req, res) => {
    const raw = req.params.rawToken;
    const hash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    const rec = durableState.shares[hash] || durableState.shares[raw];
    if (!rec) {
      return res.status(404).json({ ok: false, error: 'Share link not found or not yet published to server.' });
    }
    if (rec.revoked) {
      return res.status(403).json({ ok: false, error: 'This investor share link was revoked by the account owner.' });
    }
    if (Date.now() > rec.expiresAt) {
      return res.status(410).json({ ok: false, error: 'This investor share link has expired.' });
    }
    const filtered: Record<string, unknown> = {};
    for (const sc of rec.scopes) {
      if (sc in rec.snapshot) {
        filtered[sc] = rec.snapshot[sc as keyof typeof rec.snapshot];
      }
    }
    res.json({
      ok: true,
      label: rec.label,
      ownerName: rec.ownerName,
      scopes: rec.scopes,
      expiresAt: rec.expiresAt,
      headHash: rec.headHash,
      data: filtered,
    });
  });

  // Shared Multi-User Community Feed API (#34)
  app.get('/api/community/posts', (_req, res) => {
    res.json({ ok: true, posts: durableState.communityPosts });
  });

  app.post('/api/community/posts', (req, res) => {
    const { author, badge, symbol, bias, title, body } = req.body || {};
    if (!title || !body) {
      return res.status(400).json({ ok: false, error: 'title and body are required.' });
    }
    const post: PersistedCommunityPost = {
      id: `cp-${Date.now()}`,
      author: String(author || 'ProGuard Trader').slice(0, 60),
      badge: String(badge || 'Verified Risk Account').slice(0, 50),
      symbol: String(symbol || 'NQ').toUpperCase().slice(0, 16),
      bias: ['Bullish', 'Bearish', 'Neutral', 'Review'].includes(bias) ? bias : 'Bullish',
      title: String(title).slice(0, 140),
      body: String(body).slice(0, 1200),
      likes: 1,
      createdAt: `${formatTime12h(new Date(), { timeZone: 'America/New_York' })} ET · Shared`,
    };
    durableState.communityPosts = [post, ...durableState.communityPosts].slice(0, 100);
    saveDurableState(durableState);
    res.json({ ok: true, post, posts: durableState.communityPosts });
  });

  app.post('/api/community/posts/:id/like', (req, res) => {
    const target = durableState.communityPosts.find((p) => p.id === req.params.id);
    if (target) {
      target.likes += 1;
      saveDurableState(durableState);
    }
    res.json({ ok: true, posts: durableState.communityPosts });
  });

  // Shared Support Ticket Backend API (#34)
  app.get('/api/support/tickets', (_req, res) => {
    res.json({ ok: true, tickets: durableState.supportTickets });
  });

  app.post('/api/support/tickets', async (req, res) => {
    const { subject, category, priority, message } = req.body || {};
    if (!subject || !message) {
      return res.status(400).json({ ok: false, error: 'subject and message are required.' });
    }
    const ticket: PersistedSupportTicket = {
      id: `TKT-${Math.floor(1000 + Math.random() * 9000)}`,
      subject: String(subject).slice(0, 140),
      category: ['Broker API', 'Firm Rules', 'Billing & SLA', 'Bug Report'].includes(category) ? category : 'Broker API',
      priority: priority === 'Urgent' ? 'Urgent' : 'Normal',
      message: String(message).slice(0, 2000),
      status: 'Open',
      createdAt: formatDateTime12h(new Date(), { includeSeconds: true }),
    };
    durableState.supportTickets = [ticket, ...durableState.supportTickets].slice(0, 100);
    saveDurableState(durableState);

    const supportWebhookUrl = decryptedAlertChannels().webhookUrl;
    if (supportWebhookUrl) {
      try {
        const validatedWebhook = validateAlertConfigPatch(
          { webhookUrl: supportWebhookUrl },
          process.env.PROGUARD_ALERT_WEBHOOK_HOSTS
        ).webhookUrl;
        void fetch(String(validatedWebhook), {
          method: 'POST',
          redirect: 'manual',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: `[ProGuard Support ${ticket.priority}] ${ticket.id} (${ticket.category}): ${ticket.subject} — ${ticket.message}`,
          }),
          signal: AbortSignal.timeout(5_000),
        }).catch(() => {});
      } catch {
        // The ticket remains saved even if the configured webhook is no longer allowed.
      }
    }

    res.json({ ok: true, ticket, tickets: durableState.supportTickets });
  });

  app.patch('/api/support/tickets/:id', (req, res) => {
    const { status } = req.body || {};
    const target = durableState.supportTickets.find((t) => t.id === req.params.id);
    if (!target) return res.status(404).json({ ok: false, error: 'Ticket not found.' });
    if (['Open', 'In Review', 'Resolved'].includes(status)) {
      target.status = status;
      saveDurableState(durableState);
    }
    res.json({ ok: true, ticket: target, tickets: durableState.supportTickets });
  });

  // Live Mentor Cohort Backend API (#35)
  app.get('/api/mentor/cohort', (_req, res) => {
    // Dynamically refresh any cohort member linked to a live consent share token
    const refreshed = durableState.mentorCohort.map((m) => {
      if (!m.shareToken) return m;
      const hash = crypto.createHash('sha256').update(m.shareToken, 'utf8').digest('hex');
      const rec = durableState.shares[hash] || durableState.shares[m.shareToken];
      if (!rec || rec.revoked || Date.now() > rec.expiresAt) return m;
      const summary = rec.snapshot.summary as { netPnl?: number; winRate?: number } | undefined;
      return {
        ...m,
        netPnl: typeof summary?.netPnl === 'number' ? Math.round(summary.netPnl) : m.netPnl,
        winRate: typeof summary?.winRate === 'number' ? Math.round(summary.winRate * 10) / 10 : m.winRate,
        verifiedLive: true,
      };
    });
    res.json({ ok: true, cohort: refreshed });
  });

  app.post('/api/mentor/cohort', (req, res) => {
    const { shareToken, note } = req.body || {};
    const raw = String(shareToken || '').trim();
    if (!raw) return res.status(400).json({ ok: false, error: 'Student consent share token is required.' });
    const hash = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    const rec = durableState.shares[hash] || durableState.shares[raw];
    if (!rec) return res.status(404).json({ ok: false, error: 'Share token not found on server.' });
    if (rec.revoked || Date.now() > rec.expiresAt) {
      return res.status(403).json({ ok: false, error: 'Student share token is revoked or expired.' });
    }
    const summary = rec.snapshot.summary as { netPnl?: number; winRate?: number } | undefined;
    const member: PersistedMentorMember = {
      id: `m-live-${Date.now()}`,
      name: `${rec.ownerName} (${rec.label})`,
      shareToken: raw,
      winRate: typeof summary?.winRate === 'number' ? Math.round(summary.winRate * 10) / 10 : 0,
      netPnl: typeof summary?.netPnl === 'number' ? Math.round(summary.netPnl) : 0,
      ddEfficiency: 90,
      maxLimitUsedPct: 25,
      note: String(note || 'Enrolled via live SHA-256 consent share link.'),
      verifiedLive: true,
      updatedAt: new Date().toISOString(),
    };
    durableState.mentorCohort = [member, ...durableState.mentorCohort];
    saveDurableState(durableState);
    res.json({ ok: true, member, cohort: durableState.mentorCohort });
  });

  app.patch('/api/mentor/cohort/:id/note', (req, res) => {
    const { note } = req.body || {};
    const member = durableState.mentorCohort.find((m) => m.id === req.params.id);
    if (!member) return res.status(404).json({ ok: false, error: 'Cohort member not found.' });
    member.note = String(note || '').slice(0, 400);
    member.updatedAt = new Date().toISOString();
    saveDurableState(durableState);
    res.json({ ok: true, member });
  });

  // Automated 1-Hour Prop Firm Rule-Watcher Verification Engine (Persisted across restarts)
  const RULE_VERIFICATION_INTERVAL_MS = 60 * 60 * 1000; // Every 1 hour
  const DEFAULT_WATCHED_FIRMS: Array<{ firm: string; sourceUrl: string }> = [
    { firm: 'Apex Trader Funding', sourceUrl: 'https://support.apextraderfunding.com' },
    { firm: 'Topstep', sourceUrl: 'https://help.topstep.com' },
    { firm: 'FTMO', sourceUrl: 'https://ftmo.com/en/faq' },
    { firm: 'MyFundedFutures', sourceUrl: 'https://help.myfundedfutures.com' },
    { firm: 'FundedNext Futures', sourceUrl: 'https://help.fundednext.com' },
    { firm: 'Tradeify', sourceUrl: 'https://help.tradeify.co' },
    { firm: 'Take Profit Trader', sourceUrl: 'https://takeprofittrader.com/help' },
    { firm: 'Bulenox', sourceUrl: 'https://bulenox.com/faq' },
    { firm: 'Earn2Trade', sourceUrl: 'https://www.earn2trade.com/gauntlet-mini' },
    { firm: 'The5ers', sourceUrl: 'https://the5ers.com/high-stakes' },
  ];

  async function scanSingleFirmRule(firm: string, sourceUrl?: string, ruleText?: string) {
    let content = typeof ruleText === 'string' ? ruleText : '';
    let fetchedLive = false;
    if (!content && typeof sourceUrl === 'string' && sourceUrl.startsWith('https://')) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3500);
        const r = await fetch(sourceUrl, { signal: ctrl.signal });
        clearTimeout(timer);
        if (r.ok) {
          const html = await r.text();
          content = html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 6000);
          if (content.length > 0) fetchedLive = true;
        }
      } catch {
        // Graceful fallback
      }
    }
    if (!content) {
      content = `RULEBOOK_BASELINE_${firm}`;
    }
    const hash = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
    const prev = durableState.ruleSnapshotHashes[String(firm)];
    const comparable = Boolean(prev && (typeof ruleText === 'string' || prev.fetchedLive === fetchedLive));
    const changed = Boolean(comparable && prev && prev.hash !== hash);
    const scannedAt = new Date().toISOString().slice(0, 19) + 'Z';
    durableState.ruleSnapshotHashes[String(firm)] = {
      hash,
      scannedAt,
      fetchedLive,
      sourceUrl: typeof sourceUrl === 'string' ? sourceUrl : prev?.sourceUrl,
    };
    return { ok: true, firm, hash: hash.slice(0, 16), changed, fetchedLive, scannedAt };
  }

  async function runHourlyRuleSweep(customFirms?: Array<{ firm: string; sourceUrl?: string }>) {
    const targets = customFirms && customFirms.length > 0 ? customFirms : DEFAULT_WATCHED_FIRMS;
    const seen = new Set<string>();
    const uniqueTargets = targets.filter((t) => {
      if (!t.firm || seen.has(t.firm)) return false;
      seen.add(t.firm);
      return true;
    });

    const results: Array<{ ok: boolean; firm: string; hash: string; changed: boolean; fetchedLive: boolean; scannedAt: string }> = [];
    for (let i = 0; i < uniqueTargets.length; i += 4) {
      const batch = uniqueTargets.slice(i, i + 4);
      const batchOut = await Promise.all(
        batch.map((item) => scanSingleFirmRule(item.firm, item.sourceUrl))
      );
      results.push(...batchOut);
    }

    const sweepIso = new Date().toISOString().slice(0, 19) + 'Z';
    const nextIso = new Date(Date.now() + RULE_VERIFICATION_INTERVAL_MS).toISOString().slice(0, 19) + 'Z';
    durableState.ruleLastHourlySweepAt = sweepIso;
    durableState.ruleNextHourlySweepAt = nextIso;
    saveDurableState(durableState);

    return { results, lastSweepAt: sweepIso, nextSweepAt: nextIso };
  }

  const hourlyRuleTimer = setInterval(() => {
    void runHourlyRuleSweep();
  }, RULE_VERIFICATION_INTERVAL_MS);
  hourlyRuleTimer.unref();

  // Populate initial snapshot state shortly after server boot if stale (>1h) or empty
  const bootAgeMs = durableState.ruleLastHourlySweepAt
    ? Date.now() - Date.parse(durableState.ruleLastHourlySweepAt)
    : Number.POSITIVE_INFINITY;
  if (bootAgeMs >= RULE_VERIFICATION_INTERVAL_MS) {
    setTimeout(() => {
      void runHourlyRuleSweep();
    }, 1500).unref();
  }

  app.get('/api/rules/snapshots', (_req, res) => {
    res.json({
      ok: true,
      snapshots: durableState.ruleSnapshotHashes,
      intervalHours: 1,
      lastSweepAt: durableState.ruleLastHourlySweepAt,
      nextSweepAt: durableState.ruleNextHourlySweepAt,
    });
  });

  app.post('/api/rules/scan', async (req, res) => {
    const { firm, sourceUrl, ruleText } = req.body || {};
    if (!firm) return res.status(400).json({ ok: false, error: 'firm is required.' });
    const result = await scanSingleFirmRule(String(firm), sourceUrl, ruleText);
    saveDurableState(durableState);
    res.json(result);
  });

  app.post('/api/rules/scan-all', async (req, res) => {
    const { firms } = req.body || {};
    const customFirms = Array.isArray(firms)
      ? firms
          .filter((f) => f && typeof f.firm === 'string')
          .map((f) => ({ firm: String(f.firm), sourceUrl: typeof f.sourceUrl === 'string' ? f.sourceUrl : undefined }))
      : undefined;
    const sweep = await runHourlyRuleSweep(customFirms);
    res.json({
      ok: true,
      intervalHours: 1,
      results: sweep.results,
      snapshots: durableState.ruleSnapshotHashes,
      lastSweepAt: sweep.lastSweepAt,
      nextSweepAt: sweep.nextSweepAt,
    });
  });

  // Reusable Risk Templates & Multi-Account Bindings (with Mid-Session Lock Enforcement)
  app.get('/api/v2/risk-templates', (_req, res) => {
    res.json({
      ok: true,
      templates: riskSession.templates,
      bindings: accountTemplateBindings,
      sessionLockStarted: riskSession.sessionLockStarted,
      sessionStartMs: riskSession.sessionStartMs,
    });
  });

  app.post('/api/v2/risk-templates/save', asyncRoute(async (req, res) => {
    const { template, activeAccountIds } = (req.body || {}) as {
      template?: RiskTemplate;
      activeAccountIds?: string[];
    };
    if (
      !template
      || !String(template.name || '').trim()
      || typeof template.id !== 'string'
      || !/^[A-Za-z0-9_-]{1,80}$/.test(template.id)
    ) {
      return res.status(400).json({ ok: false, error: 'Valid template with id and name is required.' });
    }
    const existing = riskTemplates.find((t) => t.id === template.id);
    if (existing && existing.lockWhenTradingStarts) {
      const activeSet = new Set(Array.isArray(activeAccountIds) ? activeAccountIds : []);
      const boundIds = Object.values(accountTemplateBindings)
        .filter((b) => b.templateId === existing.id)
        .map((b) => b.accountId);
      const lockedOnBound =
        boundIds.length > 0 &&
        (riskSession.sessionLockStarted || boundIds.some((id) => activeSet.has(id)));
      if (lockedOnBound) {
        await appendServerAuditEntry({
          category: 'blocked_override',
          outcome: 'saved',
          action: 'Blocked Mid-Session Template Edit',
          reason: `Rejected edit to "${existing.name}" because trading has already started on ${boundIds.length} account(s).`,
          estimatedSavedUsd: Math.round(existing.dailyLossLimitUsd * 0.5),
          source: 'cloud_enforcer',
        });
        return res.status(423).json({
          ok: false,
          error: `Template "${existing.name}" is locked mid-session because trading has started. Clone it or reset the session after flattening to edit.`,
        });
      }
    }

    const boundedOptionalUsd = (value: unknown): number | null => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? Math.min(100_000_000, parsed) : null;
    };
    const sanitized: RiskTemplate = {
      id: String(template.id).trim(),
      name: String(template.name).trim().slice(0, 80),
      description: String(template.description || '').trim().slice(0, 240),
      dailyLossLimitUsd: Math.min(100_000_000, Math.max(50, Number(template.dailyLossLimitUsd) || 500)),
      sessionLossLimitUsd: Math.min(100_000_000, Math.max(50, Number(template.sessionLossLimitUsd) || 400)),
      dailyProfitTargetUsd: boundedOptionalUsd(template.dailyProfitTargetUsd),
      perPositionLossLimitUsd: boundedOptionalUsd(template.perPositionLossLimitUsd),
      perPositionProfitTargetUsd: boundedOptionalUsd(template.perPositionProfitTargetUsd),
      maxTradesPerDay: Math.min(1_000, Math.max(1, Math.round(Number(template.maxTradesPerDay) || 5))),
      maxContractsPerPosition: Math.min(100, Math.max(1, Math.round(Number(template.maxContractsPerPosition) || 1))),
      maxConsecutiveLosses: Math.min(100, Math.max(1, Math.round(Number(template.maxConsecutiveLosses) || 2))),
      cooldownMinutes: Math.min(1_440, Math.max(1, Math.round(Number(template.cooldownMinutes) || 15))),
      enforceTradingWindow: Boolean(template.enforceTradingWindow),
      tradingWindowStartEt: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(template.tradingWindowStartEt))
        ? String(template.tradingWindowStartEt)
        : '09:30',
      tradingWindowEndEt: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(template.tradingWindowEndEt))
        ? String(template.tradingWindowEndEt)
        : '16:00',
      symbolPolicy: ['unrestricted', 'micros_only', 'minis_only', 'custom'].includes(template.symbolPolicy)
        ? template.symbolPolicy
        : 'unrestricted',
      allowedSymbols: Array.isArray(template.allowedSymbols)
        ? template.allowedSymbols.slice(0, 100)
            .map((s) => String(s).trim().toUpperCase())
            .filter((symbol) => /^[A-Z0-9._-]{1,16}$/.test(symbol))
        : [],
      preventMicroMiniMismatch: Boolean(template.preventMicroMiniMismatch),
      lockWhenTradingStarts: Boolean(template.lockWhenTradingStarts),
      isPreset: Boolean(existing?.isPreset),
      updatedAt: new Date().toISOString().slice(0, 19) + 'Z',
    };

    const idx = riskTemplates.findIndex((t) => t.id === sanitized.id);
    if (idx < 0 && riskTemplates.length >= 200) {
      return res.status(409).json({ ok: false, error: 'Risk template limit reached.' });
    }
    if (idx >= 0) {
      riskTemplates[idx] = sanitized;
    } else {
      riskTemplates.unshift(sanitized);
    }
    await appendServerAuditEntry({
      category: 'template_lock',
      outcome: 'enforced',
      action: idx >= 0 ? 'Updated Risk Template' : 'Created Risk Template',
      reason: `Saved "${sanitized.name}" (Daily $${sanitized.dailyLossLimitUsd} · Session $${sanitized.sessionLossLimitUsd} · Max ${sanitized.maxContractsPerPosition}c · ${sanitized.symbolPolicy}).`,
      source: 'cloud_enforcer',
    });
    res.json({ ok: true, template: sanitized, templates: riskSession.templates });
  }));

  app.delete('/api/v2/risk-templates/:id', asyncRoute(async (req, res) => {
    const id = req.params.id;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
      return res.status(400).json({ ok: false, error: 'Invalid template ID.' });
    }
    const existing = riskTemplates.find((t) => t.id === id);
    if (!existing) return res.status(404).json({ ok: false, error: 'Template not found.' });
    const boundIds = Object.values(accountTemplateBindings)
      .filter((b) => b.templateId === id)
      .map((b) => b.accountId);
    if (existing.lockWhenTradingStarts && boundIds.length > 0 && riskSession.sessionLockStarted) {
      await appendServerAuditEntry({
        category: 'blocked_override',
        outcome: 'saved',
        action: 'Blocked Mid-Session Template Delete',
        reason: `Blocked deletion of locked template "${existing.name}" on active session.`,
        estimatedSavedUsd: Math.round(existing.dailyLossLimitUsd * 0.5),
        source: 'cloud_enforcer',
      });
      return res.status(423).json({
        ok: false,
        error: `Cannot delete "${existing.name}" while bound to active session accounts.`,
      });
    }
    riskSession.templates = riskTemplates.filter((t) => t.id !== id);
    for (const acctId of boundIds) {
      delete accountTemplateBindings[acctId];
    }
    res.json({
      ok: true,
      templates: riskSession.templates,
      bindings: accountTemplateBindings,
    });
  }));

  app.post('/api/v2/risk-templates/apply', asyncRoute(async (req, res) => {
    const { templateId, accountIds, activeAccountIds } = (req.body || {}) as {
      templateId?: string;
      accountIds?: string[];
      activeAccountIds?: string[];
    };
    if (typeof templateId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(templateId)) {
      return res.status(400).json({ ok: false, error: 'Invalid template ID.' });
    }
    const tpl = riskTemplates.find((t) => t.id === templateId);
    if (!tpl) return res.status(404).json({ ok: false, error: 'Risk template not found.' });
    if (!Array.isArray(accountIds) || accountIds.length === 0 || accountIds.length > 100) {
      return res.status(400).json({ ok: false, error: 'Select at least 1 target account.' });
    }
    if (accountIds.some((id) => !validRiskAccountId(id))) {
      return res.status(400).json({ ok: false, error: 'One or more account IDs are invalid.' });
    }
    const uniqueAccountIds = [...new Set(accountIds.map(String))];
    const newBindingCount = uniqueAccountIds.filter((id) => !accountTemplateBindings[id]).length;
    if (Object.keys(accountTemplateBindings).length + newBindingCount > 1_000) {
      return res.status(409).json({ ok: false, error: 'Risk-template account binding limit reached.' });
    }

    const activeSet = new Set(Array.isArray(activeAccountIds) ? activeAccountIds : []);
    const appliedAccountIds: string[] = [];
    const blockedAccountIds: string[] = [];
    const nowIso = new Date().toISOString().slice(0, 19) + 'Z';

    for (const rawId of accountIds) {
      const acctId = String(rawId);
      const currentBinding = accountTemplateBindings[acctId];
      const currentTpl = currentBinding
        ? riskTemplates.find((t) => t.id === currentBinding.templateId)
        : undefined;
      const acctLocked =
        Boolean(currentTpl?.lockWhenTradingStarts) &&
        (riskSession.sessionLockStarted || activeSet.has(acctId));
      if (acctLocked) {
        blockedAccountIds.push(acctId);
        continue;
      }
      accountTemplateBindings[acctId] = {
        accountId: acctId,
        templateId: tpl.id,
        appliedAt: nowIso,
      };
      appliedAccountIds.push(acctId);
    }

    if (appliedAccountIds.length > 0) {
      await appendServerAuditEntry({
        category: 'template_lock',
        outcome: 'enforced',
        action: `Applied "${tpl.name}" to ${appliedAccountIds.length} account(s)`,
        reason: `One-click template binding synced to cloud enforcer for ${appliedAccountIds.join(', ')}.`,
        source: 'cloud_enforcer',
      });
    }
    if (blockedAccountIds.length > 0) {
      await appendServerAuditEntry({
        category: 'blocked_override',
        outcome: 'saved',
        action: 'Blocked Mid-Session Template Swap',
        reason: `Protected mid-session lock on ${blockedAccountIds.length} active account(s) (${blockedAccountIds.join(', ')}).`,
        estimatedSavedUsd: Math.round(tpl.dailyLossLimitUsd * 0.4),
        source: 'cloud_enforcer',
      });
    }

    res.json({
      ok: true,
      appliedAccountIds,
      blockedAccountIds,
      bindings: accountTemplateBindings,
    });
  }));

  app.post('/api/v2/risk-templates/unapply', (req, res) => {
    const { accountIds, activeAccountIds } = (req.body || {}) as {
      accountIds?: string[];
      activeAccountIds?: string[];
    };
    if (!Array.isArray(accountIds) || accountIds.length > 100
      || accountIds.some((id) => !validRiskAccountId(id))) {
      return res.status(400).json({ ok: false, error: 'Account IDs are invalid.' });
    }
    const activeSet = new Set(Array.isArray(activeAccountIds) ? activeAccountIds : []);
    const removedAccountIds: string[] = [];
    const blockedAccountIds: string[] = [];

    for (const rawId of Array.isArray(accountIds) ? accountIds : []) {
      const acctId = String(rawId);
      const currentBinding = accountTemplateBindings[acctId];
      const currentTpl = currentBinding
        ? riskTemplates.find((t) => t.id === currentBinding.templateId)
        : undefined;
      const acctLocked =
        Boolean(currentTpl?.lockWhenTradingStarts) &&
        (riskSession.sessionLockStarted || activeSet.has(acctId));
      if (acctLocked) {
        blockedAccountIds.push(acctId);
        continue;
      }
      delete accountTemplateBindings[acctId];
      removedAccountIds.push(acctId);
    }

    res.json({
      ok: true,
      removedAccountIds,
      blockedAccountIds,
      bindings: accountTemplateBindings,
    });
  });

  app.post('/api/v2/risk-templates/session-state', asyncRoute(async (req, res) => {
    const { locked, resetWindow } = (req.body || {}) as { locked?: boolean; resetWindow?: boolean };
    riskSession.sessionLockStarted = Boolean(locked);
    if (resetWindow || !locked) {
      riskSession.sessionStartMs = Date.now();
    }
    await appendServerAuditEntry({
      category: locked ? 'template_lock' : 'session',
      outcome: locked ? 'enforced' : 'info',
      action: locked ? 'Mid-Session Template Lock Engaged' : 'Session Unlocked & Window Reset',
      reason: locked
        ? 'Trading activity began — all bound risk templates locked against mid-session edits.'
        : 'Trading session reset cleanly; risk templates unlocked for reconfiguration.',
      source: 'cloud_enforcer',
    });
    res.json({
      ok: true,
      sessionLockStarted: riskSession.sessionLockStarted,
      sessionStartMs: riskSession.sessionStartMs,
    });
  }));

  // -------------------------------------------------------------------------
  // Append-Only SHA-256 Immutable Audit Log API (No Edit / No Delete Routes)
  // -------------------------------------------------------------------------
  app.get('/api/v2/audit-log', asyncRoute(async (_req, res) => {
    const ownerUid = res.locals.auth.uid as string;
    if (DEMO_MODE) {
      const verify = verifyLegacyServerAuditChain();
      return res.json({
        ok: true,
        entries: [...durableState.immutableAuditLog].reverse(),
        ...legacyAuditSummary(),
        chainValid: verify.valid,
        brokenIndex: verify.brokenIndex,
      });
    }
    const repository = await auditRepository();
    const [entries, summary, verify] = await Promise.all([
      repository.list(ownerUid),
      repository.summary(ownerUid),
      repository.verify(ownerUid),
    ]);
    res.json({
      ok: true,
      entries,
      ...summary,
      chainValid: verify.valid,
      brokenIndex: verify.brokenIndex,
    });
  }));

  app.post('/api/v2/audit-log', asyncRoute(async (req, res) => {
    const {
      category,
      outcome,
      action,
      reason,
      accountName,
      firm,
      symbol,
      side,
      qty,
      estimatedSavedUsd,
      latencyUs,
    } = req.body || {};

    if (!action || !reason) {
      return res.status(400).json({ ok: false, error: 'action and reason are required.' });
    }
    const validCategories = new Set<ImmutableAuditCategory>([
      'session',
      'order',
      'blocked_override',
      'flatten',
      'template_lock',
      'rule_change',
      'cloud_enforcer',
      'system',
    ]);
    const validOutcomes = new Set<ImmutableAuditOutcome>(['saved', 'executed', 'blocked', 'enforced', 'info']);
    const { entry, summary } = await appendOwnerAuditEntry(res.locals.auth.uid as string, {
      category: validCategories.has(category) ? category : 'system',
      outcome: validOutcomes.has(outcome) ? outcome : 'info',
      action: String(action),
      reason: String(reason),
      accountName: accountName ? String(accountName) : undefined,
      firm: firm ? String(firm) : undefined,
      symbol: symbol ? String(symbol) : undefined,
      side: side === 'buy' || side === 'sell' ? side : undefined,
      qty: typeof qty === 'number' ? qty : undefined,
      estimatedSavedUsd: typeof estimatedSavedUsd === 'number' ? estimatedSavedUsd : undefined,
      latencyUs: typeof latencyUs === 'number' ? latencyUs : undefined,
      source: 'client_gate',
    });

    res.json({
      ok: true,
      entry,
      headHash: summary.headHash,
      totalCount: summary.totalCount,
    });
  }));

  app.get('/api/v2/audit-log/verify', asyncRoute(async (_req, res) => {
    const verify = DEMO_MODE
      ? { ...verifyLegacyServerAuditChain(), count: durableState.immutableAuditLog.length }
      : await (await auditRepository()).verify(res.locals.auth.uid as string);
    res.json({
      ok: true,
      valid: verify.valid,
      brokenIndex: verify.brokenIndex,
      headHash: verify.headHash,
      count: verify.count,
    });
  }));

  // -------------------------------------------------------------------------
  // Cloud-Independent Enforcement Daemon API
  // -------------------------------------------------------------------------
  app.get('/api/cloud-enforcer/status', (_req, res) => {
    res.json({
      ok: true,
      cloudEnforcerEnabled: cloudRuntime.enabled,
      desktopTerminalConnected: cloudRuntime.desktopTerminalConnected,
      watchdogArmed: watchdogState.armed,
      watchdogGraceSec: watchdogState.graceSec,
      watchdogAgeMs: Date.now() - watchdogState.lastHeartbeatMs,
      brokerMode: brokerSession.mode,
      brokerTransport: brokerSession.transport,
      boundAccountsCount: accountBindings.size,
      syncedAccountsCount: syncedCloudAccounts.size,
      ticksEvaluated: cloudRuntime.ticksEvaluated,
      lastSweepAt: cloudRuntime.lastSweepAt,
      lastMarketPrice: marketState.price,
      events: cloudRuntime.events,
    });
  });

  app.post('/api/cloud-enforcer/sync', (req, res) => {
    const { accounts, cloudEnforcerEnabled } = (req.body || {}) as {
      accounts?: Array<{
        id: string;
        accountName: string;
        firm: string;
        broker: string;
        symbol: string;
        position: number;
        avgPrice: number;
        pointValue: number;
        rules: { dailyLossLimit: number; maxDrawdown: number };
        state: { balance: number; equity: number; dayStartBalance: number; peakEquity: number };
        safetyPct: number;
        status: string;
      }>;
      cloudEnforcerEnabled?: boolean;
    };
    if (typeof cloudEnforcerEnabled === 'boolean') {
      cloudRuntime.enabled = cloudEnforcerEnabled;
    }
    if (Array.isArray(accounts)) {
      syncedCloudAccounts.clear();
      for (const a of accounts) {
        if (!a || !a.id) continue;
        syncedCloudAccounts.set(String(a.id), {
          id: String(a.id),
          accountName: String(a.accountName || a.id),
          firm: String(a.firm || 'Prop Firm'),
          broker: String(a.broker || 'Simulated'),
          symbol: String(a.symbol || 'NQ'),
          position: Number(a.position || 0),
          avgPrice: Number(a.avgPrice || marketState.price),
          pointValue: Number(a.pointValue || 20),
          balance: Number(a.state?.balance || 50000),
          equity: Number(a.state?.equity || 50000),
          dayStartBalance: Number(a.state?.dayStartBalance || 50000),
          peakEquity: Number(a.state?.peakEquity || 50000),
          dailyLossLimit: Number(a.rules?.dailyLossLimit || 1000),
          maxDrawdown: Number(a.rules?.maxDrawdown || 2000),
          safetyPct: Number(a.safetyPct || 0.85),
          status: String(a.status || 'protected'),
        });
      }
    }
    res.json({
      ok: true,
      syncedAccountsCount: syncedCloudAccounts.size,
      cloudEnforcerEnabled: cloudRuntime.enabled,
    });
  });

  app.post('/api/cloud-enforcer/simulate-terminal-close', async (req, res) => {
    const { terminalName = 'NinjaTrader 8', connected } = (req.body || {}) as {
      terminalName?: string;
      connected?: boolean;
    };
    const nextConnected = typeof connected === 'boolean' ? connected : !cloudRuntime.desktopTerminalConnected;
    cloudRuntime.desktopTerminalConnected = nextConnected;

    const events = await runCloudIndependentRiskSweep(true);
    const label = !nextConnected ? `Desktop Terminal Closed (${terminalName})` : `Desktop Terminal Reconnected (${terminalName})`;
    const detail = !nextConnected
      ? `${terminalName} closed locally. ProGuard Cloud Enforcer remains ACTIVE on cloud servers — ${syncedCloudAccounts.size} account(s) still guarded against broker sessions.`
      : `${terminalName} reconnected. Cloud-Independent Enforcement maintained uninterrupted server coverage.`;

    const ev: PersistedCloudEnforcerEvent = {
      id: `ce-term-${Date.now()}`,
      ts: new Date().toISOString(),
      accountId: 'CLOUD',
      accountName: terminalName,
      trigger: label,
      detail,
      savedUsd: !nextConnected ? 250 : 0,
      terminalWasOffline: !nextConnected,
    };
    cloudRuntime.events = [ev, ...cloudRuntime.events].slice(0, 40);
    await appendServerAuditEntry({
      category: 'cloud_enforcer',
      outcome: !nextConnected ? 'saved' : 'info',
      action: label,
      reason: detail,
      estimatedSavedUsd: !nextConnected ? 250 : undefined,
      source: 'cloud_enforcer',
    });
    saveDurableState(durableState);
    res.json({
      ok: true,
      desktopTerminalConnected: cloudRuntime.desktopTerminalConnected,
      cloudEnforcerEnabled: cloudRuntime.enabled,
      ticksEvaluated: cloudRuntime.ticksEvaluated,
      events: cloudRuntime.events,
      sweepResults: events,
    });
  });

  app.post('/api/cloud-enforcer/enforce-now', async (_req, res) => {
    const events = await runCloudIndependentRiskSweep(true);
    res.json({
      ok: true,
      ticksEvaluated: cloudRuntime.ticksEvaluated,
      lastSweepAt: cloudRuntime.lastSweepAt,
      events: cloudRuntime.events,
      triggeredCount: events.length,
    });
  });

  // Multi-Channel Alert Configuration & Dispatch (Webhook, Telegram, Twilio SMS/Voice)
  app.get('/api/v2/alerts/config', (_req, res) => {
    const channels = decryptedAlertChannels();
    res.json({
      ok: true,
      webhookConfigured: Boolean(channels.webhookUrl),
      telegramConfigured: Boolean(channels.telegramBotToken && channels.telegramChatId),
      smsConfigured: Boolean(channels.smsPhoneNumber),
      smsPhonePreview: redactPhoneNumber(channels.smsPhoneNumber),
      voiceEnabled: channels.enableTwilioVoice,
      twilioEnvReady: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER),
    });
  });

  app.post('/api/v2/alerts/config', asyncRoute(async (req, res) => {
    let patch: ReturnType<typeof validateAlertConfigPatch>;
    try {
      patch = validateAlertConfigPatch(req.body || {}, process.env.PROGUARD_ALERT_WEBHOOK_HOSTS);
    } catch (error) {
      return res.status(400).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Alert configuration is invalid.',
      });
    }
    const current = decryptedAlertChannels();
    const next = {
      webhookUrl: patch.webhookUrl ?? current.webhookUrl,
      telegramBotToken: patch.telegramBotToken ?? current.telegramBotToken,
      telegramChatId: patch.telegramChatId ?? current.telegramChatId,
      smsPhoneNumber: patch.smsPhoneNumber ?? current.smsPhoneNumber,
      enableTwilioVoice: patch.enableTwilioVoice ?? current.enableTwilioVoice,
    };
    if (Boolean(next.telegramBotToken) !== Boolean(next.telegramChatId)) {
      return res.status(400).json({ ok: false, error: 'Telegram bot token and chat ID must be configured together.' });
    }
    alertRecovery.webhookUrl = next.webhookUrl ? encryptSecret(next.webhookUrl) : null;
    alertRecovery.telegramBotToken = next.telegramBotToken ? encryptSecret(next.telegramBotToken) : null;
    alertRecovery.telegramChatId = next.telegramChatId ? encryptSecret(next.telegramChatId) : null;
    alertRecovery.smsPhoneNumber = next.smsPhoneNumber ? encryptSecret(next.smsPhoneNumber) : null;
    alertRecovery.enableTwilioVoice = next.enableTwilioVoice;
    alertRecovery.configurationVersion += 1;
    const expectedRecovery = structuredClone(tenantRuntimes.current().alertRecovery);
    const ownerUid = res.locals.auth.uid as string;
    let persistedRuntime: DurableTenantRuntimeSnapshot | null;
    try {
      await checkpointTenantRuntime(ownerUid);
      persistedRuntime = await (await tenantRuntimeRepository()).load(ownerUid);
    } catch (error) {
      tenantRuntimes.current().hydrated = false;
      res.locals.tenantRuntimeCheckpointed = true;
      throw error;
    }
    res.locals.tenantRuntimeCheckpointed = true;
    if (!alertRecoveryMatches(persistedRuntime?.alertRecovery, expectedRecovery)) {
      if (persistedRuntime?.alertRecovery && alertRecoveryReadable({
        ...persistedRuntime.alertRecovery,
        configurationVersion: persistedRuntime.alertRecovery.configurationVersion ?? 0,
      })) {
        tenantRuntimes.current().alertRecovery = {
          ...structuredClone(persistedRuntime.alertRecovery),
          configurationVersion: persistedRuntime.alertRecovery.configurationVersion ?? 0,
        };
      } else {
        tenantRuntimes.current().alertRecovery = {
          configurationVersion: 0,
          webhookUrl: null,
          telegramBotToken: null,
          telegramChatId: null,
          smsPhoneNumber: null,
          enableTwilioVoice: false,
        };
      }
      return res.status(409).json({
        ok: false,
        error: 'Alert configuration changed concurrently. Reload it and try again.',
      });
    }
    res.json({
      ok: true,
      webhookConfigured: Boolean(next.webhookUrl),
      telegramConfigured: Boolean(next.telegramBotToken && next.telegramChatId),
      smsConfigured: Boolean(next.smsPhoneNumber),
      smsPhonePreview: redactPhoneNumber(next.smsPhoneNumber),
      voiceEnabled: next.enableTwilioVoice,
    });
  }));

  app.post('/api/v2/alerts/dispatch', asyncRoute(async (req, res) => {
    const ownerUid = res.locals.auth.uid as string;
    if (!consumeAlertDispatchQuota(ownerUid)) {
      return res.status(429).json({ ok: false, error: 'Alert dispatch limit reached. Try again shortly.' });
    }
    let idempotencyKey: string;
    let dispatch: ReturnType<typeof validateAlertDispatch>;
    try {
      idempotencyKey = validateAlertIdempotencyKey(req.header('Idempotency-Key'));
      dispatch = validateAlertDispatch(req.body || {});
    } catch (error) {
      return res.status(400).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Alert dispatch is invalid.',
      });
    }
    let durableConfig: Awaited<ReturnType<typeof loadDurableAlertConfig>>;
    try {
      durableConfig = await loadDurableAlertConfig(ownerUid);
    } catch (error) {
      return res.status(503).json({
        ok: false,
        error: error instanceof Error ? error.message : 'Alert configuration is unavailable.',
      });
    }
    const deliveryChannels = configuredAlertChannels(durableConfig.channels, dispatch);
    if (deliveryChannels.length === 0) {
      return res.status(409).json({ ok: false, error: 'No delivery channel is configured for this alert.' });
    }
    if (deliveryChannels.every((channel) => channel === 'twilioSms' || channel === 'twilioVoice')
      && !(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER)) {
      return res.status(503).json({ ok: false, error: 'Twilio provider credentials are not configured.' });
    }
    const delivery = createAlertDeliveryMessage({
      ownerUid,
      idempotencyKey,
      request: dispatch,
      channels: deliveryChannels,
      configurationVersion: durableConfig.configurationVersion,
      timestamp: new Date().toISOString(),
    });
    let queued: AlertDeliveryMessage;
    try {
      queued = await (await alertOutboxRepository()).enqueue(delivery);
    } catch (error) {
      if (error instanceof AlertIdempotencyConflictError) {
        return res.status(409).json({ ok: false, error: 'Idempotency key was already used for another alert.' });
      }
      throw error;
    }
    if (queued.status === 'PENDING') {
      void processAlertDelivery(ownerUid, queued.id).catch((error) => {
        structuredLog('WARN', 'alert_delivery_immediate_attempt_failed', {
          ownerHash: runtimeOwnerHash(ownerUid),
          deliveryId: queued.id,
          errorMessage: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error',
        });
      });
    }
    const queuedForWork = queued.status === 'PENDING' || queued.status === 'PROCESSING';
    res.status(queuedForWork ? 202 : 200).json({
      ok: true,
      queued: queuedForWork,
      delivery: {
        id: queued.id,
        status: queued.status,
        attempts: queued.attempts,
        channels: queued.channels,
        deliveredChannels: queued.deliveredChannels,
        rejectedChannels: queued.rejectedChannels ?? [],
        createdAt: queued.createdAt,
      },
    });
  }));

  app.get('/api/v2/alerts/deliveries/:id', asyncRoute(async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^alert:[a-f0-9]{64}$/.test(id)) {
      return res.status(400).json({ ok: false, error: 'Invalid alert delivery ID.' });
    }
    const delivery = await (await alertOutboxRepository()).find(res.locals.auth.uid as string, id);
    if (!delivery) return res.status(404).json({ ok: false, error: 'Alert delivery not found.' });
    res.json({
      ok: true,
      delivery: {
        id: delivery.id,
        status: delivery.status,
        attempts: delivery.attempts,
        channels: delivery.channels,
        deliveredChannels: delivery.deliveredChannels,
        rejectedChannels: delivery.rejectedChannels ?? [],
        lastError: delivery.lastError,
        createdAt: delivery.createdAt,
        updatedAt: delivery.updatedAt,
      },
    });
  }));

  // 5-Step Multi-Broker Adapter Conformance Suite (supports ALL 8 adapters)
  app.post('/api/brokers/conformance', async (req, res) => {
    const requestedMode = (req.body?.mode || brokerSession.mode) as ExtendedBrokerKind;
    const steps: Array<{ step: string; passed: boolean; detail: string; us: number }> = [];

    if (requestedMode === 'Rithmic') {
      const probe = new RithmicBrokerAdapter();
      await probe.connect(
        {
          environment: 'RithmicPaper',
          systemName: 'Rithmic Paper Trading',
          fcmId: 'Rithmic',
          ibId: 'ProGuard',
          accountSpec: brokerSession.accountSpec,
          accountId: String(brokerSession.accountId),
        },
        'conformance-probe'
      );

      const t1 = process.hrtime.bigint();
      steps.push({
        step: '1. Starts flat (Rithmic)',
        passed: probe.position('NQ') === 0,
        detail: `Initial NQ position = ${probe.position('NQ')}`,
        us: Math.round((Number(process.hrtime.bigint() - t1) / 1000) * 10) / 10,
      });
      const r2 = await probe.placeOrder({ orderId: 'rith-conf-1', symbol: 'NQ', side: 'buy', qty: 2 });
      steps.push({
        step: '2. Buy 2 contracts (24B binary frame)',
        passed: r2.accepted && r2.position === 2,
        detail: `Frame ${r2.binaryFrameHex.slice(0, 16)}... · Pos = ${r2.position}`,
        us: r2.latencyUs,
      });
      const r3 = await probe.placeOrder({ orderId: 'rith-conf-1', symbol: 'NQ', side: 'buy', qty: 2 });
      steps.push({
        step: '3. Idempotent retry ignored',
        passed: !r3.accepted && r3.deduplicated && r3.position === 2,
        detail: `Deduplicated=${r3.deduplicated}; pos stayed ${r3.position}`,
        us: r3.latencyUs,
      });
      const r4 = await probe.placeOrder({ orderId: 'rith-conf-2', symbol: 'NQ', side: 'sell', qty: 1 });
      steps.push({
        step: '4. Sell 1 partial exit',
        passed: r4.accepted && r4.position === 1,
        detail: `Position after sell = ${r4.position}`,
        us: r4.latencyUs,
      });
      const r5 = await probe.flattenAll();
      steps.push({
        step: '5. Concurrent Rithmic flatten to zero',
        passed: probe.position('NQ') === 0,
        detail: `Flattened ${r5.flattenedSymbols} symbol(s) · Frame ${r5.binaryFrameHex.slice(0, 16)}...`,
        us: r5.latencyUs,
      });
      steps.forEach((st) => recordLatencyUs(st.us));
      return res.json({ allPassed: steps.every((s) => s.passed), adapterMode: requestedMode, steps });
    }

    if (requestedMode !== 'Simulated') {
      const probe = createBrokerAdapter(requestedMode);
      const t1 = process.hrtime.bigint();
      steps.push({
        step: `1. Starts flat (${requestedMode})`,
        passed: probe.position('NQ') === 0,
        detail: `Initial NQ position = ${probe.position('NQ')}`,
        us: Math.round((Number(process.hrtime.bigint() - t1) / 1000) * 10) / 10,
      });
      const r2 = await probe.placeOrder({ orderId: `${requestedMode}-c1`, symbol: 'NQ', side: 'buy', qty: 2, accountSpec: 'CONF' });
      steps.push({
        step: '2. Buy 2 entry frame',
        passed: r2.ok && probe.position('NQ') === 2,
        detail: `${r2.protocolFramePreview} · ${r2.detail}`,
        us: r2.latencyUs,
      });
      const r3 = await probe.placeOrder({ orderId: `${requestedMode}-c1`, symbol: 'NQ', side: 'buy', qty: 2, accountSpec: 'CONF' });
      steps.push({
        step: '3. Idempotent retry blocked',
        passed: Boolean(r3.deduplicated) && probe.position('NQ') === 2,
        detail: `${r3.protocolFramePreview} · pos=${probe.position('NQ')}`,
        us: r3.latencyUs,
      });
      const r4 = await probe.placeOrder({ orderId: `${requestedMode}-c2`, symbol: 'NQ', side: 'sell', qty: 1, accountSpec: 'CONF' });
      steps.push({
        step: '4. Partial exit (-1)',
        passed: r4.ok && probe.position('NQ') === 1,
        detail: `${r4.protocolFramePreview} · ${r4.detail}`,
        us: r4.latencyUs,
      });
      const r5 = await probe.flattenAll('CONF', 101);
      steps.push({
        step: `5. ${requestedMode} Flatten-All`,
        passed: r5.ok && probe.position('NQ') === 0,
        detail: `${r5.protocolFramePreview} · ${r5.detail}`,
        us: r5.latencyUs,
      });
      steps.forEach((st) => recordLatencyUs(st.us));
      return res.json({ allPassed: steps.every((s) => s.passed), adapterMode: requestedMode, steps });
    }

    const adapter = new SimulatedAdapter();
    const runStep = (step: string, fn: () => { passed: boolean; detail: string }) => {
      const t0 = process.hrtime.bigint();
      const out = fn();
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      recordLatencyUs(us);
      steps.push({ step, ...out, us });
    };

    runStep('1. Starts flat', () => ({ passed: adapter.position('NQ') === 0, detail: `Initial NQ position = ${adapter.position('NQ')}` }));
    runStep('2. Buy 2 contracts', () => {
      adapter.place('NQ', 'buy', 2, 'conf-id-1');
      return { passed: adapter.position('NQ') === 2, detail: `Position after buy = ${adapter.position('NQ')}` };
    });
    runStep('3. Idempotent retry ignored', () => {
      const retryAccepted = adapter.place('NQ', 'buy', 2, 'conf-id-1');
      return { passed: retryAccepted === false && adapter.position('NQ') === 2, detail: `Retry=${retryAccepted}; pos=${adapter.position('NQ')}` };
    });
    runStep('4. Sell 1 partial exit', () => {
      adapter.place('NQ', 'sell', 1, 'conf-id-2');
      return { passed: adapter.position('NQ') === 1, detail: `Position after sell = ${adapter.position('NQ')}` };
    });
    runStep('5. Parallel flatten to zero', () => {
      adapter.flatten();
      return { passed: adapter.position('NQ') === 0, detail: `Position after flatten = ${adapter.position('NQ')}` };
    });

    res.json({ allPassed: steps.every((s) => s.passed), adapterMode: brokerSession.mode, steps });
  });

  // Security & Encryption Audit Diagnostics
  app.get('/api/security/audit', (_req, res) => {
    const probe = 'proguard-aes-gcm-probe-' + Date.now();
    const enc = encryptSecret(probe);
    const dec = decryptSecret(enc);
    res.json({
      aes256GcmVerified: dec === probe,
      cipherSampleIv: enc.iv,
      hmacWebhookEnabled: true,
      brokerMode: brokerSession.mode,
      brokerTransport: brokerSession.transport,
      boundAccountsCount: accountBindings.size,
      tokenEncryptedInVault: Boolean(brokerSession.encryptedToken),
      rithmic: rithmicAdapter.telemetry(),
      watchdog: {
        ...watchdogState,
        ageMs: Date.now() - watchdogState.lastHeartbeatMs,
        events: tenantRuntimes.current().watchdogEvents,
      },
      latency: getLatencyReport(),
    });
  });

  // Gemini AI Rule-Change Reviewer
  app.post('/api/ai/review-rules', async (req, res) => {
    const { firm, added, removed } = req.body || {};
    if (!firm || (!Array.isArray(added) && !Array.isArray(removed))) {
      return res.status(400).json({ error: 'Provide firm, added[], and removed[] diff lines.' });
    }
    try {
      const ai = getGeminiClient();
      const prompt =
        'A prop firm rules page changed. Help a human reviewer. For each change output a JSON array of objects with {field, old, new, quote, confidence}. ' +
        'Quote the exact line you rely on. If a line is unclear write UNCERTAIN. Never invent numbers.\n' +
        `FIRM: ${firm}\nREMOVED:\n${(removed || []).join('\n')}\nADDED:\n${(added || []).join('\n')}`;

      const response = await generateContentWithFallback(
        ai,
        {
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  field: { type: Type.STRING, description: 'Rule field name such as maxContracts, copierPolicy, dailyLossLimit, or UNCERTAIN' },
                  old: { type: Type.STRING, description: 'Previous rule value or UNCERTAIN' },
                  new: { type: Type.STRING, description: 'New rule value or UNCERTAIN' },
                  quote: { type: Type.STRING, description: 'Exact verbatim line from the diff' },
                  confidence: { type: Type.STRING, description: 'high | medium | UNCERTAIN' },
                },
                required: ['field', 'old', 'new', 'quote', 'confidence'],
              },
            },
          },
        },
        'review-rules'
      );
      const parsed = JSON.parse((response.text ?? '[]').trim());
      res.json({ ok: true, firm, extracted: parsed });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error('Gemini review-rules error:', info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  // Gemini AI Weekly Trading Performance Coach
  app.post('/api/ai/weekly-coach', async (req, res) => {
    const { analysis } = req.body || {};
    if (!analysis) {
      return res.status(400).json({ error: 'Journal analysis payload is required.' });
    }
    try {
      const ai = getGeminiClient();
      const prompt =
        'You are a quantitative prop-firm trading performance coach. Using ONLY the provided JSON metrics, ' +
        'deliver a crisp structured review: (1) 3 habits costing the most money, (2) 2 things working best, ' +
        'and (3) 1 concrete numerical rule for next week. Reference exact setups, hours, and dollar figures.\n' +
        `DATA: ${JSON.stringify(analysis)}`;

      const response = await generateContentWithFallback(
        ai,
        {
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                costlyHabits: { type: Type.ARRAY, items: { type: Type.STRING } },
                workingBest: { type: Type.ARRAY, items: { type: Type.STRING } },
                nextWeekRule: { type: Type.STRING },
              },
              required: ['costlyHabits', 'workingBest', 'nextWeekRule'],
            },
          },
        },
        'weekly-coach'
      );
      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({ ok: true, coaching: parsed });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error('Gemini weekly-coach error:', info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  // Gemini AI Interactive Trading Copilot (natural-language Q&A over live portfolio & ledger)
  app.post('/api/ai/copilot', async (req, res) => {
    const { question, context } = req.body || {};
    if (!question || typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ ok: false, error: 'A question is required for the AI Copilot.' });
    }
    try {
      const ai = getGeminiClient();
      const prompt = [
        'LIVE PORTFOLIO & LEDGER CONTEXT:',
        JSON.stringify(context || {}, null, 2),
        '',
        `TRADER QUESTION: ${question.trim()}`,
      ].join('\n');

      const response = await generateContentWithFallback(
        ai,
        {
          contents: prompt,
          config: {
            systemInstruction:
              'You are ProGuard AI Copilot, an institutional prop-firm risk manager and quantitative trading coach. Answer ONLY using exact figures, symbols, accounts, setups, and rules from the provided LIVE PORTFOLIO & LEDGER CONTEXT. Be direct, actionable, and concise.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answer: {
                  type: Type.STRING,
                  description: 'Direct, concrete answer citing exact numbers from the trader accounts and ledger.',
                },
                citedMetrics: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '2 to 4 exact data points referenced (e.g., "Apex PA #1: 38% DD used").',
                },
                recommendedAction: {
                  type: Type.STRING,
                  description: 'Single concrete action the trader should execute next.',
                },
                riskStatus: {
                  type: Type.STRING,
                  description: 'One of: safe, caution, critical',
                },
              },
              required: ['answer', 'citedMetrics', 'recommendedAction', 'riskStatus'],
            },
          },
        },
        'copilot'
      );
      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({ ok: true, reply: parsed });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error('Gemini copilot error:', info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  // Gemini Audio Transcription for AI Copilot Voice Input
  app.post('/api/ai/transcribe', async (req, res) => {
    const { audioBase64, mimeType } = req.body || {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({ ok: false, error: 'audioBase64 is required for voice transcription.' });
    }
    try {
      const ai = getGeminiClient();
      const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',').pop() || '' : audioBase64;
      const safeMime =
        typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0]
          : 'audio/webm';

      const audioPart = {
        inlineData: {
          mimeType: safeMime,
          data: cleanBase64,
        },
      };

      let response;
      try {
        response = await callGeminiWithRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-3.5-transcribe',
              contents: {
                parts: [
                  audioPart,
                  {
                    text: 'Transcribe the spoken trading question or command accurately into plain English text. Return only the transcribed text.',
                  },
                ],
              },
            }),
          { maxAttempts: 2, baseDelayMs: 600, label: 'transcribe:gemini-3.5-transcribe' }
        );
      } catch {
        response = await generateContentWithFallback(
          ai,
          {
            contents: {
              parts: [
                audioPart,
                {
                  text: 'Transcribe the spoken trading question or command accurately into plain English text. Return only the transcribed text.',
                },
              ],
            },
          },
          'transcribe:fallback'
        );
      }

      const transcript = (response.text ?? '').trim();
      if (!transcript) {
        return res.status(422).json({ ok: false, error: 'Could not detect clear speech in the audio recording.' });
      }
      res.json({ ok: true, transcript });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error('Gemini transcribe error:', info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  // Gemini Text-to-Speech for AI Copilot Spoken Replies
  app.post('/api/ai/speak', async (req, res) => {
    const { text, voiceName } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ ok: false, error: 'text is required for voice synthesis.' });
    }
    try {
      const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
      const selectedVoice = typeof voiceName === 'string' && allowedVoices.has(voiceName) ? voiceName : 'Kore';
      const spokenInput = text.trim().slice(0, 1400);

      let response;
      try {
        const aiAlpha = getGeminiClient('v1alpha');
        response = await callGeminiWithRetry(
          () =>
            aiAlpha.models.generateContent({
              model: 'gemini-3.8-flash-lite-tts',
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: spokenInput,
                      speechMetadata: {
                        style: 'Clear, calm, institutional trading desk risk analyst',
                      },
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: selectedVoice },
                  },
                },
              },
            }),
          { maxAttempts: 2, baseDelayMs: 600, label: 'speak:v1alpha' }
        );
      } catch {
        const aiBeta = getGeminiClient('v1beta');
        response = await callGeminiWithRetry(
          () =>
            aiBeta.models.generateContent({
              model: 'gemini-3.8-flash-lite-tts',
              contents: [{ role: 'user', parts: [{ text: spokenInput }] }],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: selectedVoice },
                  },
                },
              },
            }),
          { maxAttempts: 2, baseDelayMs: 600, label: 'speak:v1beta' }
        );
      }

      const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!audioBase64) {
        return res.status(502).json({ ok: false, error: 'Voice synthesis returned empty audio.' });
      }
      res.json({ ok: true, audioBase64, mimeType: 'audio/wav' });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error('Gemini speak error:', info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  // ---------------------------------------------------------------------------
  // 4b. 20-Agent AI Organization & 24/7 Autonomous Autopilot Engine
  // ---------------------------------------------------------------------------
  function buildRuntimeAgentContext(overrideWorkspace?: Record<string, unknown>): RuntimeContextSnapshot {
    if (overrideWorkspace && Object.keys(overrideWorkspace).length > 0) {
      durableState.agentTeam.lastWorkspaceSnapshot = overrideWorkspace;
      saveDurableState(durableState);
    }
    const openTickets = durableState.supportTickets.filter((t) => t.status !== 'Resolved');
    return {
      watchdogArmed: watchdogState.armed,
      watchdogGraceSec: watchdogState.graceSec,
      watchdogAgeMs: Date.now() - watchdogState.lastHeartbeatMs,
      watchdogEventsCount: watchdogEvents.length,
      activeBrokerMode: brokerSession.mode,
      activeBrokerTransport: brokerSession.transport,
      boundAccountsCount: accountBindings.size,
      openTicketsCount: openTickets.length,
      openTicketsSample: openTickets.slice(0, 5).map((t) => ({
        id: t.id,
        subject: t.subject,
        category: t.category,
        priority: t.priority,
        status: t.status,
      })),
      communityPostsCount: durableState.communityPosts.length,
      mentorCohortCount: durableState.mentorCohort.length,
      workspaceSnapshot: durableState.agentTeam.lastWorkspaceSnapshot || {},
    };
  }

  function recordAgentSuccess(deliverable: ReturnType<typeof Object> & { agentId: string; summary: string; createdAt: string }) {
    const prev = durableState.agentTeam.agentStates[deliverable.agentId];
    durableState.agentTeam.agentStates[deliverable.agentId] = {
      agentId: deliverable.agentId,
      status: 'completed',
      tasksCompleted: (prev?.tasksCompleted || 0) + 1,
      lastRunAt: deliverable.createdAt,
      lastHeadline: deliverable.summary.slice(0, 140),
    };
  }

  function recordAgentError(agentId: string, errMsg: string) {
    const prev = durableState.agentTeam.agentStates[agentId];
    durableState.agentTeam.agentStates[agentId] = {
      agentId,
      status: 'error',
      tasksCompleted: prev?.tasksCompleted || 0,
      lastRunAt: prev?.lastRunAt || null,
      lastHeadline: prev?.lastHeadline || 'Last run encountered an error',
      lastError: errMsg,
    };
  }

  const AUTOPILOT_ROTATION = ['ceo', 'cfo', 'principal-architect', 'app-designer', 'devops-watchdog-sre', 'cmo-growth'];
  let autopilotCursor = 0;

  async function runOvernightAutopilotTick(forceAi = false): Promise<{
    audit: ReturnType<typeof buildDeterministicHealthScan>;
    aiDeliverable?: unknown;
    aiError?: string;
  }> {
    const ctx = buildRuntimeAgentContext();
    const audit = buildDeterministicHealthScan(ctx);
    durableState.agentTeam.lastAutopilotRunAt = new Date().toISOString();
    durableState.agentTeam.lastSystemAuditSummary = audit.headline;

    let aiDeliverable: unknown;
    let aiError: string | undefined;

    if ((durableState.agentTeam.autopilotUseAi || forceAi) && process.env.GEMINI_API_KEY) {
      const targetId = AUTOPILOT_ROTATION[autopilotCursor % AUTOPILOT_ROTATION.length];
      autopilotCursor += 1;
      const agentDef = getAgentDefinition(targetId) || AI_TEAM_ROSTER[0];
      try {
        const ai = getGeminiClient();
        const deliv = await executeSingleAgentWithGemini({
          ai,
          agent: agentDef,
          prompt: `Overnight Scheduled Audit: ${agentDef.overnightMandate}`,
          trigger: 'autopilot',
          runtimeContext: ctx,
        });
        durableState.agentTeam.reports = [deliv, ...durableState.agentTeam.reports].slice(0, 60);
        recordAgentSuccess(deliv);
        aiDeliverable = deliv;
      } catch (err) {
        const info = extractGeminiErrorInfo(err);
        aiError = info.message;
        recordAgentError(agentDef.id, aiError);
      }
    }

    saveDurableState(durableState);
    return { audit, aiDeliverable, aiError };
  }

  const autopilotLoop = setInterval(() => {
    if (!durableState.agentTeam.autopilotEnabled) return;
    const lastMs = durableState.agentTeam.lastAutopilotRunAt
      ? Date.parse(durableState.agentTeam.lastAutopilotRunAt)
      : 0;
    const intervalMs = (durableState.agentTeam.autopilotIntervalMin || 15) * 60_000;
    if (Date.now() - lastMs >= intervalMs) {
      tenantRuntimes.run(LEGACY_RUNTIME_OWNER, () => {
        void runOvernightAutopilotTick(false);
      });
    }
  }, 30_000);
  autopilotLoop.unref();

  app.get('/api/agents/state', (_req, res) => {
    const ctx = buildRuntimeAgentContext();
    const healthScan = buildDeterministicHealthScan(ctx);
    const lastMs = durableState.agentTeam.lastAutopilotRunAt
      ? Date.parse(durableState.agentTeam.lastAutopilotRunAt)
      : null;
    const intervalMs = (durableState.agentTeam.autopilotIntervalMin || 15) * 60_000;
    const nextRunIso = lastMs ? new Date(lastMs + intervalMs).toISOString() : new Date(Date.now() + intervalMs).toISOString();

    res.json({
      ok: true,
      roster: AI_TEAM_ROSTER,
      autopilotEnabled: durableState.agentTeam.autopilotEnabled,
      autopilotIntervalMin: durableState.agentTeam.autopilotIntervalMin,
      autopilotUseAi: durableState.agentTeam.autopilotUseAi,
      lastAutopilotRunAt: durableState.agentTeam.lastAutopilotRunAt,
      nextScheduledRunAt: nextRunIso,
      lastSystemAuditSummary: durableState.agentTeam.lastSystemAuditSummary,
      healthScan,
      agentStates: durableState.agentTeam.agentStates,
      reports: durableState.agentTeam.reports,
      meetings: durableState.agentTeam.meetings,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/agents/autopilot', (req, res) => {
    const { autopilotEnabled, autopilotIntervalMin, autopilotUseAi, workspaceSnapshot } = req.body || {};
    if (typeof autopilotEnabled === 'boolean') {
      durableState.agentTeam.autopilotEnabled = autopilotEnabled;
    }
    if (
      autopilotIntervalMin === 5 ||
      autopilotIntervalMin === 15 ||
      autopilotIntervalMin === 30 ||
      autopilotIntervalMin === 60
    ) {
      durableState.agentTeam.autopilotIntervalMin = autopilotIntervalMin;
    }
    if (typeof autopilotUseAi === 'boolean') {
      durableState.agentTeam.autopilotUseAi = autopilotUseAi;
    }
    const ctx = buildRuntimeAgentContext(workspaceSnapshot);
    const healthScan = buildDeterministicHealthScan(ctx);
    durableState.agentTeam.lastSystemAuditSummary = healthScan.headline;
    saveDurableState(durableState);
    res.json({
      ok: true,
      autopilotEnabled: durableState.agentTeam.autopilotEnabled,
      autopilotIntervalMin: durableState.agentTeam.autopilotIntervalMin,
      autopilotUseAi: durableState.agentTeam.autopilotUseAi,
      healthScan,
    });
  });

  app.post('/api/agents/run-single', async (req, res) => {
    const { agentId, prompt, workspaceSnapshot } = req.body || {};
    const agent = getAgentDefinition(String(agentId || ''));
    if (!agent) {
      return res.status(404).json({ ok: false, error: `Unknown AI agent ID: ${agentId}` });
    }
    const ctx = buildRuntimeAgentContext(workspaceSnapshot);
    try {
      const ai = getGeminiClient();
      const deliverable = await executeSingleAgentWithGemini({
        ai,
        agent,
        prompt: String(prompt || agent.defaultTaskPrompt),
        trigger: 'manual',
        runtimeContext: ctx,
      });
      durableState.agentTeam.reports = [deliverable, ...durableState.agentTeam.reports].slice(0, 60);
      recordAgentSuccess(deliverable);
      saveDurableState(durableState);
      res.json({ ok: true, deliverable, agentState: durableState.agentTeam.agentStates[agent.id] });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      recordAgentError(agent.id, info.message);
      saveDurableState(durableState);
      console.error(`Agent ${agent.id} error:`, info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  app.post('/api/agents/run-team', async (req, res) => {
    const { scope = 'c_suite_sync', department, directive, workspaceSnapshot } = req.body || {};
    const ctx = buildRuntimeAgentContext(workspaceSnapshot);

    let selectedAgents = AI_TEAM_ROSTER.filter((a) => ['ceo', 'cfo', 'principal-architect', 'app-designer', 'cmo-growth'].includes(a.id));
    if (scope === 'department' && department) {
      selectedAgents = AI_TEAM_ROSTER.filter((a) => a.department === department);
    } else if (scope === 'overnight_sweep') {
      selectedAgents = AI_TEAM_ROSTER.filter((a) =>
        ['ceo', 'cfo', 'coo', 'principal-architect', 'security-crypto-dev', 'app-designer', 'cmo-growth', 'support-concierge'].includes(a.id)
      );
    } else if (scope === 'all_20') {
      selectedAgents = AI_TEAM_ROSTER;
    }

    try {
      const ai = getGeminiClient();
      const taskText = String(directive || '').trim();
      // Cap concurrency to 2 in-flight calls with a brief stagger to avoid upstream 503/429 spikes
      const deliverables: Awaited<ReturnType<typeof executeSingleAgentWithGemini>>[] = [];
      const failedAgents: Array<{ agentId: string; agentName: string; error: string; status: number }> = [];

      for (let i = 0; i < selectedAgents.length; i += 2) {
        if (i > 0) {
          await new Promise((r) => setTimeout(r, 150));
        }
        const chunk = selectedAgents.slice(i, i + 2);
        const settled = await Promise.allSettled(
          chunk.map((agent) =>
            executeSingleAgentWithGemini({
              ai,
              agent,
              prompt: taskText || agent.defaultTaskPrompt,
              trigger: scope === 'overnight_sweep' ? 'autopilot' : 'directive',
              runtimeContext: ctx,
            })
          )
        );
        settled.forEach((result, idx) => {
          const agent = chunk[idx];
          if (result.status === 'fulfilled') {
            deliverables.push(result.value);
          } else {
            const info = extractGeminiErrorInfo(result.reason);
            recordAgentError(agent.id, info.message);
            failedAgents.push({
              agentId: agent.id,
              agentName: agent.name,
              error: info.message,
              status: info.status,
            });
          }
        });
      }

      if (deliverables.length === 0 && failedAgents.length > 0) {
        saveDurableState(durableState);
        const primaryStatus = failedAgents.some((f) => f.status === 503) ? 503 : failedAgents[0].status;
        return res.status(primaryStatus).json({
          ok: false,
          error: failedAgents[0].error,
          failedAgents,
        });
      }

      durableState.agentTeam.reports = [...deliverables.reverse(), ...durableState.agentTeam.reports].slice(0, 60);
      durableState.agentTeam.lastAutopilotRunAt = new Date().toISOString();
      const healthScan = buildDeterministicHealthScan(ctx);
      durableState.agentTeam.lastSystemAuditSummary = healthScan.headline;
      for (const d of deliverables) {
        recordAgentSuccess(d);
      }
      saveDurableState(durableState);

      res.json({
        ok: true,
        count: deliverables.length,
        deliverables,
        failedAgents,
        healthScan,
      });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error('Team execution error:', info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  app.post('/api/agents/clear-reports', (_req, res) => {
    durableState.agentTeam.reports = [];
    saveDurableState(durableState);
    res.json({ ok: true });
  });

  app.post('/api/agents/meetings', (req, res) => {
    const {
      title,
      scheduledForIso,
      durationMin = 30,
      organizerEmail = 'ndoimyaan@gmail.com',
      attendeeIds = ['ceo', 'cfo'],
      agendaItems = [],
    } = req.body || {};

    const cleanTitle = String(title || 'Founder · CEO & CFO Executive Strategy Sync').trim().slice(0, 140);
    const cleanAttendees = Array.isArray(attendeeIds) && attendeeIds.length > 0
      ? attendeeIds.map((id) => String(id)).filter((id) => Boolean(getAgentDefinition(id)))
      : ['ceo', 'cfo'];
    const cleanAgenda = Array.isArray(agendaItems)
      ? agendaItems.map((a) => String(a).trim()).filter(Boolean).slice(0, 10)
      : [];

    const nowIso = new Date().toISOString();
    const meeting: PersistedExecutiveMeeting = {
      id: `mtg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      scheduledForIso: String(scheduledForIso || new Date(Date.now() + 30 * 60_000).toISOString()),
      durationMin: Number(durationMin) >= 15 && Number(durationMin) <= 180 ? Number(durationMin) : 30,
      organizerEmail: String(organizerEmail || 'ndoimyaan@gmail.com').trim(),
      attendeeIds: cleanAttendees.length > 0 ? cleanAttendees : ['ceo', 'cfo'],
      agendaItems:
        cleanAgenda.length > 0
          ? cleanAgenda
          : [
              'Review company growth priorities, trader retention, and product roadmap',
              'Audit payout ROI, operating expenses, and SaaS subscription margins',
            ],
      status: 'scheduled',
      resolutions: [],
      transcript: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    durableState.agentTeam.meetings = [meeting, ...durableState.agentTeam.meetings].slice(0, 30);
    saveDurableState(durableState);
    res.json({ ok: true, meeting, meetings: durableState.agentTeam.meetings });
  });

  app.patch('/api/agents/meetings/:id', (req, res) => {
    const meeting = durableState.agentTeam.meetings.find((m) => m.id === req.params.id);
    if (!meeting) {
      return res.status(404).json({ ok: false, error: 'Executive meeting not found.' });
    }
    const { status, scheduledForIso, title } = req.body || {};
    if (status === 'scheduled' || status === 'in_session' || status === 'completed') {
      meeting.status = status;
    }
    if (typeof scheduledForIso === 'string' && scheduledForIso.trim()) {
      meeting.scheduledForIso = scheduledForIso.trim();
    }
    if (typeof title === 'string' && title.trim()) {
      meeting.title = title.trim().slice(0, 140);
    }
    meeting.updatedAt = new Date().toISOString();
    saveDurableState(durableState);
    res.json({ ok: true, meeting });
  });

  app.post('/api/agents/meetings/:id/converse', async (req, res) => {
    const meeting = durableState.agentTeam.meetings.find((m) => m.id === req.params.id);
    if (!meeting) {
      return res.status(404).json({ ok: false, error: 'Executive meeting not found.' });
    }
    const { message, workspaceSnapshot } = req.body || {};
    const founderMessage =
      String(message || '').trim() ||
      'Let us convene the meeting. Aurelia (CEO) and Henrik (CFO), give me your joint executive status, financial ROI review, and top 2 decisions we should lock in right now.';

    const ctx = buildRuntimeAgentContext(workspaceSnapshot);
    try {
      const ai = getGeminiClient();
      const result = await executeExecutiveMeetingTurnWithGemini({
        ai,
        meeting,
        founderMessage,
        runtimeContext: ctx,
      });

      meeting.transcript = [...meeting.transcript, ...result.turns];
      for (const r of result.jointResolutions) {
        if (r && !meeting.resolutions.includes(r)) {
          meeting.resolutions.push(r);
        }
      }
      meeting.status = 'in_session';
      meeting.updatedAt = new Date().toISOString();
      saveDurableState(durableState);

      res.json({
        ok: true,
        meeting,
        newTurns: result.turns,
        followUpQuestion: result.followUpQuestion,
        latencyMs: result.latencyMs,
      });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      console.error(`Executive meeting ${meeting.id} error:`, info.status, info.message);
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  // ---------------------------------------------------------------------------
  // 4c. 24/7 Unlimited News Agents (Live Institutional Wires + Gemini Grounding)
  // ---------------------------------------------------------------------------
  let newsScanInFlight = false;
  let newsAiCooldownUntilMs = 0;

  function broadcastNewsFlash(items: NewsIntelligenceItem[]) {
    if (items.length === 0) return;
    const lead = items[0];
    for (const res of sseClients) {
      res.write(
        `data: ${JSON.stringify({
          type: 'news_flash',
          headline: lead.headline,
          deskLabel: lead.deskLabel,
          impact: lead.impact,
          bias: lead.bias,
          symbols: lead.symbols,
          count: items.length,
          ts: Date.now(),
        })}\n\n`
      );
    }
  }

  async function runNewsDeskSweep(
    targetIds: NewsAgentId[],
    includeAi = true
  ): Promise<{
    newItems: NewsIntelligenceItem[];
    wireCount: number;
    aiCount: number;
    aiWarning?: string;
  }> {
    for (const id of targetIds) {
      const prev = durableState.newsAgents.agentStates[id] || {
        agentId: id,
        enabled: durableState.newsAgents.activeAgentIds.includes(id),
        status: 'idle' as const,
        scansCompleted: 0,
        headlinesLogged: 0,
        lastRunAt: null,
      };
      durableState.newsAgents.agentStates[id] = { ...prev, status: 'scanning' };
    }

    // Step 1: Always ingest live zero-quota institutional wires (CNBC, Dow Jones/MW, Fed, CoinDesk, ForexFactory)
    const liveWireItems = await fetchLiveInstitutionalWires(targetIds);
    let aiItems: NewsIntelligenceItem[] = [];
    let aiWarning: string | undefined;

    // Step 2: Single batched Gemini Search Grounding enrichment (avoids multi-agent RPM spikes)
    if (includeAi && process.env.GEMINI_API_KEY) {
      if (Date.now() < newsAiCooldownUntilMs) {
        const waitSec = Math.ceil((newsAiCooldownUntilMs - Date.now()) / 1000);
        aiWarning = `Live institutional news wires updated. Gemini AI synthesis cooling down for ${waitSec}s after rate limit.`;
      } else {
        try {
          const ai = getGeminiClient();
          aiItems = await enrichOrScanDesksWithGemini({
            ai,
            targetAgentIds: targetIds,
            liveHeadlinesSample: liveWireItems,
          });
        } catch (err) {
          const info = extractGeminiErrorInfo(err);
          if (info.status === 429 || info.status === 503) {
            newsAiCooldownUntilMs = Date.now() + 180_000;
          }
          aiWarning = info.message;
        }
      }
    }

    const combined = [...aiItems, ...liveWireItems];
    const existingKeys = new Set(
      durableState.newsAgents.items.map((x) => x.headline.toLowerCase().trim())
    );
    const deduped: NewsIntelligenceItem[] = [];
    for (const item of combined) {
      const key = item.headline.toLowerCase().trim();
      if (!key || existingKeys.has(key)) continue;
      existingKeys.add(key);
      deduped.push(item);
    }

    const itemsToStore = deduped.length > 0 ? deduped : combined.slice(0, 3);
    const nowIso = new Date().toISOString();

    if (itemsToStore.length > 0) {
      durableState.newsAgents.items = [...itemsToStore, ...durableState.newsAgents.items].slice(0, 140);
      durableState.newsAgents.lastSweepAt = nowIso;
      durableState.newsAgents.totalScansCompleted += 1;
      durableState.newsAgents.totalHeadlinesProcessed += itemsToStore.length;
    }

    for (const id of targetIds) {
      const prev = durableState.newsAgents.agentStates[id] || {
        agentId: id,
        enabled: durableState.newsAgents.activeAgentIds.includes(id),
        status: 'idle' as const,
        scansCompleted: 0,
        headlinesLogged: 0,
        lastRunAt: null,
      };
      const deskNewCount = itemsToStore.filter((i) => i.agentId === id).length;
      durableState.newsAgents.agentStates[id] = {
        agentId: id,
        enabled: durableState.newsAgents.activeAgentIds.includes(id),
        status: aiWarning && itemsToStore.length === 0 ? 'error' : 'ready',
        scansCompleted: (prev.scansCompleted || 0) + 1,
        headlinesLogged: (prev.headlinesLogged || 0) + deskNewCount,
        lastRunAt: nowIso,
        lastError: aiWarning && deskNewCount === 0 ? aiWarning : undefined,
      };
    }

    saveDurableState(durableState);
    if (itemsToStore.length > 0) {
      broadcastNewsFlash(itemsToStore);
    }

    return {
      newItems: itemsToStore,
      wireCount: liveWireItems.length,
      aiCount: aiItems.length,
      aiWarning,
    };
  }

  // Initial live-wire hydration shortly after server start (zero AI quota consumed)
  setTimeout(() => {
    if (durableState.newsAgents.items.length === 0) {
      void runNewsDeskSweep(durableState.newsAgents.activeAgentIds, false).catch(() => undefined);
    }
  }, 2500).unref();

  const news247Loop = setInterval(async () => {
    if (!durableState.newsAgents.enabled247 || newsScanInFlight) return;
    const enabledIds = durableState.newsAgents.activeAgentIds;
    if (!Array.isArray(enabledIds) || enabledIds.length === 0) return;

    const lastMs = durableState.newsAgents.lastSweepAt
      ? Date.parse(durableState.newsAgents.lastSweepAt)
      : 0;
    const intervalMs = (durableState.newsAgents.scanIntervalMin || 15) * 60_000;
    if (lastMs > 0 && Date.now() - lastMs < intervalMs) return;

    newsScanInFlight = true;
    try {
      await runNewsDeskSweep(enabledIds, true);
    } finally {
      newsScanInFlight = false;
    }
  }, 30_000);
  news247Loop.unref();

  app.get('/api/news-agents/state', (_req, res) => {
    const lastMs = durableState.newsAgents.lastSweepAt
      ? Date.parse(durableState.newsAgents.lastSweepAt)
      : null;
    const intervalMs = (durableState.newsAgents.scanIntervalMin || 15) * 60_000;
    const nextSweepAt = lastMs
      ? new Date(lastMs + intervalMs).toISOString()
      : new Date(Date.now() + intervalMs).toISOString();

    res.json({
      ok: true,
      roster: NEWS_AGENT_DESK,
      enabled247: durableState.newsAgents.enabled247,
      scanIntervalMin: durableState.newsAgents.scanIntervalMin,
      activeAgentIds: durableState.newsAgents.activeAgentIds,
      lastSweepAt: durableState.newsAgents.lastSweepAt,
      nextSweepAt,
      totalScansCompleted: durableState.newsAgents.totalScansCompleted,
      totalHeadlinesProcessed: durableState.newsAgents.totalHeadlinesProcessed,
      agentStates: durableState.newsAgents.agentStates,
      items: durableState.newsAgents.items,
      customQueries: durableState.newsAgents.customQueries,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/news-agents/config', (req, res) => {
    const { enabled247, scanIntervalMin, toggleAgentId } = (req.body || {}) as {
      enabled247?: boolean;
      scanIntervalMin?: 5 | 15 | 30 | 60;
      toggleAgentId?: NewsAgentId;
    };
    if (typeof enabled247 === 'boolean') {
      durableState.newsAgents.enabled247 = enabled247;
    }
    if (scanIntervalMin === 5 || scanIntervalMin === 15 || scanIntervalMin === 30 || scanIntervalMin === 60) {
      durableState.newsAgents.scanIntervalMin = scanIntervalMin;
    }
    if (toggleAgentId && getNewsAgentDef(toggleAgentId)) {
      const set = new Set<NewsAgentId>(durableState.newsAgents.activeAgentIds);
      if (set.has(toggleAgentId)) {
        if (set.size > 1) set.delete(toggleAgentId);
      } else {
        set.add(toggleAgentId);
      }
      durableState.newsAgents.activeAgentIds = Array.from(set);
      const prev = durableState.newsAgents.agentStates[toggleAgentId];
      if (prev) {
        prev.enabled = set.has(toggleAgentId);
      }
    }
    saveDurableState(durableState);
    res.json({
      ok: true,
      enabled247: durableState.newsAgents.enabled247,
      scanIntervalMin: durableState.newsAgents.scanIntervalMin,
      activeAgentIds: durableState.newsAgents.activeAgentIds,
    });
  });

  app.post('/api/news-agents/scan', async (req, res) => {
    const { agentId = 'all', includeAi = true } = (req.body || {}) as {
      agentId?: NewsAgentId | 'all';
      includeAi?: boolean;
    };
    const targetIds: NewsAgentId[] =
      agentId === 'all'
        ? durableState.newsAgents.activeAgentIds.length > 0
          ? durableState.newsAgents.activeAgentIds
          : NEWS_AGENT_DESK.map((d) => d.id)
        : [agentId];

    const invalid = targetIds.find((id) => !getNewsAgentDef(id));
    if (invalid) {
      return res.status(400).json({ ok: false, error: `Unknown news agent: ${invalid}` });
    }

    const sweep = await runNewsDeskSweep(targetIds, Boolean(includeAi));
    if (sweep.newItems.length === 0 && sweep.aiWarning) {
      return res.status(502).json({
        ok: false,
        error: sweep.aiWarning,
      });
    }

    res.json({
      ok: true,
      scannedAgentsCount: targetIds.length,
      newItems: sweep.newItems,
      wireCount: sweep.wireCount,
      aiCount: sweep.aiCount,
      aiWarning: sweep.aiWarning,
      items: durableState.newsAgents.items,
      totalScansCompleted: durableState.newsAgents.totalScansCompleted,
      totalHeadlinesProcessed: durableState.newsAgents.totalHeadlinesProcessed,
    });
  });

  app.post('/api/news-agents/ask', async (req, res) => {
    const { query, agentFocus = 'all' } = (req.body || {}) as {
      query?: string;
      agentFocus?: NewsAgentId | 'all';
    };
    if (!query || !query.trim()) {
      return res.status(400).json({ ok: false, error: 'Please enter a market news question or ticker.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(401).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured in server secrets.',
      });
    }
    try {
      const ai = getGeminiClient();
      const result = await askUnlimitedNewsAgentWithGemini({
        ai,
        query: query.trim(),
        agentFocus,
      });
      durableState.newsAgents.customQueries = [
        result,
        ...durableState.newsAgents.customQueries,
      ].slice(0, 40);
      saveDurableState(durableState);
      res.json({
        ok: true,
        result,
        customQueries: durableState.newsAgents.customQueries,
      });
    } catch (err) {
      const info = extractGeminiErrorInfo(err);
      if (info.status === 429 || info.status === 503) {
        newsAiCooldownUntilMs = Date.now() + 120_000;
      }
      res.status(info.status).json({ ok: false, error: info.message, retryable: info.retryable });
    }
  });

  app.post('/api/news-agents/pin-blackout', asyncRoute(async (req, res) => {
    const { itemId } = (req.body || {}) as { itemId?: string };
    const found = durableState.newsAgents.items.find((i) => i.id === itemId);
    if (!found) {
      return res.status(404).json({ ok: false, error: 'News item not found.' });
    }
    found.pinnedAsBlackout = true;
    await appendServerAuditEntry({
      category: 'rule_change',
      outcome: 'enforced',
      action: 'Pinned Breaking News Blackout Window',
      reason: `News Agent [${found.deskLabel}] pinned "${found.headline}" to Trade Copier News Blackout Guard.`,
      symbol: found.symbols[0],
      source: 'cloud_enforcer',
    });
    saveDurableState(durableState);
    res.json({ ok: true, item: found });
  }));

  app.post('/api/news-agents/clear', (_req, res) => {
    durableState.newsAgents.items = [];
    durableState.newsAgents.customQueries = [];
    saveDurableState(durableState);
    res.json({ ok: true });
  });

  // Daily Pre-Session Check-In & Immutable Daily Shield Rules Lock
  app.get('/api/daily-ritual', (req, res) => {
    const dateKey = String(req.query.dateKey || '').slice(0, 16);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      return res.status(400).json({ ok: false, error: 'Valid YYYY-MM-DD dateKey is required.' });
    }
    res.json({
      ok: true,
      ritual: durableState.dailyRituals[dateKey] ?? null,
    });
  });

  app.post('/api/daily-ritual/lock', asyncRoute(async (req, res) => {
    const body = (req.body || {}) as Partial<DailySessionRitualRecord>;
    const dateKey = String(body.dateKey || '').slice(0, 16);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      return res.status(400).json({ ok: false, error: 'Valid YYYY-MM-DD dateKey is required.' });
    }
    const existing = durableState.dailyRituals[dateKey];
    if (existing) {
      return res.status(409).json({
        ok: false,
        error: `Rules and session check-in for ${dateKey} are already locked and cannot be modified until tomorrow.`,
        ritual: existing,
      });
    }

    const status: DailySessionRitualRecord['status'] =
      body.status === 'day_off' ? 'day_off' : 'active_locked';

    const record: DailySessionRitualRecord = {
      dateKey,
      status,
      lockedAtIso: new Date().toISOString(),
      timeZone: String(body.timeZone || 'America/New_York').slice(0, 64),
      preSessionChecklist: Array.isArray(body.preSessionChecklist)
        ? body.preSessionChecklist.map(String).slice(0, 10)
        : [],
      dailyProfitGoalUsd: Math.max(0, Number(body.dailyProfitGoalUsd) || 1000),
      dailyMaxLossUsd: Math.max(50, Number(body.dailyMaxLossUsd) || 1000),
      enabledRuleIds: Array.isArray(body.enabledRuleIds) ? body.enabledRuleIds : [],
      disciplineRules: body.disciplineRules || {
        maxConsecutiveLosses: 3,
        cooldownMin: 15,
        maxTradesPerDay: 8,
        dailyProfitLock: 1500,
        givebackPct: 0.5,
        givebackMinPeak: 400,
        revengeWindowMin: 3,
      },
      eodFlattenEnabled: Boolean(body.eodFlattenEnabled),
      eodCutoffEt: String(body.eodCutoffEt || '16:55').slice(0, 10),
      newsBlackoutShield: Boolean(body.newsBlackoutShield),
    };

    durableState.dailyRituals[dateKey] = record;
    await appendServerAuditEntry({
      category: 'session',
      outcome: 'enforced',
      action:
        status === 'day_off'
          ? `Day Off Declared (${dateKey})`
          : `Locked Daily Goal ($${record.dailyProfitGoalUsd.toLocaleString()}) & ${record.enabledRuleIds.length} Shield Rules`,
      reason:
        status === 'day_off'
          ? 'Trader chose to stand down during pre-session check-in; new entries locked for the day.'
          : `Immutable daily session contract locked for ${dateKey} (Max Loss $${record.dailyMaxLossUsd.toLocaleString()}, ${record.enabledRuleIds.length} shield rules active).`,
      source: 'client_gate',
    });
    saveDurableState(durableState);
    res.json({ ok: true, ritual: record });
  }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API route not found.' });
  });

  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(error);
    const errorType = typeof error === 'object' && error && 'type' in error
      ? String((error as { type?: unknown }).type)
      : '';
    const status = errorType === 'entity.too.large' ? 413 : error instanceof SyntaxError ? 400 : 500;
    if (status === 500) structuredLog('ERROR', 'unhandled_api_error', {
      requestId: res.locals.requestId,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorMessage: error instanceof Error ? error.message.slice(0, 500) : 'Unknown server error',
    });
    res.status(status).json({
      ok: false,
      error: status === 413
        ? 'Request body is too large.'
        : status === 400
          ? 'Request body is not valid JSON.'
          : 'The server could not complete this request.',
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Vite Middleware (Dev) or Static Serve (Production)
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    if (process.env.ENABLE_HMR !== 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(
          [
            'import "/node_modules/vite/dist/client/env.mjs";',
            'const sheetsMap = new Map();',
            'let lastInsertedStyle;',
            'export function updateStyle(id, content) {',
            '  let style = sheetsMap.get(id);',
            '  if (!style) {',
            '    style = document.createElement("style");',
            '    style.setAttribute("type", "text/css");',
            '    style.setAttribute("data-vite-dev-id", id);',
            '    style.textContent = content;',
            '    if (!lastInsertedStyle) {',
            '      document.head.appendChild(style);',
            '      setTimeout(() => { lastInsertedStyle = undefined; }, 0);',
            '    } else {',
            '      lastInsertedStyle.insertAdjacentElement("afterend", style);',
            '    }',
            '    lastInsertedStyle = style;',
            '  } else if (style.textContent !== content) {',
            '    style.textContent = content;',
            '  }',
            '  sheetsMap.set(id, style);',
            '}',
            'export function removeStyle(id) {',
            '  const style = sheetsMap.get(id);',
            '  if (style) {',
            '    document.head.removeChild(style);',
            '    sheetsMap.delete(id);',
            '  }',
            '}',
            'export function createHotContext() {',
            '  return {',
            '    data: {},',
            '    accept() {},',
            '    dispose() {},',
            '    prune() {},',
            '    decline() {},',
            '    invalidate() {},',
            '    on() {},',
            '    off() {},',
            '    send() {},',
            '  };',
            '}',
            'export function injectQuery(url, queryToInject) {',
            '  if (!url || (url[0] !== "." && url[0] !== "/")) return url;',
            '  const pathname = url.replace(/[?#].*$/, "");',
            '  const { search, hash } = new URL(url, "http://vite.dev");',
            '  return `${pathname}?${queryToInject}${search ? "&" + search.slice(1) : ""}${hash || ""}`;',
            '}',
            'export class ErrorOverlay {}',
          ].join('\n')
        );
      });
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    structuredLog('INFO', 'server_started', { port: PORT, nodeEnv: process.env.NODE_ENV || 'development' });
  });
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    structuredLog('INFO', 'server_shutdown_started', { signal });
    const deadline = setTimeout(() => {
      structuredLog('ERROR', 'server_shutdown_timeout', { signal });
      httpServer.closeAllConnections();
      process.exit(1);
    }, 10_000);
    deadline.unref();
    const runtimeFlush = Promise.allSettled(
      tenantRuntimes.entries()
        .filter(([, runtime]) => runtime.hydrated)
        .map(([ownerUid]) => checkpointTenantRuntime(ownerUid))
    );
    for (const response of sseClients) response.end();
    for (const [, runtime] of tenantRuntimes.entries()) {
      for (const response of runtime.eventClients) response.end();
      runtime.eventClients.clear();
    }
    httpServer.close(async (error) => {
      if (error) {
        clearTimeout(deadline);
        structuredLog('ERROR', 'server_shutdown_failed', {
          signal,
          errorName: error.name,
          errorMessage: error.message.slice(0, 500),
        });
        process.exit(1);
      }
      await runtimeFlush;
      clearTimeout(deadline);
      structuredLog('INFO', 'server_shutdown_complete', { signal });
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  structuredLog('ERROR', 'server_start_failed', {
    errorName: err instanceof Error ? err.name : 'UnknownError',
    errorMessage: err instanceof Error ? err.message.slice(0, 500) : 'Unknown startup error',
  });
  process.exit(1);
});
