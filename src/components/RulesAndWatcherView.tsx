import React, { useEffect, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import { BookCheck, CheckCircle2, Clock, FileSearch, Plus, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import { isVerifiedWithinHours, parseVerifiedTimestampMs } from '../engine/copierAndDiscipline';
import { nowVerifiedTimestampIso } from '../engine/defaultData';
import { formatTimeWithTz, useTimePrefs } from '../engine/timeFormat';
import { CopierPolicy, DrawdownType, FirmRuleRecord } from '../engine/types';

interface RulesAndWatcherViewProps {
  firmRules: FirmRuleRecord[];
  onQuarantineFirm: (firm: string, summary: string) => void;
  onApproveRule: (ruleId: string, updates: Partial<FirmRuleRecord>, reviewer: string) => void;
  onAddFirmRule?: (rule: Omit<FirmRuleRecord, 'id'>) => void;
  autoHourlyVerify?: boolean;
  onToggleAutoHourlyVerify?: (enabled: boolean) => void;
  lastHourlyRuleVerifyAt?: string | null;
  onVerifyAllRulesNow?: () => Promise<{
    scanned: number;
    changed: number;
    lastSweepAt?: string | null;
    nextSweepAt?: string | null;
  } | null>;
}

interface ExtractedDiff {
  field: string;
  old: string;
  new: string;
  quote: string;
  confidence: string;
}

function formatVerifiedAgeLabel(verifiedOn: string | null): string {
  const ts = parseVerifiedTimestampMs(verifiedOn);
  if (Number.isNaN(ts)) return 'Unverified';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Verified · Just now';
  if (diffMin < 60) return `Verified · ${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  return `Stale (${diffHrs}h ago)`;
}

export const RulesAndWatcherView: React.FC<RulesAndWatcherViewProps> = ({
  firmRules,
  onQuarantineFirm,
  onApproveRule,
  onAddFirmRule,
  autoHourlyVerify,
  onToggleAutoHourlyVerify,
  lastHourlyRuleVerifyAt,
  onVerifyAllRulesNow,
}) => {
  const timePrefs = useTimePrefs();
  const [selectedFirm, setSelectedFirm] = useState('Apex Trader Funding');
  const [removedText, setRemovedText] = useState('Max contracts on 50K Full: 10\nTrade copying allowed across accounts');
  const [addedText, setAddedText] = useState('Max contracts on 50K Full: 5\nTrade copying allowed only with 30% consistency rule');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiDiffs, setAiDiffs] = useState<ExtractedDiff[]>([]);
  const [approvedMaxContracts, setApprovedMaxContracts] = useState(5);
  const [scanningAll, setScanningAll] = useState(false);
  const [localAutoScanEnabled, setLocalAutoScanEnabled] = useState(true);
  const [lastScanSummary, setLastScanSummary] = useState('');
  const [sweepSchedule, setSweepSchedule] = useState<{ lastSweepAt: string | null; nextSweepAt: string | null }>({
    lastSweepAt: null,
    nextSweepAt: null,
  });
  const [snapshots, setSnapshots] = useState<Record<string, { hash: string; scannedAt: string; fetchedLive: boolean }>>({});
  const [showAddFirm, setShowAddFirm] = useState(false);
  const [newFirm, setNewFirm] = useState('');
  const [newAcctType, setNewAcctType] = useState('50K Evaluation');
  const [newBalance, setNewBalance] = useState(50000);
  const [newMaxDd, setNewMaxDd] = useState(2500);
  const [newDailyLoss, setNewDailyLoss] = useState(1000);
  const [newDdType, setNewDdType] = useState<DrawdownType>('trailing_eod');
  const [newMaxQty, setNewMaxQty] = useState(5);
  const [newCopierPolicy, setNewCopierPolicy] = useState<CopierPolicy>('allowed');
  const [newSourceUrl, setNewSourceUrl] = useState('https://');

  const autoScanEnabled = autoHourlyVerify ?? localAutoScanEnabled;
  const setAutoScanEnabled = onToggleAutoHourlyVerify ?? setLocalAutoScanEnabled;

  const refreshSnapshots = async () => {
    try {
      const r = await apiFetch('/api/rules/snapshots');
      if (!r.ok) return;
      const d = await r.json();
      if (d?.snapshots) setSnapshots(d.snapshots);
      if (d?.lastSweepAt || d?.nextSweepAt) {
        setSweepSchedule({
          lastSweepAt: d.lastSweepAt ?? null,
          nextSweepAt: d.nextSweepAt ?? null,
        });
      }
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    void refreshSnapshots();
  }, [lastHourlyRuleVerifyAt]);

  const handleScanAllFirms = async () => {
    setScanningAll(true);
    try {
      if (onVerifyAllRulesNow) {
        const res = await onVerifyAllRulesNow();
        if (res) {
          setLastScanSummary(
            `Verified ${res.scanned} firms at ${formatTimeWithTz(new Date(), {
              timeZone: timePrefs.timeZone,
              timeFormat: timePrefs.timeFormat,
            })} · ${
              res.changed === 0 ? 'All rulesets matched baseline' : `${res.changed} firm(s) quarantined`
            }`
          );
          if (res.lastSweepAt || res.nextSweepAt) {
            setSweepSchedule({
              lastSweepAt: res.lastSweepAt ?? null,
              nextSweepAt: res.nextSweepAt ?? null,
            });
          }
        }
      } else {
        const seen = new Set<string>();
        const uniqueFirms = firmRules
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
        const data = (await resp.json()) as {
          results?: Array<{ firm: string; changed: boolean; hash: string }>;
          lastSweepAt?: string | null;
          nextSweepAt?: string | null;
        };
        const results = Array.isArray(data.results) ? data.results : [];
        let changedCount = 0;
        for (const res of results) {
          if (res.changed) {
            changedCount += 1;
            onQuarantineFirm(res.firm, `Automated 1h watcher hash change (${res.hash})`);
          }
        }
        setLastScanSummary(
          `Verified ${results.length} firms at ${formatTimeWithTz(new Date(), {
            timeZone: timePrefs.timeZone,
            timeFormat: timePrefs.timeFormat,
          })} · ${
            changedCount === 0 ? 'All rulesets matched baseline' : `${changedCount} firm(s) quarantined`
          }`
        );
        if (data.lastSweepAt || data.nextSweepAt) {
          setSweepSchedule({
            lastSweepAt: data.lastSweepAt ?? null,
            nextSweepAt: data.nextSweepAt ?? null,
          });
        }
      }
      await refreshSnapshots();
    } finally {
      setScanningAll(false);
    }
  };

  useEffect(() => {
    if (onVerifyAllRulesNow || !autoScanEnabled) return;
    const t = window.setInterval(() => {
      void handleScanAllFirms();
    }, 3_600_000);
    return () => window.clearInterval(t);
  }, [autoScanEnabled, onVerifyAllRulesNow, firmRules]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTriggerWatcherAndAi = async () => {
    const added = addedText.split('\n').map((s) => s.trim()).filter(Boolean);
    const removed = removedText.split('\n').map((s) => s.trim()).filter(Boolean);
    onQuarantineFirm(selectedFirm, `${added.length} added, ${removed.length} removed lines detected`);

    setAiLoading(true);
    setAiError('');
    try {
      const resp = await apiFetch('/api/ai/review-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firm: selectedFirm, added, removed }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setAiDiffs(data.extracted || []);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI Rule Review failed');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Verified Prop Firm Rulebook Table (Spec 8.6) */}
      <div className="pg-surface overflow-hidden">
        <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BookCheck className="w-4 h-4 text-emerald-500" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Verified Prop Firm Rulebook (1-Hour Freshness Enforced)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Unverified, stale (&gt;1 hour), or quarantined rules automatically block new copier entries while keeping exits and auto-flatten active.
              {lastScanSummary && <span className="ml-2 font-mono text-emerald-600 dark:text-emerald-400">({lastScanSummary})</span>}
              {!lastScanSummary && sweepSchedule.nextSweepAt && (
                <span className="ml-2 inline-flex items-center gap-1 font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  <Clock className="w-3 h-3" />
                  Next 1h check:{' '}
                  {formatTimeWithTz(sweepSchedule.nextSweepAt, {
                    timeZone: timePrefs.timeZone,
                    timeFormat: timePrefs.timeFormat,
                  })}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={autoScanEnabled}
                onChange={(e) => setAutoScanEnabled(e.target.checked)}
                className="accent-sky-600"
              />
              <span>Auto-Verify (Every 1h)</span>
            </label>
            {onAddFirmRule && (
              <button
                type="button"
                onClick={() => setShowAddFirm((s) => !s)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-semibold text-sky-600 dark:text-sky-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showAddFirm ? 'Close' : 'Add Custom Firm'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={scanningAll}
              onClick={() => void handleScanAllFirms()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningAll ? 'animate-spin' : ''}`} />
              <span>{scanningAll ? 'Verifying...' : `Verify All ${firmRules.length} Rules Now`}</span>
            </button>
          </div>
        </div>

        {showAddFirm && onAddFirmRule && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newFirm.trim()) return;
              onAddFirmRule({
                firm: newFirm.trim(),
                accountType: newAcctType.trim() || 'Standard',
                startBalance: Number(newBalance),
                maxDrawdown: Number(newMaxDd),
                dailyLossLimit: Number(newDailyLoss),
                ddType: newDdType,
                lockAtStart: false,
                dailyBasis: 'equity',
                maxContracts: Number(newMaxQty),
                copierPolicy: newCopierPolicy,
                newsBlackoutMin: 5,
                consistencyPct: 0.3,
                minTradingDays: 5,
                profitTarget: Math.round(Number(newMaxDd) * 1.5),
                verifiedOn: nowVerifiedTimestampIso(),
                sourceUrl: newSourceUrl.trim() || 'https://example.com/rules',
                copierAck: newCopierPolicy !== 'banned',
                quarantined: false,
                lastDiffSummary: 'Custom rulebook added by trader.',
              });
              setNewFirm('');
              setShowAddFirm(false);
            }}
            className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 items-end text-xs"
          >
            <div>
              <label className="block text-slate-500 mb-1">Prop Firm Name</label>
              <input type="text" required value={newFirm} onChange={(e) => setNewFirm(e.target.value)} placeholder="e.g. Alpha Futures" className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Account Type</label>
              <input type="text" value={newAcctType} onChange={(e) => setNewAcctType(e.target.value)} placeholder="50K Evaluation" className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Account Size ($)</label>
              <input type="number" min={1000} value={newBalance} onChange={(e) => setNewBalance(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Max DD ($)</label>
              <input type="number" min={100} value={newMaxDd} onChange={(e) => setNewMaxDd(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Daily Limit ($)</label>
              <input type="number" min={100} value={newDailyLoss} onChange={(e) => setNewDailyLoss(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Max Qty</label>
              <input type="number" min={1} max={100} value={newMaxQty} onChange={(e) => setNewMaxQty(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">DD Type</label>
              <select value={newDdType} onChange={(e) => setNewDdType(e.target.value as DrawdownType)} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white">
                <option value="trailing_eod">Trailing EOD</option>
                <option value="trailing_intraday">Trailing Intraday</option>
                <option value="static">Static</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Copier</label>
              <select value={newCopierPolicy} onChange={(e) => setNewCopierPolicy(e.target.value as CopierPolicy)} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white">
                <option value="allowed">Allowed</option>
                <option value="conditional">Conditional</option>
                <option value="banned">Banned</option>
              </select>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <label className="block text-slate-500 mb-1">Rules URL</label>
              <input type="url" value={newSourceUrl} onChange={(e) => setNewSourceUrl(e.target.value)} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <button type="submit" className="w-full rounded-lg pg-btn-primary px-3 py-1.5 font-semibold  whitespace-nowrap">
                Save Rule
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2.5 text-left font-medium">Firm / Account</th>
                <th className="px-3 py-2.5 text-right font-medium">Balance</th>
                <th className="px-3 py-2.5 text-right font-medium">Max DD</th>
                <th className="px-3 py-2.5 text-right font-medium">Daily Limit</th>
                <th className="px-3 py-2.5 text-left font-medium">DD Type</th>
                <th className="px-3 py-2.5 text-right font-medium">Max Qty</th>
                <th className="px-3 py-2.5 text-left font-medium">Copier Policy</th>
                <th className="px-3 py-2.5 text-left font-medium">Verified On</th>
                <th className="px-3 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
              {firmRules.map((r) => {
                const fresh = isVerifiedWithinHours(r.verifiedOn, undefined, 1) && !r.quarantined;
                const ageLabel = formatVerifiedAgeLabel(r.verifiedOn);
                const snap = snapshots[r.firm];
                return (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="px-3 py-2.5 font-sans">
                      <div className="font-semibold text-slate-900 dark:text-white">{r.firm}</div>
                      <div className="text-[11px] text-slate-500">
                        {r.accountType}
                        {snap && (
                          <span className="ml-1.5 font-mono text-emerald-600 dark:text-emerald-400">
                            · {snap.fetchedLive ? 'Live Hash' : 'Baseline'} {snap.hash.slice(0, 8)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      ${r.startBalance.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      ${r.maxDrawdown.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      ${r.dailyLossLimit.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 font-sans text-slate-600 dark:text-slate-300">
                      {r.ddType.replace('_', ' ')}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-900 dark:text-white">{r.maxContracts}</td>
                    <td className="px-3 py-2.5 font-sans text-slate-700 dark:text-slate-300">{r.copierPolicy}</td>
                    <td className="px-3 py-2.5" title={r.verifiedOn ?? 'Unverified'}>
                      {fresh ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-sans font-semibold tabular-nums">
                          <CheckCircle2 className="w-3.5 h-3.5" /> {ageLabel}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-500 font-sans font-semibold tabular-nums">
                          <ShieldAlert className="w-3.5 h-3.5" /> {r.quarantined ? 'Quarantined' : ageLabel}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-sans">
                      <button
                        type="button"
                        onClick={() =>
                          onApproveRule(
                            r.id,
                            { verifiedOn: nowVerifiedTimestampIso(), quarantined: false, maxContracts: r.quarantined ? approvedMaxContracts : r.maxContracts },
                            'Human Trader Sign-Off'
                          )
                        }
                        className="rounded border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {r.quarantined ? 'Approve & Resume' : 'Re-Verify'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Rule Watcher + Gemini AI Reviewer */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <FileSearch className="w-5 h-5 text-emerald-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Rule Watcher &amp; Gemini AI Diff Reviewer
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Detects rules-page changes, quarantines the firm immediately, and uses Gemini to extract exact diffs for human sign-off.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={selectedFirm}
              onChange={(e) => setSelectedFirm(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              {Array.from(new Set(firmRules.map((r) => r.firm))).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleTriggerWatcherAndAi()}
              className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-4 py-2 text-xs font-semibold  disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{aiLoading ? 'Quarantining & Extracting...' : 'Scan Diff & Run AI Review'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Removed Lines</label>
            <textarea
              rows={3}
              value={removedText}
              onChange={(e) => setRemovedText(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-rose-600 dark:text-rose-300"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Added Lines</label>
            <textarea
              rows={3}
              value={addedText}
              onChange={(e) => setAddedText(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-emerald-700 dark:text-emerald-300"
            />
          </div>
        </div>

        {aiError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
            {aiError}
          </div>
        )}

        {aiDiffs.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-zinc-900/[0.08] dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                AI Extracted Proposal (Requires Human Confirmation)
              </span>
              <div className="flex items-center gap-2 text-xs">
                <label className="text-slate-500">Confirm Max Contracts:</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={approvedMaxContracts}
                  onChange={(e) => setApprovedMaxContracts(Number(e.target.value))}
                  className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500">
                    <th className="py-2 text-left font-medium">Field</th>
                    <th className="py-2 text-left font-medium">Old</th>
                    <th className="py-2 text-left font-medium">New</th>
                    <th className="py-2 text-left font-medium">Verbatim Quote</th>
                    <th className="py-2 text-right font-medium">Confidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
                  {aiDiffs.map((d, idx) => (
                    <tr key={idx}>
                      <td className="py-2 font-mono font-semibold text-slate-900 dark:text-white">{d.field}</td>
                      <td className="py-2 text-rose-500">{d.old}</td>
                      <td className="py-2 text-emerald-600 dark:text-emerald-400">{d.new}</td>
                      <td className="py-2 text-slate-600 dark:text-slate-300">{d.quote}</td>
                      <td className="py-2 text-right font-mono">{d.confidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
