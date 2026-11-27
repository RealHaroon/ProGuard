import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  BarChart3,
  CheckCircle2,
  DollarSign,
  Gauge,
  ShieldAlert,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { isVerifiedWithinHours } from '../engine/copierAndDiscipline';
import { calcUsage } from '../engine/riskEngine';
import { FirmRuleRecord, LedgerEntryRecord, PayoutRecord, TradingAccount } from '../engine/types';

interface FirmLeaderboardViewProps {
  firmRules: FirmRuleRecord[];
  accounts: TradingAccount[];
  payouts: PayoutRecord[];
  ledger: LedgerEntryRecord[];
}

type SortKey = 'score' | 'roiPct' | 'ddEfficiency' | 'payoutCount' | 'payoutUsd' | 'netTradingPnl';
type ChartMetric = 'score' | 'roiPct' | 'ddEfficiency' | 'payoutUsd' | 'payoutCount';
type FirmFilter = 'ALL' | 'ACTIVE_ONLY' | 'NO_INTRADAY' | 'COPIER_ALLOWED';

export interface FirmLeaderboardRow {
  id: string;
  firm: string;
  shortFirm: string;
  accountType: string;
  startBalance: number;
  maxDrawdown: number;
  dailyLossLimit: number;
  ddType: FirmRuleRecord['ddType'];
  profitTarget: number | null;
  consistencyPct: number | null;
  minTradingDays: number;
  copierPolicy: FirmRuleRecord['copierPolicy'];
  freshVerified: boolean;
  quarantined: boolean;
  // Computed metrics
  activeAccounts: number;
  payoutCount: number;
  payoutUsd: number;
  feesUsd: number;
  netCashflowUsd: number;
  roiPct: number;
  capitalReturnPct: number;
  ledgerTrades: number;
  winRatePct: number;
  netTradingPnl: number;
  liveDdUsedPct: number;
  ddEfficiency: number;
  targetToDdRatio: number;
  score: number;
  rank: number;
}

const fmtUsd = (val: number, decimals = 0) =>
  (val < 0 ? '-$' : '$') +
  Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#111114',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#FAFAFA',
};

function shortenFirm(firm: string): string {
  if (firm === 'Apex Trader Funding') return 'Apex';
  if (firm === 'MyFundedFutures') return 'MFFU';
  if (firm === 'FundedNext Futures') return 'FundedNext';
  return firm;
}

