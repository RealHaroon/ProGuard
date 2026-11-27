import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import { AssetClass, getInstrumentSpec } from '../engine/instruments';
import { TODAY_ISO } from '../engine/defaultData';
import { formatTimeWithTz, TimeFormatMode, useTimePrefs } from '../engine/timeFormat';
import { LedgerEntryRecord, TradingAccount } from '../engine/types';

export interface PnlCalendarHeatmapProps {
  ledger: LedgerEntryRecord[];
  accounts?: TradingAccount[];
  dailyPnlTarget?: number;
  accountFilter?: string;
  onAccountFilterChange?: (account: string) => void;
  assetClassFilter?: 'ALL' | AssetClass;
  symbolFilter?: string;
}

interface DayAccountBreakdown {
  accountId: string;
  netPnl: number;
  trades: number;
  wins: number;
}

interface DaySessionStats {
  date: string;
  netPnl: number;
  grossPnl: number;
  fees: number;
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  symbols: string[];
  accounts: DayAccountBreakdown[];
  entries: LedgerEntryRecord[];
}

interface CalendarCell {
  date: string;
  dayNum: number;
  inCurrentMonth: boolean;
  stats: DaySessionStats | null;
}

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const fmtCurrency = (val: number) =>
  (val < 0 ? '-$' : val > 0 ? '+$' : '$') +
  Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtCompactSigned = (val: number) => {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : val > 0 ? '+' : '';
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}$${abs.toFixed(0)}`;
};

const pad2 = (n: number) => String(n).padStart(2, '0');

const toIsoDate = (year: number, monthIndex: number, day: number) =>
  `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;

