import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, ClipboardCopy, Pause, Play, Plus, Radio, RefreshCw, RotateCcw } from 'lucide-react';
import { buildPreMarketBriefing } from '../engine/copierAndDiscipline';
import { MULTI_ASSET_REPLAYS, TODAY_ISO } from '../engine/defaultData';
import { getInstrumentSpec } from '../engine/instruments';
import { formatDateTime12h, formatEtHmInPrefs, formatHm12h, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { EconomicEvent, LedgerEntryRecord } from '../engine/types';

interface MarketAndReplayViewProps {
  priceHistory: Array<{ ts: number; price: number }>;
  currentPrice: number;
  esPrice: number;
  symbolPrices: Record<string, number>;
  streaming: boolean;
  economicEvents: EconomicEvent[];
  calendarSource?: 'live_feed' | 'fallback_schedule' | 'default';
  ledger: LedgerEntryRecord[];
  onToggleStream: () => void;
  onAddEconomicEvent: (ev: EconomicEvent) => void;
  onSyncLiveCalendar?: () => Promise<void>;
}

export const MarketAndReplayView: React.FC<MarketAndReplayViewProps> = ({
  priceHistory,
  currentPrice,
  esPrice,
  symbolPrices,
  streaming,
  economicEvents,
  calendarSource = 'default',
  ledger,
  onToggleStream,
  onAddEconomicEvent,
  onSyncLiveCalendar,
}) => {
  const timePrefs = useTimePrefs();
  const activeTzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  const formatEventTime = (ev: EconomicEvent) => {
    const dt = ev.timeIso ? new Date(ev.timeIso) : null;
    if (dt && !Number.isNaN(dt.getTime())) {
      return `${formatDateTime12h(dt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} ${getTimeZoneAbbr(timePrefs.timeZone, dt)}`;
    }
    return ev.displayTime;
  };
  const [replayKey, setReplayKey] = useState<string>('NQ_DROP');
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [briefSymbol, setBriefSymbol] = useState('NQ');
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [syncingCal, setSyncingCal] = useState(false);

  // Custom economic blackout form
  const [evTime, setEvTime] = useState('10:30');
  const [evName, setEvName] = useState('');
  const [evImpact, setEvImpact] = useState<'high' | 'medium'>('high');

  const [levels, setLevels] = useState([
    { label: 'PDH', price: 21054.5 },
    { label: 'ONH', price: 21028.0 },
    { label: 'VWAP', price: 21001.25 },
    { label: 'ONL', price: 20964.0 },
    { label: 'PDL', price: 20918.5 },
  ]);

  const briefingText = buildPreMarketBriefing(TODAY_ISO, levels, economicEvents, 5);

  const ledgerTrades = useMemo(
    () => ledger.filter((t) => t.kind === 'trade').slice(-12),
    [ledger]
  );

  // Build selected replay dataset (preset or closed ledger trade)
  const activeReplay = useMemo(() => {
    if (replayKey.startsWith('LEDGER:')) {
      const id = replayKey.slice('LEDGER:'.length);
      const tr = ledger.find((x) => x.id === id);
      if (tr) {
        const dir = tr.side === 'long' ? 1 : -1;
        const diff = tr.exitPrice - tr.entryPrice;
        const spec = getInstrumentSpec(tr.symbol);
        const steps = [0, 0.25, -0.35, 0.45, 0.75, 1.0];
        return {
          label: `${tr.symbol} · ${tr.side.toUpperCase()} (${tr.propFirm})`,
          symbol: tr.symbol,
          qty: tr.qty,
          pointValue: tr.pointValue || spec.pointValue,
          entryPrice: tr.entryPrice,
          dir,
          dailyLimit: 1000,
          frames: steps.map((f, idx) => ({
            time: idx === 0 ? tr.entryTime.slice(11, 19) : idx === steps.length - 1 ? tr.exitTime.slice(11, 19) : `Step ${idx + 1}`,
            price: Number((tr.entryPrice + diff * f).toFixed(spec.decimals)),
            note:
              idx === 0
                ? `Entry ${tr.qty} ${tr.symbol} @ ${tr.entryPrice}`
                : idx === steps.length - 1
                ? `Closed @ ${tr.exitPrice} (Net ${tr.netPnl >= 0 ? '+' : ''}$${tr.netPnl.toFixed(2)})`
                : `Recorded excursion frame ${idx + 1}`,
          })),
        };
      }
    }
    const preset = MULTI_ASSET_REPLAYS[replayKey] || MULTI_ASSET_REPLAYS.NQ_DROP;
    return { ...preset, dir: 1 };
  }, [replayKey, ledger]);

  const safeIndex = Math.min(replayIndex, Math.max(0, activeReplay.frames.length - 1));
  const frame = activeReplay.frames[safeIndex] ?? activeReplay.frames[0];
  const replayStartBal = 50000;
  const replayPnl = (frame.price - activeReplay.entryPrice) * activeReplay.dir * activeReplay.qty * activeReplay.pointValue;
  const thresholdLoss = -activeReplay.dailyLimit * 0.85;
  const replayFlattenedAt = activeReplay.frames.findIndex(
    (f) => (f.price - activeReplay.entryPrice) * activeReplay.dir * activeReplay.qty * activeReplay.pointValue <= thresholdLoss
  );
  const isFlattened = replayFlattenedAt >= 0 && safeIndex >= replayFlattenedAt;
  const protectedPnl = isFlattened
    ? (activeReplay.frames[replayFlattenedAt].price - activeReplay.entryPrice) * activeReplay.dir * activeReplay.qty * activeReplay.pointValue
    : replayPnl;
  const protectedEquity = replayStartBal + protectedPnl;

  useEffect(() => {
    if (!replayPlaying) return;
    const t = window.setInterval(() => {
      setReplayIndex((i) => {
        if (i + 1 >= activeReplay.frames.length) {
          setReplayPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 750);
    return () => window.clearInterval(t);
  }, [replayPlaying, activeReplay.frames.length]);

  const handleCalibrateLevelsToLive = (sym = briefSymbol) => {
    const spec = getInstrumentSpec(sym);
    const livePx = symbolPrices[sym] ?? (sym === 'NQ' ? currentPrice : spec.basePrice);
    const step = Math.max(spec.tickSize * 4, livePx * 0.0025);
    const roundPx = (v: number) => Number(v.toFixed(spec.decimals));
    setLevels([
      { label: 'PDH', price: roundPx(livePx + step * 2.2) },
      { label: 'ONH', price: roundPx(livePx + step * 1.1) },
      { label: 'VWAP', price: roundPx(livePx) },
      { label: 'ONL', price: roundPx(livePx - step * 1.2) },
      { label: 'PDL', price: roundPx(livePx - step * 2.5) },
    ]);
  };

  // SVG chart scaling for live price history
  const pts =
    priceHistory.length > 1
      ? priceHistory
      : [
          { ts: Date.now() - 1000, price: currentPrice },
          { ts: Date.now(), price: currentPrice },
        ];
  const prices = pts.map((p) => p.price);
  const minP = Math.min(...prices) - 2;
  const maxP = Math.max(...prices) + 2;
  const rangeP = Math.max(4, maxP - minP);
  const svgW = 720;
  const svgH = 200;
  const polyPoints = pts
    .map((p, i) => {
      const x = (i / Math.max(1, pts.length - 1)) * (svgW - 24) + 12;
      const y = svgH - 16 - ((p.price - minP) / rangeP) * (svgH - 32);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const handleAddEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evName.trim()) return;
    const [hh, mm] = evTime.split(':').map((n) => Number(n) || 0);
    const utcHour = (hh + 5) % 24;
    const iso = `${TODAY_ISO}T${String(utcHour).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`;
    onAddEconomicEvent({
      id: `ev-cust-${Date.now()}`,
      timeIso: iso,
      displayTime: `${formatHm12h(evTime)} EST`,
      name: evName.trim(),
      currency: 'USD',
      impact: evImpact,
      forecast: 'Custom',
      previous: '—',
    });
    setEvName('');
  };

  return (
    <div className="space-y-6">
      {/* Live Price Stream Chart */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Radio className={`w-4 h-4 ${streaming ? 'text-emerald-500' : 'text-slate-400'}`} />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Live Server-Sent Price Stream (All Asset Classes)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Real-time SSE ticks from Express engine feeding FastGuard risk checks · NQ{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {currentPrice.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>{' '}
              · ES <span className="font-mono">{esPrice.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleStream}
            className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {streaming ? 'Pause Stream' : 'Resume Stream'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
          {(['NQ', 'ES', 'GC', 'CL', 'EURUSD', 'SPY', 'BTCUSD'] as const).map((sym) => {
            const spec = getInstrumentSpec(sym);
            const px = symbolPrices[sym] ?? spec.basePrice;
            return (
              <div
                key={sym}
                className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] px-3 py-2"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{sym}</span>
                  <span>{spec.assetClass}</span>
                </div>
                <div className="mt-0.5 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {px.toLocaleString('en-US', {
                    minimumFractionDigits: spec.decimals,
                    maximumFractionDigits: spec.decimals,
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50 dark:bg-slate-950 p-3">
          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-48 overflow-visible" role="img" aria-label="Live NQ price feed">
            <line x1="12" y1={svgH / 2} x2={svgW - 12} y2={svgH / 2} stroke="currentColor" className="text-slate-200 dark:text-slate-800" strokeDasharray="4 4" />
            <polyline
              fill="none"
              stroke="#0EA5E9"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polyPoints}
            />
          </svg>
        </div>
      </div>

      {/* Multi-Asset Macro, Bias & Session Liquidity Matrix */}
      {(() => {
        const now = new Date();
        const etHour = Number(
          now.toLocaleString('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false })
        ) % 24;
        const etMin = Number(
          now.toLocaleString('en-US', { timeZone: 'America/New_York', minute: '2-digit' })
        );
        const sessionLabel =
          etHour >= 8 && etHour < 12
            ? 'NY AM Killzone (Peak Liquidity)'
            : etHour >= 12 && etHour < 16
            ? 'NY PM / Power Hour'
            : etHour >= 2 && etHour < 8
            ? 'London Session Overlap'
            : etHour >= 18 || etHour < 2
            ? 'Asia / Globex Overnight'
            : 'CME Daily Maintenance / Rollover';
        const highImpactEvents = economicEvents.filter((e) => e.impact === 'high');
        const nextHigh = highImpactEvents[0];
        const matrixRows = (['NQ', 'ES', 'GC', 'CL', 'EURUSD', 'SPY', 'BTCUSD'] as const).map((sym) => {
          const spec = getInstrumentSpec(sym);
          const livePx = symbolPrices[sym] ?? (sym === 'NQ' ? currentPrice : sym === 'ES' ? esPrice : spec.basePrice);
          const deltaPct = ((livePx - spec.basePrice) / Math.max(0.0001, spec.basePrice)) * 100;
          const bias =
            deltaPct > 0.12 ? 'Strong Bullish' : deltaPct > 0.02 ? 'Mild Bullish' : deltaPct < -0.12 ? 'Strong Bearish' : deltaPct < -0.02 ? 'Mild Bearish' : 'Balanced / Mean-Rev';
          const score = Math.max(-10, Math.min(10, Math.round(deltaPct * 25)));
          const volRegime = Math.abs(deltaPct) > 0.25 ? 'Expanded' : Math.abs(deltaPct) > 0.08 ? 'Normal' : 'Compressed';
          return { sym, assetClass: spec.assetClass, livePx, decimals: spec.decimals, deltaPct, bias, score, volRegime };
        });

        return (
          <div className="pg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Macro Bias &amp; Session Liquidity Matrix
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Real-time relative strength, directional score (-10 to +10), and active institutional liquidity window.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                <span>
                  ET {String(etHour).padStart(2, '0')}:{String(etMin).padStart(2, '0')}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{sessionLabel}</span>
                {nextHigh && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-600 dark:text-amber-400">
                      Next High-Impact: {nextHigh.name} ({formatEventTime(nextHigh)})
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                    <th className="py-2 text-left font-medium">Instrument</th>
                    <th className="py-2 text-left font-medium">Class</th>
                    <th className="py-2 text-right font-medium">Last Price</th>
                    <th className="py-2 text-right font-medium">Session Delta</th>
                    <th className="py-2 text-right font-medium">Bias Score</th>
                    <th className="py-2 text-left font-medium pl-4">Directional Regime</th>
                    <th className="py-2 text-right font-medium">Volatility</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
                  {matrixRows.map((row) => (
                    <tr key={row.sym} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                      <td className="py-2.5 font-semibold text-slate-900 dark:text-white">{row.sym}</td>
                      <td className="py-2.5 text-slate-500 dark:text-slate-400">{row.assetClass}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                        {row.livePx.toLocaleString('en-US', {
                          minimumFractionDigits: row.decimals,
                          maximumFractionDigits: row.decimals,
                        })}
                      </td>
                      <td
                        className={`py-2.5 text-right font-mono tabular-nums font-semibold ${
                          row.deltaPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {row.deltaPct >= 0 ? '+' : ''}
                        {row.deltaPct.toFixed(2)}%
                      </td>
                      <td
                        className={`py-2.5 text-right font-mono tabular-nums font-bold ${
                          row.score > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : row.score < 0
                            ? 'text-rose-500'
                            : 'text-slate-500'
                        }`}
                      >
                        {row.score > 0 ? `+${row.score}` : row.score} / 10
                      </td>
                      <td
                        className={`py-2.5 pl-4 font-medium ${
                          row.score > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : row.score < 0
                            ? 'text-rose-500'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {row.bias}
                      </td>
                      <td className="py-2.5 text-right font-mono text-slate-600 dark:text-slate-300">{row.volRegime}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Multi-Asset & Ledger Trade Replay Scrubber */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Multi-Asset Trade &amp; Auto-Flatten Replay
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Step through Futures, Commodities, Forex, Options scenarios or any closed trade in your verified ledger.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={replayKey}
              onChange={(e) => {
                setReplayKey(e.target.value);
                setReplayIndex(0);
              }}
              aria-label="Select replay session"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              <optgroup label="Stress & Rule Scenarios">
                {Object.entries(MULTI_ASSET_REPLAYS).map(([k, r]) => (
                  <option key={k} value={k}>
                    {r.label}
                  </option>
                ))}
              </optgroup>
              {ledgerTrades.length > 0 && (
                <optgroup label="Your Verified Ledger Trades">
                  {ledgerTrades.map((t) => (
                    <option key={t.id} value={`LEDGER:${t.id}`}>
                      #{t.seq + 1} · {t.symbol} {t.side.toUpperCase()} ({t.netPnl >= 0 ? `+$${t.netPnl.toFixed(0)}` : `-$${Math.abs(t.netPnl).toFixed(0)}`})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              onClick={() => {
                if (safeIndex >= activeReplay.frames.length - 1) setReplayIndex(0);
                setReplayPlaying((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3 py-2 text-xs font-semibold  whitespace-nowrap shrink-0"
            >
              {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{replayPlaying ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReplayPlaying(false);
                setReplayIndex((i) => (i + 1 < activeReplay.frames.length ? i + 1 : 0));
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <span>Step</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReplayPlaying(false);
                setReplayIndex(0);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restart</span>
            </button>
          </div>
        </div>

        {/* Visual Replay Trajectory Chart */}
        {activeReplay.frames.length > 1 && (() => {
          const rPrices = activeReplay.frames.map((f) => f.price);
          const rMin = Math.min(...rPrices);
          const rMax = Math.max(...rPrices);
          const rSpan = Math.max(0.0001, rMax - rMin);
          const rW = 680;
          const rH = 92;
          const rPts = activeReplay.frames
            .slice(0, safeIndex + 1)
            .map((f, idx) => {
              const x = (idx / Math.max(1, activeReplay.frames.length - 1)) * (rW - 24) + 12;
              const y = rH - 12 - ((f.price - rMin) / rSpan) * (rH - 24);
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50 dark:bg-slate-950 p-2.5">
              <svg viewBox={`0 0 ${rW} ${rH}`} className="w-full h-24 overflow-visible" role="img" aria-label="Trade replay price path">
                <polyline fill="none" stroke={isFlattened ? '#F43F5E' : '#10B981'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" points={rPts} />
                {replayFlattenedAt >= 0 && safeIndex >= replayFlattenedAt && (
                  <circle
                    cx={(replayFlattenedAt / Math.max(1, activeReplay.frames.length - 1)) * (rW - 24) + 12}
                    cy={rH - 12 - ((activeReplay.frames[replayFlattenedAt].price - rMin) / rSpan) * (rH - 24)}
                    r="5"
                    fill="#F43F5E"
                  />
                )}
              </svg>
            </div>
          );
        })()}

        <input
          type="range"
          min={0}
          max={Math.max(0, activeReplay.frames.length - 1)}
          value={safeIndex}
          onChange={(e) => setReplayIndex(Number(e.target.value))}
          className="w-full accent-sky-500 cursor-pointer"
          aria-label="Trade replay timeline scrubber"
        />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {activeReplay.symbol} Frame ({formatEtHmInPrefs(frame.time, {
                includeSeconds: true,
                includeTz: true,
                timeZone: timePrefs.timeZone,
                timeFormat: timePrefs.timeFormat,
              })})
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {frame.price.toLocaleString('en-US', {
                minimumFractionDigits: getInstrumentSpec(activeReplay.symbol).decimals,
              })}
            </div>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">{frame.note}</div>
          </div>

          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">With ProGuard Protection</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              ${protectedEquity.toLocaleString('en-US', { minimumFractionDigits: 0 })}
            </div>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {isFlattened ? `Auto-flattened at 85% daily limit (-$${activeReplay.dailyLimit * 0.85})` : 'Inside protection envelope'}
            </div>
          </div>

          <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Unprotected Account</div>
            <div
              className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                replayPnl <= -activeReplay.dailyLimit ? 'text-rose-500' : 'text-slate-900 dark:text-white'
              }`}
            >
              ${(replayStartBal + replayPnl).toLocaleString('en-US', { minimumFractionDigits: 0 })}
            </div>
            <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {replayPnl <= -activeReplay.dailyLimit ? 'Daily loss limit breached' : 'Floating P&L exposed'}
            </div>
          </div>
        </div>
      </div>

      {/* Economic Calendar & Pre-Market Briefing */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 pg-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Economic Calendar &amp; Custom Blackout Windows
              </h3>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className={`font-mono font-semibold ${calendarSource === 'live_feed' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                {calendarSource === 'live_feed' ? 'LIVE FEED' : calendarSource === 'fallback_schedule' ? 'CACHED SCHEDULE' : 'PRESET'}
              </span>
              {onSyncLiveCalendar && (
                <button
                  type="button"
                  disabled={syncingCal}
                  onClick={async () => {
                    setSyncingCal(true);
                    try {
                      await onSyncLiveCalendar();
                    } finally {
                      setSyncingCal(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded border border-zinc-300 dark:border-zinc-700 px-2 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingCal ? 'animate-spin' : ''}`} />
                  <span>{syncingCal ? 'Syncing...' : 'Sync Live'}</span>
                </button>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            High-impact events automatically block new copier entries within each firm&apos;s blackout window.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                  <th className="py-2 text-left font-medium">Time ({activeTzAbbr})</th>
                  <th className="py-2 text-left font-medium">Event</th>
                  <th className="py-2 text-right font-medium">Forecast</th>
                  <th className="py-2 text-right font-medium">Gate Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
                {economicEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">{formatEventTime(ev)}</td>
                    <td className="py-2.5 font-medium text-slate-900 dark:text-white">{ev.name}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">{ev.forecast}</td>
                    <td
                      className={`py-2.5 text-right font-semibold ${
                        ev.impact === 'high' ? 'text-rose-500' : 'text-slate-500'
                      }`}
                    >
                      {ev.impact === 'high' ? 'NO-TRADE +/-5m' : 'Watch'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleAddEvent} className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2 text-xs">
            <input
              type="time"
              value={evTime}
              onChange={(e) => setEvTime(e.target.value)}
              className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 font-mono text-slate-900 dark:text-white"
            />
            <input
              type="text"
              placeholder="Custom blackout event (e.g. Powell Speech)"
              value={evName}
              onChange={(e) => setEvName(e.target.value)}
              className="flex-1 min-w-[160px] rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
              required
            />
            <select
              value={evImpact}
              onChange={(e) => setEvImpact(e.target.value as 'high' | 'medium')}
              className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="high">High (Blackout)</option>
              <option value="medium">Medium</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded pg-btn-primary px-3 py-1.5 font-semibold  whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Event</span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-6 pg-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Pre-Market Plan &amp; Key Levels ({briefSymbol})
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Pre-market briefing symbol"
                value={briefSymbol}
                onChange={(e) => {
                  const sym = e.target.value;
                  setBriefSymbol(sym);
                  handleCalibrateLevelsToLive(sym);
                }}
                className="rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 text-slate-900 dark:text-white"
              >
                {(['NQ', 'ES', 'GC', 'CL', 'EURUSD', 'SPY', 'BTCUSD'] as const).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => handleCalibrateLevelsToLive(briefSymbol)}
                className="rounded border border-zinc-300 dark:border-zinc-700 px-2 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Calibrate Live
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`SYMBOL: ${briefSymbol}\n${briefingText}`);
                  setCopiedBrief(true);
                  setTimeout(() => setCopiedBrief(false), 1800);
                }}
                className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                <span>{copiedBrief ? 'Copied Plan' : 'Copy Briefing'}</span>
              </button>
            </div>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {levels.map((lv, idx) => (
              <div key={lv.label}>
                <label className="block text-[11px] text-slate-500 mb-1">{lv.label}</label>
                <input
                  type="number"
                  step={getInstrumentSpec(briefSymbol).tickSize}
                  value={lv.price}
                  onChange={(e) => {
                    const next = [...levels];
                    next[idx] = { ...lv, price: Number(e.target.value) };
                    setLevels(next);
                  }}
                  className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2 py-1 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            ))}
          </div>
          <pre className="rounded-lg bg-slate-100 dark:bg-slate-950 border border-zinc-900/[0.08] dark:border-white/[0.08] p-3 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
            {`SYMBOL: ${briefSymbol}\n${briefingText}`}
          </pre>
        </div>
      </div>
    </div>
  );
};

