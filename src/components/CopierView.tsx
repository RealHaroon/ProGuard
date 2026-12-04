import { RecentPaperOrders } from './RecentPaperOrders';
import React, { useEffect, useMemo, useState } from 'react';
import { DEMO_MODE } from '../config/runtime';
import { apiFetch } from '../services/apiClient';
import { Activity, AlertOctagon, Calculator, Check, Copy, Lock, Shield, Unlock, Webhook } from 'lucide-react';
import {
  evaluateDiscipline,
  exposureStressReport,
  safePositionSize,
} from '../engine/copierAndDiscipline';
import { ASSET_CLASSES, getInstrumentSpec, INSTRUMENTS } from '../engine/instruments';
import { calcUsage } from '../engine/riskEngine';
import { AccountTemplateBinding, RiskTemplate } from '../engine/riskTemplates';
import {
  CopierAccountResult,
  CopierMode,
  DisciplineRules,
  LedgerEntryRecord,
  OrderRequest,
  TradingAccount,
} from '../engine/types';
import { TODAY_ISO } from '../engine/defaultData';

interface CopierViewProps {
  ownerUid?: string;
  accounts: TradingAccount[];
  ledger: LedgerEntryRecord[];
  marketPrice: number;
  symbolPrices: Record<string, number>;
  killSwitchLocked: boolean;
  sessionLockoutUntilMs?: number | null;
  copierMode: CopierMode;
  localBridgeUrl: string;
  disciplineRules: DisciplineRules;
  lastResults: CopierAccountResult[];
  riskTemplates?: RiskTemplate[];
  templateBindings?: Record<string, AccountTemplateBinding>;
  sessionLockStarted?: boolean;
  dailyRulesLocked?: boolean;
  onOpenDailyRitual?: () => void;
  onOpenTemplatesTab?: () => void;
  onExecuteMasterOrder: (order: OrderRequest) => void;
  onUnlockKillSwitch: () => void;
  onSetSessionLockout?: (minutes: number | null) => void;
  onChangeCopierMode: (mode: CopierMode) => void;
  onChangeLocalBridgeUrl: (url: string) => void;
  onUpdateDisciplineRules: (rules: DisciplineRules) => void;
}

