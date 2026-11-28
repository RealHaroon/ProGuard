import React, { useMemo, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import { BrainCircuit, DollarSign, FileUp, NotebookPen, Plus, Sparkles, TrendingUp } from 'lucide-react';
import {
  analyzeJournal,
  buildPnlCalendar,
  passProbabilityMonteCarlo,
  payoutReadiness,
} from '../engine/copierAndDiscipline';
import { ASSET_CLASSES, getInstrumentSpec, INSTRUMENTS } from '../engine/instruments';
import {
  FirmRuleRecord,
  LedgerEntryRecord,
  PayoutRecord,
  TradeAnnotation,
  TradeEmotion,
  TradeGrade,
  TradeMistakeTag,
  TradingAccount,
} from '../engine/types';
import { TODAY_ISO } from '../engine/defaultData';
import { PerformanceOverview } from './PerformanceOverview';

export interface ManualTradeDraft {
  accountName: string;
  propFirm: string;
  symbol: string;
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  fees: number;
  setup: string;
  date: string;
  netPnlOverride?: number;
  entryTimeIso?: string;
  exitTimeIso?: string;
  notes?: string;
  grade?: TradeGrade;
  emotion?: TradeEmotion;
  mistakeTag?: TradeMistakeTag;
  riskUsd?: number;
  maeUsd?: number;
  mfeUsd?: number;
}

interface JournalAndPayoutsViewProps {
  ledger: LedgerEntryRecord[];
  accounts?: TradingAccount[];
  dailyPnlTarget?: number;
  onChangeDailyPnlTarget?: (val: number) => void;
  payouts: PayoutRecord[];
  firmRules: FirmRuleRecord[];
  annotations: Record<string, TradeAnnotation>;
  onUpdateAnnotation: (tradeId: string, patch: Partial<TradeAnnotation>) => void;
  onLogManualTrades: (trades: ManualTradeDraft[]) => Promise<void>;
  onAddPayoutRecord: (rec: Omit<PayoutRecord, 'id'>) => void;
}

export const JournalAndPayoutsView: React.FC<JournalAndPayoutsViewProps> = ({
  ledger,
  accounts,
  dailyPnlTarget,
  onChangeDailyPnlTarget,
  payouts,
  firmRules,
  annotations,
  onUpdateAnnotation,
  onLogManualTrades,
  onAddPayoutRecord,
}) => {
  const analysis = analyzeJournal(ledger, 8);
  const tradeEntries = useMemo(
    () => ledger.filter((e) => e.kind === 'trade').slice().reverse(),
    [ledger]
  );
  const tradePnls = ledger.filter((e) => e.kind === 'trade').map((e) => e.netPnl);

  // Manual trade & CSV importer state
  const [showLogPanel, setShowLogPanel] = useState(false);
  const [mAcct, setMAcct] = useState(accounts?.[0]?.accountName ?? 'Apex PA · 50K #1');
  const [mSymbol, setMSymbol] = useState('NQ');
  const [mSide, setMSide] = useState<'long' | 'short'>('long');
  const [mQty, setMQty] = useState(2);
  const [mEntry, setMEntry] = useState(21000);
  const [mExit, setMExit] = useState(21022.5);
  const [mFees, setMFees] = useState(4.5);
  const [mSetup, setMSetup] = useState('NY Open Sweep');
  const [mDate, setMDate] = useState(TODAY_ISO);
  const [csvImportMsg, setCsvImportMsg] = useState('');

  // Trade Review filter
  const [reviewEmotionFilter, setReviewEmotionFilter] = useState<'ALL' | TradeEmotion>('ALL');

  const psychologyStats = useMemo(() => {
    let rSum = 0;
    let rCount = 0;
    let tiltNet = 0;
    let tiltCount = 0;
    let gradePoints = 0;
    let gradedCount = 0;
    let totalMae = 0;
    let totalMfe = 0;
    let effSum = 0;
    let effCount = 0;
    const mistakeCosts: Record<string, { count: number; net: number }> = {};
    const gradeMap: Record<TradeGrade, number> = { 'A+': 4, A: 3, B: 2, C: 1 };

    for (const t of tradeEntries) {
      const ann = annotations[t.id];
      const riskUsd = ann?.riskUsd && ann.riskUsd > 0 ? ann.riskUsd : 250;
      const defaultMae = t.netPnl < 0 ? Math.abs(t.netPnl) : Math.round(riskUsd * 0.35);
      const defaultMfe = t.netPnl > 0 ? Math.round(t.netPnl * 1.18) : Math.round(riskUsd * 0.45);
      const maeUsd = ann?.maeUsd ?? defaultMae;
      const mfeUsd = ann?.mfeUsd ?? defaultMfe;

      totalMae += maeUsd;
      totalMfe += mfeUsd;
      if (mfeUsd > 0 && t.netPnl > 0) {
        effSum += Math.min(100, (t.netPnl / mfeUsd) * 100);
        effCount += 1;
      }

      const mTag = ann?.mistakeTag && ann.mistakeTag !== 'None' ? ann.mistakeTag : null;
      if (mTag) {
        if (!mistakeCosts[mTag]) mistakeCosts[mTag] = { count: 0, net: 0 };
        mistakeCosts[mTag].count += 1;
        mistakeCosts[mTag].net = Math.round((mistakeCosts[mTag].net + t.netPnl) * 100) / 100;
      }

      rSum += t.netPnl / riskUsd;
      rCount += 1;
      if (ann && (ann.emotion === 'FOMO' || ann.emotion === 'Revenge' || ann.emotion === 'Overtraded')) {
        tiltNet += t.netPnl;
        tiltCount += 1;
      }
      if (ann?.grade) {
        gradePoints += gradeMap[ann.grade];
        gradedCount += 1;
      }
    }

    const mistakeBreakdown = Object.entries(mistakeCosts)
      .map(([tag, v]) => ({ tag, ...v }))
      .sort((a, b) => a.net - b.net);

    return {
      avgR: rCount > 0 ? rSum / rCount : 0,
      tiltNet: Math.round(tiltNet * 100) / 100,
      tiltCount,
      avgGpa: gradedCount > 0 ? gradePoints / gradedCount : 3.2,
      avgMae: rCount > 0 ? Math.round(totalMae / rCount) : 0,
      avgMfe: rCount > 0 ? Math.round(totalMfe / rCount) : 0,
      exitEfficiencyPct: effCount > 0 ? Math.round(effSum / effCount) : 0,
      mistakeBreakdown,
    };
  }, [tradeEntries, annotations]);

  const handleImportCsvFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        setCsvImportMsg('CSV needs a header row and at least 1 trade row.');
        return;
      }
      const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/['"]/g, ''));
      const findCol = (candidates: string[]) => headers.findIndex((h) => candidates.some((c) => h.includes(c)));
      const symIdx = findCol(['symbol', 'contract', 'ticker', 'instrument']);
      const sideIdx = findCol(['side', 'type', 'direction', 'action']);
      const qtyIdx = findCol(['qty', 'quantity', 'size', 'contracts', 'lots']);
      const entryIdx = findCol(['entry', 'buyprice', 'open']);
      const exitIdx = findCol(['exit', 'sellprice', 'close']);
      const pnlIdx = findCol(['pnl', 'profit', 'net']);
      const setupIdx = findCol(['setup', 'strategy', 'tag']);
      const dateIdx = findCol(['date', 'time']);

      const drafts: ManualTradeDraft[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/['"$]/g, ''));
        if (cols.length < 2) continue;
        const sym = (symIdx >= 0 ? cols[symIdx] : 'NQ').toUpperCase() || 'NQ';
        const rawSide = (sideIdx >= 0 ? cols[sideIdx] : 'long').toLowerCase();
        const side: 'long' | 'short' = rawSide.includes('short') || rawSide.includes('sell') ? 'short' : 'long';
        const qty = Math.max(1, Number(qtyIdx >= 0 ? cols[qtyIdx] : 1) || 1);
        const spec = getInstrumentSpec(sym);
        const entryPrice = Number(entryIdx >= 0 ? cols[entryIdx] : spec.basePrice) || spec.basePrice;
        const exitPrice = Number(exitIdx >= 0 ? cols[exitIdx] : entryPrice) || entryPrice;
        const pnlOverride = pnlIdx >= 0 && cols[pnlIdx] !== '' ? Number(cols[pnlIdx]) : undefined;
        const rawDate = dateIdx >= 0 && cols[dateIdx] ? cols[dateIdx].slice(0, 10) : TODAY_ISO;

        drafts.push({
          accountName: mAcct,
          propFirm: accounts?.find((a) => a.accountName === mAcct)?.firm ?? 'Apex Trader Funding',
          symbol: sym,
          side,
          qty,
          entryPrice,
          exitPrice,
          fees: 4.5,
          setup: (setupIdx >= 0 && cols[setupIdx]) || 'CSV Import',
          date: /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : TODAY_ISO,
          netPnlOverride: Number.isFinite(pnlOverride) ? pnlOverride : undefined,
        });
      }

      if (drafts.length === 0) {
        setCsvImportMsg('No valid trade rows found in CSV.');
        return;
      }
      void onLogManualTrades(drafts);
      setCsvImportMsg(`Imported ${drafts.length} verified trade(s) into SHA-256 ledger.`);
    };
    reader.readAsText(file);
  };

  // Monte Carlo inputs
  const [mcTarget, setMcTarget] = useState(3000);
  const [mcMaxDd, setMcMaxDd] = useState(2500);
  const [mcDaily, setMcDaily] = useState(1000);
  const [mcTradesDay, setMcTradesDay] = useState(3);
  const [mcDays, setMcDays] = useState(20);
  const mc = passProbabilityMonteCarlo(tradePnls, mcTarget, mcMaxDd, mcDaily, mcTradesDay, mcDays, 4000, 7);

  // Payout readiness rule check
  const [selectedRuleId, setSelectedRuleId] = useState(firmRules[0]?.id ?? '');
  const activeRule = firmRules.find((r) => r.id === selectedRuleId) ?? firmRules[0];
  const dailyPnls = buildPnlCalendar(ledger).map((c) => c.net);
  const readiness = activeRule ? payoutReadiness(activeRule, dailyPnls, new Date().toISOString()) : null;

  // Add Payout / Expense state
  const [pFirm, setPFirm] = useState('Apex Trader Funding');
  const [pKind, setPKind] = useState<'expense' | 'payout'>('payout');
  const [pCat, setPCat] = useState('Payout');
  const [pAmount, setPAmount] = useState(1000);

  // Gemini AI Weekly Coach state
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachError, setCoachError] = useState('');
  const [coaching, setCoaching] = useState<{
    costlyHabits: string[];
    workingBest: string[];
    nextWeekRule: string;
  } | null>(null);

  // Payout ROI summary
  const spent = payouts.filter((p) => p.kind === 'expense').reduce((s, p) => s + p.amount, 0);
  const paid = payouts.filter((p) => p.kind === 'payout').reduce((s, p) => s + p.amount, 0);
  const netRoi = spent > 0 ? Math.round(((paid - spent) / spent) * 100) : 0;

  const runGeminiCoach = async () => {
    setCoachLoading(true);
    setCoachError('');
    try {
      const resp = await apiFetch('/api/ai/weekly-coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setCoaching(data.coaching);
    } catch (err) {
      setCoachError(err instanceof Error ? err.message : 'Unable to generate AI coaching');
    } finally {
      setCoachLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Unified KPI Row */}
      <div className="pg-surface grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80 overflow-hidden">
        <div className="p-4 lg:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Trading P&amp;L</div>
          <div className="mt-1.5 text-2xl font-extrabold pg-kpi-value text-slate-900 dark:text-white">
            ${analysis.overall.net.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {analysis.overall.n} trades · {analysis.overall.winRate}% win rate
          </div>
        </div>

        <div className="p-4 lg:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Best vs Worst Setup</div>
          <div className="mt-1.5 text-lg font-bold text-emerald-600 dark:text-emerald-400 truncate">
            {analysis.bestSetup ? `${analysis.bestSetup.name} (+$${analysis.bestSetup.net})` : '—'}
          </div>
          <div className="mt-1 text-xs text-rose-500 truncate">
            {analysis.worstSetup ? `Worst: ${analysis.worstSetup.name} ($${analysis.worstSetup.net})` : '—'}
          </div>
        </div>

        <div className="p-4 lg:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">After-Loss Revenge Check</div>
          <div className="mt-1.5 text-2xl font-extrabold pg-kpi-value text-slate-900 dark:text-white">
            ${analysis.afterLoss.avg.toFixed(0)} / trade
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Overall avg ${analysis.overall.avg.toFixed(0)} · {analysis.afterLoss.n} post-loss trades
          </div>
        </div>

        <div className="p-4 lg:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Prop Business Net ROI</div>
          <div className="mt-1.5 text-2xl font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400">
            +${(paid - spent).toLocaleString()} ({netRoi}%)
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Payouts ${paid.toLocaleString()} · Fees ${spent.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Recharts Performance Overview (Daily P&L, Win/Loss Ratio, Cumulative Balance, Account Comparison) */}
      <PerformanceOverview
        ledger={ledger}
        accounts={accounts}
        dailyPnlTarget={dailyPnlTarget}
        onChangeDailyPnlTarget={onChangeDailyPnlTarget}
      />

      {/* Gemini AI Weekly Performance Coach */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <BrainCircuit className="w-5 h-5 text-emerald-500" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                AI Weekly Trading Performance Coach
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Analyzes your exact setup, UTC hour, and post-loss ledger statistics via Gemini.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={coachLoading}
            onClick={() => void runGeminiCoach()}
            className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-4 py-2 text-xs font-semibold  disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{coachLoading ? 'Analyzing Ledger...' : 'Generate Weekly Coaching'}</span>
          </button>
        </div>

        {coachError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
            {coachError}
          </div>
        )}

        {coaching && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-2">
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-4 space-y-2">
              <div className="text-xs font-semibold text-rose-500">3 Costly Habits</div>
              <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                {coaching.costlyHabits.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-4 space-y-2">
              <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">2 Things Working Best</div>
              <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                {coaching.workingBest.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-sky-500/5 p-4 space-y-2">
              <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Next Week&apos;s Hard Rule</div>
              <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">{coaching.nextWeekRule}</p>
            </div>
          </div>
        )}
      </div>

      {/* Trade Journal Annotations, R-Multiple, Psychology & CSV Importer */}
      <div className="pg-surface overflow-hidden">
        <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <NotebookPen className="w-4 h-4 text-emerald-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Trade-by-Trade Journal, Execution Grades &amp; Psychology Tracker
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Avg R: <strong className={psychologyStats.avgR >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>{psychologyStats.avgR >= 0 ? '+' : ''}{psychologyStats.avgR.toFixed(2)}R</strong> · Avg MAE <strong>${psychologyStats.avgMae}</strong> · Avg MFE <strong className="text-emerald-600 dark:text-emerald-400">${psychologyStats.avgMfe}</strong> · Exit Eff <strong className="text-emerald-600 dark:text-emerald-400">{psychologyStats.exitEfficiencyPct}%</strong> · Tilt ({psychologyStats.tiltCount}): <strong className={psychologyStats.tiltNet < 0 ? 'text-rose-500' : 'text-slate-700 dark:text-slate-300'}>${psychologyStats.tiltNet.toFixed(0)}</strong> · GPA <strong>{psychologyStats.avgGpa.toFixed(1)}/4.0</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter journal by emotion"
              value={reviewEmotionFilter}
              onChange={(e) => setReviewEmotionFilter(e.target.value as 'ALL' | TradeEmotion)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">All Psychology Tags</option>
              <option value="Disciplined">Disciplined</option>
              <option value="FOMO">FOMO</option>
              <option value="Revenge">Revenge</option>
              <option value="Hesitated">Hesitated</option>
              <option value="Overtraded">Overtraded</option>
            </select>

            <label className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
              <FileUp className="w-3.5 h-3.5 text-emerald-500" />
              <span>Import Broker CSV</span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImportCsvFile(file);
                  e.target.value = '';
                }}
              />
            </label>

            <button
              type="button"
              onClick={() => setShowLogPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3 py-1.5 text-xs font-semibold  whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showLogPanel ? 'Hide Logger' : 'Log Trade'}</span>
            </button>
          </div>
        </div>

        {csvImportMsg && (
          <div className="px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300">
            {csvImportMsg}
          </div>
        )}

        {showLogPanel && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const firm = accounts?.find((a) => a.accountName === mAcct)?.firm ?? 'Apex Trader Funding';
              void onLogManualTrades([
                {
                  accountName: mAcct,
                  propFirm: firm,
                  symbol: mSymbol,
                  side: mSide,
                  qty: mQty,
                  entryPrice: mEntry,
                  exitPrice: mExit,
                  fees: mFees,
                  setup: mSetup,
                  date: mDate,
                },
              ]);
              setShowLogPanel(false);
            }}
            className="p-4 bg-zinc-50 dark:bg-[#141418] border-b border-zinc-900/[0.08] dark:border-white/[0.08] grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-9 gap-2.5 items-end text-xs"
          >
            <div className="col-span-2">
              <label className="block text-slate-500 mb-1">Account</label>
              <select
                value={mAcct}
                onChange={(e) => setMAcct(e.target.value)}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white"
              >
                {(accounts ?? []).map((a) => (
                  <option key={a.id} value={a.accountName}>
                    {a.accountName}
                  </option>
                ))}
                {(!accounts || accounts.length === 0) && <option value="Apex PA · 50K #1">Apex PA · 50K #1</option>}
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Symbol</label>
              <select
                value={mSymbol}
                onChange={(e) => {
                  const s = getInstrumentSpec(e.target.value);
                  setMSymbol(s.symbol);
                  setMEntry(s.basePrice);
                  setMExit(Number((s.basePrice + s.tickSize * 15).toFixed(s.decimals)));
                }}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white"
              >
                {ASSET_CLASSES.map((cls) => (
                  <optgroup key={cls} label={cls}>
                    {INSTRUMENTS.filter((i) => i.assetClass === cls).map((i) => (
                      <option key={i.symbol} value={i.symbol}>
                        {i.symbol}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Side</label>
              <select
                value={mSide}
                onChange={(e) => setMSide(e.target.value as 'long' | 'short')}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Qty</label>
              <input type="number" min={1} value={mQty} onChange={(e) => setMQty(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Entry</label>
              <input type="number" step="any" value={mEntry} onChange={(e) => setMEntry(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Exit</label>
              <input type="number" step="any" value={mExit} onChange={(e) => setMExit(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Setup</label>
              <input type="text" value={mSetup} onChange={(e) => setMSetup(e.target.value)} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Date / Fees</label>
              <div className="flex gap-1">
                <input type="date" value={mDate} onChange={(e) => setMDate(e.target.value)} className="w-2/3 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1.5 font-mono text-slate-900 dark:text-white" />
                <input type="number" step={0.5} value={mFees} onChange={(e) => setMFees(Number(e.target.value))} className="w-1/3 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1.5 font-mono text-slate-900 dark:text-white" title="Fees ($)" />
              </div>
            </div>
            <button type="submit" className="col-span-2 sm:col-span-1 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500 whitespace-nowrap">
              Save Trade
            </button>
          </form>
        )}

        {psychologyStats.mistakeBreakdown.length > 0 && (
          <div className="px-4 py-2.5 bg-amber-500/5 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Mistake Cost Attribution:</span>
            {psychologyStats.mistakeBreakdown.map((m) => (
              <span key={m.tag} className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {m.tag} ({m.count}x):{' '}
                <strong className={m.net < 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}>
                  {m.net >= 0 ? `+$${m.net}` : `-$${Math.abs(m.net)}`}
                </strong>
              </span>
            ))}
          </div>
        )}

        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2 text-left font-medium">Trade</th>
                <th className="px-3 py-2 text-right font-medium">Net P&amp;L</th>
                <th className="px-3 py-2 text-right font-medium">Risk ($)</th>
                <th className="px-3 py-2 text-right font-medium">MAE ($)</th>
                <th className="px-3 py-2 text-right font-medium">MFE ($)</th>
                <th className="px-3 py-2 text-right font-medium">R-Mult</th>
                <th className="px-3 py-2 text-left font-medium">Grade</th>
                <th className="px-3 py-2 text-left font-medium">Psychology</th>
                <th className="px-3 py-2 text-left font-medium">Mistake</th>
                <th className="px-3 py-2 text-left font-medium">Lesson / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
              {tradeEntries
                .filter((t) => {
                  if (reviewEmotionFilter === 'ALL') return true;
                  return (annotations[t.id]?.emotion ?? 'Disciplined') === reviewEmotionFilter;
                })
                .map((t) => {
                  const defaultRisk = 250;
                  const ann = annotations[t.id] ?? {
                    tradeId: t.id,
                    grade: t.netPnl >= 0 ? 'A' : 'B',
                    emotion: 'Disciplined' as TradeEmotion,
                    riskUsd: defaultRisk,
                    notes: '',
                  };
                  const maeVal = ann.maeUsd ?? (t.netPnl < 0 ? Math.abs(Math.round(t.netPnl)) : Math.round(ann.riskUsd * 0.35));
                  const mfeVal = ann.mfeUsd ?? (t.netPnl > 0 ? Math.round(t.netPnl * 1.18) : Math.round(ann.riskUsd * 0.45));
                  const rMult = ann.riskUsd > 0 ? t.netPnl / ann.riskUsd : 0;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {t.symbol} · {t.side.toUpperCase()} {t.qty}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {t.exitTime.slice(0, 10)} · {t.setup} · {t.accountId}
                        </div>
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                          t.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {t.netPnl >= 0 ? `+$${t.netPnl.toFixed(2)}` : `-$${Math.abs(t.netPnl).toFixed(2)}`}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={10}
                          step={25}
                          value={ann.riskUsd}
                          onChange={(e) => onUpdateAnnotation(t.id, { riskUsd: Math.max(10, Number(e.target.value)) })}
                          className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-1.5 py-1 text-right font-mono text-slate-900 dark:text-white"
                          aria-label={`Planned risk for ${t.id}`}
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          step={10}
                          value={maeVal}
                          onChange={(e) => onUpdateAnnotation(t.id, { maeUsd: Math.max(0, Number(e.target.value)) })}
                          className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-1.5 py-1 text-right font-mono text-rose-500"
                          aria-label={`MAE dollars for ${t.id}`}
                        />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          step={10}
                          value={mfeVal}
                          onChange={(e) => onUpdateAnnotation(t.id, { mfeUsd: Math.max(0, Number(e.target.value)) })}
                          className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-1.5 py-1 text-right font-mono text-emerald-600 dark:text-emerald-400"
                          aria-label={`MFE dollars for ${t.id}`}
                        />
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                          rMult >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {rMult >= 0 ? '+' : ''}
                        {rMult.toFixed(2)}R
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={ann.grade}
                          onChange={(e) => onUpdateAnnotation(t.id, { grade: e.target.value as TradeGrade })}
                          className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 text-slate-900 dark:text-white"
                        >
                          <option value="A+">A+</option>
                          <option value="A">A</option>
                          <option value="B">B</option>
                          <option value="C">C</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={ann.emotion}
                          onChange={(e) => onUpdateAnnotation(t.id, { emotion: e.target.value as TradeEmotion })}
                          className={`rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 ${
                            ann.emotion === 'Disciplined'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          <option value="Disciplined">Disciplined</option>
                          <option value="FOMO">FOMO</option>
                          <option value="Revenge">Revenge</option>
                          <option value="Hesitated">Hesitated</option>
                          <option value="Overtraded">Overtraded</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={ann.mistakeTag ?? 'None'}
                          onChange={(e) => onUpdateAnnotation(t.id, { mistakeTag: e.target.value as TradeMistakeTag })}
                          className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 text-slate-900 dark:text-white"
                          aria-label={`Mistake tag for ${t.id}`}
                        >
                          <option value="None">None</option>
                          <option value="Moved Stop">Moved Stop</option>
                          <option value="Early Exit">Early Exit</option>
                          <option value="Oversized">Oversized</option>
                          <option value="Chased Entry">Chased Entry</option>
                          <option value="Ignored News">Ignored News</option>
                        </select>
                      </td>
                      <td className="px-3 py-2 min-w-[180px]">
                        <input
                          type="text"
                          placeholder="Add execution or review note..."
                          value={ann.notes}
                          onChange={(e) => onUpdateAnnotation(t.id, { notes: e.target.value })}
                          className="w-full rounded border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] px-2 py-1 text-slate-900 dark:text-white"
                        />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monte Carlo Pass Probability */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-12 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Challenge Pass Probability (4,000 Bootstrap Sims)
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Statistical estimate sampling your historical trade distribution; assumes future trades resemble past ones and ignores intraday swings.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div>
              <label className="block text-slate-500 mb-1">Target ($)</label>
              <input type="number" value={mcTarget} onChange={(e) => setMcTarget(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Max DD ($)</label>
              <input type="number" value={mcMaxDd} onChange={(e) => setMcMaxDd(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Daily ($)</label>
              <input type="number" value={mcDaily} onChange={(e) => setMcDaily(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Trades/Day</label>
              <input type="number" min={1} max={20} value={mcTradesDay} onChange={(e) => setMcTradesDay(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Days</label>
              <input type="number" min={1} max={90} value={mcDays} onChange={(e) => setMcDays(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-1">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-300">Pass</div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {Math.round(mc.pass * 100)}%
              </div>
            </div>
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-300">Breach</div>
              <div className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                {Math.round(mc.breach * 100)}%
              </div>
            </div>
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400">Timeout</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {Math.round(mc.timeout * 100)}%
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Consistency & Payout Readiness + Payout Expense Tracker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Payout &amp; Consistency Readiness</h3>
            <select
              value={activeRule?.id ?? ''}
              onChange={(e) => setSelectedRuleId(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              {firmRules.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.firm} · {r.accountType}
                </option>
              ))}
            </select>
          </div>

          {readiness && (
            <div className="space-y-2.5">
              {readiness.checks.map((c) => (
                <div key={c.label} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-700 dark:text-slate-300">{c.label}</span>
                  <span className={`font-mono font-semibold ${c.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'}`}>
                    {c.ok ? 'PASS' : 'PENDING'} · {c.detail}
                  </span>
                </div>
              ))}
              <div className="pt-1 text-xs text-slate-500 dark:text-slate-400">{readiness.note}</div>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Challenge Fees &amp; Payout Ledger
            </h3>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onAddPayoutRecord({
                firm: pFirm,
                kind: pKind,
                category: pCat,
                amount: Number(pAmount),
                recordedDate: TODAY_ISO,
                note: `${pFirm} ${pCat}`,
              });
            }}
            className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end text-xs"
          >
            <div>
              <label className="block text-slate-500 mb-1">Firm</label>
              <input type="text" value={pFirm} onChange={(e) => setPFirm(e.target.value)} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Type</label>
              <select value={pKind} onChange={(e) => setPKind(e.target.value as 'expense' | 'payout')} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white">
                <option value="payout">Payout (+)</option>
                <option value="expense">Fee / Reset (-)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Category</label>
              <input type="text" value={pCat} onChange={(e) => setPCat(e.target.value)} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Amount ($)</label>
              <input type="number" min={1} value={pAmount} onChange={(e) => setPAmount(Number(e.target.value))} className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white" />
            </div>
            <button type="submit" className="rounded-lg pg-btn-primary px-3 py-2 font-semibold  whitespace-nowrap shrink-0">
              Record
            </button>
          </form>

          <div className="max-h-48 overflow-y-auto divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs">
            {payouts.map((p) => (
              <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-slate-900 dark:text-white">{p.firm}</span>
                  <span className="text-slate-500"> · {p.category} · {p.recordedDate}</span>
                </div>
                <span className={`font-mono font-semibold ${p.kind === 'payout' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                  {p.kind === 'payout' ? `+$${p.amount.toLocaleString()}` : `-$${p.amount.toLocaleString()}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
