import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Clock,
  Layers,
  Scale,
  TrendingUp,
} from 'lucide-react';
import { ASSET_CLASSES, getInstrumentSpec, INSTRUMENTS } from '../engine/instruments';
import { formatEtHmInPrefs, formatHm12h, formatTime12h, getTimeZoneAbbr, TimeFormatMode, useTimePrefs } from '../engine/timeFormat';
import { TradingAccount } from '../engine/types';

interface TraderToolkitViewProps {
  accounts: TradingAccount[];
  symbolPrices: Record<string, number>;
  historicalWinRatePct?: number;
  onSendToCopier: (symbol: string, side: 'buy' | 'sell', qty: number, stopTicks: number, setup: string) => void;
}

const fmtUsd = (n: number, decimals = 2) =>
  (n < 0 ? '-$' : '$') +
  Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

function getTzClock(now: Date, timeZone: string, timeFormat: TimeFormatMode) {
  const time = formatTime12h(now, { timeZone, timeFormat, includeSeconds: true });
  const day = now.toLocaleDateString('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const s = Number(parts.find((p) => p.type === 'second')?.value ?? 0);
  return { time, day, h, m, s };
}

export const TraderToolkitView: React.FC<TraderToolkitViewProps> = ({
  accounts,
  symbolPrices,
  historicalWinRatePct = 58,
  onSendToCopier,
}) => {
  const timePrefs = useTimePrefs();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Session clocks & countdown to 4:55 PM ET prop flatten cutoff
  const sessions = useMemo(() => {
    const ny = getTzClock(now, 'America/New_York', timePrefs.timeFormat);
    const lon = getTzClock(now, 'Europe/London', timePrefs.timeFormat);
    const tok = getTzClock(now, 'Asia/Tokyo', timePrefs.timeFormat);
    const chi = getTzClock(now, 'America/Chicago', timePrefs.timeFormat);
    const localSelected = getTzClock(now, timePrefs.timeZone, timePrefs.timeFormat);

    const nyMin = ny.h * 60 + ny.m;
    const nySecTotal = nyMin * 60 + ny.s;
    const cutoffSec = 16 * 3600 + 55 * 60; // 16:55 EST Prop EOD Cutoff
    let secsToCutoff = cutoffSec - nySecTotal;
    if (secsToCutoff < 0) secsToCutoff += 24 * 3600;
    const ch = Math.floor(secsToCutoff / 3600);
    const cm = Math.floor((secsToCutoff % 3600) / 60);
    const cs = secsToCutoff % 60;
    const cutoffCountdown = `${String(ch).padStart(2, '0')}:${String(cm).padStart(2, '0')}:${String(cs).padStart(2, '0')}`;

    let activeSession = 'After-Hours / Maintenance';
    let sessionTone = 'text-slate-500 dark:text-slate-400';
    if (nyMin >= 8 * 60 && nyMin < 9 * 60 + 30) {
      activeSession = 'NY Pre-Market & London Overlap';
      sessionTone = 'text-emerald-600 dark:text-emerald-400';
    } else if (nyMin >= 9 * 60 + 30 && nyMin < 12 * 60) {
      activeSession = 'NY Cash Open & Peak Liquidity';
      sessionTone = 'text-emerald-600 dark:text-emerald-400';
    } else if (nyMin >= 12 * 60 && nyMin < 14 * 60) {
      activeSession = 'NY Midday Lunch Chop';
      sessionTone = 'text-amber-600 dark:text-amber-400';
    } else if (nyMin >= 14 * 60 && nyMin < 16 * 60) {
      activeSession = 'NY Power Hour';
      sessionTone = 'text-emerald-600 dark:text-emerald-400';
    } else if (nyMin >= 16 * 60 && nyMin < 17 * 60) {
      activeSession = 'Prop Firm EOD Close Window';
      sessionTone = 'text-rose-500';
    } else if (nyMin >= 18 * 60 || nyMin < 3 * 60) {
      activeSession = 'Asia / Tokyo Open';
      sessionTone = 'text-emerald-600 dark:text-emerald-400';
    } else if (nyMin >= 3 * 60 && nyMin < 8 * 60) {
      activeSession = 'London Session';
      sessionTone = 'text-emerald-600 dark:text-emerald-400';
    }

    return { ny, lon, tok, chi, localSelected, cutoffCountdown, activeSession, sessionTone };
  }, [now, timePrefs.timeFormat, timePrefs.timeZone]);

  // 1. Universal Position Size, R:R & Multi-Target Scaling Calculator
  const [calcSymbol, setCalcSymbol] = useState('NQ');
  const [customTicker, setCustomTicker] = useState('NVDA');
  const [customPointValue, setCustomPointValue] = useState(100);
  const [calcAcctId, setCalcAcctId] = useState(accounts[0]?.id ?? 'custom');
  const [acctEquity, setAcctEquity] = useState(accounts[0]?.state.equity ?? 50000);
  const [riskMode, setRiskMode] = useState<'pct' | 'usd'>('usd');
  const [riskValue, setRiskValue] = useState(350);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');

  const activeSymbol = calcSymbol === '__CUSTOM__' ? customTicker.trim().toUpperCase() || 'CUSTOM' : calcSymbol;
  const spec = getInstrumentSpec(activeSymbol);
  const effectivePointValue = calcSymbol === '__CUSTOM__' ? Math.max(0.01, customPointValue) : spec.pointValue;
  const livePx = symbolPrices[activeSymbol] ?? spec.basePrice;

  const [entryPx, setEntryPx] = useState<number>(21000);
  const [stopPx, setStopPx] = useState<number>(20985);
  const [tp1Px, setTp1Px] = useState<number>(21030);
  const [tp2Px, setTp2Px] = useState<number>(21060);
  const [tp1Pct, setTp1Pct] = useState<number>(50);
  const [winRateAssumption, setWinRateAssumption] = useState<number>(historicalWinRatePct);

  const handleSelectSymbol = (sym: string) => {
    setCalcSymbol(sym);
    if (sym === '__CUSTOM__') return;
    const s = getInstrumentSpec(sym);
    const px = symbolPrices[sym] ?? s.basePrice;
    const slDist = s.tickSize * 20;
    setEntryPx(Number(px.toFixed(s.decimals)));
    if (side === 'buy') {
      setStopPx(Number((px - slDist).toFixed(s.decimals)));
      setTp1Px(Number((px + slDist * 2).toFixed(s.decimals)));
      setTp2Px(Number((px + slDist * 3.5).toFixed(s.decimals)));
    } else {
      setStopPx(Number((px + slDist).toFixed(s.decimals)));
      setTp1Px(Number((px - slDist * 2).toFixed(s.decimals)));
      setTp2Px(Number((px - slDist * 3.5).toFixed(s.decimals)));
    }
  };

  const handleSelectAccount = (id: string) => {
    setCalcAcctId(id);
    const found = accounts.find((a) => a.id === id);
    if (found) {
      setAcctEquity(Math.round(found.state.equity));
      if (riskMode === 'usd') {
        setRiskValue(Math.round(found.rules.dailyLossLimit * 0.25));
      }
      handleSelectSymbol(found.symbol);
    }
  };

  const sizing = useMemo(() => {
    const maxRiskUsd = riskMode === 'pct' ? (acctEquity * riskValue) / 100 : riskValue;
    const slDistance = side === 'buy' ? Math.max(0, entryPx - stopPx) : Math.max(0, stopPx - entryPx);
    const tp1Dist = side === 'buy' ? Math.max(0, tp1Px - entryPx) : Math.max(0, entryPx - tp1Px);
    const tp2Dist = side === 'buy' ? Math.max(0, tp2Px - entryPx) : Math.max(0, entryPx - tp2Px);

    const riskPerUnit = slDistance * effectivePointValue;
    const rawQty = riskPerUnit > 0 ? maxRiskUsd / riskPerUnit : 0;
    const recommendedQty = Math.max(0, Math.floor(rawQty));
    const exactQty = Math.round(rawQty * 100) / 100;
    const actualRiskUsd = recommendedQty * riskPerUnit;

    const rr1 = slDistance > 0 ? tp1Dist / slDistance : 0;
    const rr2 = slDistance > 0 ? tp2Dist / slDistance : 0;
    const w1 = Math.max(0, Math.min(100, tp1Pct)) / 100;
    const blendedRr = rr1 * w1 + rr2 * (1 - w1);
    const potentialProfit = recommendedQty * effectivePointValue * (tp1Dist * w1 + tp2Dist * (1 - w1));
    const breakevenWr = blendedRr > 0 ? (1 / (1 + blendedRr)) * 100 : 100;

    const wr = Math.max(0, Math.min(100, winRateAssumption)) / 100;
    const expectedValue = actualRiskUsd > 0 ? wr * (actualRiskUsd * blendedRr) - (1 - wr) * actualRiskUsd : 0;
    const stopTicks = Math.max(1, Math.round(slDistance / Math.max(0.00001, spec.tickSize)));

    return {
      maxRiskUsd,
      slDistance,
      riskPerUnit,
      recommendedQty,
      exactQty,
      actualRiskUsd,
      rr1,
      rr2,
      blendedRr,
      potentialProfit,
      breakevenWr,
      expectedValue,
      stopTicks,
    };
  }, [acctEquity, riskMode, riskValue, side, entryPx, stopPx, tp1Px, tp2Px, tp1Pct, effectivePointValue, winRateAssumption, spec.tickSize]);

  // 2. Forex Pip/Margin & Options Payoff Quick Estimator
  const [fxLots, setFxLots] = useState(1.0);
  const [fxPipStop, setFxPipStop] = useState(18);
  const [fxLeverage, setFxLeverage] = useState(30);
  const fxPipValueUsd = Math.round(fxLots * 10 * 100) / 100;
  const fxRiskUsd = Math.round(fxPipValueUsd * fxPipStop * 100) / 100;
  const fxMarginReq = Math.round(((fxLots * 100000) / Math.max(1, fxLeverage)) * 100) / 100;

  const [optContracts, setOptContracts] = useState(5);
  const [optPremium, setOptPremium] = useState(3.4);
  const [optStopPct, setOptStopPct] = useState(25);
  const [optTargetPct, setOptTargetPct] = useState(60);
  const optCost = Math.round(optContracts * 100 * optPremium * 100) / 100;
  const optMaxRisk = Math.round(optCost * (optStopPct / 100) * 100) / 100;
  const optTargetGain = Math.round(optCost * (optTargetPct / 100) * 100) / 100;

  // 3. Prop Scaling & Compounding Roadmap
  const [fundedCount, setFundedCount] = useState(Math.max(1, accounts.length));
  const [avgRiskTrade, setAvgRiskTrade] = useState(250);
  const [tradesPerWeek, setTradesPerWeek] = useState(10);
  const [avgWinR, setAvgWinR] = useState(2.1);
  const [plannerWinRate, setPlannerWinRate] = useState(55);
  const [payoutSplitPct, setPayoutSplitPct] = useState(90);

  const scalingProjection = useMemo(() => {
    const wr = plannerWinRate / 100;
    const expectancyR = wr * avgWinR - (1 - wr) * 1;
    const weeklyGrossPerAcct = expectancyR * avgRiskTrade * tradesPerWeek;
    const monthlyGrossAll = weeklyGrossAll(weeklyGrossPerAcct, fundedCount);
    const monthlyTraderTakeHome = monthlyGrossAll * (payoutSplitPct / 100);
    return {
      expectancyR,
      weeklyGrossPerAcct,
      monthlyGrossAll,
      monthlyTraderTakeHome,
    };
  }, [fundedCount, avgRiskTrade, tradesPerWeek, avgWinR, plannerWinRate, payoutSplitPct]);

  return (
    <div className="space-y-6">
      {/* Global Market Session Clocks & Prop Cutoff Countdown */}
      <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Global Session Clocks &amp; Prop EOD Cutoff Timer
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className={`font-semibold ${sessions.sessionTone}`}>
              Active Window: {sessions.activeSession}
            </span>
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {formatEtHmInPrefs('16:55', {
                includeTz: true,
                timeZone: timePrefs.timeZone,
                timeFormat: timePrefs.timeFormat,
              })}{' '}
              Cutoff in <strong className="text-rose-500">{sessions.cutoffCountdown}</strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              city: 'New York (ET · Cash/Prop)',
              data: sessions.ny,
              note: `NYSE ${formatHm12h('09:30', false, timePrefs.timeFormat)}–${formatHm12h('16:00', false, timePrefs.timeFormat)}`,
            },
            {
              city: 'Chicago (CT · CME Globex)',
              data: sessions.chi,
              note: `Futures Open ${formatHm12h('17:00', false, timePrefs.timeFormat)}`,
            },
            {
              city: 'London (GMT/BST · FX)',
              data: sessions.lon,
              note: `Peak FX ${formatHm12h('08:00', false, timePrefs.timeFormat)}–${formatHm12h('16:30', false, timePrefs.timeFormat)}`,
            },
            {
              city: `Your Timezone (${getTimeZoneAbbr(timePrefs.timeZone, now)})`,
              data: sessions.localSelected,
              note: `NY Open ${formatEtHmInPrefs('09:30', { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })}`,
            },
          ].map((c) => (
            <div key={c.city} className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{c.city}</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {c.data.time}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {c.data.day} · {c.note}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Universal Multi-Asset Position Size & R:R Calculator */}
      <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-emerald-500" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Universal Position Size, R:R &amp; Multi-Target Calculator
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Exact sizing &amp; blended Risk-to-Reward across Futures, Commodities, Forex, Options, and Crypto.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={sizing.recommendedQty <= 0}
            onClick={() =>
              onSendToCopier(
                activeSymbol,
                side,
                Math.max(1, sizing.recommendedQty),
                sizing.stopTicks,
                'Toolkit R:R Plan'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3.5 py-2 text-xs font-semibold  disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <span>Execute {Math.max(1, sizing.recommendedQty)} {activeSymbol} on Copier</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Inputs */}
          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Account Template</label>
              <select
                value={calcAcctId}
                onChange={(e) => handleSelectAccount(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 text-slate-900 dark:text-white"
              >
                <option value="custom">Custom Equity</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountName} (${Math.round(a.state.equity).toLocaleString()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Symbol (All Assets)</label>
              <select
                value={calcSymbol}
                onChange={(e) => handleSelectSymbol(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 text-slate-900 dark:text-white"
              >
                {ASSET_CLASSES.map((cls) => (
                  <optgroup key={cls} label={cls}>
                    {INSTRUMENTS.filter((i) => i.assetClass === cls).map((i) => (
                      <option key={i.symbol} value={i.symbol}>
                        {i.symbol} · {i.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value="__CUSTOM__">Custom Ticker...</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Direction</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSide('buy')}
                  className={`rounded-lg py-2 font-semibold border whitespace-nowrap ${
                    side === 'buy'
                      ? 'border-emerald-500 bg-emerald-600 text-white'
                      : 'border-zinc-300 dark:border-zinc-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Long
                </button>
                <button
                  type="button"
                  onClick={() => setSide('sell')}
                  className={`rounded-lg py-2 font-semibold border whitespace-nowrap ${
                    side === 'sell'
                      ? 'border-rose-500 bg-rose-600 text-white'
                      : 'border-zinc-300 dark:border-zinc-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Short
                </button>
              </div>
            </div>

            {calcSymbol === '__CUSTOM__' && (
              <>
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Custom Symbol</label>
                  <input
                    type="text"
                    value={customTicker}
                    onChange={(e) => setCustomTicker(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono uppercase text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">$/Pt Value</label>
                  <input
                    type="number"
                    step={0.01}
                    value={customPointValue}
                    onChange={(e) => setCustomPointValue(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Account Equity ($)</label>
              <input
                type="number"
                value={acctEquity}
                onChange={(e) => setAcctEquity(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Risk Mode</label>
              <select
                value={riskMode}
                onChange={(e) => {
                  const next = e.target.value as 'pct' | 'usd';
                  setRiskMode(next);
                  setRiskValue(next === 'pct' ? 0.5 : 350);
                }}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 text-slate-900 dark:text-white"
              >
                <option value="usd">Fixed Risk ($)</option>
                <option value="pct">Equity % Risk</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">
                Risk Amount ({riskMode === 'pct' ? '%' : '$'})
              </label>
              <input
                type="number"
                step={riskMode === 'pct' ? 0.1 : 25}
                value={riskValue}
                onChange={(e) => setRiskValue(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">
                Entry Price (Live: {livePx.toFixed(spec.decimals)})
              </label>
              <input
                type="number"
                step={spec.tickSize}
                value={entryPx}
                onChange={(e) => setEntryPx(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Stop Loss Price</label>
              <input
                type="number"
                step={spec.tickSize}
                value={stopPx}
                onChange={(e) => setStopPx(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-rose-500"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">TP1 Price ({tp1Pct}% scale)</label>
              <input
                type="number"
                step={spec.tickSize}
                value={tp1Px}
                onChange={(e) => setTp1Px(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-emerald-600 dark:text-emerald-400"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">TP2 Runner ({100 - tp1Pct}%)</label>
              <input
                type="number"
                step={spec.tickSize}
                value={tp2Px}
                onChange={(e) => setTp2Px(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-emerald-600 dark:text-emerald-400"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">TP1 Scale-Out (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step={10}
                value={tp1Pct}
                onChange={(e) => setTp1Pct(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Setup Win Rate (%)</label>
              <input
                type="number"
                min={1}
                max={99}
                value={winRateAssumption}
                onChange={(e) => setWinRateAssumption(Number(e.target.value))}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {/* Right Live Output Readout */}
          <div className="lg:col-span-5 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] p-4 flex flex-col justify-between space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Recommended Size ({activeSymbol})</div>
                <div className="mt-1 text-3xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {sizing.recommendedQty} {spec.unitLabel}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                  Exact fractional: {sizing.exactQty} · {sizing.stopTicks} ticks SL · ${effectivePointValue}/pt
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500 dark:text-slate-400">Blended R:R</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  1 : {sizing.blendedRr.toFixed(2)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  TP1 {sizing.rr1.toFixed(1)}R · TP2 {sizing.rr2.toFixed(1)}R
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Actual Dollar Risk</span>
                <div className="font-mono font-bold tabular-nums text-rose-500 text-sm">
                  -{fmtUsd(sizing.actualRiskUsd, 0)} ({acctEquity > 0 ? ((sizing.actualRiskUsd / acctEquity) * 100).toFixed(2) : '0.00'}%)
                </div>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Target Blended Profit</span>
                <div className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 text-sm">
                  +{fmtUsd(sizing.potentialProfit, 0)}
                </div>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Breakeven Win Rate</span>
                <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white text-sm">
                  {sizing.breakevenWr.toFixed(1)}%
                </div>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Expected Value / Trade</span>
                <div
                  className={`font-mono font-semibold tabular-nums text-sm ${
                    sizing.expectedValue >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                  }`}
                >
                  {sizing.expectedValue >= 0 ? '+' : ''}
                  {fmtUsd(sizing.expectedValue, 0)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Grid: Forex/Options Calculators + Prop Scaling Roadmap */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Forex Pip/Margin & Options Contract Estimator */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-5">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Forex Pip &amp; Margin + Options Risk Estimator
            </h3>
          </div>

          {/* Forex Block */}
          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3.5 space-y-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Forex Standard Lot &amp; Margin</div>
            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Lots (1.0 = 100k)</label>
                <input
                  type="number"
                  step={0.1}
                  min={0.01}
                  value={fxLots}
                  onChange={(e) => setFxLots(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Stop (Pips)</label>
                <input
                  type="number"
                  min={1}
                  value={fxPipStop}
                  onChange={(e) => setFxPipStop(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Leverage (1:X)</label>
                <input
                  type="number"
                  min={1}
                  value={fxLeverage}
                  onChange={(e) => setFxLeverage(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800">
              <span>Pip Value: <strong>${fxPipValueUsd}/pip</strong></span>
              <span>Stop Risk: <strong className="text-rose-500">-${fxRiskUsd}</strong></span>
              <span>Margin Req: <strong>${fxMarginReq.toLocaleString()}</strong></span>
            </div>
          </div>

          {/* Options Block */}
          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3.5 space-y-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">Options Contract Payoff &amp; Cut Plan</div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Contracts</label>
                <input
                  type="number"
                  min={1}
                  value={optContracts}
                  onChange={(e) => setOptContracts(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Premium ($)</label>
                <input
                  type="number"
                  step={0.05}
                  value={optPremium}
                  onChange={(e) => setOptPremium(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Stop (%)</label>
                <input
                  type="number"
                  value={optStopPct}
                  onChange={(e) => setOptStopPct(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Target (%)</label>
                <input
                  type="number"
                  value={optTargetPct}
                  onChange={(e) => setOptTargetPct(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800">
              <span>Debit: <strong>${optCost.toLocaleString()}</strong></span>
              <span>Stop Cut: <strong className="text-rose-500">-${optMaxRisk}</strong></span>
              <span>Target Gain: <strong className="text-emerald-600 dark:text-emerald-400">+${optTargetGain}</strong></span>
            </div>
          </div>
        </div>

        {/* Prop Challenge & Multi-Account Scaling Planner */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Multi-Account Prop Scaling &amp; Payout Planner
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Project monthly take-home payouts when copying across funded evaluations or PA accounts.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-slate-500 mb-1">Funded Accounts</label>
              <input
                type="number"
                min={1}
                max={20}
                value={fundedCount}
                onChange={(e) => setFundedCount(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Risk / Trade / Acct ($)</label>
              <input
                type="number"
                step={25}
                value={avgRiskTrade}
                onChange={(e) => setAvgRiskTrade(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Trades / Week</label>
              <input
                type="number"
                min={1}
                max={50}
                value={tradesPerWeek}
                onChange={(e) => setTradesPerWeek(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Win Rate (%)</label>
              <input
                type="number"
                min={10}
                max={95}
                value={plannerWinRate}
                onChange={(e) => setPlannerWinRate(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Avg Winner (R)</label>
              <input
                type="number"
                step={0.1}
                value={avgWinR}
                onChange={(e) => setAvgWinR(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Firm Payout Split (%)</label>
              <input
                type="number"
                min={50}
                max={100}
                value={payoutSplitPct}
                onChange={(e) => setPayoutSplitPct(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-4 grid grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-500" /> Projected Monthly Payout
              </div>
              <div
                className={`mt-1 text-2xl font-extrabold font-mono tabular-nums ${
                  scalingProjection.monthlyTraderTakeHome >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-500'
                }`}
              >
                {fmtUsd(scalingProjection.monthlyTraderTakeHome, 0)}
              </div>
              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                After {payoutSplitPct}% split · {fundedCount} copied accounts
              </div>
            </div>

            <div className="space-y-1.5 text-xs font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Expectancy / Trade:</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {scalingProjection.expectancyR >= 0 ? '+' : ''}
                  {scalingProjection.expectancyR.toFixed(2)}R
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Weekly / Acct:</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {fmtUsd(scalingProjection.weeklyGrossPerAcct, 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Gross Monthly All:</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {fmtUsd(scalingProjection.monthlyGrossAll, 0)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

function weeklyGrossAll(weeklyPerAcct: number, accts: number): number {
  return weeklyPerAcct * 4.33 * accts;
}