export const CopierView: React.FC<CopierViewProps> = ({
  ownerUid,
  accounts,
  ledger,
  marketPrice,
  symbolPrices,
  killSwitchLocked,
  sessionLockoutUntilMs = null,
  copierMode,
  localBridgeUrl,
  disciplineRules,
  lastResults,
  riskTemplates = [],
  templateBindings = {},
  sessionLockStarted = false,
  dailyRulesLocked = false,
  onOpenDailyRitual,
  onOpenTemplatesTab,
  onExecuteMasterOrder,
  onUnlockKillSwitch,
  onSetSessionLockout,
  onChangeCopierMode,
  onChangeLocalBridgeUrl,
  onUpdateDisciplineRules,
}) => {
  const [symbol, setSymbol] = useState('NQ');
  const [customTicker, setCustomTicker] = useState('XAUUSD');
  const [customTickValue, setCustomTickValue] = useState(10);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [qty, setQty] = useState(2);
  const [stopTicks, setStopTicks] = useState<number>(20);
  const [attachStop, setAttachStop] = useState(true);
  const [setup, setSetup] = useState('ORB');
  const [isExit, setIsExit] = useState(false);
  const [copyGroup, setCopyGroup] = useState<'all' | 'eval' | 'funded'>('all');
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  useEffect(() => {
    if (!sessionLockoutUntilMs) return;
    const t = window.setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [sessionLockoutUntilMs]);

  const lockoutRemainingSec = sessionLockoutUntilMs
    ? Math.max(0, Math.ceil((sessionLockoutUntilMs - nowTickMs) / 1000))
    : 0;
  const isSessionLockedOut = lockoutRemainingSec > 0;

  // Sizer state
  const [sizerAccountId, setSizerAccountId] = useState(accounts[0]?.id ?? '');
  const [sizerStopTicks, setSizerStopTicks] = useState(40);
  const [sizerTickValue, setSizerTickValue] = useState(5);

  // Stress test state (% shock across all open symbols)
  const [stressShockPct, setStressShockPct] = useState(0.75);
  const [stressRootFilter, setStressRootFilter] = useState('ALL');

  // TradingView Webhook Tester state
  const [tvSecret, setTvSecret] = useState('');
  const [tvResponse, setTvResponse] = useState<string>('');
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [rotatingSecret, setRotatingSecret] = useState(false);
  const [bridgePing, setBridgePing] = useState('');

  const previewFanOut = useMemo(() => {
    return accounts.map((acct) => {
      const isEval = /eval|combine|challenge/i.test(acct.accountType + ' ' + acct.accountName);
      const groupMatch =
        copyGroup === 'all' ||
        (copyGroup === 'eval' && isEval) ||
        (copyGroup === 'funded' && !isEval);
      const u = calcUsage(acct.rules, acct.state);
      const scaledQty = Math.min(acct.maxContracts, Math.max(0, Math.round(qty * acct.multiplier)));
      const blockedByPolicy = acct.copierPolicy === 'banned' || !acct.copierAck;
      const blockedByStatus = acct.status === 'closed' || acct.status === 'quarantined';
      const active = groupMatch && !blockedByPolicy && !blockedByStatus && (!isSessionLockedOut || isExit);
      return {
        id: acct.id,
        accountName: acct.accountName,
        broker: acct.broker,
        multiplier: acct.multiplier,
        projectedQty: active ? scaledQty : 0,
        roomDollars: Math.round(u.roomDollars),
        ddUsedPct: Math.round(u.worst * 100),
        note: !groupMatch
          ? `Excluded (${copyGroup})`
          : blockedByPolicy
          ? 'Blocked (Copier Policy)'
          : blockedByStatus
          ? `Blocked (${acct.status})`
          : isSessionLockedOut && !isExit
          ? 'Cool-down Lockout'
          : 'Ready',
        active,
      };
    });
  }, [accounts, copyGroup, qty, isSessionLockedOut, isExit]);

  const handleTestBridgePing = async () => {
    const t0 = performance.now();
    setBridgePing('Testing...');
    try {
      const resp = await fetch(`${localBridgeUrl.replace(/\/$/, '')}/health`);
      const rttUs = Math.round((performance.now() - t0) * 1000);
      if (resp.ok) {
        setBridgePing(`Online · ${rttUs} us RTT`);
      } else {
        setBridgePing(`HTTP ${resp.status}`);
      }
    } catch {
      setBridgePing('Offline — run downloaded bridge script');
    }
  };

  const isCustom = symbol === '__CUSTOM__';
  const effectiveSymbol = isCustom ? customTicker.trim().toUpperCase() || 'CUSTOM' : symbol;
  const spec = getInstrumentSpec(effectiveSymbol);
  const effectiveTickValue = isCustom ? Math.max(0.01, Number(customTickValue)) : spec.tickValue;
  const activeSymbolPrice = symbolPrices[effectiveSymbol] ?? (effectiveSymbol === 'NQ' ? marketPrice : spec.basePrice);

  const discipline = evaluateDiscipline(ledger, disciplineRules, TODAY_ISO);
  const stress = exposureStressReport(accounts, stressShockPct, stressRootFilter, symbolPrices);

  const selectedSizerAcct = accounts.find((a) => a.id === sizerAccountId) || accounts[0];
  const sizerRoom = selectedSizerAcct ? calcUsage(selectedSizerAcct.rules, selectedSizerAcct.state).roomDollars : 0;
  const sizerOut = safePositionSize(
    sizerRoom * (selectedSizerAcct?.safetyPct ?? 0.85),
    sizerStopTicks,
    sizerTickValue,
    selectedSizerAcct?.maxContracts ?? 5
  );

  // Reconciler check against master (first account as master reference)
  const masterPos = accounts[0]?.position ?? 0;
  const reconcileIssues = accounts.slice(1).filter((f) => Math.round(masterPos * f.multiplier) !== f.position);

  const handleSelectSymbol = (val: string) => {
    setSymbol(val);
    if (val !== '__CUSTOM__') {
      const nextSpec = getInstrumentSpec(val);
      setSizerTickValue(nextSpec.tickValue);
    }
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const targetAccountIds =
      copyGroup === 'all'
        ? undefined
        : accounts
            .filter((acct) => {
              const isEval = /eval|combine|challenge/i.test(acct.accountType + ' ' + acct.accountName);
              return copyGroup === 'eval' ? isEval : !isEval;
            })
            .map((a) => a.id);
    onExecuteMasterOrder({
      id: `ord-${crypto.randomUUID()}`,
      symbol: effectiveSymbol,
      side,
      qty: Number(qty),
      timeIso: new Date().toISOString(),
      stopTicks: attachStop ? Number(stopTicks) : null,
      tickValue: effectiveTickValue,
      isExit,
      setup,
      targetAccountIds,
    });
  };

  const handleTestWebhook = async () => {
    setTvResponse('Sending webhook through /api/webhook/tradingview...');
    try {
      const resp = await apiFetch('/api/webhook/tradingview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: tvSecret,
          id: `tv-${Date.now()}`,
          symbol: effectiveSymbol,
          action: side,
          qty,
          stop_ticks: attachStop ? stopTicks : null,
          tick_value: effectiveTickValue,
        }),
      });
      const data = await resp.json();
      setTvResponse(JSON.stringify(data));
      if (resp.ok && data.order) {
        onExecuteMasterOrder({
          id: data.order.id,
          symbol: data.order.symbol,
          side: data.order.action === 'sell' || data.order.action === 'exit_long' ? 'sell' : 'buy',
          qty: data.order.qty,
          timeIso: data.order.receivedAt,
          stopTicks: data.order.stopTicks,
          tickValue: data.order.tickValue,
          isExit: data.order.action.startsWith('exit_'),
          setup: 'TV-Webhook',
        });
      }
    } catch (err) {
      setTvResponse(err instanceof Error ? err.message : 'Webhook test failed');
    }
  };

  const handleRotateWebhookSecret = async () => {
    setRotatingSecret(true);
    try {
      const resp = await apiFetch('/api/webhook/rotate-secret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await resp.json();
      if (resp.ok && data.secret) {
        setTvSecret(data.secret);
        setTvResponse(`Rotated webhook secret on server (${data.secret.slice(0, 10)}...)`);
      }
    } finally {
      setRotatingSecret(false);
    }
  };

  return (
    <div className="space-y-6">
      {killSwitchLocked && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-sm font-medium text-rose-700 dark:text-rose-200">
            <AlertOctagon className="w-5 h-5 shrink-0" />
            <span>Kill switch is active. All new copier entries are blocked until explicitly unlocked.</span>
          </div>
          <button
            type="button"
            onClick={onUnlockKillSwitch}
            className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
          >
            Re-Arm Copier
          </button>
        </div>
      )}

      {isSessionLockedOut && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              Personal Session Cool-Down Lockout Active —{' '}
              <span className="font-mono font-bold tabular-nums">
                {Math.floor(lockoutRemainingSec / 60)}m {String(lockoutRemainingSec % 60).padStart(2, '0')}s
              </span>{' '}
              remaining. New entries blocked; exit &amp; flatten remain active.
            </span>
          </div>
          {onSetSessionLockout && (
            <button
              type="button"
              onClick={() => onSetSessionLockout(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 whitespace-nowrap shrink-0"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>End Lockout Early</span>
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Master Order Ticket + Risk Gate */}
        <div className="lg:col-span-7 pg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Multi-Asset Rule-Aware Trade Copier
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {spec.assetClass} · {effectiveSymbol} @{' '}
                {activeSymbolPrice.toLocaleString('en-US', {
                  minimumFractionDigits: spec.decimals,
                  maximumFractionDigits: spec.decimals,
                })}{' '}
                · ${effectiveTickValue}/tick
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
                <button
                  type="button"
                  onClick={() => onChangeCopierMode('cloud')}
                  className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                    copierMode === 'cloud'
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  Cloud Engine
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCopierMode('local')}
                  disabled={DEMO_MODE}
                  className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                    copierMode === 'local'
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {DEMO_MODE ? 'Local Bridge (Live Beta)' : 'Local Bridge (<1ms)'}
                </button>
              </div>
              <Shield className="w-5 h-5 text-emerald-500 shrink-0" />
            </div>
          </div>

          {copierMode === 'local' && (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-sky-500/5 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                  Local Workstation Bridge URL:
                </span>
                <input
                  type="text"
                  value={localBridgeUrl}
                  onChange={(e) => onChangeLocalBridgeUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8787"
                  className="flex-1 min-w-[160px] rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1 font-mono text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleTestBridgePing()}
                  className="rounded border border-emerald-500/40 bg-white dark:bg-[#18181C] px-2.5 py-1 font-semibold text-sky-600 dark:text-sky-300 hover:bg-emerald-500/10 whitespace-nowrap"
                >
                  Test Local Ping
                </button>
                <a
                  href="/api/bridge/download"
                  download="proguard-local-bridge.mjs"
                  className="rounded pg-btn-primary px-2.5 py-1 font-semibold  whitespace-nowrap"
                >
                  Download Bridge (.mjs)
                </a>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Run <code className="font-mono">node proguard-local-bridge.mjs</code> on your trading PC for &lt;1ms localhost ATI forwarding.</span>
                {bridgePing && <span className="font-mono font-semibold text-sky-600 dark:text-sky-300">{bridgePing}</span>}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmitOrder} className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Symbol (All Classes)
                </label>
                <select
                  value={symbol}
                  onChange={(e) => handleSelectSymbol(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 text-sm text-slate-900 dark:text-white"
                >
                  {ASSET_CLASSES.map((cls) => (
                    <optgroup key={cls} label={cls}>
                      {INSTRUMENTS.filter((i) => i.assetClass === cls).map((inst) => (
                        <option key={inst.symbol} value={inst.symbol}>
                          {inst.symbol} — {inst.name} (${inst.tickValue}/tick)
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <option value="__CUSTOM__">Custom Symbol...</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Direction</label>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#18181C] border border-zinc-900/[0.08] dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setSide('buy')}
                    className={`py-1.5 text-xs font-semibold rounded-md ${
                      side === 'buy'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Buy
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide('sell')}
                    className={`py-1.5 text-xs font-semibold rounded-md ${
                      side === 'sell'
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Sell
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  Qty ({spec.unitLabel})
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={qty}
                  onChange={(e) => setQty(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-sm font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Setup Tag</label>
                <select
                  value={setup}
                  onChange={(e) => setSetup(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-sm text-slate-900 dark:text-white"
                >
                  <option value="ORB">ORB</option>
                  <option value="VWAP Reclaim">VWAP Reclaim</option>
                  <option value="London Breakout">London Breakout</option>
                  <option value="0DTE Momentum">0DTE Momentum</option>
                  <option value="Range Fade">Range Fade</option>
                  <option value="FOMO Chase">FOMO Chase</option>
                </select>
              </div>
            </div>

            {isCustom && (
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3 text-xs">
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Custom Ticker / Contract</label>
                  <input
                    type="text"
                    value={customTicker}
                    onChange={(e) => setCustomTicker(e.target.value)}
                    placeholder="e.g. NVDA 150C, XAUUSD, ZN"
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Tick Value ($/tick)</label>
                  <input
                    type="number"
                    min={0.01}
                    step={0.01}
                    value={customTickValue}
                    onChange={(e) => setCustomTickValue(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attachStop}
                    onChange={(e) => setAttachStop(e.target.checked)}
                    className="rounded border-slate-400 accent-sky-600"
                  />
                  <span>Stop Loss (ticks)</span>
                </label>
                {attachStop && (
                  <input
                    type="number"
                    min={4}
                    max={500}
                    value={stopTicks}
                    onChange={(e) => setStopTicks(Number(e.target.value))}
                    className="w-20 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white"
                  />
                )}
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isExit}
                    onChange={(e) => setIsExit(e.target.checked)}
                    className="rounded border-slate-400 accent-sky-600"
                  />
                  <span>Exit / Reduce Only</span>
                </label>
                <select
                  aria-label="Copy group target"
                  value={copyGroup}
                  onChange={(e) => setCopyGroup(e.target.value as 'all' | 'eval' | 'funded')}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                >
                  <option value="all">Group: All Active ({accounts.length})</option>
                  <option value="eval">Group: Evaluations Only</option>
                  <option value="funded">Group: Funded PAs Only</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={isSessionLockedOut && !isExit}
                className="rounded-lg pg-btn-primary px-5 py-2.5 text-sm font-semibold  disabled:opacity-50 min-h-[44px] whitespace-nowrap shrink-0"
              >
                {isSessionLockedOut && !isExit ? 'Entries Locked Out' : 'Execute Through Gate'}
              </button>
            </div>
          </form>

          {/* Pre-Trade Follower Fan-Out Preview */}
          <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Pre-Trade Scaled Fan-Out Preview
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                {previewFanOut.filter((p) => p.active).length}/{previewFanOut.length} accounts armed
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
              {previewFanOut.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-white truncate">{row.accountName}</div>
                    <div className="font-mono text-slate-500 dark:text-slate-400">
                      {row.broker} · {row.multiplier}x · ${row.roomDollars} left
                    </div>
                  </div>
                  <span
                    className={`font-mono font-semibold shrink-0 ${
                      row.active ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {row.active ? `${row.projectedQty}x Ready` : row.note}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {!DEMO_MODE && ownerUid && (
            <RecentPaperOrders key={ownerUid} accountNames={new Map(accounts.map((account) => [account.id, account.accountName]))} />
          )}

          {/* Last Gate Results */}
          {lastResults.length > 0 && (
            <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-2">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Last Execution Gate Decisions
              </div>
              <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
                {lastResults.map((r) => (
                  <div key={r.accountId} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <span className="font-medium text-slate-900 dark:text-white">{r.accountName}</span>
                    <div className="flex items-center gap-3 text-right">
                      <span className="text-slate-500 dark:text-slate-400">{r.reason}</span>
                      <span
                        className={`font-mono font-semibold uppercase ${
                          r.decision === 'allow'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : r.decision === 'reduce'
                            ? 'text-amber-600 dark:text-amber-400'
                            : r.decision === 'skip'
                            ? 'text-slate-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {r.decision} ({r.qty})
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Discipline Guard + Safe Position Sizer */}
        <div className="lg:col-span-5 space-y-6">
          <div className="pg-surface p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Tilt &amp; Discipline Guard
              </h3>
              <span
                className={`text-xs font-semibold ${
                  discipline.lockReason || discipline.cooldownActive
                    ? 'text-rose-500'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {discipline.lockReason ? 'Locked' : discipline.cooldownActive ? 'Cooldown' : 'Clear to Trade'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Trades Today</div>
                <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {discipline.dayTrades} / {disciplineRules.maxTradesPerDay}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Loss Streak</div>
                <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {discipline.lossStreak} / {disciplineRules.maxConsecutiveLosses}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Day Peak P&amp;L</div>
                <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  ${discipline.dayPeak.toFixed(0)}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
              {dailyRulesLocked && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  <span className="inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    <span>Daily rules locked — no edits allowed until tomorrow</span>
                  </span>
                  {onOpenDailyRitual && (
                    <button
                      type="button"
                      onClick={onOpenDailyRitual}
                      className="hover:underline font-semibold whitespace-nowrap"
                    >
                      View Contract
                    </button>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Daily Profit Lock ($)</label>
                  <input
                    type="number"
                    disabled={dailyRulesLocked}
                    value={disciplineRules.dailyProfitLock ?? 1500}
                    onChange={(e) => {
                      if (!dailyRulesLocked) {
                        onUpdateDisciplineRules({ ...disciplineRules, dailyProfitLock: Number(e.target.value) });
                      }
                    }}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white disabled:opacity-65 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Max Trades / Day</label>
                  <input
                    type="number"
                    disabled={dailyRulesLocked}
                    value={disciplineRules.maxTradesPerDay}
                    onChange={(e) => {
                      if (!dailyRulesLocked) {
                        onUpdateDisciplineRules({ ...disciplineRules, maxTradesPerDay: Number(e.target.value) });
                      }
                    }}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white disabled:opacity-65 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            {onSetSessionLockout && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Self-Lockout Timer:</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSetSessionLockout(15)}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    15m Lock
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetSessionLockout(60)}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    1h Lock
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetSessionLockout(480)}
                    className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 whitespace-nowrap"
                  >
                    End Session
                  </button>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {Object.keys(templateBindings).length}/{accounts.length}
                </span>{' '}
                accounts guarded by Risk Templates ({riskTemplates.length} presets
                {sessionLockStarted ? ' · Mid-Session Locked' : ''})
              </div>
              {onOpenTemplatesTab && (
                <button
                  type="button"
                  onClick={onOpenTemplatesTab}
                  className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline whitespace-nowrap"
                >
                  Manage Risk Templates
                </button>
              )}
            </div>
          </div>

          <div className="pg-surface p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Safe Position Sizer</h3>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">Account</label>
                <select
                  value={selectedSizerAcct?.id ?? ''}
                  onChange={(e) => setSizerAccountId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">Stop (ticks)</label>
                <input
                  type="number"
                  min={1}
                  value={sizerStopTicks}
                  onChange={(e) => setSizerStopTicks(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">Tick ($)</label>
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  value={sizerTickValue}
                  onChange={(e) => setSizerTickValue(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Max Safe Size ({Math.round((selectedSizerAcct?.safetyPct ?? 0.85) * 100)}% buffer)
              </span>
              <span className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {sizerOut.contracts} {spec.unitLabel} (${sizerOut.totalRisk} risk)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Cross-Account Exposure Stress Test + TradingView Webhook Gate */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="pg-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Multi-Asset Exposure Stress Test
              </h3>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <select
                aria-label="Filter stress test symbol"
                value={stressRootFilter}
                onChange={(e) => setStressRootFilter(e.target.value)}
                className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 text-slate-900 dark:text-white"
              >
                <option value="ALL">All Symbols</option>
                {Array.from(new Set(accounts.map((a) => a.symbol))).map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
              </select>
              <span className="text-slate-500">Shock (%):</span>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.25}
                value={stressShockPct}
                onChange={(e) => setStressShockPct(Number(e.target.value))}
                className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Simulates a {stressShockPct}% adverse price move across Futures, Commodities, Forex, Options, and Crypto. Reconciler:{' '}
            <span className="font-semibold">
              {reconcileIssues.length === 0 ? 'All followers in sync' : `${reconcileIssues.length} drift notice(s)`}
            </span>
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                  <th className="py-2 text-left font-medium">Account</th>
                  <th className="py-2 text-left font-medium">Symbol</th>
                  <th className="py-2 text-right font-medium">Pos</th>
                  <th className="py-2 text-right font-medium">Stressed Equity</th>
                  <th className="py-2 text-right font-medium">Stressed Limit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
                {stress.perAccount.map((row) => (
                  <tr key={row.accountId}>
                    <td className="py-2 font-sans font-medium text-slate-900 dark:text-white">{row.accountName}</td>
                    <td className="py-2 text-left text-slate-500 dark:text-slate-400">
                      {row.symbol} · {row.assetClass}
                    </td>
                    <td className="py-2 text-right text-slate-700 dark:text-slate-300">{row.position}</td>
                    <td className="py-2 text-right text-slate-700 dark:text-slate-300">
                      ${row.stressedEquity.toLocaleString()}
                    </td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        row.atRisk ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {row.stressUsedPct}% {row.atRisk ? '(AT RISK)' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="pg-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                TradingView Webhook Gate
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const template = JSON.stringify(
                    {
                      secret: tvSecret,
                      id: '{{timenow}}',
                      symbol: '{{ticker}}',
                      action: '{{strategy.order.action}}',
                      qty: 1,
                      stop_ticks: attachStop ? stopTicks : 20,
                      tick_value: effectiveTickValue,
                    },
                    null,
                    2
                  );
                  navigator.clipboard?.writeText(template);
                  setCopiedPayload(true);
                  setTimeout(() => setCopiedPayload(false), 1800);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
              >
                {copiedPayload ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedPayload ? 'Copied JSON' : 'Copy TV Payload'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`${window.location.origin}/api/webhook/tradingview`);
                  setCopiedWebhook(true);
                  setTimeout(() => setCopiedWebhook(false), 1800);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedWebhook ? 'Copied URL' : 'Copy Endpoint URL'}</span>
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            External alerts for any symbol (Futures, Forex, Commodities, Options, Crypto) are validated with constant-time HMAC secret comparison.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={tvSecret}
              onChange={(e) => setTvSecret(e.target.value)}
              aria-label="Webhook secret"
              className="flex-1 min-w-[160px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
            />
            <button
              type="button"
              disabled={rotatingSecret}
              onClick={() => void handleRotateWebhookSecret()}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {rotatingSecret ? 'Rotating...' : 'Rotate Secret'}
            </button>
            <button
              type="button"
              onClick={() => void handleTestWebhook()}
              className="rounded-lg bg-slate-900 dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:opacity-90 whitespace-nowrap shrink-0"
            >
              Send Test Alert
            </button>
          </div>
          {tvResponse && (
            <pre className="rounded-lg bg-slate-100 dark:bg-slate-950 border border-zinc-900/[0.08] dark:border-white/[0.08] p-3 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto">
              {tvResponse}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
