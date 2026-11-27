import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
} from 'lucide-react';
import { INSTRUMENTS } from '../engine/instruments';
import { formatDateTime12h, formatEtHmInPrefs, formatHm12h, formatTimeWithTz, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import {
  AccountTemplateBinding,
  computeAccountSessionStats,
  getEtClockTime,
  isAccountMidSessionLocked,
  isTemplateMidSessionLocked,
  isWithinTradingWindowEt,
  RiskTemplate,
  SymbolRestrictionMode,
} from '../engine/riskTemplates';
import { LedgerEntryRecord, TradingAccount } from '../engine/types';

interface RiskTemplatesViewProps {
  templates: RiskTemplate[];
  bindings: Record<string, AccountTemplateBinding>;
  accounts: TradingAccount[];
  ledger: LedgerEntryRecord[];
  sessionLockStarted: boolean;
  sessionStartMs: number;
  onSaveTemplate: (template: RiskTemplate) => Promise<{ ok: boolean; error?: string }>;
  onDeleteTemplate: (templateId: string) => Promise<{ ok: boolean; error?: string }>;
  onApplyTemplate: (templateId: string, accountIds: string[]) => Promise<{ ok: boolean; applied: number; blocked: number; message?: string }>;
  onUnapplyAccounts: (accountIds: string[]) => Promise<{ ok: boolean; message?: string }>;
  onToggleSessionLock: (locked: boolean, resetWindow?: boolean) => Promise<void>;
}

const SYMBOL_CHOICES = INSTRUMENTS.map((i) => i.symbol);

export const RiskTemplatesView: React.FC<RiskTemplatesViewProps> = ({
  templates,
  bindings,
  accounts,
  ledger,
  sessionLockStarted,
  sessionStartMs,
  onSaveTemplate,
  onDeleteTemplate,
  onApplyTemplate,
  onUnapplyAccounts,
  onToggleSessionLock,
}) => {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(templates[0]?.id || '');
  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );

  const [draft, setDraft] = useState<RiskTemplate | null>(selectedTemplate ?? null);
  const [targetIds, setTargetIds] = useState<string[]>(() => (accounts[0] ? [accounts[0].id] : []));
  const [statusFeedback, setStatusFeedback] = useState<{ text: string; tone: 'ok' | 'warn' | 'bad' } | null>(null);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (selectedTemplate) {
      setDraft({ ...selectedTemplate, allowedSymbols: [...selectedTemplate.allowedSymbols] });
    }
  }, [selectedTemplate]);

  useEffect(() => {
    const validIds = new Set(accounts.map((a) => a.id));
    setTargetIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      return kept.length > 0 ? kept : accounts[0] ? [accounts[0].id] : [];
    });
  }, [accounts]);

  const timePrefs = useTimePrefs();
  const activeClock = formatTimeWithTz(new Date(), {
    timeZone: timePrefs.timeZone,
    timeFormat: timePrefs.timeFormat,
  });
  const activeTzAbbr = getTimeZoneAbbr(timePrefs.timeZone);

  const templateLock = useMemo(() => {
    if (!selectedTemplate) return { locked: false, boundCount: 0, lockedAccountNames: [] as string[], reason: undefined };
    return isTemplateMidSessionLocked(selectedTemplate, accounts, bindings, ledger, sessionStartMs, sessionLockStarted);
  }, [selectedTemplate, accounts, bindings, ledger, sessionStartMs, sessionLockStarted]);

  const accountStatsMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof computeAccountSessionStats>> = {};
    for (const acct of accounts) {
      map[acct.id] = computeAccountSessionStats(acct, ledger, sessionStartMs);
    }
    return map;
  }, [accounts, ledger, sessionStartMs]);

  const anyOpenPositions = useMemo(() => accounts.some((a) => a.position !== 0), [accounts]);
  const anyBoundActive = useMemo(
    () =>
      accounts.some((a) => {
        const b = bindings[a.id];
        if (!b) return false;
        const t = templates.find((tpl) => tpl.id === b.templateId);
        return isAccountMidSessionLocked(a, t, accountStatsMap[a.id], sessionLockStarted).locked;
      }),
    [accounts, bindings, templates, accountStatsMap, sessionLockStarted]
  );

  const uniqueFirms = useMemo(() => Array.from(new Set(accounts.map((a) => a.firm))), [accounts]);

  const selectByCount = (count: number) => {
    const unlocked = accounts.filter((a) => {
      const b = bindings[a.id];
      const t = b ? templates.find((tpl) => tpl.id === b.templateId) : undefined;
      return !isAccountMidSessionLocked(a, t, accountStatsMap[a.id], sessionLockStarted).locked;
    });
    const pool = unlocked.length >= count ? unlocked : accounts;
    setTargetIds(pool.slice(0, count).map((a) => a.id));
  };

  const selectGroup = (predicate: (a: TradingAccount) => boolean) => {
    setTargetIds(accounts.filter(predicate).map((a) => a.id));
  };

  const toggleTargetAccount = (id: string) => {
    setTargetIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setStatusFeedback(null);
    const res = await onSaveTemplate(draft);
    setSaving(false);
    if (res.ok) {
      setStatusFeedback({ text: `Saved template "${draft.name}".`, tone: 'ok' });
    } else {
      setStatusFeedback({ text: res.error || 'Could not save template.', tone: 'bad' });
    }
  };

  const handleCreateNewTemplate = () => {
    const id = `tpl-${Date.now()}`;
    const fresh: RiskTemplate = {
      id,
      name: 'Custom Risk Setup',
      description: 'Reusable multi-account risk template.',
      dailyLossLimitUsd: 750,
      sessionLossLimitUsd: 500,
      dailyProfitTargetUsd: 1500,
      perPositionLossLimitUsd: 200,
      perPositionProfitTargetUsd: 450,
      maxTradesPerDay: 6,
      maxContractsPerPosition: 2,
      maxConsecutiveLosses: 2,
      cooldownMinutes: 15,
      enforceTradingWindow: true,
      tradingWindowStartEt: '09:30',
      tradingWindowEndEt: '15:45',
      symbolPolicy: 'micros_only',
      allowedSymbols: ['MNQ', 'MES', 'MGC', 'MCL'],
      preventMicroMiniMismatch: true,
      lockWhenTradingStarts: true,
      isPreset: false,
      updatedAt: new Date().toISOString().slice(0, 19) + 'Z',
    };
    void onSaveTemplate(fresh).then((res) => {
      if (res.ok) {
        setSelectedTemplateId(id);
        setDraft(fresh);
        setStatusFeedback({ text: 'Created new editable risk template.', tone: 'ok' });
      }
    });
  };

  const handleCloneTemplate = () => {
    if (!draft) return;
    const id = `tpl-${Date.now()}`;
    const cloned: RiskTemplate = {
      ...draft,
      id,
      name: `${draft.name} (Copy)`,
      isPreset: false,
      updatedAt: new Date().toISOString().slice(0, 19) + 'Z',
    };
    void onSaveTemplate(cloned).then((res) => {
      if (res.ok) {
        setSelectedTemplateId(id);
        setDraft(cloned);
        setStatusFeedback({ text: `Cloned into editable template "${cloned.name}".`, tone: 'ok' });
      }
    });
  };

  const handleApplyToIds = async (ids: string[], label: string) => {
    if (!selectedTemplate) return;
    if (ids.length === 0) {
      setStatusFeedback({ text: 'Select at least 1 account first.', tone: 'warn' });
      return;
    }
    setApplying(true);
    const res = await onApplyTemplate(selectedTemplate.id, ids);
    setApplying(false);
    setStatusFeedback({
      text:
        res.message ||
        `Applied "${selectedTemplate.name}" to ${res.applied} account(s)${
          res.blocked > 0 ? ` (${res.blocked} skipped — mid-session locked)` : ''
        } (${label}).`,
      tone: res.blocked > 0 && res.applied === 0 ? 'bad' : res.blocked > 0 ? 'warn' : 'ok',
    });
  };

  return (
    <div className="space-y-6">
      {/* Top Session Lock & Control Bar */}
      <div className="pg-surface p-4 lg:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          {anyBoundActive || sessionLockStarted ? (
            <Lock className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
          ) : (
            <Unlock className="w-5 h-5 text-emerald-500 mt-0.5 shrink-0" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Reusable Risk Templates — One-Click Account Protection
              </h2>
              <span
                className={`text-xs font-semibold ${
                  anyBoundActive || sessionLockStarted ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {anyBoundActive || sessionLockStarted ? 'Session Locked (No Mid-Session Edits)' : 'Pre-Session Unlocked'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Define your complete risk setup once and apply it in one click to 1 account, 2 accounts, 3 accounts, custom groups, or all accounts. Templates automatically lock once trading starts.
              <span className="ml-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">Clock: {activeClock}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onToggleSessionLock(true, false)}
            disabled={sessionLockStarted}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Start &amp; Lock Session</span>
          </button>
          <button
            type="button"
            disabled={anyOpenPositions}
            title={anyOpenPositions ? 'Flatten all open positions before resetting session lock' : 'Reset session counters and unlock templates'}
            onClick={() => void onToggleSessionLock(false, true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset &amp; Unlock Session</span>
          </button>
          <button
            type="button"
            onClick={handleCreateNewTemplate}
            className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Template</span>
          </button>
        </div>
      </div>

      {statusFeedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center gap-2 ${
            statusFeedback.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : statusFeedback.tone === 'warn'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {statusFeedback.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusFeedback.text}</span>
        </div>
      )}

      {/* Main Split: Template Cards + One-Click Multi-Account Applier / Full Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Saved Templates + One-Click Apply Target Picker */}
        <div className="lg:col-span-5 space-y-6">
          <div className="pg-surface p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Saved Risk Templates ({templates.length})
                </h3>
              </div>
              <span className="text-[11px] text-slate-500">Click to inspect or apply</span>
            </div>

            <div className="space-y-2">
              {templates.map((tpl) => {
                const isSelected = tpl.id === selectedTemplate?.id;
                const lockInfo = isTemplateMidSessionLocked(tpl, accounts, bindings, ledger, sessionStartMs, sessionLockStarted);
                const winOk = !tpl.enforceTradingWindow || isWithinTradingWindowEt(new Date(), tpl.tradingWindowStartEt, tpl.tradingWindowEndEt).ok;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedTemplateId(tpl.id)}
                    className={`w-full text-left rounded-xl border p-3.5 transition-colors ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-500/10 dark:bg-emerald-500/10'
                        : 'border-zinc-900/[0.08] dark:border-white/[0.08] hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{tpl.name}</span>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          lockInfo.locked
                            ? 'text-amber-600 dark:text-amber-400'
                            : lockInfo.boundCount > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {lockInfo.locked
                          ? `Locked · ${lockInfo.boundCount} Acct`
                          : lockInfo.boundCount > 0
                          ? `Active · ${lockInfo.boundCount} Acct`
                          : 'Ready'}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      <span>Daily -${tpl.dailyLossLimitUsd}</span>
                      <span>·</span>
                      <span>Session -${tpl.sessionLossLimitUsd}</span>
                      <span>·</span>
                      <span>Max {tpl.maxContractsPerPosition} ct</span>
                      <span>·</span>
                      <span>{tpl.maxTradesPerDay} trades</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        {tpl.symbolPolicy === 'micros_only'
                          ? 'Micros Only'
                          : tpl.symbolPolicy === 'minis_only'
                          ? 'Minis Only'
                          : tpl.symbolPolicy === 'custom'
                          ? `Custom (${tpl.allowedSymbols.length})`
                          : 'All Symbols'}
                      </span>
                      <span>·</span>
                      <span className={winOk ? '' : 'text-amber-600 dark:text-amber-400 font-medium'}>
                        {tpl.enforceTradingWindow
                          ? `${formatEtHmInPrefs(tpl.tradingWindowStartEt, {
                              timeZone: timePrefs.timeZone,
                              timeFormat: timePrefs.timeFormat,
                            })}–${formatEtHmInPrefs(tpl.tradingWindowEndEt, {
                              timeZone: timePrefs.timeZone,
                              timeFormat: timePrefs.timeFormat,
                            })} ${activeTzAbbr}`
                          : '24h Window'}
                      </span>
                      {tpl.preventMicroMiniMismatch && (
                        <>
                          <span>·</span>
                          <span>Micro/Mini Guard</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* One-Click Multi-Account & Group Applier */}
          {selectedTemplate && (
            <div className="pg-surface p-4 space-y-3.5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  One-Click Apply: Individual, 2, 3, Group, or All
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Choose any single account, 2 accounts, 3 accounts, a group, or every account at once.
                </p>
              </div>

              {/* Count Presets: 1, 2, 3, All + Group Presets */}
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Quick Selection Presets</div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => selectByCount(1)}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    1 Account
                  </button>
                  <button
                    type="button"
                    disabled={accounts.length < 2}
                    onClick={() => selectByCount(2)}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    2 Accounts
                  </button>
                  <button
                    type="button"
                    disabled={accounts.length < 3}
                    onClick={() => selectByCount(3)}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    3 Accounts
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetIds(accounts.map((a) => a.id))}
                    className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap"
                  >
                    All ({accounts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      selectGroup(
                        (a) =>
                          a.accountType.toLowerCase().includes('funded') ||
                          a.accountName.toLowerCase().includes('pa') ||
                          a.accountName.toLowerCase().includes('xfa')
                      )
                    }
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Funded Group
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      selectGroup(
                        (a) =>
                          a.accountType.toLowerCase().includes('eval') ||
                          a.accountName.toLowerCase().includes('combine') ||
                          a.accountName.toLowerCase().includes('challenge')
                      )
                    }
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Eval Group
                  </button>
                  {uniqueFirms.map((firm) => (
                    <button
                      key={firm}
                      type="button"
                      onClick={() => selectGroup((a) => a.firm === firm)}
                      className="rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {firm.split(' ')[0]} ({accounts.filter((a) => a.firm === firm).length})
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setTargetIds([])}
                    className="rounded-md border border-zinc-900/[0.08] dark:border-white/[0.08] px-2.5 py-1 text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {/* Account Checkboxes (Individual or Custom 2/3/N Selection) */}
              <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] overflow-hidden">
                {accounts.map((acct) => {
                  const checked = targetIds.includes(acct.id);
                  const binding = bindings[acct.id];
                  const boundTpl = binding ? templates.find((t) => t.id === binding.templateId) : undefined;
                  const acctLock = isAccountMidSessionLocked(acct, boundTpl, accountStatsMap[acct.id], sessionLockStarted);
                  return (
                    <label
                      key={acct.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/40"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTargetAccount(acct.id)}
                          className="accent-sky-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">{acct.accountName}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {acct.firm} · {acct.symbol} · {boundTpl ? `Bound: ${boundTpl.name}` : 'No template bound'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {acctLock.locked && (
                          <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Locked</span>
                        )}
                        <button
                          type="button"
                          disabled={applying || acctLock.locked}
                          onClick={(e) => {
                            e.preventDefault();
                            void handleApplyToIds([acct.id], acct.accountName);
                          }}
                          className="rounded border border-emerald-500/40 px-2 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40 whitespace-nowrap"
                        >
                          1-Click
                        </button>
                      </div>
                    </label>
                  );
                })}
              </div>

              {/* 1-Click Apply Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={applying || targetIds.length === 0}
                  onClick={() => void handleApplyToIds(targetIds, `${targetIds.length} selected`)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-40 px-3 py-2.5 text-xs font-semibold text-white whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Apply to Selected ({targetIds.length})</span>
                </button>
                <button
                  type="button"
                  disabled={applying || accounts.length === 0}
                  onClick={() => void handleApplyToIds(accounts.map((a) => a.id), 'All accounts')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-3 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Apply to All ({accounts.length})</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Complete Template Rule Builder / Editor */}
        {draft && (
          <form onSubmit={(e) => void handleSave(e)} className="lg:col-span-7 pg-surface p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-zinc-900/[0.08] dark:border-white/[0.08]">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-emerald-500 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Template Ruleset Configuration
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    All rules below execute automatically on order entry and every live market tick.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCloneTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Clone Template</span>
                </button>
                <button
                  type="button"
                  disabled={templateLock.locked || templates.length <= 1}
                  onClick={() =>
                    void onDeleteTemplate(draft.id).then((res) => {
                      if (res.ok) {
                        const fallback = templates.find((t) => t.id !== draft.id);
                        if (fallback) setSelectedTemplateId(fallback.id);
                        setStatusFeedback({ text: `Deleted template "${draft.name}".`, tone: 'ok' });
                      } else {
                        setStatusFeedback({ text: res.error || 'Unable to delete template.', tone: 'bad' });
                      }
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-40 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>

            {templateLock.locked && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>{templateLock.reason}</span>
                </div>
                <button
                  type="button"
                  onClick={handleCloneTemplate}
                  className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-500 whitespace-nowrap"
                >
                  Clone to Edit Copy
                </button>
              </div>
            )}

            <fieldset disabled={templateLock.locked} className="space-y-5 disabled:opacity-75">
              {/* Name & Description */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Template Name</label>
                  <input
                    type="text"
                    required
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Summary Note</label>
                  <input
                    type="text"
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Section 1: Daily, Session & Per-Position Loss/Profit Targets */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  01. Daily, Session &amp; Per-Position Loss / Profit Limits
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-500 mb-1">Daily Loss Limit ($)</label>
                    <input
                      type="number"
                      min={50}
                      step={25}
                      value={draft.dailyLossLimitUsd}
                      onChange={(e) => setDraft({ ...draft, dailyLossLimitUsd: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Session Loss Limit ($)</label>
                    <input
                      type="number"
                      min={50}
                      step={25}
                      value={draft.sessionLossLimitUsd}
                      onChange={(e) => setDraft({ ...draft, sessionLossLimitUsd: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Daily Profit Target ($)</label>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      value={draft.dailyProfitTargetUsd ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setDraft({ ...draft, dailyProfitTargetUsd: v > 0 ? v : null });
                      }}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Per-Position Max Loss ($)</label>
                    <input
                      type="number"
                      min={0}
                      step={25}
                      value={draft.perPositionLossLimitUsd ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setDraft({ ...draft, perPositionLossLimitUsd: v > 0 ? v : null });
                      }}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-rose-600 dark:text-rose-400"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Per-Position Profit Target ($)</label>
                    <input
                      type="number"
                      min={0}
                      step={25}
                      value={draft.perPositionProfitTargetUsd ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setDraft({ ...draft, perPositionProfitTargetUsd: v > 0 ? v : null });
                      }}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-emerald-600 dark:text-emerald-400"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Trade Count, Max Contracts & Loss Streak Cooldown */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  02. Total Trades Limit, Contract Caps &amp; Loss-Streak Cooldown
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-500 mb-1">Max Trades / Day</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={draft.maxTradesPerDay}
                      onChange={(e) => setDraft({ ...draft, maxTradesPerDay: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Max Contracts / Pos</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={draft.maxContractsPerPosition}
                      onChange={(e) => setDraft({ ...draft, maxContractsPerPosition: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Consecutive Losses</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={draft.maxConsecutiveLosses}
                      onChange={(e) => setDraft({ ...draft, maxConsecutiveLosses: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Cooldown (Minutes)</label>
                    <input
                      type="number"
                      min={1}
                      max={480}
                      value={draft.cooldownMinutes}
                      onChange={(e) => setDraft({ ...draft, cooldownMinutes: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Trading Window Restrictions & Symbol Guard */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  03. Trading Window (ET) &amp; Symbol Restrictions (No Micro-Mini Mistakes)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
                  <label className="flex items-center gap-2 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.enforceTradingWindow}
                      onChange={(e) => setDraft({ ...draft, enforceTradingWindow: e.target.checked })}
                      className="accent-sky-600"
                    />
                    <span className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200 font-medium">
                      <Clock className="w-3.5 h-3.5 text-emerald-500" />
                      Enforce ET Window
                    </span>
                  </label>
                  <div>
                    <label className="block text-slate-500 mb-1">
                      Window Start (ET rule) ·{' '}
                      <span className="font-mono">
                        {formatEtHmInPrefs(draft.tradingWindowStartEt, {
                          includeTz: true,
                          timeZone: timePrefs.timeZone,
                          timeFormat: timePrefs.timeFormat,
                        })}
                      </span>
                    </label>
                    <input
                      type="time"
                      disabled={!draft.enforceTradingWindow}
                      value={draft.tradingWindowStartEt}
                      onChange={(e) => setDraft({ ...draft, tradingWindowStartEt: e.target.value })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">
                      Window End (ET rule) ·{' '}
                      <span className="font-mono">
                        {formatEtHmInPrefs(draft.tradingWindowEndEt, {
                          includeTz: true,
                          timeZone: timePrefs.timeZone,
                          timeFormat: timePrefs.timeFormat,
                        })}
                      </span>
                    </label>
                    <input
                      type="time"
                      disabled={!draft.enforceTradingWindow}
                      value={draft.tradingWindowEndEt}
                      onChange={(e) => setDraft({ ...draft, tradingWindowEndEt: e.target.value })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono tabular-nums text-slate-900 dark:text-white disabled:opacity-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-500 mb-1">Symbol Restriction Policy</label>
                    <select
                      value={draft.symbolPolicy}
                      onChange={(e) => setDraft({ ...draft, symbolPolicy: e.target.value as SymbolRestrictionMode })}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                    >
                      <option value="micros_only">Micros Only (MNQ, MES, MYM, M2K, MGC, MCL)</option>
                      <option value="minis_only">Standard Minis Only (NQ, ES, YM, RTY, GC, CL)</option>
                      <option value="custom">Custom Allowed Symbol Whitelist</option>
                      <option value="unrestricted">Unrestricted (All Supported Instruments)</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-3 py-2 cursor-pointer self-end">
                    <input
                      type="checkbox"
                      checked={draft.preventMicroMiniMismatch}
                      onChange={(e) => setDraft({ ...draft, preventMicroMiniMismatch: e.target.checked })}
                      className="accent-sky-600"
                    />
                    <span className="text-slate-800 dark:text-slate-200 font-medium">
                      Block Micro / Mini Mismatch (NQ↔MNQ, ES↔MES, GC↔MGC)
                    </span>
                  </label>
                </div>

                {draft.symbolPolicy === 'custom' && (
                  <div className="space-y-1.5 text-xs">
                    <div className="text-slate-500">Allowed Instruments</div>
                    <div className="flex flex-wrap gap-1.5">
                      {SYMBOL_CHOICES.map((sym) => {
                        const active = draft.allowedSymbols.includes(sym);
                        return (
                          <button
                            key={sym}
                            type="button"
                            onClick={() => {
                              const next = active
                                ? draft.allowedSymbols.filter((s) => s !== sym)
                                : [...draft.allowedSymbols, sym];
                              setDraft({ ...draft, allowedSymbols: next });
                            }}
                            className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'border-zinc-300 dark:border-zinc-700 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {sym}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-3 py-2.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.lockWhenTradingStarts}
                    onChange={(e) => setDraft({ ...draft, lockWhenTradingStarts: e.target.checked })}
                    className="accent-sky-600"
                  />
                  <span className="text-slate-800 dark:text-slate-200 font-medium">
                    Lock template automatically when trading starts (prevents mid-session edits or rule loosening)
                  </span>
                </label>
              </div>
            </fieldset>

            <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                Last updated: {formatDateTime12h(draft.updatedAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} {activeTzAbbr}
              </span>
              <button
                type="submit"
                disabled={saving || templateLock.locked}
                className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-40 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Risk Template'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Live Account Bindings & Enforcement Matrix */}
      <div className="pg-surface overflow-hidden">
        <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Active Account Template Bindings ({Object.keys(bindings).length}/{accounts.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every bound account enforces its template rules in real time on copier orders, manual entries, and tick-level SL/TP protection.
            </p>
          </div>
          {Object.keys(bindings).length > 0 && (
            <button
              type="button"
              onClick={() =>
                void onUnapplyAccounts(accounts.map((a) => a.id)).then((r) => {
                  setStatusFeedback({ text: r.message || 'Unbound unlocked accounts.', tone: r.ok ? 'ok' : 'warn' });
                })
              }
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Clear Unlocked Bindings
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2.5 text-left font-medium">Account</th>
                <th className="px-3 py-2.5 text-left font-medium">Symbol</th>
                <th className="px-3 py-2.5 text-left font-medium">Bound Template</th>
                <th className="px-3 py-2.5 text-right font-medium">Trades / Streak</th>
                <th className="px-3 py-2.5 text-left font-medium">Session Lock</th>
                <th className="px-3 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
              {accounts.map((acct) => {
                const b = bindings[acct.id];
                const boundTpl = b ? templates.find((t) => t.id === b.templateId) : undefined;
                const stats = accountStatsMap[acct.id];
                const acctLock = isAccountMidSessionLocked(acct, boundTpl, stats, sessionLockStarted);
                return (
                  <tr key={acct.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="px-3 py-2.5 font-sans">
                      <div className="font-semibold text-slate-900 dark:text-white">{acct.accountName}</div>
                      <div className="text-[11px] text-slate-500">{acct.firm}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">{acct.symbol}</td>
                    <td className="px-3 py-2.5 font-sans">
                      {boundTpl ? (
                        <div>
                          <div className="font-semibold text-emerald-600 dark:text-emerald-400">{boundTpl.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            Daily -${boundTpl.dailyLossLimitUsd} · Session -${boundTpl.sessionLossLimitUsd} · Max {boundTpl.maxContractsPerPosition} ct
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">Default Firm Rules Only</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {stats.tradesCount} {boundTpl ? `/ ${boundTpl.maxTradesPerDay}` : ''} · {stats.consecutiveLosses}L
                    </td>
                    <td className="px-3 py-2.5 font-sans">
                      {acctLock.locked ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                          <ShieldAlert className="w-3.5 h-3.5" /> Locked Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Unlocked
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans">
                      <div className="inline-flex items-center gap-1.5">
                        {selectedTemplate && (
                          <button
                            type="button"
                            disabled={acctLock.locked || applying}
                            onClick={() => void handleApplyToIds([acct.id], acct.accountName)}
                            className="rounded border border-emerald-500/40 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40 whitespace-nowrap"
                          >
                            Apply Selected
                          </button>
                        )}
                        {boundTpl && (
                          <button
                            type="button"
                            disabled={acctLock.locked}
                            onClick={() =>
                              void onUnapplyAccounts([acct.id]).then((r) => {
                                setStatusFeedback({
                                  text: r.message || `Removed template from ${acct.accountName}.`,
                                  tone: r.ok ? 'ok' : 'warn',
                                });
                              })
                            }
                            className="rounded border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