const shiftMonth = (monthKey: string, delta: number): string => {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = new Date(Date.UTC(y, m + delta, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
};

const formatReadableDate = (isoDate: string): string => {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

const formatTimeHm = (isoTimestamp: string, timeZone: string, timeFormat: TimeFormatMode): string => {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp.slice(11, 16) || '—';
  return formatTimeWithTz(dt, { timeZone, timeFormat });
};

function getCellToneClasses(stats: DaySessionStats | null, maxAbsPnl: number, inMonth = true): string {
  if (!inMonth) {
    return 'border-slate-200/50 dark:border-slate-800/50 bg-slate-50/40 dark:bg-slate-950/30 text-slate-400 dark:text-slate-600';
  }
  if (!stats || stats.trades === 0) {
    return 'border-zinc-900/[0.08] dark:border-white/[0.08]/80 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-500 hover:border-slate-300 dark:hover:border-slate-700';
  }
  if (Math.abs(stats.netPnl) < 0.01) {
    return 'border-zinc-300 dark:border-zinc-700 bg-slate-200/70 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-600';
  }

  const ratio = Math.min(1, Math.abs(stats.netPnl) / Math.max(maxAbsPnl, 1));
  if (stats.netPnl > 0) {
    if (ratio > 0.75) {
      return 'border-emerald-500/80 bg-emerald-500/35 dark:bg-emerald-500/45 text-emerald-950 dark:text-emerald-50 hover:border-emerald-400';
    }
    if (ratio > 0.5) {
      return 'border-emerald-500/60 bg-emerald-500/25 dark:bg-emerald-500/30 text-emerald-900 dark:text-emerald-100 hover:border-emerald-400';
    }
    if (ratio > 0.25) {
      return 'border-emerald-500/40 bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 hover:border-emerald-400';
    }
    return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:border-emerald-400';
  }

  if (ratio > 0.75) {
    return 'border-rose-500/80 bg-rose-500/35 dark:bg-rose-500/45 text-rose-950 dark:text-rose-50 hover:border-rose-400';
  }
  if (ratio > 0.5) {
    return 'border-rose-500/60 bg-rose-500/25 dark:bg-rose-500/30 text-rose-900 dark:text-rose-100 hover:border-rose-400';
  }
  if (ratio > 0.25) {
    return 'border-rose-500/40 bg-rose-500/15 dark:bg-rose-500/20 text-rose-800 dark:text-rose-200 hover:border-rose-400';
  }
  return 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:border-rose-400';
}

export const PnlCalendarHeatmap: React.FC<PnlCalendarHeatmapProps> = ({
  ledger,
  accounts,
  dailyPnlTarget = 1000,
  accountFilter,
  onAccountFilterChange,
  assetClassFilter = 'ALL',
  symbolFilter = 'ALL',
}) => {
  const timePrefs = useTimePrefs();
  const [internalAccountFilter, setInternalAccountFilter] = useState<string>('ALL');
  const activeAccountFilter = accountFilter ?? internalAccountFilter;
  const setActiveAccountFilter = (next: string) => {
    if (onAccountFilterChange) {
      onAccountFilterChange(next);
    } else {
      setInternalAccountFilter(next);
    }
  };

  const [viewMode, setViewMode] = useState<'month' | 'quarter'>('month');

  const accountOptions = useMemo(() => {
    const names = new Set<string>();
    accounts?.forEach((a) => names.add(a.accountName));
    ledger.forEach((e) => {
      if (e.kind === 'trade') names.add(e.accountId);
    });
    return Array.from(names);
  }, [accounts, ledger]);

  const filteredTrades = useMemo(() => {
    return ledger
      .filter((e) => e.kind === 'trade')
      .filter((e) => activeAccountFilter === 'ALL' || e.accountId === activeAccountFilter)
      .filter((e) => assetClassFilter === 'ALL' || getInstrumentSpec(e.symbol).assetClass === assetClassFilter)
      .filter((e) => symbolFilter === 'ALL' || e.symbol === symbolFilter)
      .sort((a, b) => a.exitTime.localeCompare(b.exitTime) || a.seq - b.seq);
  }, [ledger, activeAccountFilter, assetClassFilter, symbolFilter]);

  const { dayMap, sortedDates, maxAbsDayPnl } = useMemo(() => {
    const map: Record<string, DaySessionStats> = {};
    const acctBuckets: Record<string, Record<string, DayAccountBreakdown>> = {};
    const symbolBuckets: Record<string, Set<string>> = {};

    for (const t of filteredTrades) {
      const dateKey = t.exitTime.slice(0, 10);
      if (!dateKey || dateKey.length < 10) continue;

      if (!map[dateKey]) {
        map[dateKey] = {
          date: dateKey,
          netPnl: 0,
          grossPnl: 0,
          fees: 0,
          trades: 0,
          wins: 0,
          losses: 0,
          breakeven: 0,
          symbols: [],
          accounts: [],
          entries: [],
        };
        acctBuckets[dateKey] = {};
        symbolBuckets[dateKey] = new Set<string>();
      }

      const day = map[dateKey];
      day.netPnl = Math.round((day.netPnl + t.netPnl) * 100) / 100;
      day.grossPnl = Math.round((day.grossPnl + t.grossPnl) * 100) / 100;
      day.fees = Math.round((day.fees + t.fees) * 100) / 100;
      day.trades += 1;
      if (t.netPnl > 0) day.wins += 1;
      else if (t.netPnl < 0) day.losses += 1;
      else day.breakeven += 1;
      day.entries.push(t);
      symbolBuckets[dateKey].add(t.symbol);

      const ab = (acctBuckets[dateKey][t.accountId] ??= {
        accountId: t.accountId,
        netPnl: 0,
        trades: 0,
        wins: 0,
      });
      ab.netPnl = Math.round((ab.netPnl + t.netPnl) * 100) / 100;
      ab.trades += 1;
      if (t.netPnl > 0) ab.wins += 1;
    }

    let maxAbs = 0;
    const dates = Object.keys(map).sort();
    for (const d of dates) {
      map[d].symbols = Array.from(symbolBuckets[d]);
      map[d].accounts = Object.values(acctBuckets[d]).sort((a, b) => b.netPnl - a.netPnl);
      map[d].entries.sort((a, b) => b.exitTime.localeCompare(a.exitTime));
      maxAbs = Math.max(maxAbs, Math.abs(map[d].netPnl));
    }

    return {
      dayMap: map,
      sortedDates: dates,
      maxAbsDayPnl: Math.max(maxAbs, 100),
    };
  }, [filteredTrades]);

  const latestTradeMonth = useMemo(() => {
    if (sortedDates.length > 0) {
      return sortedDates[sortedDates.length - 1].slice(0, 7);
    }
    return TODAY_ISO.slice(0, 7);
  }, [sortedDates]);

  const [activeMonth, setActiveMonth] = useState<string>(latestTradeMonth);
  const [selectedDate, setSelectedDate] = useState<string | null>(() =>
    sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null
  );

  useEffect(() => {
    if (sortedDates.length === 0) {
      setSelectedDate(null);
      return;
    }
    if (!selectedDate || !dayMap[selectedDate]) {
      const inMonth = sortedDates.filter((d) => d.startsWith(activeMonth));
      setSelectedDate(inMonth.length > 0 ? inMonth[inMonth.length - 1] : sortedDates[sortedDates.length - 1]);
    }
  }, [sortedDates, dayMap, activeMonth, selectedDate]);

  // Build Monday-first calendar weeks for activeMonth
  const { monthLabel, weeks, monthSummary } = useMemo(() => {
    const [yStr, mStr] = activeMonth.split('-');
    const year = Number(yStr);
    const monthIndex = Number(mStr) - 1;
    const label = `${MONTH_NAMES[monthIndex] ?? activeMonth} ${year}`;

    const firstDayUtc = new Date(Date.UTC(year, monthIndex, 1));
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    // Convert Sun(0)..Sat(6) -> Mon(0)..Sun(6)
    const leadingBlanks = (firstDayUtc.getUTCDay() + 6) % 7;

    const cells: CalendarCell[] = [];

    // Previous month trailing cells
    const prevMonthLastDate = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
    const prevMonthYear = monthIndex === 0 ? year - 1 : year;
    const prevMonthIdx = monthIndex === 0 ? 11 : monthIndex - 1;
    for (let i = leadingBlanks - 1; i >= 0; i--) {
      const d = prevMonthLastDate - i;
      const iso = toIsoDate(prevMonthYear, prevMonthIdx, d);
      cells.push({ date: iso, dayNum: d, inCurrentMonth: false, stats: dayMap[iso] ?? null });
    }

    // Current month cells
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = toIsoDate(year, monthIndex, d);
      cells.push({ date: iso, dayNum: d, inCurrentMonth: true, stats: dayMap[iso] ?? null });
    }

    // Next month leading cells to fill full weeks
    const nextMonthYear = monthIndex === 11 ? year + 1 : year;
    const nextMonthIdx = monthIndex === 11 ? 0 : monthIndex + 1;
    let nextDay = 1;
    while (cells.length % 7 !== 0) {
      const iso = toIsoDate(nextMonthYear, nextMonthIdx, nextDay);
      cells.push({ date: iso, dayNum: nextDay, inCurrentMonth: false, stats: dayMap[iso] ?? null });
      nextDay += 1;
    }

    const builtWeeks: Array<{
      weekIndex: number;
      cells: CalendarCell[];
      weekNetPnl: number;
      weekTrades: number;
      activeDays: number;
    }> = [];

    for (let i = 0; i < cells.length; i += 7) {
      const slice = cells.slice(i, i + 7);
      let weekNet = 0;
      let weekTrades = 0;
      let activeDays = 0;
      for (const c of slice) {
        if (c.inCurrentMonth && c.stats) {
          weekNet += c.stats.netPnl;
          weekTrades += c.stats.trades;
          activeDays += 1;
        }
      }
      builtWeeks.push({
        weekIndex: builtWeeks.length + 1,
        cells: slice,
        weekNetPnl: Math.round(weekNet * 100) / 100,
        weekTrades,
        activeDays,
      });
    }

    // Month summary metrics (only days belonging to activeMonth)
    const monthDays = cells
      .filter((c) => c.inCurrentMonth && c.stats && c.stats.trades > 0)
      .map((c) => c.stats as DaySessionStats);

    let netPnl = 0;
    let winDays = 0;
    let lossDays = 0;
    let targetHits = 0;
    let totalTrades = 0;
    let bestDay: DaySessionStats | null = null;
    let worstDay: DaySessionStats | null = null;

    for (const d of monthDays) {
      netPnl += d.netPnl;
      totalTrades += d.trades;
      if (d.netPnl > 0) winDays += 1;
      else if (d.netPnl < 0) lossDays += 1;
      if (dailyPnlTarget > 0 && d.netPnl >= dailyPnlTarget) targetHits += 1;
      if (!bestDay || d.netPnl > bestDay.netPnl) bestDay = d;
      if (!worstDay || d.netPnl < worstDay.netPnl) worstDay = d;
    }

    const activeSessions = monthDays.length;
    const sessionWinRate = activeSessions > 0 ? Math.round((winDays / activeSessions) * 100) : 0;

    return {
      monthLabel: label,
      weeks: builtWeeks,
      monthSummary: {
        netPnl: Math.round(netPnl * 100) / 100,
        activeSessions,
        winDays,
        lossDays,
        sessionWinRate,
        targetHits,
        totalTrades,
        bestDay,
        worstDay,
      },
    };
  }, [activeMonth, dayMap, dailyPnlTarget]);

  // Build 12-week rolling matrix ending at end of activeMonth (or latest session)
  const rollingStrip = useMemo(() => {
    const [yStr, mStr] = activeMonth.split('-');
    const year = Number(yStr);
    const monthIndex = Number(mStr) - 1;
    const monthEnd = new Date(Date.UTC(year, monthIndex + 1, 0));
    // Anchor to Sunday of the week containing monthEnd
    const dayOfWeekMon0 = (monthEnd.getUTCDay() + 6) % 7;
    const endSunday = new Date(monthEnd.getTime() + (6 - dayOfWeekMon0) * 86400000);
    const totalDays = 12 * 7;
    const startMonday = new Date(endSunday.getTime() - (totalDays - 1) * 86400000);

    const cols: Array<{
      weekStartLabel: string;
      weekNetPnl: number;
      days: Array<{ date: string; stats: DaySessionStats | null }>;
    }> = [];

    for (let w = 0; w < 12; w++) {
      const days: Array<{ date: string; stats: DaySessionStats | null }> = [];
      let weekNet = 0;
      let weekStartLabel = '';
      for (let r = 0; r < 7; r++) {
        const dt = new Date(startMonday.getTime() + (w * 7 + r) * 86400000);
        const iso = dt.toISOString().slice(0, 10);
        if (r === 0) {
          weekStartLabel = `${MONTH_NAMES[dt.getUTCMonth()].slice(0, 3)} ${dt.getUTCDate()}`;
        }
        const stats = dayMap[iso] ?? null;
        if (stats) weekNet += stats.netPnl;
        days.push({ date: iso, stats });
      }
      cols.push({ weekStartLabel, weekNetPnl: Math.round(weekNet * 100) / 100, days });
    }

    return cols;
  }, [activeMonth, dayMap]);

  const selectedSession = selectedDate ? dayMap[selectedDate] ?? null : null;

  const handleSelectMonth = (nextMonth: string) => {
    setActiveMonth(nextMonth);
    const daysInNext = sortedDates.filter((d) => d.startsWith(nextMonth));
    if (daysInNext.length > 0) {
      setSelectedDate(daysInNext[daysInNext.length - 1]);
    }
  };

  return (
    <section
      aria-label="Portfolio P&L Calendar Heatmap"
      className="pg-surface p-5 space-y-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <CalendarDays className="w-5 h-5 text-emerald-500 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Portfolio P&amp;L Calendar Heatmap
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Daily session performance across{' '}
              {activeAccountFilter === 'ALL' ? 'all portfolio accounts' : activeAccountFilter}. Select any day to inspect fills.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Account Scope Selector */}
          <select
            aria-label="Filter heatmap by account"
            value={activeAccountFilter}
            onChange={(e) => setActiveAccountFilter(e.target.value)}
            className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-xs text-slate-900 dark:text-white"
          >
            <option value="ALL">All Accounts (Portfolio)</option>
            {accountOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          {/* View Mode Switcher */}
          <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'month'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Month Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('quarter')}
              className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'quarter'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              12-Week Strip
            </button>
          </div>

          {/* Month Stepper */}
          <div className="inline-flex items-center rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] text-xs">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => handleSelectMonth(shiftMonth(activeMonth, -1))}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap tabular-nums min-w-[126px] text-center">
              {monthLabel}
            </span>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => handleSelectMonth(shiftMonth(activeMonth, 1))}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {activeMonth !== latestTradeMonth && (
            <button
              type="button"
              onClick={() => handleSelectMonth(latestTradeMonth)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Latest
            </button>
          )}
        </div>
      </div>

      {/* Month Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pb-3 border-b border-slate-100 dark:border-slate-800 text-xs">
        <div>
          <div className="text-slate-500 dark:text-slate-400">Month Net P&amp;L</div>
          <div
            className={`mt-0.5 text-lg font-bold font-mono tabular-nums ${
              monthSummary.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
            }`}
          >
            {fmtCurrency(monthSummary.netPnl)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {monthSummary.totalTrades} trades · {monthSummary.activeSessions} sessions
          </div>
        </div>

        <div>
          <div className="text-slate-500 dark:text-slate-400">Win / Loss Days</div>
          <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {monthSummary.winDays}W · {monthSummary.lossDays}L
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {monthSummary.sessionWinRate}% session win rate
          </div>
        </div>

        <div>
          <div className="text-slate-500 dark:text-slate-400">Daily Target Hits</div>
          <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {monthSummary.targetHits} / {monthSummary.activeSessions}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Target &ge; ${dailyPnlTarget.toLocaleString('en-US')}
          </div>
        </div>

        <div>
          <div className="text-slate-500 dark:text-slate-400">Best Session</div>
          <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {monthSummary.bestDay ? fmtCurrency(monthSummary.bestDay.netPnl) : '—'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {monthSummary.bestDay ? `${monthSummary.bestDay.date} · ${monthSummary.bestDay.trades}t` : 'No sessions'}
          </div>
        </div>

        <div>
          <div className="text-slate-500 dark:text-slate-400">Worst Session</div>
          <div
            className={`mt-0.5 text-lg font-bold font-mono tabular-nums ${
              monthSummary.worstDay && monthSummary.worstDay.netPnl < 0
                ? 'text-rose-500'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {monthSummary.worstDay ? fmtCurrency(monthSummary.worstDay.netPnl) : '—'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {monthSummary.worstDay ? `${monthSummary.worstDay.date} · ${monthSummary.worstDay.trades}t` : 'No sessions'}
          </div>
        </div>
      </div>

      {filteredTrades.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-8 text-center space-y-2">
          <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
            No closed trades available for this portfolio selection
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Switch the account filter back to All Accounts or log/close a trade to populate daily heatmap cells.
          </p>
          {activeAccountFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setActiveAccountFilter('ALL')}
              className="mt-2 inline-flex items-center rounded-lg pg-btn-primary px-3 py-1.5 text-xs font-semibold  whitespace-nowrap shrink-0"
            >
              Show All Accounts
            </button>
          )}
        </div>
      ) : viewMode === 'month' ? (
        <div className="space-y-3">
          {/* Calendar Weekday Header */}
          <div className="grid grid-cols-7 lg:grid-cols-8 gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {WEEKDAY_HEADERS.map((wd) => (
              <div key={wd} className="px-1.5 text-center sm:text-left">
                {wd}
              </div>
            ))}
            <div className="hidden lg:block px-1.5 text-right">Week Total</div>
          </div>

          {/* Calendar Weeks */}
          <div className="space-y-1.5">
            {weeks.map((week) => (
              <div key={week.weekIndex} className="grid grid-cols-7 lg:grid-cols-8 gap-1.5 items-stretch">
                {week.cells.map((cell) => {
                  const isSelected = selectedDate === cell.date;
                  const stats = cell.stats;
                  const hitTarget = Boolean(
                    cell.inCurrentMonth && stats && dailyPnlTarget > 0 && stats.netPnl >= dailyPnlTarget
                  );
                  const toneClasses = getCellToneClasses(stats, maxAbsDayPnl, cell.inCurrentMonth);

                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => setSelectedDate(cell.date)}
                      aria-label={
                        stats
                          ? `${cell.date}: ${fmtCurrency(stats.netPnl)}, ${stats.trades} trades, ${stats.wins} wins`
                          : `${cell.date}: No closed trades`
                      }
                      title={
                        stats
                          ? `${cell.date} · Net ${fmtCurrency(stats.netPnl)} · ${stats.trades} trades (${stats.wins}W/${stats.losses}L)`
                          : `${cell.date} · No trades`
                      }
                      className={`min-h-[68px] sm:min-h-[82px] rounded-lg border p-1.5 sm:p-2 text-left flex flex-col justify-between transition-colors ${toneClasses} ${
                        isSelected ? 'ring-2 ring-emerald-500 ring-offset-1 dark:ring-offset-[#111114]' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <span className="text-[11px] font-mono tabular-nums font-medium opacity-80">
                          {cell.dayNum}
                        </span>
                        {hitTarget && (
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300 shrink-0"
                            aria-label="Daily target hit"
                          />
                        )}
                      </div>

                      {cell.inCurrentMonth && stats && stats.trades > 0 ? (
                        <div className="space-y-0.5">
                          <div className="text-xs sm:text-sm font-bold font-mono tabular-nums leading-tight truncate">
                            {fmtCompactSigned(stats.netPnl)}
                          </div>
                          <div className="hidden sm:block text-[10px] font-mono tabular-nums opacity-85 truncate">
                            {stats.trades}t · {stats.wins}W
                          </div>
                        </div>
                      ) : (
                        <div className="text-[10px] font-mono opacity-40">—</div>
                      )}
                    </button>
                  );
                })}

                {/* Weekly Rollup Cell (Desktop) */}
                <div className="hidden lg:flex flex-col justify-between rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50/80 dark:bg-slate-900/60 p-2 text-right">
                  <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 font-mono">
                    Wk {week.weekIndex}
                  </div>
                  {week.weekTrades > 0 ? (
                    <div>
                      <div
                        className={`text-sm font-bold font-mono tabular-nums ${
                          week.weekNetPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {fmtCompactSigned(week.weekNetPnl)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {week.activeDays}d · {week.weekTrades}t
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs font-mono text-slate-400 dark:text-slate-600">$0</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* 12-Week Strip Matrix */
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[640px] space-y-2">
            <div className="grid grid-cols-[44px_repeat(12,minmax(0,1fr))] gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
              <div />
              {rollingStrip.map((col, idx) => (
                <div key={`${col.weekStartLabel}-${idx}`} className="text-center truncate">
                  {col.weekStartLabel}
                </div>
              ))}
            </div>

            {WEEKDAY_HEADERS.map((wd, dayRowIdx) => (
              <div key={wd} className="grid grid-cols-[44px_repeat(12,minmax(0,1fr))] gap-1.5 items-center">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 pr-1">{wd}</div>
                {rollingStrip.map((col, colIdx) => {
                  const cell = col.days[dayRowIdx];
                  const stats = cell.stats;
                  const isSelected = selectedDate === cell.date;
                  const toneClasses = getCellToneClasses(stats, maxAbsDayPnl, true);

                  return (
                    <button
                      key={`${colIdx}-${cell.date}`}
                      type="button"
                      onClick={() => setSelectedDate(cell.date)}
                      title={
                        stats
                          ? `${cell.date} · ${fmtCurrency(stats.netPnl)} · ${stats.trades} trades`
                          : `${cell.date} · No trades`
                      }
                      aria-label={
                        stats
                          ? `${cell.date}: ${fmtCurrency(stats.netPnl)}, ${stats.trades} trades`
                          : `${cell.date}: No trades`
                      }
                      className={`h-9 rounded-md border px-1 flex items-center justify-center font-mono tabular-nums text-[10px] font-semibold transition-colors ${toneClasses} ${
                        isSelected ? 'ring-2 ring-emerald-500 ring-offset-1 dark:ring-offset-[#111114]' : ''
                      }`}
                    >
                      {stats && stats.trades > 0 ? fmtCompactSigned(stats.netPnl) : ''}
                    </button>
                  );
                })}
              </div>
            ))}

            {/* Weekly Net Summary Footer for Strip */}
            <div className="grid grid-cols-[44px_repeat(12,minmax(0,1fr))] gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800 text-[10px] font-mono tabular-nums">
              <div className="text-slate-400">Net</div>
              {rollingStrip.map((col, idx) => (
                <div
                  key={`net-${idx}`}
                  className={`text-center font-semibold ${
                    col.weekNetPnl > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : col.weekNetPnl < 0
                      ? 'text-rose-500'
                      : 'text-slate-400'
                  }`}
                >
                  {col.weekNetPnl !== 0 ? fmtCompactSigned(col.weekNetPnl) : '—'}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Explicit Intensity Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <span>Loss</span>
          <div className="flex items-center gap-1" aria-hidden="true">
            <span className="w-3.5 h-3.5 rounded border border-rose-500/80 bg-rose-500/35 dark:bg-rose-500/45" />
            <span className="w-3.5 h-3.5 rounded border border-rose-500/60 bg-rose-500/25 dark:bg-rose-500/30" />
            <span className="w-3.5 h-3.5 rounded border border-rose-500/40 bg-rose-500/15 dark:bg-rose-500/20" />
            <span className="w-3.5 h-3.5 rounded border border-rose-500/25 bg-rose-500/10" />
            <span className="w-3.5 h-3.5 rounded border border-zinc-300 dark:border-zinc-700 bg-slate-100 dark:bg-slate-800" />
            <span className="w-3.5 h-3.5 rounded border border-emerald-500/25 bg-emerald-500/10" />
            <span className="w-3.5 h-3.5 rounded border border-emerald-500/40 bg-emerald-500/15 dark:bg-emerald-500/20" />
            <span className="w-3.5 h-3.5 rounded border border-emerald-500/60 bg-emerald-500/25 dark:bg-emerald-500/30" />
            <span className="w-3.5 h-3.5 rounded border border-emerald-500/80 bg-emerald-500/35 dark:bg-emerald-500/45" />
          </div>
          <span>Profit</span>
        </div>

        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Daily target (&ge; ${dailyPnlTarget.toLocaleString('en-US')})
          </span>
          <span>Click any date cell for session fill breakdown</span>
        </div>
      </div>

      {/* Selected Session Drill-Down Inspector */}
      {selectedDate && (
        <div className="border-t border-zinc-900/[0.08] dark:border-white/[0.08] pt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Selected Session</div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {formatReadableDate(selectedDate)}
                </h3>
                {selectedSession && dailyPnlTarget > 0 && selectedSession.netPnl >= dailyPnlTarget && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Daily Target Met
                  </span>
                )}
              </div>
            </div>

            {selectedSession && (
              <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 font-sans mr-1.5">Net:</span>
                  <span
                    className={`font-bold ${
                      selectedSession.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                    }`}
                  >
                    {fmtCurrency(selectedSession.netPnl)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 font-sans mr-1.5">Gross:</span>
                  <span className="text-slate-900 dark:text-white">{fmtCurrency(selectedSession.grossPnl)}</span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 font-sans mr-1.5">Fees:</span>
                  <span className="text-slate-600 dark:text-slate-300">
                    -${selectedSession.fees.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 font-sans mr-1.5">Win Rate:</span>
                  <span className="text-slate-900 dark:text-white">
                    {Math.round((selectedSession.wins / selectedSession.trades) * 100)}% ({selectedSession.wins}W /{' '}
                    {selectedSession.losses}L)
                  </span>
                </div>
              </div>
            )}
          </div>

          {!selectedSession || selectedSession.trades === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
              No closed trades recorded on {formatReadableDate(selectedDate)} for this selection.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Account Contribution for Selected Day */}
              <div className="lg:col-span-4 space-y-2">
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Portfolio Contribution by Account
                </div>
                <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] border-t border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
                  {selectedSession.accounts.map((acc) => (
                    <div key={acc.accountId} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">{acc.accountId}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {acc.trades} trades · {acc.wins}W
                        </div>
                      </div>
                      <div
                        className={`font-mono tabular-nums font-semibold shrink-0 ${
                          acc.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {fmtCurrency(acc.netPnl)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Trades Closed on Selected Day */}
              <div className="lg:col-span-8 overflow-x-auto">
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Session Trade Ledger ({selectedSession.trades} fills)
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                      <th className="py-1.5 pr-2 text-left font-medium">Exit Time</th>
                      <th className="py-1.5 px-2 text-left font-medium">Account</th>
                      <th className="py-1.5 px-2 text-left font-medium">Symbol</th>
                      <th className="py-1.5 px-2 text-left font-medium">Side</th>
                      <th className="py-1.5 px-2 text-right font-medium">Qty</th>
                      <th className="py-1.5 px-2 text-left font-medium">Setup</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
                    {selectedSession.entries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                        <td className="py-2 pr-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatTimeHm(entry.exitTime, timePrefs.timeZone, timePrefs.timeFormat)}
                        </td>
                        <td className="py-2 px-2 font-sans text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {entry.accountId}
                        </td>
                        <td className="py-2 px-2 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {entry.symbol}
                        </td>
                        <td
                          className={`py-2 px-2 uppercase whitespace-nowrap ${
                            entry.side === 'long' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                          }`}
                        >
                          {entry.side}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-700 dark:text-slate-300">{entry.qty}</td>
                        <td className="py-2 px-2 font-sans text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {entry.setup || 'Untagged'}
                        </td>
                        <td
                          className={`py-2 pl-2 text-right font-semibold whitespace-nowrap ${
                            entry.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                          }`}
                        >
                          {fmtCurrency(entry.netPnl)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