export const FirmLeaderboardView: React.FC<FirmLeaderboardViewProps> = ({
  firmRules,
  accounts,
  payouts,
  ledger,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('score');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('score');
  const [firmFilter, setFirmFilter] = useState<FirmFilter>('ALL');
  const [compareLeft, setCompareLeft] = useState<string>(firmRules[0]?.firm ?? 'Apex Trader Funding');
  const [compareRight, setCompareRight] = useState<string>(firmRules[1]?.firm ?? 'Topstep');

  const rows = useMemo<FirmLeaderboardRow[]>(() => {
    const baseRows = firmRules.map((rule) => {
      const firmAccounts = accounts.filter((a) => a.firm === rule.firm);
      const firmPayouts = payouts.filter((p) => p.firm === rule.firm && p.kind === 'payout');
      const firmExpenses = payouts.filter((p) => p.firm === rule.firm && p.kind === 'expense');
      const firmTrades = ledger.filter((e) => e.kind === 'trade' && e.propFirm === rule.firm);

      const payoutCount = firmPayouts.length;
      const payoutUsd = firmPayouts.reduce((s, p) => s + p.amount, 0);
      const feesUsd = firmExpenses.reduce((s, p) => s + p.amount, 0);
      const netCashflowUsd = payoutUsd - feesUsd;

      const ledgerNet = firmTrades.reduce((s, t) => s + t.netPnl, 0);
      const liveNet = firmAccounts.reduce((s, a) => s + (a.state.equity - a.rules.startBalance), 0);
      const netTradingPnl = Math.round((firmAccounts.length > 0 ? liveNet : ledgerNet) * 100) / 100;

      const wins = firmTrades.filter((t) => t.netPnl > 0).length;
      const winRatePct = firmTrades.length > 0 ? Math.round((wins / firmTrades.length) * 100) : 0;

      // ROI: Fee ROI when fees exist; fallback to Return on Max Drawdown Risk Capital when no fees logged
      const capitalReturnPct =
        rule.maxDrawdown > 0 ? Math.round((netTradingPnl / rule.maxDrawdown) * 1000) / 10 : 0;
      const roiPct =
        feesUsd > 0
          ? Math.round(((payoutUsd - feesUsd) / feesUsd) * 1000) / 10
          : capitalReturnPct;

      // Average live drawdown utilization across the firm's accounts
      const liveDdUsedPct =
        firmAccounts.length > 0
          ? Math.round(
              (firmAccounts.reduce((s, a) => s + Math.min(1, calcUsage(a.rules, a.state).worst), 0) /
                firmAccounts.length) *
                100
            )
          : 0;

      // Rule structure favorability + actual profit efficiency per unit of DD used
      const ddRuleBonus =
        rule.ddType === 'static' ? 18 : rule.ddType === 'trailing_eod' ? 12 : 4;
      const target = rule.profitTarget ?? rule.maxDrawdown * 1.5;
      const targetToDdRatio = rule.maxDrawdown > 0 ? Math.round((target / rule.maxDrawdown) * 100) / 100 : 1.5;
      const ratioEfficiency = Math.max(0, Math.min(25, Math.round((1.8 - targetToDdRatio) * 20 + 12)));

      // Performance profit vs drawdown efficiency (0–57 points)
      const ddRemainingBonus = firmAccounts.length > 0 ? Math.max(0, 32 - liveDdUsedPct * 0.45) : 16;
      const profitEfficiencyBonus =
        rule.maxDrawdown > 0
          ? Math.max(-15, Math.min(25, Math.round((netTradingPnl / rule.maxDrawdown) * 45)))
          : 0;
      const ddEfficiency = Math.max(
        5,
        Math.min(100, Math.round(ddRuleBonus + ratioEfficiency + ddRemainingBonus + profitEfficiencyBonus))
      );

      // Composite Leaderboard Score (0–100)
      const roiScore = Math.max(0, Math.min(30, Math.round(roiPct / 12)));
      const payoutScore = Math.min(25, payoutCount * 14 + Math.round(payoutUsd / 250));
      const complianceBonus = isVerifiedWithinHours(rule.verifiedOn, undefined, 1) && !rule.quarantined ? 10 : 0;
      const score = Math.max(
        0,
        Math.min(100, Math.round(ddEfficiency * 0.45 + roiScore + payoutScore + complianceBonus))
      );

      return {
        id: rule.id,
        firm: rule.firm,
        shortFirm: shortenFirm(rule.firm),
        accountType: rule.accountType,
        startBalance: rule.startBalance,
        maxDrawdown: rule.maxDrawdown,
        dailyLossLimit: rule.dailyLossLimit,
        ddType: rule.ddType,
        profitTarget: rule.profitTarget,
        consistencyPct: rule.consistencyPct,
        minTradingDays: rule.minTradingDays,
        copierPolicy: rule.copierPolicy,
        freshVerified: isVerifiedWithinHours(rule.verifiedOn, undefined, 1) && !rule.quarantined,
        quarantined: rule.quarantined,
        activeAccounts: firmAccounts.length,
        payoutCount,
        payoutUsd,
        feesUsd,
        netCashflowUsd,
        roiPct,
        capitalReturnPct,
        ledgerTrades: firmTrades.length,
        winRatePct,
        netTradingPnl,
        liveDdUsedPct,
        ddEfficiency,
        targetToDdRatio,
        score,
        rank: 0,
      };
    });

    const sortedByComposite = [...baseRows].sort((a, b) => b.score - a.score);
    sortedByComposite.forEach((r, idx) => {
      r.rank = idx + 1;
    });
    return sortedByComposite;
  }, [firmRules, accounts, payouts, ledger]);

  const filteredAndSorted = useMemo(() => {
    const filtered = rows.filter((r) => {
      if (firmFilter === 'ACTIVE_ONLY') return r.activeAccounts > 0;
      if (firmFilter === 'NO_INTRADAY') return r.ddType !== 'trailing_intraday';
      if (firmFilter === 'COPIER_ALLOWED') return r.copierPolicy === 'allowed';
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'roiPct') return b.roiPct - a.roiPct;
      if (sortBy === 'ddEfficiency') return b.ddEfficiency - a.ddEfficiency;
      if (sortBy === 'payoutCount') return b.payoutCount - a.payoutCount || b.payoutUsd - a.payoutUsd;
      if (sortBy === 'payoutUsd') return b.payoutUsd - a.payoutUsd;
      if (sortBy === 'netTradingPnl') return b.netTradingPnl - a.netTradingPnl;
      return b.score - a.score;
    });
  }, [rows, firmFilter, sortBy]);

  const summary = useMemo(() => {
    const topFirm = rows[0];
    const totalPayoutCount = rows.reduce((s, r) => s + r.payoutCount, 0);
    const totalPayoutUsd = rows.reduce((s, r) => s + r.payoutUsd, 0);
    const totalFeesUsd = rows.reduce((s, r) => s + r.feesUsd, 0);
    const overallFeeRoi =
      totalFeesUsd > 0 ? Math.round(((totalPayoutUsd - totalFeesUsd) / totalFeesUsd) * 100) : 0;
    const bestRoiFirm = [...rows].sort((a, b) => b.roiPct - a.roiPct)[0];
    const bestDdFirm = [...rows].sort((a, b) => b.ddEfficiency - a.ddEfficiency)[0];

    return {
      topFirm,
      totalPayoutCount,
      totalPayoutUsd,
      totalFeesUsd,
      overallFeeRoi,
      bestRoiFirm,
      bestDdFirm,
    };
  }, [rows]);

  const leftRow = rows.find((r) => r.firm === compareLeft) ?? rows[0];
  const rightRow = rows.find((r) => r.firm === compareRight) ?? rows[1] ?? rows[0];

  const metricLabel: Record<ChartMetric, string> = {
    score: 'Leaderboard Score (0–100)',
    roiPct: 'ROI (%)',
    ddEfficiency: 'Drawdown Efficiency (%)',
    payoutUsd: 'Total Payouts ($)',
    payoutCount: 'Payout Count',
  };

  return (
    <div className="space-y-6">
      {/* Top Unified KPI Summary Strip */}
      <div className="pg-surface grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800/80 overflow-hidden">
        <div className="p-4 lg:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>#1 Overall Prop Firm</span>
            <Trophy className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 dark:text-white truncate">
            {summary.topFirm?.firm ?? '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            Score {summary.topFirm?.score ?? 0}/100 · {summary.topFirm?.ddEfficiency ?? 0}% DD eff.
          </div>
        </div>

        <div className="p-4 lg:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Highest ROI Firm</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 dark:text-white truncate">
            {summary.bestRoiFirm?.firm ?? '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.bestRoiFirm ? `${summary.bestRoiFirm.roiPct > 0 ? '+' : ''}${summary.bestRoiFirm.roiPct}% ROI` : '—'} ·{' '}
            {summary.bestRoiFirm?.feesUsd ? `on ${fmtUsd(summary.bestRoiFirm.feesUsd)} fees` : 'on Max DD'}
          </div>
        </div>

        <div className="p-4 lg:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Top Drawdown Efficiency</span>
            <Gauge className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 dark:text-white truncate">
            {summary.bestDdFirm?.firm ?? '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {summary.bestDdFirm?.ddEfficiency ?? 0}/100 · {summary.bestDdFirm?.ddType.replace('_', ' ')}
          </div>
        </div>

        <div className="p-4 lg:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Payouts Logged</span>
            <DollarSign className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400">
            {summary.totalPayoutCount} ({fmtUsd(summary.totalPayoutUsd)})
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Net Fee ROI +{summary.overallFeeRoi}% · {fmtUsd(summary.totalFeesUsd)} spent
          </div>
        </div>
      </div>

      {/* Recharts Visual Firm Comparison Chart */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-500" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Prop Firm Performance Benchmark
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cross-firm comparison computed from verified firm rules, live account drawdown usage, trade ledger, and payouts.
              </p>
            </div>
          </div>

          <div className="inline-flex flex-wrap rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
            {(
              [
                ['score', 'Overall Score'],
                ['roiPct', 'ROI (%)'],
                ['ddEfficiency', 'DD Efficiency'],
                ['payoutUsd', 'Payouts ($)'],
                ['payoutCount', 'Payout Count'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setChartMetric(key)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                  chartMetric === key
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={filteredAndSorted} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" vertical={false} />
              <XAxis
                dataKey="shortFirm"
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => {
                  const n = Number(v);
                  if (chartMetric === 'roiPct' || chartMetric === 'ddEfficiency') return `${n}%`;
                  if (chartMetric === 'payoutUsd') return `$${n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n}`;
                  return String(n);
                }}
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                axisLine={false}
                tickLine={false}
                width={54}
              />
              <ReferenceLine y={0} stroke="#64748B" strokeOpacity={0.5} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value) => {
                  const n = Number(value ?? 0);
                  if (chartMetric === 'roiPct' || chartMetric === 'ddEfficiency') {
                    return [`${n}%`, metricLabel[chartMetric]];
                  }
                  if (chartMetric === 'payoutUsd') return [fmtUsd(n), metricLabel[chartMetric]];
                  return [String(n), metricLabel[chartMetric]];
                }}
                labelFormatter={(_, payload) => {
                  const r = payload?.[0]?.payload as FirmLeaderboardRow | undefined;
                  if (!r) return '';
                  return `#${r.rank} ${r.firm} (${r.accountType}) · ${r.payoutCount} payout(s)`;
                }}
              />
              <Bar dataKey={chartMetric} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {filteredAndSorted.map((entry) => {
                  const val = entry[chartMetric];
                  const fill =
                    val < 0
                      ? '#F43F5E'
                      : entry.rank === 1
                      ? '#10B981'
                      : val === 0
                      ? '#475569'
                      : '#0EA5E9';
                  return <Cell key={entry.id} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Main Ranked Prop Firm Leaderboard Matrix */}
      <div className="pg-surface overflow-hidden">
        <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-emerald-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Verified Prop Firm Leaderboard &amp; Rule Efficiency Matrix
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ranks {firmRules.length} prop firms by Composite Score, Fee/Capital ROI, Drawdown Efficiency, and Payout Track Record.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Filter prop firms"
              value={firmFilter}
              onChange={(e) => setFirmFilter(e.target.value as FirmFilter)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="ALL">All Firms ({rows.length})</option>
              <option value="ACTIVE_ONLY">Active Accounts Only</option>
              <option value="NO_INTRADAY">EOD / Static DD Only</option>
              <option value="COPIER_ALLOWED">Copier Allowed</option>
            </select>

            <select
              aria-label="Sort leaderboard by"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="score">Sort: Composite Score</option>
              <option value="roiPct">Sort: ROI (%)</option>
              <option value="ddEfficiency">Sort: Drawdown Efficiency</option>
              <option value="payoutCount">Sort: Payout Count</option>
              <option value="payoutUsd">Sort: Total Payouts ($)</option>
              <option value="netTradingPnl">Sort: Net Trading P&amp;L</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2.5 text-left font-medium">Rank</th>
                <th className="px-3 py-2.5 text-left font-medium">Prop Firm &amp; Tier</th>
                <th className="px-3 py-2.5 text-left font-medium">Rule Structure</th>
                <th className="px-3 py-2.5 text-right font-medium">ROI</th>
                <th className="px-3 py-2.5 text-left font-medium">DD Efficiency</th>
                <th className="px-3 py-2.5 text-right font-medium">Payouts</th>
                <th className="px-3 py-2.5 text-right font-medium">Net Trading P&amp;L</th>
                <th className="px-3 py-2.5 text-right font-medium">Win Rate</th>
                <th className="px-3 py-2.5 text-right font-medium">Score</th>
                <th className="px-3 py-2.5 text-left font-medium">Rule Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
              {filteredAndSorted.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                  <td className="px-3 py-3 font-bold text-slate-900 dark:text-white">
                    <span
                      className={
                        r.rank === 1
                          ? 'text-amber-500'
                          : r.rank === 2
                          ? 'text-emerald-500'
                          : r.rank === 3
                          ? 'text-emerald-500'
                          : 'text-slate-500'
                      }
                    >
                      #{r.rank}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-sans">
                    <div className="font-semibold text-slate-900 dark:text-white">{r.firm}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.accountType} · {r.activeAccounts > 0 ? `${r.activeAccounts} active` : 'Catalog'}
                    </div>
                  </td>
                  <td className="px-3 py-3 font-sans text-slate-700 dark:text-slate-300">
                    <div>
                      {r.ddType.replace('_', ' ')} · Max DD {fmtUsd(r.maxDrawdown)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Target/DD {r.targetToDdRatio}x · Min {r.minTradingDays}d ·{' '}
                      {r.consistencyPct ? `${Math.round(r.consistencyPct * 100)}% cons.` : 'No cons. cap'}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right">
                    <div
                      className={`font-bold ${
                        r.roiPct > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : r.roiPct < 0
                          ? 'text-rose-500'
                          : 'text-slate-500'
                      }`}
                    >
                      {r.roiPct > 0 ? '+' : ''}
                      {r.roiPct}%
                    </div>
                    <div className="text-[10px] font-sans text-slate-500">
                      {r.feesUsd > 0 ? `Fee ROI (${fmtUsd(r.feesUsd)})` : 'On Max DD'}
                    </div>
                  </td>
                  <td className="px-3 py-3 min-w-[140px]">
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-semibold text-slate-900 dark:text-white">{r.ddEfficiency}/100</span>
                      <span className="text-slate-500">
                        {r.activeAccounts > 0 ? `${r.liveDdUsedPct}% DD used` : 'Idle'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${
                          r.ddEfficiency >= 75
                            ? 'bg-emerald-500'
                            : r.ddEfficiency >= 55
                            ? 'bg-sky-500'
                            : 'bg-amber-500'
                        }`}
                        style={{ width: `${r.ddEfficiency}%` }}
                      />
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {r.payoutCount} payout{r.payoutCount === 1 ? '' : 's'}
                    </div>
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      {fmtUsd(r.payoutUsd)}
                    </div>
                  </td>
                  <td
                    className={`px-3 py-3 text-right font-semibold ${
                      r.netTradingPnl > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : r.netTradingPnl < 0
                        ? 'text-rose-500'
                        : 'text-slate-500'
                    }`}
                  >
                    {r.netTradingPnl > 0 ? '+' : ''}
                    {fmtUsd(r.netTradingPnl, 2)}
                  </td>
                  <td className="px-3 py-3 text-right text-slate-700 dark:text-slate-300">
                    {r.ledgerTrades > 0 ? `${r.winRatePct}% (${r.ledgerTrades})` : '—'}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <span className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">{r.score}</span>
                  </td>
                  <td className="px-3 py-3 font-sans">
                    {r.freshVerified ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-500 font-semibold">
                        <ShieldAlert className="w-3.5 h-3.5" /> {r.quarantined ? 'Quarantined' : 'Stale'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Head-to-Head Prop Firm Matchup Comparator */}
      {leftRow && rightRow && (
        <div className="pg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Head-to-Head Firm Rule &amp; ROI Matchup
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Select first firm to compare"
                value={leftRow.firm}
                onChange={(e) => setCompareLeft(e.target.value)}
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
              >
                {rows.map((r) => (
                  <option key={r.id} value={r.firm}>
                    {r.firm}
                  </option>
                ))}
              </select>
              <span className="text-slate-400 font-semibold">vs</span>
              <select
                aria-label="Select second firm to compare"
                value={rightRow.firm}
                onChange={(e) => setCompareRight(e.target.value)}
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
              >
                {rows.map((r) => (
                  <option key={r.id} value={r.firm}>
                    {r.firm}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                  <th className="py-2 text-left font-medium">Comparison Dimension</th>
                  <th className="py-2 text-right font-semibold text-emerald-600 dark:text-emerald-400">{leftRow.firm}</th>
                  <th className="py-2 text-right font-semibold text-emerald-600 dark:text-emerald-400">{rightRow.firm}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
                <tr>
                  <td className="py-2.5 font-sans text-slate-600 dark:text-slate-300">Leaderboard Rank &amp; Score</td>
                  <td className="py-2.5 text-right font-semibold text-slate-900 dark:text-white">#{leftRow.rank} ({leftRow.score}/100)</td>
                  <td className="py-2.5 text-right font-semibold text-slate-900 dark:text-white">#{rightRow.rank} ({rightRow.score}/100)</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-sans text-slate-600 dark:text-slate-300">ROI (%)</td>
                  <td className="py-2.5 text-right font-semibold text-slate-900 dark:text-white">{leftRow.roiPct > 0 ? '+' : ''}{leftRow.roiPct}%</td>
                  <td className="py-2.5 text-right font-semibold text-slate-900 dark:text-white">{rightRow.roiPct > 0 ? '+' : ''}{rightRow.roiPct}%</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-sans text-slate-600 dark:text-slate-300">Drawdown Efficiency</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{leftRow.ddEfficiency}/100 ({leftRow.ddType.replace('_', ' ')})</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{rightRow.ddEfficiency}/100 ({rightRow.ddType.replace('_', ' ')})</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-sans text-slate-600 dark:text-slate-300">Total Payout Count &amp; Volume</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{leftRow.payoutCount} ({fmtUsd(leftRow.payoutUsd)})</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{rightRow.payoutCount} ({fmtUsd(rightRow.payoutUsd)})</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-sans text-slate-600 dark:text-slate-300">Max DD vs Daily Limit</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{fmtUsd(leftRow.maxDrawdown)} / {fmtUsd(leftRow.dailyLossLimit)}</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{fmtUsd(rightRow.maxDrawdown)} / {fmtUsd(rightRow.dailyLossLimit)}</td>
                </tr>
                <tr>
                  <td className="py-2.5 font-sans text-slate-600 dark:text-slate-300">Consistency &amp; Min Days</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{leftRow.consistencyPct ? `${Math.round(leftRow.consistencyPct * 100)}%` : 'None'} · {leftRow.minTradingDays}d</td>
                  <td className="py-2.5 text-right text-slate-900 dark:text-white">{rightRow.consistencyPct ? `${Math.round(rightRow.consistencyPct * 100)}%` : 'None'} · {rightRow.minTradingDays}d</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
