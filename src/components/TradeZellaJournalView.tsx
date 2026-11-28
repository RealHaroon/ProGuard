import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import {
  Award,
  BookOpen,
  BrainCircuit,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Layers,
  ListChecks,
  NotebookPen,
  Plus,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { analyzeJournal } from '../engine/copierAndDiscipline';
import { TODAY_ISO } from '../engine/defaultData';
import { ASSET_CLASSES, getInstrumentSpec, INSTRUMENTS } from '../engine/instruments';
import { formatTimeWithTz, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import {
  LedgerEntryRecord,
  TradeAnnotation,
  TradeEmotion,
  TradeGrade,
  TradeMistakeTag,
  TradingAccount,
} from '../engine/types';
import type { ManualTradeDraft } from './JournalAndPayoutsView';
import { CsvTradeImportModal } from './CsvTradeImportModal';

interface TradeZellaJournalViewProps {
  ledger: LedgerEntryRecord[];
  accounts: TradingAccount[];
  annotations: Record<string, TradeAnnotation>;
  onUpdateAnnotation: (tradeId: string, patch: Partial<TradeAnnotation>) => void;
  onLogManualTrades: (trades: ManualTradeDraft[]) => Promise<void>;
}

type JournalSubTab = 'calendar' | 'tradelog' | 'playbooks' | 'insights';

interface DailyNoteRecord {
  dateIso: string;
  mood: 'Calm' | 'Focused' | 'Rushed' | 'Tired';
  followedPlan: boolean;
  wentWell: string;
  fixTomorrow: string;
}

interface CustomPlaybook {
  id: string;
  name: string;
  ruleSummary: string;
  idealMarket: string;
}

const DAILY_NOTES_KEY = 'proguard_zella_daily_notes_v1';
const PLAYBOOKS_KEY = 'proguard_zella_playbooks_v1';

const DEFAULT_PLAYBOOKS: CustomPlaybook[] = [
  {
    id: 'pb-ny-sweep',
    name: 'NY Open Sweep',
    ruleSummary: 'Wait for liquidity sweep of overnight high/low after 9:30 AM ET, then enter on structure shift.',
    idealMarket: 'Trending or Volatile Open',
  },
  {
    id: 'pb-orb',
    name: 'ORB',
    ruleSummary: 'Trade the clean break and retest of the first 15-minute Opening Range.',
    idealMarket: 'Strong Directional Day',
  },
  {
    id: 'pb-vwap',
    name: 'VWAP Pullback',
    ruleSummary: 'Enter with the main trend when price pulls back softly to VWAP with smaller risk.',
    idealMarket: 'Steady Trend Day',
  },
];

const fmtUsd = (n: number, decimals = 0) =>
  (n < 0 ? '-$' : '$') +
  Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

const fmtUsdSigned = (n: number, decimals = 2) =>
  (n > 0 ? '+$' : n < 0 ? '-$' : '$') +
  Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

const fmtCompact = (n: number) => {
  const abs = Math.abs(n);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(1)}k`;
  return `${sign}$${Math.round(abs)}`;
};

function getDateKeyInTz(iso: string, timeZone: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return iso.slice(0, 10);
  }
}

export const TradeZellaJournalView: React.FC<TradeZellaJournalViewProps> = ({
  ledger,
  accounts,
  annotations,
  onUpdateAnnotation,
  onLogManualTrades,
}) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);

  const [subTab, setSubTab] = useState<JournalSubTab>('calendar');
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);

  // Trades from ledger (newest first)
  const trades = useMemo(
    () => ledger.filter((e) => e.kind === 'trade').slice().reverse(),
    [ledger]
  );

  // Calendar month navigation (default to month of most recent trade, or today)
  const latestTradeDate = useMemo(() => {
    if (trades.length === 0) return TODAY_ISO;
    return getDateKeyInTz(trades[0].exitTime, timePrefs.timeZone);
  }, [trades, timePrefs.timeZone]);

  const [calMonth, setCalMonth] = useState<{ year: number; month: number }>(() => {
    const [y, m] = latestTradeDate.split('-').map(Number);
    return {
      year: Number.isFinite(y) ? y : new Date().getFullYear(),
      month: Number.isFinite(m) ? m - 1 : new Date().getMonth(),
    };
  });
  const [selectedDayIso, setSelectedDayIso] = useState<string>(latestTradeDate);
  const hasAutoFocusedRef = React.useRef(false);

  useEffect(() => {
    if (!hasAutoFocusedRef.current && trades.length > 0 && latestTradeDate) {
      hasAutoFocusedRef.current = true;
      const [y, m] = latestTradeDate.split('-').map(Number);
      if (Number.isFinite(y) && Number.isFinite(m)) {
        setCalMonth({ year: y, month: m - 1 });
        setSelectedDayIso(latestTradeDate);
      }
    }
  }, [trades.length, latestTradeDate]);

  // Daily Reflection Notebook persisted in localStorage
  const [dailyNotes, setDailyNotes] = useState<Record<string, DailyNoteRecord>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      return JSON.parse(window.localStorage.getItem(DAILY_NOTES_KEY) || '{}') || {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(DAILY_NOTES_KEY, JSON.stringify(dailyNotes));
    } catch {
      // ignore
    }
  }, [dailyNotes]);

  const updateDailyNote = (dateIso: string, patch: Partial<DailyNoteRecord>) => {
    setDailyNotes((prev) => {
      const existing: DailyNoteRecord = prev[dateIso] ?? {
        dateIso,
        mood: 'Calm',
        followedPlan: true,
        wentWell: '',
        fixTomorrow: '',
      };
      return {
        ...prev,
        [dateIso]: { ...existing, ...patch, dateIso },
      };
    });
  };

  // Custom Playbooks persisted in localStorage
  const [playbooks, setPlaybooks] = useState<CustomPlaybook[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_PLAYBOOKS;
    try {
      const saved = JSON.parse(window.localStorage.getItem(PLAYBOOKS_KEY) || 'null');
      return Array.isArray(saved) && saved.length > 0 ? saved : DEFAULT_PLAYBOOKS;
    } catch {
      return DEFAULT_PLAYBOOKS;
    }
  });
  const [showNewPlaybook, setShowNewPlaybook] = useState(false);
  const [pbName, setPbName] = useState('');
  const [pbRule, setPbRule] = useState('');
  const [pbMarket, setPbMarket] = useState('Trending Market');

  useEffect(() => {
    try {
      window.localStorage.setItem(PLAYBOOKS_KEY, JSON.stringify(playbooks));
    } catch {
      // ignore
    }
  }, [playbooks]);

  // Manual trade & CSV importer state
  const [showLogPanel, setShowLogPanel] = useState(false);
  const [mAcct, setMAcct] = useState(accounts[0]?.accountName ?? 'Apex PA · 50K #1');
  const [mSymbol, setMSymbol] = useState('NQ');
  const [mSide, setMSide] = useState<'long' | 'short'>('long');
  const [mQty, setMQty] = useState(2);
  const [mEntry, setMEntry] = useState(21000);
  const [mExit, setMExit] = useState(21022.5);
  const [mFees, setMFees] = useState(4.5);
  const [mSetup, setMSetup] = useState('NY Open Sweep');
  const [mDate, setMDate] = useState(TODAY_ISO);
  const [csvImportMsg, setCsvImportMsg] = useState('');
  const [csvModalOpen, setCsvModalOpen] = useState(false);

  // Trade Log Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'win' | 'loss'>('all');
  const [emotionFilter, setEmotionFilter] = useState<'ALL' | TradeEmotion>('ALL');
  const [setupFilter, setSetupFilter] = useState<string>('ALL');

  // AI Coach state
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachError, setCoachError] = useState('');
  const [coaching, setCoaching] = useState<{
    costlyHabits: string[];
    workingBest: string[];
    nextWeekRule: string;
  } | null>(null);

  // Core Zella Metrics & Psychology Stats
  const stats = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let netPnl = 0;
    let rSum = 0;
    let disciplinedCount = 0;
    let disciplinedPnl = 0;
    let tiltCount = 0;
    let tiltPnl = 0;
    let mistakeFreeCount = 0;
    let effSum = 0;
    let effCount = 0;

    const byDate: Record<string, { trades: LedgerEntryRecord[]; net: number; wins: number; losses: number }> = {};
    const bySetup: Record<
      string,
      { setup: string; trades: number; wins: number; net: number; grossWin: number; grossLoss: number; rSum: number; mistakeCost: number }
    > = {};
    const mistakeMap: Record<string, { tag: string; count: number; net: number }> = {};

    for (const t of trades) {
      const ann = annotations[t.id];
      const riskUsd = ann?.riskUsd && ann.riskUsd > 0 ? ann.riskUsd : 250;
      const rMult = t.netPnl / riskUsd;
      rSum += rMult;
      netPnl += t.netPnl;

      if (t.netPnl > 0) {
        wins += 1;
        grossWin += t.netPnl;
      } else if (t.netPnl < 0) {
        losses += 1;
        grossLoss += Math.abs(t.netPnl);
      }

      const emotion = ann?.emotion ?? 'Disciplined';
      if (emotion === 'Disciplined') {
        disciplinedCount += 1;
        disciplinedPnl += t.netPnl;
      } else if (emotion === 'FOMO' || emotion === 'Revenge' || emotion === 'Overtraded') {
        tiltCount += 1;
        tiltPnl += t.netPnl;
      }

      const mTag = ann?.mistakeTag ?? 'None';
      if (mTag === 'None') {
        mistakeFreeCount += 1;
      } else {
        if (!mistakeMap[mTag]) mistakeMap[mTag] = { tag: mTag, count: 0, net: 0 };
        mistakeMap[mTag].count += 1;
        mistakeMap[mTag].net += t.netPnl;
      }

      const mfeVal = ann?.mfeUsd ?? (t.netPnl > 0 ? Math.round(t.netPnl * 1.18) : Math.round(riskUsd * 0.45));
      if (mfeVal > 0 && t.netPnl > 0) {
        effSum += Math.min(100, (t.netPnl / mfeVal) * 100);
        effCount += 1;
      }

      const dayKey = getDateKeyInTz(t.exitTime, timePrefs.timeZone);
      if (!byDate[dayKey]) byDate[dayKey] = { trades: [], net: 0, wins: 0, losses: 0 };
      byDate[dayKey].trades.push(t);
      byDate[dayKey].net = Math.round((byDate[dayKey].net + t.netPnl) * 100) / 100;
      if (t.netPnl > 0) byDate[dayKey].wins += 1;
      else if (t.netPnl < 0) byDate[dayKey].losses += 1;

      const sName = t.setup || 'Untagged';
      if (!bySetup[sName]) {
        bySetup[sName] = { setup: sName, trades: 0, wins: 0, net: 0, grossWin: 0, grossLoss: 0, rSum: 0, mistakeCost: 0 };
      }
      bySetup[sName].trades += 1;
      bySetup[sName].net = Math.round((bySetup[sName].net + t.netPnl) * 100) / 100;
      bySetup[sName].rSum += rMult;
      if (t.netPnl > 0) {
        bySetup[sName].wins += 1;
        bySetup[sName].grossWin += t.netPnl;
      } else if (t.netPnl < 0) {
        bySetup[sName].grossLoss += Math.abs(t.netPnl);
      }
      if (mTag !== 'None' && t.netPnl < 0) {
        bySetup[sName].mistakeCost += t.netPnl;
      }
    }

    const total = trades.length;
    const winRate = total > 0 ? Math.round((wins / total) * 100) : 0;
    const avgWin = wins > 0 ? grossWin / wins : 0;
    const avgLoss = losses > 0 ? grossLoss / losses : 0;
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0;
    const avgR = total > 0 ? rSum / total : 0;
    const disciplinePct = total > 0 ? Math.round((mistakeFreeCount / total) * 100) : 100;
    const exitEfficiencyPct = effCount > 0 ? Math.round(effSum / effCount) : 78;

    // Zella Score (0..100) combining Win%, Profit Factor, Avg Win/Loss Ratio, and Rule Discipline
    const winPts = Math.min(25, (winRate / 65) * 25);
    const pfPts = Math.min(25, (Math.min(profitFactor, 3) / 2.5) * 25);
    const rrRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 2 : 1;
    const rrPts = Math.min(25, (Math.min(rrRatio, 2.5) / 2) * 25);
    const discPts = Math.min(25, (disciplinePct / 100) * 25);
    const zellaScore = total > 0 ? Math.round(winPts + pfPts + rrPts + discPts) : 82;

    const setupList = Object.values(bySetup).sort((a, b) => b.net - a.net);
    const mistakeList = Object.values(mistakeMap).sort((a, b) => a.net - b.net);

    return {
      total,
      wins,
      losses,
      netPnl: Math.round(netPnl * 100) / 100,
      winRate,
      avgWin: Math.round(avgWin),
      avgLoss: Math.round(avgLoss),
      profitFactor: Math.round(profitFactor * 100) / 100,
      avgR: Math.round(avgR * 100) / 100,
      disciplinePct,
      exitEfficiencyPct,
      disciplinedCount,
      disciplinedPnl: Math.round(disciplinedPnl * 100) / 100,
      tiltCount,
      tiltPnl: Math.round(tiltPnl * 100) / 100,
      zellaScore,
      winScorePct: Math.round((winPts / 25) * 100),
      pfScorePct: Math.round((pfPts / 25) * 100),
      rrScorePct: Math.round((rrPts / 25) * 100),
      discScorePct: Math.round((discPts / 25) * 100),
      byDate,
      setupList,
      mistakeList,
    };
  }, [trades, annotations, timePrefs.timeZone]);

  // Build calendar grid (Sun..Sat rows + Weekly Total column)
  const calendarWeeks = useMemo(() => {
    const first = new Date(calMonth.year, calMonth.month, 1);
    const startWeekday = first.getDay(); // 0=Sun..6=Sat
    const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();

    const cells: Array<{
      dateIso: string | null;
      dayNum: number | null;
      net: number;
      tradeCount: number;
      wins: number;
    }> = [];

    for (let i = 0; i < startWeekday; i++) {
      cells.push({ dateIso: null, dayNum: null, net: 0, tradeCount: 0, wins: 0 });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(calMonth.month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const dateIso = `${calMonth.year}-${mm}-${dd}`;
      const bucket = stats.byDate[dateIso];
      cells.push({
        dateIso,
        dayNum: d,
        net: bucket?.net ?? 0,
        tradeCount: bucket?.trades.length ?? 0,
        wins: bucket?.wins ?? 0,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dateIso: null, dayNum: null, net: 0, tradeCount: 0, wins: 0 });
    }

    const weeks: Array<{
      weekNum: number;
      days: typeof cells;
      weekNet: number;
      tradingDays: number;
    }> = [];

    for (let i = 0; i < cells.length; i += 7) {
      const slice = cells.slice(i, i + 7);
      const weekNet = slice.reduce((s, c) => s + c.net, 0);
      const tradingDays = slice.filter((c) => c.tradeCount > 0).length;
      weeks.push({
        weekNum: i / 7 + 1,
        days: slice,
        weekNet: Math.round(weekNet * 100) / 100,
        tradingDays,
      });
    }
    return weeks;
  }, [calMonth, stats.byDate]);

  const monthLabel = useMemo(() => {
    return new Date(calMonth.year, calMonth.month, 1).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [calMonth]);

  const selectedDayData = stats.byDate[selectedDayIso] ?? { trades: [], net: 0, wins: 0, losses: 0 };
  const selectedDayNote: DailyNoteRecord = dailyNotes[selectedDayIso] ?? {
    dateIso: selectedDayIso,
    mood: 'Calm',
    followedPlan: true,
    wentWell: '',
    fixTomorrow: '',
  };

  const uniqueSetups = useMemo(() => {
    const s = new Set<string>();
    for (const t of trades) if (t.setup) s.add(t.setup);
    for (const pb of playbooks) s.add(pb.name);
    return Array.from(s);
  }, [trades, playbooks]);

  const filteredTrades = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return trades.filter((t) => {
      if (outcomeFilter === 'win' && t.netPnl <= 0) return false;
      if (outcomeFilter === 'loss' && t.netPnl >= 0) return false;
      const ann = annotations[t.id];
      const emo = ann?.emotion ?? 'Disciplined';
      if (emotionFilter !== 'ALL' && emo !== emotionFilter) return false;
      if (setupFilter !== 'ALL' && (t.setup || 'Untagged') !== setupFilter) return false;
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        (t.setup || '').toLowerCase().includes(q) ||
        t.accountId.toLowerCase().includes(q) ||
        (ann?.notes || '').toLowerCase().includes(q)
      );
    });
  }, [trades, annotations, outcomeFilter, emotionFilter, setupFilter, searchQuery]);

  const inspectedTrade = useMemo(
    () => trades.find((t) => t.id === selectedTradeId) ?? null,
    [trades, selectedTradeId]
  );

  // Historical CSV modal handles parsing, column mapping, and duplicate checks.

  const runGeminiCoach = async () => {
    setCoachLoading(true);
    setCoachError('');
    try {
      const analysis = analyzeJournal(ledger, 8);
      const resp = await apiFetch('/api/ai/weekly-coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Coach unavailable');
      setCoaching(data.coaching);
    } catch (e) {
      setCoachError(e instanceof Error ? e.message : 'Failed to ask AI Coach');
    } finally {
      setCoachLoading(false);
    }
  };

  const zellaScoreColor =
    stats.zellaScore >= 80
      ? 'text-emerald-600 dark:text-emerald-400'
      : stats.zellaScore >= 60
      ? 'text-zinc-900 dark:text-white'
      : 'text-amber-600 dark:text-amber-400';

  return (
    <div className="space-y-6">
      {/* Top Action & Sub-Tab Strip */}
      <div className="pg-surface p-4 lg:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-zinc-100 dark:bg-[#18181C] border border-zinc-900/[0.08] dark:border-white/[0.08]">
          {(
            [
              { id: 'calendar', label: 'Daily Journal & Calendar', icon: CalendarDays },
              { id: 'tradelog', label: 'Trade Log & Review', icon: ListChecks },
              { id: 'playbooks', label: 'Playbooks (Setups)', icon: BookOpen },
              { id: 'insights', label: 'Mistakes & AI Coach', icon: BrainCircuit },
            ] as const
          ).map((t, idx) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                <span className={`font-mono text-[11px] ${active ? 'opacity-70' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {idx + 1}.
                </span>
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCsvModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#18181C] px-3.5 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06] whitespace-nowrap min-h-[40px]"
          >
            <FileUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Import CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLogPanel((v) => !v)}
            className="pg-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs whitespace-nowrap min-h-[40px]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showLogPanel ? 'Close Form' : 'Log Trade'}</span>
          </button>
        </div>
      </div>

      {csvImportMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{csvImportMsg}</span>
          <button type="button" onClick={() => setCsvImportMsg('')} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Quick Log Trade Form */}
      {showLogPanel && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onLogManualTrades([
              {
                accountName: mAcct,
                propFirm: accounts.find((a) => a.accountName === mAcct)?.firm ?? 'Apex Trader Funding',
                symbol: mSymbol,
                side: mSide,
                qty: Number(mQty),
                entryPrice: Number(mEntry),
                exitPrice: Number(mExit),
                fees: Number(mFees),
                setup: mSetup || 'Custom Setup',
                date: mDate,
              },
            ]);
            setShowLogPanel(false);
          }}
          className="pg-surface p-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-9 gap-3 items-end text-xs"
        >
          <div className="col-span-2 sm:col-span-2 lg:col-span-2">
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Account</label>
            <select
              value={mAcct}
              onChange={(e) => setMAcct(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-slate-900 dark:text-white"
            >
              {(accounts.length ? accounts : [{ id: 'default', accountName: 'Apex PA · 50K #1' }]).map((a) => (
                <option key={a.id} value={a.accountName}>
                  {a.accountName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Symbol</label>
            <select
              value={mSymbol}
              onChange={(e) => {
                const sym = e.target.value;
                setMSymbol(sym);
                const spec = getInstrumentSpec(sym);
                setMEntry(spec.basePrice);
                setMExit(Number((spec.basePrice + spec.tickSize * 10).toFixed(spec.decimals)));
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2 text-slate-900 dark:text-white"
            >
              {ASSET_CLASSES.map((cls) => (
                <optgroup key={cls} label={cls}>
                  {INSTRUMENTS.filter((i) => i.assetClass === cls).map((inst) => (
                    <option key={inst.symbol} value={inst.symbol}>
                      {inst.symbol}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Direction</label>
            <select
              value={mSide}
              onChange={(e) => setMSide(e.target.value as 'long' | 'short')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2 text-slate-900 dark:text-white"
            >
              <option value="long">Buy (Long)</option>
              <option value="short">Sell (Short)</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Size</label>
            <input
              type="number"
              min={1}
              value={mQty}
              onChange={(e) => setMQty(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2 font-mono text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Entry / Exit</label>
            <div className="flex gap-1">
              <input
                type="number"
                step="any"
                value={mEntry}
                onChange={(e) => setMEntry(Number(e.target.value))}
                className="w-1/2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2 font-mono text-slate-900 dark:text-white"
              />
              <input
                type="number"
                step="any"
                value={mExit}
                onChange={(e) => setMExit(Number(e.target.value))}
                className="w-1/2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Playbook Setup</label>
            <input
              type="text"
              value={mSetup}
              onChange={(e) => setMSetup(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">Date / Fees</label>
            <div className="flex gap-1">
              <input
                type="date"
                value={mDate}
                onChange={(e) => setMDate(e.target.value)}
                className="w-2/3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-1.5 py-2 font-mono text-slate-900 dark:text-white"
              />
              <input
                type="number"
                step={0.5}
                value={mFees}
                onChange={(e) => setMFees(Number(e.target.value))}
                className="w-1/3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-1.5 py-2 font-mono text-slate-900 dark:text-white"
                title="Fees ($)"
              />
            </div>
          </div>
          <button
            type="submit"
            className="col-span-2 sm:col-span-1 rounded-xl bg-emerald-600 px-4 py-2.5 font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
          >
            Save Trade
          </button>
        </form>
      )}

      {/* TradeZella Report Card KPI Row (Always Visible & Crystal Clear) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Zella Score Report Card */}
        <div className="lg:col-span-4 pg-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Trading Score</div>
              <div className={`text-3xl font-extrabold pg-kpi-value ${zellaScoreColor}`}>
                {stats.zellaScore} <span className="text-base font-medium text-zinc-400">/ 100</span>
              </div>
            </div>
            <Award className={`w-7 h-7 ${zellaScoreColor}`} />
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Like a report card for your trading: combines win rate, profit vs loss size, and rule discipline.
          </p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1 text-[11px]">
            {[
              { label: 'Win Rate', pct: stats.winScorePct },
              { label: 'Profit Factor', pct: stats.pfScorePct },
              { label: 'Win vs Loss', pct: stats.rrScorePct },
              { label: 'Followed Rules', pct: stats.discScorePct },
            ].map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                  <span>{bar.label}</span>
                  <span className="font-mono">{bar.pct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${bar.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 4 Easy-to-Read Stat Cards */}
        <div className="lg:col-span-8 pg-surface grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-900/[0.08] dark:divide-white/[0.08] overflow-hidden">
          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Net Profit</div>
            <div
              className={`mt-2 text-2xl font-extrabold pg-kpi-value ${
                stats.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
              }`}
            >
              {fmtUsdSigned(stats.netPnl, 0)}
            </div>
            <div className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              {stats.total} total trades
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Win Rate</div>
            <div className="mt-2 text-2xl font-extrabold pg-kpi-value text-zinc-950 dark:text-white">
              {stats.winRate}%
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="h-1.5 rounded-full bg-rose-500/30 overflow-hidden">
                <div className="h-full bg-emerald-500" style={{ width: `${stats.winRate}%` }} />
              </div>
              <div className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {stats.wins}W · {stats.losses}L
              </div>
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Profit Factor</div>
            <div className="mt-2 text-2xl font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400">
              {stats.profitFactor.toFixed(2)}
            </div>
            <div className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
              Earn ${stats.profitFactor.toFixed(2)} per $1 lost
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between">
            <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Avg Win vs Loss</div>
            <div className="mt-2 text-lg font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400">
              +${stats.avgWin}
              <span className="text-zinc-400 mx-1">/</span>
              <span className="text-rose-500">-${stats.avgLoss}</span>
            </div>
            <div className="mt-2 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              Avg {stats.avgR >= 0 ? '+' : ''}
              {stats.avgR.toFixed(2)}R per trade
            </div>
          </div>
        </div>
      </div>

      {/* SUB-TAB 1: DAILY JOURNAL & TRADEZELLA CALENDAR */}
      {subTab === 'calendar' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Interactive Monthly Calendar + Weekly Summary */}
          <div className="xl:col-span-7 pg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-zinc-950 dark:text-white font-display">
                  Monthly Profit Calendar ({tzAbbr})
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Click any day to read your notes and review the trades from that day.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setCalMonth((prev) =>
                      prev.month === 0 ? { year: prev.year - 1, month: 11 } : { year: prev.year, month: prev.month - 1 }
                    )
                  }
                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.06]"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-3 text-xs font-bold text-zinc-800 dark:text-zinc-200 min-w-[130px] text-center">
                  {monthLabel}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCalMonth((prev) =>
                      prev.month === 11 ? { year: prev.year + 1, month: 0 } : { year: prev.year, month: prev.month + 1 }
                    )
                  }
                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-zinc-900/[0.1] dark:border-white/[0.1] hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.06]"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Day Headers + Weekly Column */}
            <div className="grid grid-cols-8 gap-1.5 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 text-center">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Week'].map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            {/* Weeks Rows */}
            <div className="space-y-1.5">
              {calendarWeeks.map((week) => (
                <div key={week.weekNum} className="grid grid-cols-8 gap-1.5">
                  {week.days.map((cell, cIdx) => {
                    if (!cell.dateIso || cell.dayNum === null) {
                      return (
                        <div
                          key={`empty-${week.weekNum}-${cIdx}`}
                          className="h-20 rounded-xl bg-zinc-50/40 dark:bg-white/[0.02]"
                        />
                      );
                    }
                    const isSelected = selectedDayIso === cell.dateIso;
                    const hasTrades = cell.tradeCount > 0;
                    const isGreen = hasTrades && cell.net > 0;
                    const isRed = hasTrades && cell.net < 0;
                    const hasNote = Boolean(
                      dailyNotes[cell.dateIso]?.wentWell || dailyNotes[cell.dateIso]?.fixTomorrow
                    );

                    return (
                      <button
                        key={cell.dateIso}
                        type="button"
                        onClick={() => setSelectedDayIso(cell.dateIso!)}
                        className={`h-20 rounded-xl border p-1.5 text-left flex flex-col justify-between transition-colors ${
                          isSelected
                            ? 'ring-2 ring-emerald-500 border-emerald-500'
                            : isGreen
                            ? 'border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15'
                            : isRed
                            ? 'border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/15'
                            : 'border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] hover:bg-zinc-100 dark:hover:bg-[#18181C]'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                            {cell.dayNum}
                          </span>
                          {hasNote && <NotebookPen className="w-3 h-3 text-emerald-500" />}
                        </div>
                        {hasTrades ? (
                          <div>
                            <div
                              className={`text-xs font-extrabold font-mono tabular-nums truncate ${
                                cell.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                              }`}
                            >
                              {fmtCompact(cell.net)}
                            </div>
                            <div className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                              {cell.tradeCount} {cell.tradeCount === 1 ? 'trade' : 'trades'}
                            </div>
                          </div>
                        ) : (
                          <div className="text-[10px] text-zinc-400 dark:text-zinc-600">—</div>
                        )}
                      </button>
                    );
                  })}

                  {/* TradeZella Weekly Total Cell */}
                  <div className="h-20 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-100/70 dark:bg-[#18181C] p-1.5 flex flex-col justify-between">
                    <span className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
                      Wk {week.weekNum}
                    </span>
                    <div>
                      <div
                        className={`text-xs font-extrabold font-mono tabular-nums truncate ${
                          week.weekNet > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : week.weekNet < 0
                            ? 'text-rose-500'
                            : 'text-zinc-400'
                        }`}
                      >
                        {week.tradingDays > 0 ? fmtCompact(week.weekNet) : '$0'}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                        {week.tradingDays}d
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Panel: Selected Day Reflection Notebook & Trades */}
          <div className="xl:col-span-5 pg-surface p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Day Notebook · {selectedDayIso}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedDayData.trades.length} trade(s) taken · {selectedDayData.wins} wins,{' '}
                  {selectedDayData.losses} losses
                </p>
              </div>
              <div
                className={`text-xl font-extrabold font-mono tabular-nums ${
                  selectedDayData.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                }`}
              >
                {fmtUsdSigned(selectedDayData.net)}
              </div>
            </div>

            {/* Daily Check-In Form */}
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">
                    How Did You Feel?
                  </label>
                  <select
                    value={selectedDayNote.mood}
                    onChange={(e) =>
                      updateDailyNote(selectedDayIso, {
                        mood: e.target.value as DailyNoteRecord['mood'],
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-slate-900 dark:text-white"
                  >
                    <option value="Calm">Calm &amp; Patient</option>
                    <option value="Focused">Sharp &amp; Focused</option>
                    <option value="Rushed">Rushed / Impatient</option>
                    <option value="Tired">Tired / Distracted</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">
                    Followed My Rules?
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateDailyNote(selectedDayIso, { followedPlan: !selectedDayNote.followedPlan })
                    }
                    className={`w-full rounded-lg border px-3 py-2 font-semibold transition-colors ${
                      selectedDayNote.followedPlan
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                    }`}
                  >
                    {selectedDayNote.followedPlan ? 'Yes — Stuck to Plan' : 'No — Broke a Rule'}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">
                  What Went Well Today?
                </label>
                <textarea
                  rows={2}
                  value={selectedDayNote.wentWell}
                  onChange={(e) => updateDailyNote(selectedDayIso, { wentWell: e.target.value })}
                  placeholder="Example: Waited patiently for my NY Open setup and took profit at my target..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-slate-500 dark:text-slate-400 font-medium mb-1">
                  One Thing to Improve Tomorrow
                </label>
                <textarea
                  rows={2}
                  value={selectedDayNote.fixTomorrow}
                  onChange={(e) => updateDailyNote(selectedDayIso, { fixTomorrow: e.target.value })}
                  placeholder="Example: Do not chase candles after missing the first entry..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Day's Trades List */}
            <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Trades on {selectedDayIso} (Click any trade to inspect)
              </div>
              {selectedDayData.trades.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500">
                  No trades logged on this day. Click &ldquo;Log Trade&rdquo; above to add one!
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {selectedDayData.trades.map((t) => {
                    const ann = annotations[t.id];
                    const rMult = t.netPnl / (ann?.riskUsd || 250);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTradeId(t.id)}
                        className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 hover:border-sky-500/50 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {t.symbol} · {t.side.toUpperCase()} {t.qty}{' '}
                            <span className="font-normal text-slate-500">· {t.setup || 'Untagged'}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatTimeWithTz(t.exitTime, {
                              timeZone: timePrefs.timeZone,
                              timeFormat: timePrefs.timeFormat,
                            })}{' '}
                            · Grade {ann?.grade ?? (t.netPnl >= 0 ? 'A' : 'B')} ·{' '}
                            {ann?.emotion ?? 'Disciplined'}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-extrabold font-mono tabular-nums ${
                              t.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                            }`}
                          >
                            {fmtUsdSigned(t.netPnl)}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {rMult >= 0 ? '+' : ''}
                            {rMult.toFixed(2)}R
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: FULL TRADE LOG & DEEP REVIEW */}
      {subTab === 'tradelog' && (
        <div className="pg-surface overflow-hidden">
          <div className="p-5 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Complete Trade Log ({filteredTrades.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any row to open the full Trade Inspector with Worst Dip (MAE), Best Peak (MFE), and lesson notes.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search symbol or setup..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white min-h-[36px]"
                />
              </div>

              <select
                value={outcomeFilter}
                onChange={(e) => setOutcomeFilter(e.target.value as 'all' | 'win' | 'loss')}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-slate-900 dark:text-white min-h-[36px]"
              >
                <option value="all">All Results</option>
                <option value="win">Winners Only</option>
                <option value="loss">Losers Only</option>
              </select>

              <select
                value={setupFilter}
                onChange={(e) => setSetupFilter(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-slate-900 dark:text-white min-h-[36px]"
              >
                <option value="ALL">All Setups</option>
                {uniqueSetups.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <select
                value={emotionFilter}
                onChange={(e) => setEmotionFilter(e.target.value as 'ALL' | TradeEmotion)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-slate-900 dark:text-white min-h-[36px]"
              >
                <option value="ALL">All Moods</option>
                <option value="Disciplined">Disciplined</option>
                <option value="FOMO">FOMO</option>
                <option value="Revenge">Revenge</option>
                <option value="Hesitated">Hesitated</option>
                <option value="Overtraded">Overtraded</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3 text-left font-semibold">Date &amp; Time ({tzAbbr})</th>
                  <th className="px-4 py-3 text-left font-semibold">Trade</th>
                  <th className="px-4 py-3 text-left font-semibold">Setup</th>
                  <th className="px-4 py-3 text-right font-semibold">Profit / Loss</th>
                  <th className="px-4 py-3 text-right font-semibold">R-Score</th>
                  <th className="px-4 py-3 text-left font-semibold">Grade</th>
                  <th className="px-4 py-3 text-left font-semibold">Mindset &amp; Mistake</th>
                  <th className="px-4 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredTrades.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      No trades match your filters yet.
                    </td>
                  </tr>
                ) : (
                  filteredTrades.map((t) => {
                    const ann = annotations[t.id];
                    const riskUsd = ann?.riskUsd && ann.riskUsd > 0 ? ann.riskUsd : 250;
                    const rMult = t.netPnl / riskUsd;
                    const grade = ann?.grade ?? (t.netPnl >= 0 ? 'A' : 'B');
                    const emotion = ann?.emotion ?? 'Disciplined';
                    const mistake = ann?.mistakeTag ?? 'None';
                    return (
                      <tr
                        key={t.id}
                        onClick={() => setSelectedTradeId(t.id)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-900/45 cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {getDateKeyInTz(t.exitTime, timePrefs.timeZone)} ·{' '}
                          {formatTimeWithTz(t.exitTime, {
                            timeZone: timePrefs.timeZone,
                            timeFormat: timePrefs.timeFormat,
                          })}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {t.symbol} · {t.side.toUpperCase()} {t.qty}
                          </div>
                          <div className="text-[11px] text-slate-500">{t.accountId}</div>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300">
                          {t.setup || 'Untagged'}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
                            t.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                          }`}
                        >
                          {fmtUsdSigned(t.netPnl)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                            rMult >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                          }`}
                        >
                          {rMult >= 0 ? '+' : ''}
                          {rMult.toFixed(2)}R
                        </td>
                        <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">{grade}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-medium ${
                              emotion === 'Disciplined'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {emotion}
                          </span>
                          {mistake !== 'None' && (
                            <span className="text-rose-500"> · {mistake}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedTradeId(t.id);
                            }}
                            className="rounded-lg border border-zinc-900/[0.12] dark:border-white/[0.12] px-2.5 py-1 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.06] whitespace-nowrap"
                          >
                            Review
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: PLAYBOOKS (STRATEGY SCORECARDS) */}
      {subTab === 'playbooks' && (
        <div className="space-y-5">
          <div className="pg-surface p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-zinc-950 dark:text-white font-display">
                Trading Playbooks (Your Best Setups)
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                See which setup makes you the most money and keep a clear checklist of rules for each one.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewPlaybook((v) => !v)}
              className="pg-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showNewPlaybook ? 'Cancel' : 'New Playbook'}</span>
            </button>
          </div>

          {showNewPlaybook && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!pbName.trim()) return;
                setPlaybooks((prev) => [
                  {
                    id: `pb-${Date.now()}`,
                    name: pbName.trim(),
                    ruleSummary: pbRule.trim() || 'Wait for confirmation before entering.',
                    idealMarket: pbMarket.trim() || 'Any Market',
                  },
                  ...prev,
                ]);
                setPbName('');
                setPbRule('');
                setShowNewPlaybook(false);
              }}
              className="pg-surface p-5 grid grid-cols-1 md:grid-cols-4 gap-3 items-end text-xs"
            >
              <div>
                <label className="block text-slate-500 mb-1">Setup Name</label>
                <input
                  type="text"
                  required
                  value={pbName}
                  onChange={(e) => setPbName(e.target.value)}
                  placeholder="e.g. Morning Breakout"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-500 mb-1">Simple Rules to Enter</label>
                <input
                  type="text"
                  value={pbRule}
                  onChange={(e) => setPbRule(e.target.value)}
                  placeholder="e.g. Price breaks high with strong volume and holds above..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pbMarket}
                  onChange={(e) => setPbMarket(e.target.value)}
                  placeholder="Best Market"
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from(new Set([...playbooks.map((p) => p.name), ...stats.setupList.map((s) => s.setup)])).map(
              (setupName) => {
                const stat = stats.setupList.find((s) => s.setup === setupName);
                const pbMeta = playbooks.find((p) => p.name.toLowerCase() === setupName.toLowerCase());
                const winPct = stat && stat.trades > 0 ? Math.round((stat.wins / stat.trades) * 100) : 0;
                const pf =
                  stat && stat.grossLoss > 0
                    ? (stat.grossWin / stat.grossLoss).toFixed(2)
                    : stat && stat.grossWin > 0
                    ? '3.0+'
                    : '0.00';
                const avgR = stat && stat.trades > 0 ? (stat.rSum / stat.trades).toFixed(2) : '0.00';

                return (
                  <div key={setupName} className="pg-surface p-5 space-y-3 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-base font-bold text-slate-900 dark:text-white">{setupName}</h4>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {pbMeta?.idealMarket ?? 'Custom Strategy'} · {stat?.trades ?? 0} trades
                          </div>
                        </div>
                        <div
                          className={`text-lg font-extrabold font-mono tabular-nums ${
                            (stat?.net ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                          }`}
                        >
                          {fmtUsdSigned(stat?.net ?? 0, 0)}
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {pbMeta?.ruleSummary ??
                          'Tag trades with this setup to measure win rate, average R-score, and net profit automatically.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-200/80 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">Win Rate</div>
                        <div className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                          {winPct}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Profit Factor</div>
                        <div className="font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">{pf}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Avg R</div>
                        <div className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                          {Number(avgR) >= 0 ? '+' : ''}
                          {avgR}R
                        </div>
                      </div>
                    </div>
                  </div>
                );
              }
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: MISTAKES, PSYCHOLOGY & AI COACH */}
      {subTab === 'insights' && (
        <div className="space-y-5">
          {/* Calm vs Emotional Trading Comparison */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="pg-surface p-5 space-y-1.5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                When Trading Calmly (Disciplined)
              </div>
              <div className="text-2xl font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400">
                {fmtUsdSigned(stats.disciplinedPnl, 0)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Across {stats.disciplinedCount} calm trade(s)
              </div>
            </div>

            <div className="pg-surface p-5 space-y-1.5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                When Trading on Emotion (FOMO / Revenge)
              </div>
              <div
                className={`text-2xl font-extrabold pg-kpi-value ${
                  stats.tiltPnl >= 0 ? 'text-amber-600 dark:text-amber-400' : 'text-rose-500'
                }`}
              >
                {fmtUsdSigned(stats.tiltPnl, 0)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Across {stats.tiltCount} emotional trade(s)
              </div>
            </div>

            <div className="pg-surface p-5 space-y-1.5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Profit Capture Efficiency
              </div>
              <div className="text-2xl font-extrabold pg-kpi-value text-sky-600 dark:text-sky-400">
                {stats.exitEfficiencyPct}%
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                How much of each winning move you kept before closing
              </div>
            </div>
          </div>

          {/* Mistake Cost Breakdown */}
          <div className="pg-surface p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                How Much Mistakes Cost You
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tag mistakes inside Trade Log &amp; Review to see exactly which habit is hurting your balance.
              </p>
            </div>

            {stats.mistakeList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500">
                Zero mistakes tagged yet — or open any trade in the Trade Log to tag mistakes like &ldquo;Chased Entry&rdquo; or &ldquo;Moved Stop&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {stats.mistakeList.map((m) => (
                  <div
                    key={m.tag}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 flex items-center justify-between"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">{m.tag}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Happened {m.count} {m.count === 1 ? 'time' : 'times'}
                      </div>
                    </div>
                    <div
                      className={`text-base font-extrabold font-mono tabular-nums ${
                        m.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {fmtUsdSigned(m.net, 0)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Real AI Coach */}
          <div className="pg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-emerald-500 shrink-0" />
                <div>
                  <h3 className="text-base font-bold text-zinc-950 dark:text-white font-display">
                    AI Personal Trading Coach
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Reads your real journal trades and explains in simple words what to keep doing and what to fix.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={coachLoading}
                onClick={() => void runGeminiCoach()}
                className="pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs whitespace-nowrap min-h-[40px]"
              >
                {coachLoading ? 'Thinking...' : 'Analyze My Journal'}
              </button>
            </div>

            {coachError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
                {coachError}
              </div>
            )}

            {coaching ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-4 space-y-2">
                  <div className="font-bold text-rose-600 dark:text-rose-400">Habits Costing Money</div>
                  <ul className="space-y-1.5 list-disc pl-4 text-zinc-700 dark:text-zinc-300">
                    {coaching.costlyHabits.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-2">
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">What Is Working Best</div>
                  <ul className="space-y-1.5 list-disc pl-4 text-zinc-700 dark:text-zinc-300">
                    {coaching.workingBest.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] bg-zinc-50 dark:bg-[#141418] p-4 space-y-2">
                  <div className="font-bold text-zinc-900 dark:text-white">Next Week&apos;s #1 Rule</div>
                  <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed">{coaching.nextWeekRule}</p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 p-5 text-xs text-zinc-500 text-center">
                Click &ldquo;Analyze My Journal&rdquo; to get simple, clear feedback on your trades.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TRADEZELLA-STYLE SLIDE-OVER TRADE INSPECTOR */}
      {inspectedTrade && (() => {
        const ann = annotations[inspectedTrade.id] ?? {
          tradeId: inspectedTrade.id,
          grade: (inspectedTrade.netPnl >= 0 ? 'A' : 'B') as TradeGrade,
          emotion: 'Disciplined' as TradeEmotion,
          riskUsd: 250,
          notes: '',
        };
        const riskUsd = ann.riskUsd > 0 ? ann.riskUsd : 250;
        const maeVal =
          ann.maeUsd ??
          (inspectedTrade.netPnl < 0 ? Math.abs(Math.round(inspectedTrade.netPnl)) : Math.round(riskUsd * 0.35));
        const mfeVal =
          ann.mfeUsd ??
          (inspectedTrade.netPnl > 0 ? Math.round(inspectedTrade.netPnl * 1.18) : Math.round(riskUsd * 0.45));
        const rMult = inspectedTrade.netPnl / riskUsd;
        const capturePct =
          mfeVal > 0 && inspectedTrade.netPnl > 0 ? Math.min(100, Math.round((inspectedTrade.netPnl / mfeVal) * 100)) : 0;

        // Visual position of exit along [-maeVal .. +mfeVal]
        const totalSpan = Math.max(1, maeVal + mfeVal);
        const zeroPct = (maeVal / totalSpan) * 100;
        const exitPct = Math.max(0, Math.min(100, ((maeVal + inspectedTrade.netPnl) / totalSpan) * 100));

        return (
          <div className="fixed inset-0 z-50 flex justify-end">
            <div
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => setSelectedTradeId(null)}
            />
            <div className="relative z-10 w-full max-w-xl bg-white dark:bg-[#111114] border-l border-zinc-900/[0.08] dark:border-white/[0.08] h-full overflow-y-auto p-6 space-y-6 shadow-2xl">
              <div className="flex items-start justify-between gap-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] pb-4">
                <div>
                  <div className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    Trade Review Inspector
                  </div>
                  <h3 className="text-xl font-extrabold text-zinc-950 dark:text-white mt-0.5 font-display">
                    {inspectedTrade.symbol} · {inspectedTrade.side.toUpperCase()} {inspectedTrade.qty}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    {getDateKeyInTz(inspectedTrade.exitTime, timePrefs.timeZone)} ·{' '}
                    {formatTimeWithTz(inspectedTrade.exitTime, {
                      timeZone: timePrefs.timeZone,
                      timeFormat: timePrefs.timeFormat,
                    })}{' '}
                    · {inspectedTrade.accountId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTradeId(null)}
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05]"
                  aria-label="Close trade inspector"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Plain-English Outcome Banner */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-3.5">
                  <div className="text-[11px] text-zinc-500">Final Result</div>
                  <div
                    className={`text-xl font-extrabold font-mono tabular-nums ${
                      inspectedTrade.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                    }`}
                  >
                    {fmtUsdSigned(inspectedTrade.netPnl)}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-3.5">
                  <div className="text-[11px] text-zinc-500">R-Multiple</div>
                  <div
                    className={`text-xl font-extrabold font-mono tabular-nums ${
                      rMult >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                    }`}
                  >
                    {rMult >= 0 ? '+' : ''}
                    {rMult.toFixed(2)}R
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-3.5">
                  <div className="text-[11px] text-zinc-500">Peak Kept</div>
                  <div className="text-xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {capturePct}%
                  </div>
                </div>
              </div>

              {/* Kid-Clear MAE / Entry / Exit / MFE Price Excursion Bar */}
              <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-zinc-950 dark:text-white flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-emerald-500" />
                    <span>How the Trade Moved</span>
                  </span>
                  <span className="text-zinc-500">Worst Dip → Entry → Best Peak</span>
                </div>

                <div className="relative h-3 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  {/* Red dip area from left to zero */}
                  <div
                    className="absolute top-0 bottom-0 left-0 bg-rose-500/35"
                    style={{ width: `${zeroPct}%` }}
                  />
                  {/* Green profit area from zero to right */}
                  <div
                    className="absolute top-0 bottom-0 right-0 bg-emerald-500/35"
                    style={{ width: `${100 - zeroPct}%` }}
                  />
                  {/* Entry marker */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white"
                    style={{ left: `${zeroPct}%` }}
                    title="Entry ($0)"
                  />
                  {/* Exit dot */}
                  <div
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-slate-900 ${
                      inspectedTrade.netPnl >= 0 ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                    style={{ left: `${exitPct}%` }}
                    title={`Exit (${fmtUsdSigned(inspectedTrade.netPnl)})`}
                  />
                </div>

                <div className="flex justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-rose-500">Worst Dip: -${maeVal}</span>
                  <span className="text-slate-500">Entry: $0</span>
                  <span className="text-emerald-600 dark:text-emerald-400">Best Peak: +${mfeVal}</span>
                </div>
              </div>

              {/* Editable Numbers: Planned Risk, MAE, MFE */}
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Planned Risk ($)</label>
                  <input
                    type="number"
                    min={10}
                    step={25}
                    value={ann.riskUsd}
                    onChange={(e) =>
                      onUpdateAnnotation(inspectedTrade.id, { riskUsd: Math.max(10, Number(e.target.value)) })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Worst Dip MAE ($)</label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={maeVal}
                    onChange={(e) =>
                      onUpdateAnnotation(inspectedTrade.id, { maeUsd: Math.max(0, Number(e.target.value)) })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-rose-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Best Peak MFE ($)</label>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    value={mfeVal}
                    onChange={(e) =>
                      onUpdateAnnotation(inspectedTrade.id, { mfeUsd: Math.max(0, Number(e.target.value)) })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-emerald-600 dark:text-emerald-400"
                  />
                </div>
              </div>

              {/* Grade, Mindset, Mistake, Followed Plan */}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Execution Grade</label>
                  <select
                    value={ann.grade}
                    onChange={(e) =>
                      onUpdateAnnotation(inspectedTrade.id, { grade: e.target.value as TradeGrade })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="A+">A+ (Textbook Perfect)</option>
                    <option value="A">A (Good Discipline)</option>
                    <option value="B">B (Okay / Minor Slip)</option>
                    <option value="C">C (Broke My Rules)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 font-medium mb-1">How Did You Feel?</label>
                  <select
                    value={ann.emotion}
                    onChange={(e) =>
                      onUpdateAnnotation(inspectedTrade.id, { emotion: e.target.value as TradeEmotion })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  >
                    <option value="Disciplined">Disciplined &amp; Calm</option>
                    <option value="FOMO">FOMO (Fear of Missing Out)</option>
                    <option value="Revenge">Revenge Trading</option>
                    <option value="Hesitated">Hesitated</option>
                    <option value="Overtraded">Overtraded</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 font-medium mb-1">Any Mistake?</label>
                  <select
                    value={ann.mistakeTag ?? 'None'}
                    onChange={(e) =>
                      onUpdateAnnotation(inspectedTrade.id, { mistakeTag: e.target.value as TradeMistakeTag })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  >
                    <option value="None">No Mistakes</option>
                    <option value="Moved Stop">Moved Stop Loss</option>
                    <option value="Early Exit">Exited Too Early</option>
                    <option value="Oversized">Position Too Big</option>
                    <option value="Chased Entry">Chased Entry</option>
                    <option value="Ignored News">Ignored High-Impact News</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 font-medium mb-1">Followed Playbook?</label>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateAnnotation(inspectedTrade.id, { followedPlan: !(ann.followedPlan ?? true) })
                    }
                    className={`w-full rounded-lg border px-3 py-2 font-semibold inline-flex items-center justify-center gap-1.5 ${
                      ann.followedPlan ?? true
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{ann.followedPlan ?? true ? 'Yes · Followed Plan' : 'No · Off Plan'}</span>
                  </button>
                </div>
              </div>

              {/* Execution Notes & Lesson Learned */}
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Why I Took This Trade (Setup Notes)</label>
                  <textarea
                    rows={3}
                    value={ann.notes}
                    onChange={(e) => onUpdateAnnotation(inspectedTrade.id, { notes: e.target.value })}
                    placeholder="Describe why you entered, where your stop was, and how price reacted..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-slate-500 font-medium mb-1">Main Lesson Learned</label>
                  <textarea
                    rows={2}
                    value={ann.lessonLearned ?? ''}
                    onChange={(e) => onUpdateAnnotation(inspectedTrade.id, { lessonLearned: e.target.value })}
                    placeholder="One short sentence you want to remember next time..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedTradeId(null)}
                  className="pg-btn-primary px-5 py-2.5 text-xs"
                >
                  Done Reviewing
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      <CsvTradeImportModal
        open={csvModalOpen}
        accounts={accounts}
        existingLedger={ledger}
        onClose={() => setCsvModalOpen(false)}
        onImportTrades={async (drafts, summary) => {
          await onLogManualTrades(drafts);
          if (summary.latestDate && /^\d{4}-\d{2}-\d{2}$/.test(summary.latestDate)) {
            const [y, m] = summary.latestDate.split('-').map(Number);
            if (Number.isFinite(y) && Number.isFinite(m)) {
              setCalMonth({ year: y, month: m - 1 });
              setSelectedDayIso(summary.latestDate);
            }
          }
          const signedPnl =
            (summary.netPnl > 0 ? '+$' : summary.netPnl < 0 ? '-$' : '$') +
            Math.abs(summary.netPnl).toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            });
          setCsvImportMsg(
            `Imported ${summary.count} historical trade(s) from ${summary.fileName} (${signedPnl} net P&L).`
          );
        }}
      />
    </div>
  );
};
