import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Scale, Target, TrendingUp } from 'lucide-react';
import { ASSET_CLASSES, AssetClass, getInstrumentSpec } from '../engine/instruments';
import { calcUsage } from '../engine/riskEngine';
import { formatHour12h, getHourInTimeZone, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { LedgerEntryRecord, TradingAccount } from '../engine/types';
import { PnlCalendarHeatmap } from './PnlCalendarHeatmap';

interface PerformanceOverviewProps {
  ledger: LedgerEntryRecord[];
  accounts?: TradingAccount[];
  startingBalance?: number;
  dailyPnlTarget?: number;
  onChangeDailyPnlTarget?: (next: number) => void;
}

const fmtCurrency = (val: number) =>
  (val < 0 ? '-$' : '$') +
  Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtCompactUsd = (val: number) => {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}$${abs.toFixed(0)}`;
};

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#111114',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#FAFAFA',
};

type CompareMetric = 'netPnl' | 'ddUsedPct' | 'targetPct' | 'winRate';

export const PerformanceOverview: React.FC<PerformanceOverviewProps> = ({
  ledger,
  accounts,
  startingBalance = 50000,
  dailyPnlTarget = 1000,
  onChangeDailyPnlTarget,
}) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [assetClassFilter, setAssetClassFilter] = useState<'ALL' | AssetClass>('ALL');
  const [symbolFilter, setSymbolFilter] = useState<string>('ALL');
  const [curveMode, setCurveMode] = useState<'equity' | 'net'>('equity');
  const [detailChartTab, setDetailChartTab] = useState<'breakdown' | 'drawdown' | 'timing'>('breakdown');
  const [compareMetric, setCompareMetric] = useState<CompareMetric>('netPnl');

  const effectiveStartingBalance = useMemo(() => {
    if (!accounts || accounts.length === 0) return startingBalance;
    if (accountFilter === 'ALL') {
      return accounts.reduce((sum, a) => sum + a.rules.startBalance, 0);
    }
    const matched = accounts.find((a) => a.accountName === accountFilter);
    return matched ? matched.rules.startBalance : startingBalance;
  }, [accounts, accountFilter, startingBalance]);

  const accountOptions = useMemo(() => {
    return Array.from(new Set(ledger.filter((e) => e.kind === 'trade').map((e) => e.accountId)));
  }, [ledger]);

  const symbolOptions = useMemo(() => {
    return Array.from(
      new Set(
        ledger
          .filter((e) => e.kind === 'trade')
          .filter((e) => assetClassFilter === 'ALL' || getInstrumentSpec(e.symbol).assetClass === assetClassFilter)
          .map((e) => e.symbol)
      )
    );
  }, [ledger, assetClassFilter]);

  const trades = useMemo(() => {
    return ledger
      .filter((e) => e.kind === 'trade')
      .filter((e) => accountFilter === 'ALL' || e.accountId === accountFilter)
      .filter((e) => assetClassFilter === 'ALL' || getInstrumentSpec(e.symbol).assetClass === assetClassFilter)
      .filter((e) => symbolFilter === 'ALL' || e.symbol === symbolFilter)
      .sort((a, b) => a.exitTime.localeCompare(b.exitTime) || a.seq - b.seq);
  }, [ledger, accountFilter, assetClassFilter, symbolFilter]);

  const { dailyData, winLossData, equityData, tradeBars, setupData, hourData, weekdayData, summary } = useMemo(() => {
    const byDate: Record<string, { date: string; label: string; netPnl: number; trades: number; wins: number }> = {};
    const bySetup: Record<string, { setup: string; netPnl: number; trades: number; wins: number }> = {};
    const byHour: Record<string, { hourLabel: string; hourNum: number; netPnl: number; trades: number; wins: number }> = {};
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const byWeekday: Record<number, { day: string; order: number; netPnl: number; trades: number; wins: number }> = {
      1: { day: 'Mon', order: 1, netPnl: 0, trades: 0, wins: 0 },
      2: { day: 'Tue', order: 2, netPnl: 0, trades: 0, wins: 0 },
      3: { day: 'Wed', order: 3, netPnl: 0, trades: 0, wins: 0 },
      4: { day: 'Thu', order: 4, netPnl: 0, trades: 0, wins: 0 },
      5: { day: 'Fri', order: 5, netPnl: 0, trades: 0, wins: 0 },
    };
    let wins = 0;
    let losses = 0;
    let breakeven = 0;
    let grossWins = 0;
    let grossLosses = 0;
    let curWinStreak = 0;
    let curLossStreak = 0;
    let maxWinStreak = 0;
    let maxLossStreak = 0;

    const base = curveMode === 'equity' ? effectiveStartingBalance : 0;
    let running = base;
    let peak = base;
    let maxDrawdown = 0;

    const eqPoints: Array<{
      index: string;
      timeLabel: string;
      date: string;
      symbol: string;
      setup: string;
      tradePnl: number;
      balance: number;
      peakBalance: number;
      drawdown: number;
    }> = [
      {
        index: 'Start',
        timeLabel: 'Start',
        date: 'Baseline',
        symbol: '—',
        setup: 'Initial',
        tradePnl: 0,
        balance: base,
        peakBalance: base,
        drawdown: 0,
      },
    ];

    const perTradeBars: Array<{
      tradeLabel: string;
      date: string;
      symbol: string;
      setup: string;
      netPnl: number;
      cumPnl: number;
    }> = [];

    let cumNet = 0;

    trades.forEach((t, idx) => {
      const dateKey = t.exitTime.slice(0, 10);
      if (!byDate[dateKey]) {
        byDate[dateKey] = {
          date: dateKey,
          label: dateKey.slice(5),
          netPnl: 0,
          trades: 0,
          wins: 0,
        };
      }
      byDate[dateKey].netPnl = Math.round((byDate[dateKey].netPnl + t.netPnl) * 100) / 100;
      byDate[dateKey].trades += 1;

      const setupName = t.setup || 'Untagged';
      if (!bySetup[setupName]) {
        bySetup[setupName] = { setup: setupName, netPnl: 0, trades: 0, wins: 0 };
      }
      bySetup[setupName].netPnl = Math.round((bySetup[setupName].netPnl + t.netPnl) * 100) / 100;
      bySetup[setupName].trades += 1;

      const dt = new Date(t.entryTime || t.exitTime);
      const hr = Number.isNaN(dt.getTime()) ? 14 : getHourInTimeZone(dt, timePrefs.timeZone);
      const hrKey = formatHour12h(hr, timePrefs.timeFormat);
      if (!byHour[hrKey]) {
        byHour[hrKey] = { hourLabel: hrKey, hourNum: hr, netPnl: 0, trades: 0, wins: 0 };
      }
      byHour[hrKey].netPnl = Math.round((byHour[hrKey].netPnl + t.netPnl) * 100) / 100;
      byHour[hrKey].trades += 1;

      const wd = Number.isNaN(dt.getTime()) ? 1 : dt.getUTCDay();
      if (!byWeekday[wd]) {
        byWeekday[wd] = { day: weekdayNames[wd] ?? 'Day', order: wd === 0 ? 7 : wd, netPnl: 0, trades: 0, wins: 0 };
      }
      byWeekday[wd].netPnl = Math.round((byWeekday[wd].netPnl + t.netPnl) * 100) / 100;
      byWeekday[wd].trades += 1;

      if (t.netPnl > 0) {
        byDate[dateKey].wins += 1;
        bySetup[setupName].wins += 1;
        byHour[hrKey].wins += 1;
        byWeekday[wd].wins += 1;
        wins += 1;
        grossWins += t.netPnl;
        curWinStreak += 1;
        curLossStreak = 0;
        maxWinStreak = Math.max(maxWinStreak, curWinStreak);
      } else if (t.netPnl < 0) {
        losses += 1;
        grossLosses += Math.abs(t.netPnl);
        curLossStreak += 1;
        curWinStreak = 0;
        maxLossStreak = Math.max(maxLossStreak, curLossStreak);
      } else {
        breakeven += 1;
      }

      running = Math.round((running + t.netPnl) * 100) / 100;
      cumNet = Math.round((cumNet + t.netPnl) * 100) / 100;
      peak = Math.max(peak, running);
      const dd = Math.round((running - peak) * 100) / 100;
      maxDrawdown = Math.max(maxDrawdown, peak - running);

      eqPoints.push({
        index: `#${idx + 1}`,
        timeLabel: dateKey.slice(5),
        date: dateKey,
        symbol: t.symbol,
        setup: setupName,
        tradePnl: t.netPnl,
        balance: running,
        peakBalance: peak,
        drawdown: dd,
      });

      perTradeBars.push({
        tradeLabel: `#${idx + 1}`,
        date: dateKey,
        symbol: t.symbol,
        setup: setupName,
        netPnl: t.netPnl,
        cumPnl: cumNet,
      });
    });

    const dailyArr = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
    const setupArr = Object.values(bySetup).sort((a, b) => b.netPnl - a.netPnl);
    const hourArr = Object.values(byHour).sort((a, b) => a.hourNum - b.hourNum);
    const weekdayArr = Object.values(byWeekday)
      .filter((d) => d.order >= 1 && d.order <= 5 || d.trades > 0)
      .sort((a, b) => a.order - b.order);
    const totalCount = wins + losses + breakeven;
    const winRate = totalCount > 0 ? Math.round((wins / totalCount) * 1000) / 10 : 0;
    const profitFactor =
      grossLosses > 0 ? Math.round((grossWins / grossLosses) * 100) / 100 : grossWins > 0 ? Infinity : 0;
    const avgWin = wins > 0 ? grossWins / wins : 0;
    const avgLoss = losses > 0 ? grossLosses / losses : 0;
    const expectancy = totalCount > 0 ? cumNet / totalCount : 0;
    const daysHitTarget = dailyPnlTarget > 0 ? dailyArr.filter((d) => d.netPnl >= dailyPnlTarget).length : 0;

    const wlData = [
      { name: 'Wins', value: wins, color: '#10B981' },
      { name: 'Losses', value: losses, color: '#F43F5E' },
      ...(breakeven > 0 ? [{ name: 'Breakeven', value: breakeven, color: '#64748B' }] : []),
    ];

    return {
      dailyData: dailyArr,
      winLossData: wlData,
      equityData: eqPoints,
      tradeBars: perTradeBars,
      setupData: setupArr,
      hourData: hourArr,
      weekdayData: weekdayArr,
      summary: {
        totalCount,
        wins,
        losses,
        breakeven,
        winRate,
        profitFactor,
        avgWin,
        avgLoss,
        expectancy,
        maxWinStreak,
        maxLossStreak,
        daysHitTarget,
        netPnl: cumNet,
        endingBalance: running,
        maxDrawdown: Math.round(maxDrawdown * 100) / 100,
      },
    };
  }, [trades, curveMode, effectiveStartingBalance, dailyPnlTarget, timePrefs.timeZone, timePrefs.timeFormat]);

  // Cross-account comparison combining live TradingAccounts + Ledger trade history
  const accountComparisonRows = useMemo(() => {
    const ledgerByAcct: Record<string, { trades: number; wins: number; netPnl: number; symbols: Set<string> }> = {};
    for (const e of ledger) {
      if (e.kind !== 'trade') continue;
      if (!ledgerByAcct[e.accountId]) {
        ledgerByAcct[e.accountId] = { trades: 0, wins: 0, netPnl: 0, symbols: new Set() };
      }
      ledgerByAcct[e.accountId].trades += 1;
      if (e.netPnl > 0) ledgerByAcct[e.accountId].wins += 1;
      ledgerByAcct[e.accountId].netPnl = Math.round((ledgerByAcct[e.accountId].netPnl + e.netPnl) * 100) / 100;
      ledgerByAcct[e.accountId].symbols.add(e.symbol);
    }

    if (accounts && accounts.length > 0) {
      return accounts.map((acct) => {
        const u = calcUsage(acct.rules, acct.state);
        const hist = ledgerByAcct[acct.accountName] ?? { trades: 0, wins: 0, netPnl: 0, symbols: new Set([acct.symbol]) };
        const liveNetFromStart = Math.round((acct.state.equity - acct.rules.startBalance) * 100) / 100;
        const target = acct.profitTarget ?? acct.rules.startBalance * 0.06;
        const targetPct = target > 0 ? Math.max(0, Math.min(100, Math.round((liveNetFromStart / target) * 100))) : 0;
        const winRate = hist.trades > 0 ? Math.round((hist.wins / hist.trades) * 100) : 0;
        const spec = getInstrumentSpec(acct.symbol);

        return {
          id: acct.id,
          accountName: acct.accountName,
          shortName: acct.accountName.split('·')[0].trim(),
          firm: acct.firm,
          symbol: acct.symbol,
          assetClass: spec.assetClass,
          equity: acct.state.equity,
          netPnl: liveNetFromStart,
          ledgerNet: hist.netPnl,
          ddUsedPct: Math.min(100, Math.round(u.worst * 100)),
          roomDollars: Math.round(u.roomDollars),
          targetPct,
          targetDollars: target,
          winRate,
          trades: hist.trades,
          status: acct.status,
        };
      });
    }

    return Object.entries(ledgerByAcct).map(([name, hist]) => ({
      id: name,
      accountName: name,
      shortName: name.split('·')[0].trim(),
      firm: 'Prop Account',
      symbol: Array.from(hist.symbols).join(', '),
      assetClass: getInstrumentSpec(Array.from(hist.symbols)[0] || 'NQ').assetClass,
      equity: startingBalance + hist.netPnl,
      netPnl: hist.netPnl,
      ledgerNet: hist.netPnl,
      ddUsedPct: 0,
      roomDollars: 0,
      targetPct: Math.max(0, Math.min(100, Math.round((hist.netPnl / 3000) * 100))),
      targetDollars: 3000,
      winRate: hist.trades > 0 ? Math.round((hist.wins / hist.trades) * 100) : 0,
      trades: hist.trades,
      status: 'protected' as const,
    }));
  }, [accounts, ledger, startingBalance]);

  return (
    <div className="space-y-6">
      <section
        aria-label="Performance Overview & P&L Charting"
        className="pg-surface p-5 space-y-5"
      >
        {/* Header & Interactive Filters */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <TrendingUp className="w-5 h-5 text-emerald-500 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Performance Overview &amp; Multi-Asset P&amp;L Charting
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verified ledger analytics across Futures, Commodities, Forex, Options, and Crypto.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter performance by account"
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">All Accounts ({ledger.filter((e) => e.kind === 'trade').length} trades)</option>
              {accountOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter performance by asset class"
              value={assetClassFilter}
              onChange={(e) => {
                setAssetClassFilter(e.target.value as 'ALL' | AssetClass);
                setSymbolFilter('ALL');
              }}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">All Asset Classes</option>
              {ASSET_CLASSES.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>

            {symbolOptions.length > 0 && (
              <select
                aria-label="Filter performance by symbol"
                value={symbolFilter}
                onChange={(e) => setSymbolFilter(e.target.value)}
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-xs text-slate-900 dark:text-white"
              >
                <option value="ALL">All Symbols</option>
                {symbolOptions.map((sym) => (
                  <option key={sym} value={sym}>
                    {sym} ({getInstrumentSpec(sym).assetClass})
                  </option>
                ))}
              </select>
            )}

            <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
              <button
                type="button"
                onClick={() => setCurveMode('equity')}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                  curveMode === 'equity'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Balance (${(effectiveStartingBalance / 1000).toFixed(0)}k)
              </button>
              <button
                type="button"
                onClick={() => setCurveMode('net')}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                  curveMode === 'net'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Net P&amp;L ($0)
              </button>
            </div>
          </div>
        </div>

        {summary.totalCount === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No closed trades recorded in the ledger for this selection yet. Execute an exit in the Trade Copier to populate charts.
          </div>
        ) : (
          <>
            {/* Summary Metric Row */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pb-3 border-b border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  {curveMode === 'equity' ? 'Current Balance' : 'Cumulative Net P&L'}
                </div>
                <div
                  className={`mt-0.5 text-lg font-bold font-mono tabular-nums ${
                    summary.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                  }`}
                >
                  {fmtCurrency(summary.endingBalance)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Win / Loss Ratio</div>
                <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {summary.winRate}% ({summary.wins}W / {summary.losses}L)
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Profit Factor</div>
                <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {summary.profitFactor === Infinity ? '∞' : summary.profitFactor.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Expectancy / Trade</div>
                <div
                  className={`mt-0.5 text-lg font-bold font-mono tabular-nums ${
                    summary.expectancy >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                  }`}
                >
                  {fmtCurrency(summary.expectancy)}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Daily Target Hits</div>
                <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {summary.daysHitTarget} / {dailyData.length} days
                </div>
              </div>
            </div>

            {/* Primary 3-Chart Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* 1. Cumulative Balance Progress (Area + Peak Line) */}
              <div className="lg:col-span-6 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Cumulative Balance Progress
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 font-mono">
                    Blue: Balance · Dashed: High-Water Mark
                  </span>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={equityData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                      <defs>
                        <linearGradient id="pgBalanceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                      <XAxis
                        dataKey="timeLabel"
                        tick={{ fontSize: 11, fill: '#94A3B8' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(v) => fmtCompactUsd(Number(v))}
                        tick={{ fontSize: 11, fill: '#94A3B8' }}
                        axisLine={false}
                        tickLine={false}
                        width={56}
                        domain={['auto', 'auto']}
                      />
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(value, name) => [
                          fmtCurrency(Number(value ?? 0)),
                          name === 'balance' ? 'Balance' : 'Peak Equity',
                        ]}
                        labelFormatter={(label, payload) => {
                          const row = payload?.[0]?.payload as
                            | { date: string; symbol: string; setup: string; tradePnl: number }
                            | undefined;
                          if (!row || row.date === 'Baseline') return 'Starting Baseline';
                          return `${label} · ${row.date} · ${row.symbol} (${row.setup}) · Trade ${fmtCurrency(row.tradePnl)}`;
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="balance"
                        stroke="#0EA5E9"
                        strokeWidth={2.25}
                        fill="url(#pgBalanceFill)"
                        isAnimationActive={false}
                      />
                      <Line
                        type="stepAfter"
                        dataKey="peakBalance"
                        stroke="#10B981"
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* 2. Daily P&L Bar Chart with Daily P&L Target Line */}
              <div className="lg:col-span-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                    <Target className="w-3.5 h-3.5 text-emerald-500" />
                    Daily P&amp;L vs Target
                  </span>
                  {onChangeDailyPnlTarget ? (
                    <label className="inline-flex items-center gap-1 font-mono text-slate-500 dark:text-slate-400">
                      <span>$</span>
                      <input
                        type="number"
                        min={50}
                        step={50}
                        aria-label="Daily P&L Target"
                        value={dailyPnlTarget}
                        onChange={(e) => onChangeDailyPnlTarget(Math.max(0, Number(e.target.value)))}
                        className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-1.5 py-0.5 text-xs font-mono text-slate-900 dark:text-white"
                      />
                    </label>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400 font-mono">
                      Target ${dailyPnlTarget.toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dailyData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#94A3B8' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(v) => fmtCompactUsd(Number(v))}
                        tick={{ fontSize: 11, fill: '#94A3B8' }}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                      />
                      <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
                      {dailyPnlTarget > 0 && (
                        <ReferenceLine
                          y={dailyPnlTarget}
                          stroke="#10B981"
                          strokeDasharray="4 4"
                          strokeWidth={1.5}
                          label={{ value: 'Target', position: 'insideTopRight', fill: '#10B981', fontSize: 10 }}
                        />
                      )}
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(value) => [fmtCurrency(Number(value ?? 0)), 'Daily Net']}
                        labelFormatter={(label, payload) => {
                          const row = payload?.[0]?.payload as { date: string; trades: number; wins: number } | undefined;
                          if (!row) return String(label);
                          return `${row.date} · ${row.trades} trades (${row.wins}W)`;
                        }}
                      />
                      <Bar dataKey="netPnl" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                        {dailyData.map((entry) => (
                          <Cell
                            key={entry.date}
                            fill={
                              entry.netPnl >= dailyPnlTarget && dailyPnlTarget > 0
                                ? '#0EA5E9'
                                : entry.netPnl >= 0
                                ? '#10B981'
                                : '#F43F5E'
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* 3. Win / Loss Ratio Donut Chart */}
              <div className="lg:col-span-3 space-y-2 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Win / Loss Ratio</span>
                  <span className="text-slate-500 dark:text-slate-400 font-mono">
                    {summary.totalCount} trades
                  </span>
                </div>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={winLossData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={44}
                        outerRadius={68}
                        paddingAngle={3}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {winLossData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(value, name) => [`${value} trades`, String(name)]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 text-xs border-t border-slate-100 dark:border-slate-800 pt-2 font-mono tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-emerald-600 dark:text-emerald-400 font-medium">
                      Avg Win ({summary.wins})
                    </span>
                    <span className="text-slate-900 dark:text-white">{fmtCurrency(summary.avgWin)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-rose-500 font-medium">
                      Avg Loss ({summary.losses})
                    </span>
                    <span className="text-slate-900 dark:text-white">{fmtCurrency(-summary.avgLoss)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Secondary P&L Analytics: Trade Attribution, Setup P&L & Underwater Drawdown */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Granular P&amp;L Attribution &amp; Drawdown Analysis
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Switch between per-trade/setup attribution and peak-to-trough underwater equity curve.
                  </p>
                </div>
                <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
                  <button
                    type="button"
                    onClick={() => setDetailChartTab('breakdown')}
                    className={`px-3 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                      detailChartTab === 'breakdown'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Trades &amp; Setups
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailChartTab('timing')}
                    className={`px-3 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                      detailChartTab === 'timing'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Session &amp; Day Edge
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailChartTab('drawdown')}
                    className={`px-3 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                      detailChartTab === 'drawdown'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Underwater Drawdown
                  </button>
                </div>
              </div>

              {detailChartTab === 'breakdown' ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Trade-by-Trade Net P&L */}
                  <div className="lg:col-span-7 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Trade-by-Trade Net P&amp;L
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono">
                        Chronological sequence ({tradeBars.length} trades)
                      </span>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={tradeBars} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                          <XAxis
                            dataKey="tradeLabel"
                            tick={{ fontSize: 11, fill: '#94A3B8' }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            tickFormatter={(v) => fmtCompactUsd(Number(v))}
                            tick={{ fontSize: 11, fill: '#94A3B8' }}
                            axisLine={false}
                            tickLine={false}
                            width={50}
                          />
                          <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
                          <Tooltip
                            contentStyle={TOOLTIP_STYLE}
                            formatter={(value) => [fmtCurrency(Number(value ?? 0)), 'Trade P&L']}
                            labelFormatter={(label, payload) => {
                              const row = payload?.[0]?.payload as
                                | { date: string; symbol: string; setup: string; cumPnl: number }
                                | undefined;
                              if (!row) return String(label);
                              return `${label} · ${row.date} · ${row.symbol} (${row.setup}) · Cum ${fmtCurrency(row.cumPnl)}`;
                            }}
                          />
                          <Bar dataKey="netPnl" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                            {tradeBars.map((entry) => (
                              <Cell
                                key={entry.tradeLabel}
                                fill={entry.netPnl >= 0 ? '#10B981' : '#F43F5E'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* P&L by Setup / Strategy */}
                  <div className="lg:col-span-5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Net P&amp;L by Setup
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono">
                        {setupData.length} setups
                      </span>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={setupData}
                          layout="vertical"
                          margin={{ top: 8, right: 16, left: 10, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" horizontal={false} />
                          <XAxis
                            type="number"
                            tickFormatter={(v) => fmtCompactUsd(Number(v))}
                            tick={{ fontSize: 11, fill: '#94A3B8' }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="setup"
                            tick={{ fontSize: 11, fill: '#94A3B8' }}
                            axisLine={false}
                            tickLine={false}
                            width={102}
                          />
                          <ReferenceLine x={0} stroke="#64748B" strokeOpacity={0.5} />
                          <Tooltip
                            contentStyle={TOOLTIP_STYLE}
                            formatter={(value) => [fmtCurrency(Number(value ?? 0)), 'Setup Net P&L']}
                            labelFormatter={(label, payload) => {
                              const row = payload?.[0]?.payload as { trades: number; wins: number } | undefined;
                              if (!row) return String(label);
                              const wr = row.trades > 0 ? Math.round((row.wins / row.trades) * 100) : 0;
                              return `${label} · ${row.trades} trades (${wr}% win rate)`;
                            }}
                          />
                          <Bar dataKey="netPnl" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                            {setupData.map((entry) => (
                              <Cell
                                key={entry.setup}
                                fill={entry.netPnl >= 0 ? '#0EA5E9' : '#F43F5E'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              ) : detailChartTab === 'timing' ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Net P&L by Entry Hour */}
                  <div className="lg:col-span-6 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Net P&amp;L by Entry Hour ({tzAbbr})
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono">
                        Streak: {summary.maxWinStreak}W / {summary.maxLossStreak}L
                      </span>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={hourData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                          <XAxis dataKey="hourLabel" tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                          <YAxis tickFormatter={(v) => fmtCompactUsd(Number(v))} tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} width={50} />
                          <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
                          <Tooltip
                            contentStyle={TOOLTIP_STYLE}
                            formatter={(value) => [fmtCurrency(Number(value ?? 0)), 'Hour Net P&L']}
                            labelFormatter={(label, payload) => {
                              const row = payload?.[0]?.payload as { trades: number; wins: number } | undefined;
                              if (!row) return String(label);
                              const wr = row.trades > 0 ? Math.round((row.wins / row.trades) * 100) : 0;
                              return `${label} ${tzAbbr} · ${row.trades} trades (${wr}% win rate)`;
                            }}
                          />
                          <Bar dataKey="netPnl" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                            {hourData.map((entry) => (
                              <Cell key={entry.hourLabel} fill={entry.netPnl >= 0 ? '#10B981' : '#F43F5E'} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Net P&L by Day of Week */}
                  <div className="lg:col-span-6 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Net P&amp;L by Day of Week
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono">
                        Mon–Fri distribution
                      </span>
                    </div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={weekdayData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                          <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                          <YAxis tickFormatter={(v) => fmtCompactUsd(Number(v))} tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} width={50} />
                          <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
                          <Tooltip
                            contentStyle={TOOLTIP_STYLE}
                            formatter={(value) => [fmtCurrency(Number(value ?? 0)), 'Day Net P&L']}
                            labelFormatter={(label, payload) => {
                              const row = payload?.[0]?.payload as { trades: number; wins: number } | undefined;
                              if (!row) return String(label);
                              const wr = row.trades > 0 ? Math.round((row.wins / row.trades) * 100) : 0;
                              return `${label} · ${row.trades} trades (${wr}% win rate)`;
                            }}
                          />
                          <Bar dataKey="netPnl" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                            {weekdayData.map((entry) => (
                              <Cell key={entry.day} fill={entry.netPnl >= 0 ? '#0EA5E9' : '#F43F5E'} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              ) : (
                /* Underwater Drawdown Chart */
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Underwater Drawdown Depth (Peak-to-Trough $)
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-mono">
                      Max Drawdown: {fmtCurrency(-summary.maxDrawdown)}
                    </span>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={equityData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                        <defs>
                          <linearGradient id="pgDrawdownFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#F43F5E" stopOpacity={0.08} />
                            <stop offset="95%" stopColor="#F43F5E" stopOpacity={0.38} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                        <XAxis
                          dataKey="index"
                          tick={{ fontSize: 11, fill: '#94A3B8' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={(v) => fmtCompactUsd(Number(v))}
                          tick={{ fontSize: 11, fill: '#94A3B8' }}
                          axisLine={false}
                          tickLine={false}
                          width={54}
                          domain={['auto', 0]}
                        />
                        <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
                        <Tooltip
                          contentStyle={TOOLTIP_STYLE}
                          formatter={(value) => [fmtCurrency(Number(value ?? 0)), 'Drawdown']}
                          labelFormatter={(label, payload) => {
                            const row = payload?.[0]?.payload as { date: string; symbol: string; setup: string } | undefined;
                            if (!row || row.date === 'Baseline') return 'Starting Baseline ($0 DD)';
                            return `${label} · ${row.date} · ${row.symbol} (${row.setup})`;
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="drawdown"
                          stroke="#F43F5E"
                          strokeWidth={2}
                          fill="url(#pgDrawdownFill)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Portfolio P&L Calendar Heatmap */}
      <PnlCalendarHeatmap
        ledger={ledger}
        accounts={accounts}
        dailyPnlTarget={dailyPnlTarget}
        accountFilter={accountFilter}
        onAccountFilterChange={setAccountFilter}
        assetClassFilter={assetClassFilter}
        symbolFilter={symbolFilter}
      />

      {/* Cross-Account Comparison Chart & Matrix */}
      <section
        aria-label="Account Comparison"
        className="pg-surface p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Scale className="w-5 h-5 text-emerald-500 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Multi-Account Performance &amp; Risk Comparison
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Side-by-side comparison across prop firms, asset classes, drawdown cushion, and profit target progress.
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
            {(
              [
                ['netPnl', 'Net P&L ($)'],
                ['targetPct', 'Target Progress (%)'],
                ['ddUsedPct', 'Drawdown Used (%)'],
                ['winRate', 'Win Rate (%)'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCompareMetric(k)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                  compareMetric === k
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Bar Chart Comparison */}
          <div className="lg:col-span-5 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={accountComparisonRows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
                <XAxis
                  dataKey="shortName"
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) =>
                    compareMetric === 'netPnl' ? fmtCompactUsd(Number(v)) : `${Number(v)}%`
                  }
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  axisLine={false}
                  tickLine={false}
                  width={50}
                />
                <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
                {compareMetric === 'ddUsedPct' && (
                  <ReferenceLine
                    y={85}
                    stroke="#F43F5E"
                    strokeDasharray="4 4"
                    label={{ value: '85% Auto-Close', position: 'insideTopRight', fill: '#F43F5E', fontSize: 10 }}
                  />
                )}
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value) => [
                    compareMetric === 'netPnl' ? fmtCurrency(Number(value ?? 0)) : `${Number(value ?? 0)}%`,
                    compareMetric === 'netPnl'
                      ? 'Net P&L'
                      : compareMetric === 'targetPct'
                      ? 'Target Progress'
                      : compareMetric === 'ddUsedPct'
                      ? 'Drawdown Used'
                      : 'Win Rate',
                  ]}
                  labelFormatter={(_, payload) => {
                    const row = payload?.[0]?.payload as (typeof accountComparisonRows)[number] | undefined;
                    if (!row) return '';
                    return `${row.accountName} · ${row.firm} · ${row.symbol} (${row.assetClass})`;
                  }}
                />
                <Bar dataKey={compareMetric} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {accountComparisonRows.map((row) => {
                    let fill = '#0EA5E9';
                    if (compareMetric === 'netPnl') {
                      fill = row.netPnl >= 0 ? '#10B981' : '#F43F5E';
                    } else if (compareMetric === 'ddUsedPct') {
                      fill = row.ddUsedPct >= 80 ? '#F43F5E' : row.ddUsedPct >= 70 ? '#F59E0B' : '#10B981';
                    } else if (compareMetric === 'winRate') {
                      fill = row.winRate >= 50 ? '#10B981' : '#F59E0B';
                    }
                    return <Cell key={row.id} fill={fill} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Account Comparison Matrix Table */}
          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 text-left font-medium">Account</th>
                  <th className="py-2 px-2 text-left font-medium">Asset / Sym</th>
                  <th className="py-2 px-2 text-right font-medium">Equity</th>
                  <th className="py-2 px-2 text-right font-medium">Net P&amp;L</th>
                  <th className="py-2 px-2 text-right font-medium">DD Used</th>
                  <th className="py-2 px-2 text-right font-medium">Target</th>
                  <th className="py-2 pl-2 text-right font-medium">Win Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
                {accountComparisonRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3 font-sans">
                      <div className="font-semibold text-slate-900 dark:text-white">{row.accountName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.firm} · {row.status}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 font-sans text-slate-700 dark:text-slate-300">
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">{row.symbol}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">{row.assetClass}</span>
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-900 dark:text-white">
                      ${row.equity.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-semibold ${
                        row.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {fmtCurrency(row.netPnl)}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-semibold ${
                        row.ddUsedPct >= 80
                          ? 'text-rose-500'
                          : row.ddUsedPct >= 70
                          ? 'text-amber-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {row.ddUsedPct}%
                      <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        ${row.roomDollars.toLocaleString()} left
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-300">
                      {row.targetPct}%
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        of ${row.targetDollars.toLocaleString()}
                      </span>
                    </td>
                    <td className="py-2.5 pl-2 text-right text-slate-900 dark:text-white">
                      {row.trades > 0 ? `${row.winRate}% (${row.trades})` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
