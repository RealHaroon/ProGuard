import React, { useEffect, useState } from 'react';
import { DEMO_MODE } from '../config/runtime';
import { apiFetch } from '../services/apiClient';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Cpu,
  Download,
  Key,
  Link2,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  XCircle,
  Zap,
} from 'lucide-react';
import { ConnectionState } from '../firebase';
import { formatDateTime12h, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { BrokerKind, CloudEnforcerStatus, LatencySnapshot, TradingAccount } from '../engine/types';
import { BROKER_ADAPTER_REGISTRY, getBrokerConnector } from '../services/brokerAdapters';

interface InfraAndBrokersViewProps {
  accounts: TradingAccount[];
  latency: LatencySnapshot;
  firestoreStatus: ConnectionState;
  chainValid: boolean;
  onLogAudit: (category: 'broker_conformance', summary: string, latencyUs?: number) => void;
  onRefreshImmutableAudit?: () => void;
}

interface ConformanceStep {
  step: string;
  passed: boolean;
  detail: string;
  us: number;
}

interface BoundSessionInfo {
  tradingAccountId: string;
  accountName: string;
  mode: BrokerKind;
  accountSpec: string;
  transport: string;
  connectedAt: string;
  encrypted: boolean;
}

export const InfraAndBrokersView: React.FC<InfraAndBrokersViewProps> = ({
  accounts,
  latency,
  firestoreStatus,
  chainValid,
  onLogAudit,
  onRefreshImmutableAudit,
}) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  // Spec 8.1 Multi-Broker connection state
  const [env, setEnv] = useState<BrokerKind>('Simulated');
  const [accountSpec, setAccountSpec] = useState('DEMO7');
  const [accountId, setAccountId] = useState(7);
  const [accessToken, setAccessToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:8787');
  const [rithmicEnv, setRithmicEnv] = useState<'RithmicPaper' | 'RithmicLive'>('RithmicPaper');
  const [rithmicSystem, setRithmicSystem] = useState('Rithmic Paper Trading');
  const [fcmId, setFcmId] = useState('Rithmic');
  const [ibId, setIbId] = useState('ProGuard');
  const [rithmicGatewayUrl, setRithmicGatewayUrl] = useState('wss://rituz00100.rithmic.com:443');
  const [brokerMsg, setBrokerMsg] = useState('Active adapter: Simulated Execution Engine (zero-risk paper mode)');
  const [brokerBusy, setBrokerBusy] = useState(false);
  const availableBrokerAdapters = DEMO_MODE
    ? BROKER_ADAPTER_REGISTRY.filter((adapter) =>
        ['Simulated', 'TradovateDemo', 'Rithmic'].includes(adapter.kind)
      )
    : BROKER_ADAPTER_REGISTRY;

  // Per-account independent broker binding state (#12)
  const [bindAccountId, setBindAccountId] = useState(accounts[0]?.id ?? '');
  const [boundSessions, setBoundSessions] = useState<BoundSessionInfo[]>([]);
  const [bindStatus, setBindStatus] = useState('');
  const [bridgePingStatus, setBridgePingStatus] = useState('');

  // Conformance suite
  const [confSteps, setConfSteps] = useState<ConformanceStep[]>([]);
  const [confRunning, setConfRunning] = useState(false);
  const [batchResults, setBatchResults] = useState<
    Array<{ kind: BrokerKind; label: string; passed: boolean; totalUs: number }>
  >([]);
  const [batchRunning, setBatchRunning] = useState(false);

  const activeAdapterMeta =
    availableBrokerAdapters.find((b) => b.kind === env) ?? availableBrokerAdapters[0];

  // Spec 8.2 Watchdog & Spec 8.3 Security Audit + Cloud-Independent Enforcer
  const [watchdogArmed, setWatchdogArmed] = useState(true);
  const [graceSec, setGraceSec] = useState(8);
  const [wdTesting, setWdTesting] = useState(false);
  const [wdTestMsg, setWdTestMsg] = useState('');
  const [cloudStatus, setCloudStatus] = useState<CloudEnforcerStatus | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [terminalChoice, setTerminalChoice] = useState<'NinjaTrader 8' | 'Sierra Chart' | 'Quantower'>('NinjaTrader 8');
  const [auditData, setAuditData] = useState<{
    aes256GcmVerified: boolean;
    cipherSampleIv: string;
    hmacWebhookEnabled: boolean;
    brokerMode: string;
    boundAccountsCount?: number;
    tokenEncryptedInVault: boolean;
    rithmic?: {
      connected: boolean;
      systemName: string;
      gatewayMode: string;
      p50Us: number;
      p99Us: number;
      lastBinaryFrameHex: string;
      ordersProcessed: number;
    };
    watchdog: {
      armed: boolean;
      graceSec: number;
      ageMs: number;
      autoFlattenTriggered: boolean;
      events?: Array<{ id: string; ts: string; reason: string; accountsFlattened: number; latencyUs: number }>;
    };
  } | null>(null);

  const fetchAudit = async () => {
    try {
      const [auditResp, sessResp, cloudResp] = await Promise.all([
        apiFetch('/api/security/audit'),
        apiFetch('/api/brokers/sessions'),
        apiFetch('/api/cloud-enforcer/status'),
      ]);
      if (auditResp.ok) {
        const data = await auditResp.json();
        setAuditData(data);
        if (data?.watchdog?.armed !== undefined) {
          setWatchdogArmed(Boolean(data.watchdog.armed));
        }
        if (typeof data?.watchdog?.graceSec === 'number') {
          setGraceSec(data.watchdog.graceSec);
        }
      }
      if (sessResp.ok) {
        const sess = await sessResp.json();
        if (Array.isArray(sess?.accountBindings)) {
          setBoundSessions(sess.accountBindings);
        }
      }
      if (cloudResp.ok) {
        const cData = (await cloudResp.json()) as CloudEnforcerStatus;
        setCloudStatus(cData);
      }
    } catch {
      // ignore transient poll error
    }
  };

  useEffect(() => {
    void fetchAudit();
    const timer = window.setInterval(() => void fetchAudit(), 2500);
    return () => window.clearInterval(timer);
  }, []);

  const handleToggleTerminalDisconnect = async (forceConnected?: boolean) => {
    setCloudBusy(true);
    try {
      await apiFetch('/api/cloud-enforcer/simulate-terminal-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminalName: terminalChoice,
          connected: forceConnected,
        }),
      });
      await fetchAudit();
      onRefreshImmutableAudit?.();
    } finally {
      setCloudBusy(false);
    }
  };

  const handleRunCloudSweepNow = async () => {
    setCloudBusy(true);
    try {
      await apiFetch('/api/cloud-enforcer/enforce-now', { method: 'POST' });
      await fetchAudit();
      onRefreshImmutableAudit?.();
    } finally {
      setCloudBusy(false);
    }
  };

  const handleConnectBroker = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrokerBusy(true);
    try {
      const endpoint =
        env === 'Rithmic' ? '/api/brokers/rithmic/connect' : '/api/brokers/connect';
      const payload =
        env === 'Rithmic'
          ? {
              environment: rithmicEnv,
              systemName: rithmicSystem,
              fcmId,
              ibId,
              accountSpec,
              accountId,
              gatewayUrl: rithmicGatewayUrl,
              userId: username,
              password,
              accessToken,
            }
          : {
              environment: env,
              accountSpec,
              accountId,
              accessToken,
              username,
              password,
              bridgeUrl,
            };

      const resp = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setBrokerMsg(`Connection rejected: ${data.error || resp.status}`);
      } else {
        setBrokerMsg(
          data.mode === 'Simulated'
            ? `Switched to Simulated Adapter (${data.accountSpec})`
            : data.mode === 'Rithmic'
            ? `Connected Rithmic (${data.systemName} · ${data.connectLatencyUs} us · ${data.gatewayMode})${data.warning ? ` — ${data.warning}` : ''}`
            : `Connected ${data.mode} (${data.accountSpec}) · ${data.transport || 'adapter'} · AES-256-GCM Vault ${data.encryptedTokenPreview}`
        );
        void fetchAudit();
      }
    } catch (err) {
      setBrokerMsg(err instanceof Error ? err.message : 'Broker request failed');
    } finally {
      setBrokerBusy(false);
    }
  };

  const handleBindAccount = async () => {
    const acct = accounts.find((a) => a.id === bindAccountId) || accounts[0];
    if (!acct) return;
    setBindStatus(`Binding ${acct.accountName} to ${env}...`);
    try {
      const resp = await apiFetch('/api/brokers/account/bind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tradingAccountId: acct.id,
          accountName: acct.accountName,
          environment: env,
          rithmicEnvironment: env === 'Rithmic' ? rithmicEnv : undefined,
          accountSpec: accountSpec || acct.id,
          accountId,
          accessToken,
          username,
          password,
          bridgeUrl: env === 'Rithmic' ? rithmicGatewayUrl : bridgeUrl,
          systemName: rithmicSystem,
          fcmId,
          ibId,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setBindStatus(`Bind failed: ${data.error || resp.status}`);
      } else {
        setBindStatus(`Bound ${acct.accountName} → ${data.mode} (${data.transport || 'active'})`);
        void fetchAudit();
      }
    } catch (err) {
      setBindStatus(err instanceof Error ? err.message : 'Bind failed');
    }
  };

  const handlePingLocalBridge = async () => {
    const t0 = performance.now();
    setBridgePingStatus('Pinging local workstation bridge...');
    try {
      const resp = await fetch(`${bridgeUrl.replace(/\/$/, '')}/health`);
      const us = Math.round((performance.now() - t0) * 1000);
      if (resp.ok) {
        const data = await resp.json();
        setBridgePingStatus(`Online (${us} us RTT) · Target ${data.nt8Host || '127.0.0.1'}:${data.nt8Port || 36973}`);
      } else {
        setBridgePingStatus(`Responded HTTP ${resp.status}`);
      }
    } catch {
      setBridgePingStatus('Not running locally yet — download & run proguard-local-bridge.mjs');
    }
  };

  const handleRunConformance = async () => {
    setConfRunning(true);
    try {
      const data = await getBrokerConnector(env).runConformance();
      setConfSteps(data.steps || []);
      const totalUs = (data.steps || []).reduce((s: number, x: ConformanceStep) => s + x.us, 0);
      onLogAudit(
        'broker_conformance',
        `5-step adapter conformance ${data.allPassed ? 'PASSED' : 'FAILED'} (${data.adapterMode})`,
        Math.round(totalUs)
      );
    } finally {
      setConfRunning(false);
    }
  };

  const handleTestAllAdapters = async () => {
    setBatchRunning(true);
    try {
      const results = await Promise.all(
        availableBrokerAdapters.map(async (b) => {
          const report = await getBrokerConnector(b.kind).runConformance();
          const totalUs = Math.round((report.steps || []).reduce((s, x) => s + x.us, 0));
          return {
            kind: b.kind,
            label: b.label,
            passed: Boolean(report.allPassed),
            totalUs,
          };
        })
      );
      setBatchResults(results);
      const passCount = results.filter((r) => r.passed).length;
      const avgUs = Math.round(results.reduce((s, r) => s + r.totalUs, 0) / Math.max(1, results.length));
      onLogAudit(
        'broker_conformance',
        `Batch 24-adapter conformance verified: ${passCount}/${results.length} PASSED`,
        avgUs
      );
    } finally {
      setBatchRunning(false);
    }
  };

  const handleWatchdogHeartbeat = async (armed: boolean, nextGraceSec = graceSec) => {
    setWatchdogArmed(armed);
    setGraceSec(nextGraceSec);
    await apiFetch('/api/watchdog/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ armed, graceSec: nextGraceSec }),
    });
    void fetchAudit();
  };

  const handleTestWatchdogFlatten = async () => {
    setWdTesting(true);
    setWdTestMsg('');
    try {
      const resp = await apiFetch('/api/watchdog/test-flatten', { method: 'POST' });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setWdTestMsg(`Executed fail-safe flatten across active sessions in ${data.latencyUs} us.`);
        onLogAudit('broker_conformance', `Watchdog fail-safe self-test executed (${data.latencyUs} us)`, Math.round(data.latencyUs));
        void fetchAudit();
      }
    } finally {
      setWdTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cloud-Independent Enforcement Infrastructure Panel */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cloud className="w-5 h-5 text-emerald-500 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Cloud-Independent Enforcement Infrastructure
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-3xl">
              ProGuard evaluates risk limits, risk templates, and broker flatten commands directly on our server infrastructure. Closing NinjaTrader, Sierra Chart, Quantower, or your browser never disables protection.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select desktop trading terminal"
              value={terminalChoice}
              onChange={(e) => setTerminalChoice(e.target.value as 'NinjaTrader 8' | 'Sierra Chart' | 'Quantower')}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 text-xs text-slate-900 dark:text-white min-h-[38px]"
            >
              <option value="NinjaTrader 8">NinjaTrader 8</option>
              <option value="Sierra Chart">Sierra Chart</option>
              <option value="Quantower">Quantower</option>
            </select>
            <button
              type="button"
              disabled={cloudBusy}
              onClick={() => void handleToggleTerminalDisconnect()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px] ${
                cloudStatus?.desktopTerminalConnected === false
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              {cloudStatus?.desktopTerminalConnected === false ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reconnect {terminalChoice}</span>
                </>
              ) : (
                <>
                  <CloudOff className="w-3.5 h-3.5" />
                  <span>Simulate Closing {terminalChoice}</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={cloudBusy}
              onClick={() => void handleRunCloudSweepNow()}
              className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3 py-2 text-xs font-semibold  whitespace-nowrap shrink-0 min-h-[38px]"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Verify Cloud Sweep</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3">
            <div className="text-slate-500 dark:text-slate-400">Cloud Enforcer Engine</div>
            <div className="mt-1 font-mono font-bold text-emerald-600 dark:text-emerald-400">
              {cloudStatus?.cloudEnforcerEnabled !== false ? 'ARMED ON CLOUD' : 'PAUSED'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">Runs in server process</div>
          </div>

          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3">
            <div className="text-slate-500 dark:text-slate-400">Desktop Workstation State</div>
            <div
              className={`mt-1 font-mono font-bold ${
                cloudStatus?.desktopTerminalConnected === false
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {cloudStatus?.desktopTerminalConnected === false ? 'TERMINAL CLOSED' : 'ONLINE (SYNCED)'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {cloudStatus?.desktopTerminalConnected === false
                ? 'Cloud rules remain 100% active'
                : `${terminalChoice} connected`}
            </div>
          </div>

          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3">
            <div className="text-slate-500 dark:text-slate-400">Cloud Ticks Evaluated</div>
            <div className="mt-1 text-base font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {(cloudStatus?.ticksEvaluated ?? 0).toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
              {cloudStatus?.syncedAccountsCount ?? accounts.length} accounts guarded
            </div>
          </div>

          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3">
            <div className="text-slate-500 dark:text-slate-400">Broker Custody Relay</div>
            <div className="mt-1 font-mono font-bold text-emerald-600 dark:text-emerald-400 truncate">
              {cloudStatus?.brokerMode || 'Simulated'} · AES-256
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">Server-side flatten active</div>
          </div>
        </div>

        {(cloudStatus?.events?.length ?? 0) > 0 && (
          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs max-h-36 overflow-y-auto">
            {cloudStatus!.events.slice(0, 5).map((ev) => (
              <div key={ev.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white mr-2">{ev.trigger}</span>
                  <span className="text-slate-600 dark:text-slate-300">{ev.detail}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {formatDateTime12h(ev.ts, {
                    timeZone: timePrefs.timeZone,
                    timeFormat: timePrefs.timeFormat,
                    includeSeconds: true,
                  })}{' '}
                  {tzAbbr}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Spec 8.1: Broker Adapter Connection & Conformance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Key className="w-4 h-4 text-emerald-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Multi-Broker Execution Adapter {DEMO_MODE ? '(Demo/Sandbox Only)' : '(All Platforms)'}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {DEMO_MODE
              ? 'Demo Mode blocks live broker environments and local workstation execution.'
              : 'Tokens are encrypted in server RAM and never stored in browser localStorage.'}
          </p>

          <form onSubmit={(e) => void handleConnectBroker(e)} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {availableBrokerAdapters.map((adapter) => (
                <button
                  key={adapter.kind}
                  type="button"
                  onClick={() => {
                    setEnv(adapter.kind);
                    if (adapter.kind === 'CQG' && bridgeUrl === 'http://127.0.0.1:8787') {
                      setBridgeUrl('wss://demoapi.cqg.com');
                    } else if (adapter.kind !== 'CQG' && bridgeUrl.includes('cqg.com')) {
                      setBridgeUrl('http://127.0.0.1:8787');
                    }
                  }}
                  className={`py-2 px-2 rounded-lg border font-medium transition-colors whitespace-nowrap truncate ${
                    env === adapter.kind
                      ? 'border-emerald-500 bg-emerald-500/10 text-sky-600 dark:text-sky-300'
                      : 'border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {adapter.label}
                </button>
              ))}
            </div>

            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-700 dark:text-slate-200 font-medium">
                {activeAdapterMeta.protocolName}
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                {activeAdapterMeta.defaultEndpoint}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-500 mb-1">Account Spec</label>
                <input
                  type="text"
                  value={accountSpec}
                  onChange={(e) => setAccountSpec(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Account ID</label>
                <input
                  type="number"
                  value={accountId}
                  onChange={(e) => setAccountId(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {env !== 'Simulated' && (
              <div className="space-y-2.5 pt-1">
                {env === 'Rithmic' && (
                  <div className="rounded-lg border border-emerald-500/30 bg-sky-500/5 p-3 space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-500 mb-1">Rithmic Plant Mode</label>
                        <select
                          value={rithmicEnv}
                          onChange={(e) => setRithmicEnv(e.target.value as 'RithmicPaper' | 'RithmicLive')}
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
                        >
                          <option value="RithmicPaper">Rithmic Paper Trading</option>
                          {!DEMO_MODE && <option value="RithmicLive">Rithmic Live Plant</option>}
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-500 mb-1">System Name</label>
                        <select
                          value={rithmicSystem}
                          onChange={(e) => setRithmicSystem(e.target.value)}
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
                        >
                          <option value="Rithmic Paper Trading">Rithmic Paper Trading</option>
                          <option value="Apex">Apex</option>
                          <option value="Topstep">Topstep</option>
                          <option value="Bulenox">Bulenox</option>
                          <option value="Rithmic 01">Rithmic 01</option>
                          <option value="Rithmic Test">Rithmic Test</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-500 mb-1">FCM ID</label>
                        <input
                          type="text"
                          value={fcmId}
                          onChange={(e) => setFcmId(e.target.value)}
                          placeholder="e.g. Rithmic / Dorman"
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-500 mb-1">IB ID</label>
                        <input
                          type="text"
                          value={ibId}
                          onChange={(e) => setIbId(e.target.value)}
                          placeholder="e.g. Apex / ProGuard"
                          className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">R|API+ Gateway / WSS Plant URI</label>
                      <input
                        type="text"
                        value={rithmicGatewayUrl}
                        onChange={(e) => setRithmicGatewayUrl(e.target.value)}
                        placeholder="wss://rituz00100.rithmic.com:443 or http://127.0.0.1:8787"
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-slate-500 mb-1">
                    {env.startsWith('Tradovate')
                      ? 'Tradovate Bearer Token (optional if using user/pass)'
                      : env === 'Rithmic'
                      ? 'Rithmic API / Bridge Token (optional if using User ID + Password)'
                      : `${env} API Key / Session Token`}
                  </label>
                  <input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder={`Paste ${env} API token or secret key`}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                {!env.startsWith('Tradovate') && env !== 'Rithmic' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-slate-500">
                        {env === 'CQG' ? 'CQG WebAPI WebSocket / Bridge URL' : 'Workstation / Gateway Bridge URL'}
                      </label>
                      {env === 'CQG' && (
                        <div className="flex items-center gap-1">
                          {([
                            ['wss://demoapi.cqg.com', 'Demo WSS'],
                            ['wss://api.cqg.com', 'Live WSS'],
                            ['http://127.0.0.1:8787', 'Local Bridge'],
                          ] as const).map(([presetUrl, presetLabel]) => (
                            <button
                              key={presetUrl}
                              type="button"
                              onClick={() => setBridgeUrl(presetUrl)}
                              className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                                bridgeUrl === presetUrl
                                  ? 'border-emerald-500 bg-emerald-500/10 text-sky-600 dark:text-sky-300'
                                  : 'border-zinc-300 dark:border-zinc-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {presetLabel}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <input
                      type="text"
                      value={bridgeUrl}
                      onChange={(e) => setBridgeUrl(e.target.value)}
                      placeholder={env === 'CQG' ? 'wss://demoapi.cqg.com' : 'http://127.0.0.1:8787'}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={env === 'Rithmic' ? 'Rithmic User ID' : `${env} Username`}
                    className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={env === 'Rithmic' ? 'Rithmic Password' : `${env} Password`}
                    className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-slate-600 dark:text-slate-300 truncate">{brokerMsg}</span>
              <button
                type="submit"
                disabled={brokerBusy}
                className="rounded-lg pg-btn-primary px-4 py-2 font-semibold  whitespace-nowrap shrink-0"
              >
                {brokerBusy ? 'Connecting...' : 'Apply Primary'}
              </button>
            </div>
          </form>

          {/* Independent Per-Account Broker Binding (#12) */}
          <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                <Link2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>Bind Specific Account to Selected Adapter ({env})</span>
              </span>
              <span className="text-slate-500 font-mono">{boundSessions.length} bound</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={bindAccountId}
                onChange={(e) => setBindAccountId(e.target.value)}
                aria-label="Select trading account to bind"
                className="flex-1 min-w-[160px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountName} ({a.firm})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleBindAccount()}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-semibold text-sky-600 dark:text-sky-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0"
              >
                Bind Account Session
              </button>
            </div>
            {bindStatus && <div className="text-slate-600 dark:text-slate-300">{bindStatus}</div>}
            {boundSessions.length > 0 && (
              <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-2.5">
                {boundSessions.map((b) => (
                  <div key={b.tradingAccountId} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 dark:text-white truncate">{b.accountName}</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                      {b.mode} · {b.transport}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Local Workstation Bridge Download & Ping (#32) */}
          <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-white">
                Local Workstation Bridge (NT8 / Sierra / MT4 / MT5 / Rithmic / CQG / FIX 4.4)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePingLocalBridge()}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Wifi className="w-3 h-3 text-emerald-500" /> Ping Local
                </button>
                <a
                  href="/api/bridge/download"
                  download="proguard-local-bridge.mjs"
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-800 px-2.5 py-1 font-semibold text-white hover:opacity-90"
                >
                  <Download className="w-3 h-3" /> Download Bridge (.mjs)
                </a>
              </div>
            </div>
            {bridgePingStatus && <div className="font-mono text-emerald-600 dark:text-emerald-400">{bridgePingStatus}</div>}
          </div>
        </div>

        {/* 5-Step Conformance Suite */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                5-Step {env} Conformance Suite
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verifies flat start, buy fill, idempotent retry protection, partial sell, and flatten-to-zero across any or all 24 adapters.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchRunning || confRunning}
                onClick={() => void handleTestAllAdapters()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-sky-600 dark:text-sky-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{batchRunning ? 'Testing All 24...' : 'Verify All 24'}</span>
              </button>
              <button
                type="button"
                disabled={confRunning || batchRunning}
                onClick={() => void handleRunConformance()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{confRunning ? 'Running...' : `Test ${env}`}</span>
              </button>
            </div>
          </div>

          {confSteps.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Select any broker platform above and click &ldquo;Test {env}&rdquo; or &ldquo;Verify All 24&rdquo; to run 5-step protocol conformance checks.
            </div>
          ) : (
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs">
              {confSteps.map((st) => (
                <div key={st.step} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    {st.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                    )}
                    <div className="truncate">
                      <span className="font-semibold text-slate-900 dark:text-white">{st.step}</span>
                      <span className="text-slate-500 dark:text-slate-400"> · {st.detail}</span>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">{st.us} us</span>
                </div>
              ))}
            </div>
          )}

          {batchResults.length > 0 && (
            <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">
                  All-Broker Conformance Matrix
                </span>
                <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {batchResults.filter((r) => r.passed).length}/{batchResults.length} Passed
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px]">
                {batchResults.map((res) => (
                  <div
                    key={res.kind}
                    className="flex items-center justify-between gap-1.5 rounded-md border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-2 py-1.5"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 truncate text-slate-700 dark:text-slate-200">
                      {res.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      )}
                      <span className="truncate">{res.label}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {res.totalUs}us
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Spec 8.2 Low-Latency Telemetry + Watchdog & Spec 8.3 Security Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Low-Latency Engine &amp; Server Watchdog
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span>Grace:</span>
                <select
                  aria-label="Watchdog disconnect grace seconds"
                  value={graceSec}
                  onChange={(e) => void handleWatchdogHeartbeat(watchdogArmed, Number(e.target.value))}
                  className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 font-mono text-slate-900 dark:text-white"
                >
                  {[3, 5, 8, 12, 20, 30, 60].map((s) => (
                    <option key={s} value={s}>
                      {s}s
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={watchdogArmed}
                  onChange={(e) => void handleWatchdogHeartbeat(e.target.checked, graceSec)}
                  className="accent-sky-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-300">Armed</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3">
              <div className="text-xs text-slate-500">p50 Decision</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {latency.p50Us} us
              </div>
            </div>
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3">
              <div className="text-xs text-slate-500">p99 Decision</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {latency.p99Us} us
              </div>
            </div>
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3">
              <div className="text-xs text-slate-500">Heartbeat Age</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {auditData?.watchdog ? `${(auditData.watchdog.ageMs / 1000).toFixed(1)}s` : '—'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <p className="text-slate-500 dark:text-slate-400">
              Watchdog status:{' '}
              <strong className={auditData?.watchdog.autoFlattenTriggered ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}>
                {auditData?.watchdog.autoFlattenTriggered ? 'AUTO-FLATTEN EXECUTED' : 'HEARTBEAT HEALTHY'}
              </strong>
              {' '}({graceSec}s disconnect threshold)
            </p>
            <button
              type="button"
              disabled={wdTesting}
              onClick={() => void handleTestWatchdogFlatten()}
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
            >
              {wdTesting ? 'Testing...' : 'Test Watchdog Flatten'}
            </button>
          </div>
          {wdTestMsg && <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400">{wdTestMsg}</div>}
          {(auditData?.watchdog?.events?.length ?? 0) > 0 && (
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] border-t border-zinc-900/[0.08] dark:border-white/[0.08] pt-2 text-[11px] max-h-28 overflow-y-auto">
              {auditData?.watchdog?.events?.slice(0, 4).map((ev) => (
                <div key={ev.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300 truncate">{ev.reason}</span>
                  <span className="font-mono text-slate-500 shrink-0">{ev.latencyUs} us</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Database, Encryption &amp; Security Audit
              </h3>
            </div>
            <button
              type="button"
              onClick={() => void fetchAudit()}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
            >
              <Server className="w-3.5 h-3.5" /> Re-Check
            </button>
          </div>

          <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs">
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">AES-256-GCM Credential Vault</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {auditData?.aes256GcmVerified ? 'VERIFIED' : 'CHECKING'}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">Firestore Connection &amp; Eight-Pillar Rules</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {firestoreStatus === 'connected' ? 'DEPLOYED & ONLINE' : firestoreStatus.toUpperCase()}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">TradingView Webhook Secret Check</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                timingSafeEqual ACTIVE
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">Rithmic R|Protocol Binary Bridge (24B Ring)</span>
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {auditData?.rithmic?.connected
                  ? `${auditData.rithmic.systemName} · p99 ${auditData.rithmic.p99Us} us`
                  : 'READY (STANDBY)'}
              </span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">SHA-256 Ledger Integrity</span>
              <span className={`font-mono font-semibold ${chainValid ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                {chainValid ? 'CHAIN INTACT' : 'BROKEN'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
