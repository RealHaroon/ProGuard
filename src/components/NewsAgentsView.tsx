import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe2,
  LayoutList,
  Newspaper,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Table2,
  Trash2,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { formatTime12h, formatTimeWithTz, useTimePrefs } from '../engine/timeFormat';
import {
  EconomicEvent,
  NewsAgentDefinition,
  NewsAgentId,
  NewsAgentRuntimeState,
  NewsBias,
  NewsCustomQueryResult,
  NewsImpactLevel,
  NewsIntelligenceItem,
} from '../engine/types';

interface NewsAgentsViewProps {
  onPinBlackoutEvent: (event: EconomicEvent, headline: string) => void;
  externalFlashTs?: number;
}

const QUICK_NEWS_QUERIES: Array<{ label: string; query: string; focus: NewsAgentId | 'all' }> = [
  {
    label: 'NQ & ES Catalysts Now',
    focus: 'index-futures',
    query: 'What breaking news is moving Nasdaq NQ, S&P 500 ES, and mega-cap tech stocks right now?',
  },
  {
    label: 'Fed & Yields Watch',
    focus: 'macro-fed',
    query: 'Latest Federal Reserve speakers, US 10-year Treasury yield moves, and inflation data releases today.',
  },
  {
    label: 'FX & DXY Drivers',
    focus: 'fx-rates',
    query: 'What is driving EURUSD, USDJPY, GBPUSD, and US Dollar Index DXY right now?',
  },
  {
    label: 'Gold & Oil Supply',
    focus: 'commodities-energy',
    query: 'Latest breaking catalysts moving Gold GC futures and WTI Crude Oil CL prices today.',
  },
  {
    label: 'Prop Blackout Check',
    focus: 'prop-volatility-guard',
    query: 'List all high-impact economic releases or sudden volatility events today that funded prop traders must watch.',
  },
];

function impactLabel(impact: NewsImpactLevel): string {
  if (impact === 'high') return 'High Impact';
  if (impact === 'medium') return 'Medium Impact';
  return 'Low Impact';
}

function impactClass(impact: NewsImpactLevel): string {
  if (impact === 'high') return 'text-rose-600 dark:text-rose-400 font-semibold';
  if (impact === 'medium') return 'text-amber-600 dark:text-amber-400 font-medium';
  return 'text-slate-500 dark:text-slate-400';
}

function biasLabel(bias: NewsBias): string {
  if (bias === 'bullish') return 'Bullish';
  if (bias === 'bearish') return 'Bearish';
  if (bias === 'volatile') return 'Volatile / Two-Way';
  return 'Neutral';
}

function biasClass(bias: NewsBias): string {
  if (bias === 'bullish') return 'text-emerald-600 dark:text-emerald-400 font-medium';
  if (bias === 'bearish') return 'text-rose-600 dark:text-rose-400 font-medium';
  if (bias === 'volatile') return 'text-amber-600 dark:text-amber-400 font-medium';
  return 'text-slate-500 dark:text-slate-400';
}

function BiasIcon({ bias }: { bias: NewsBias }) {
  if (bias === 'bullish') return <TrendingUp className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  if (bias === 'bearish') return <TrendingDown className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
  if (bias === 'volatile') return <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  return <Activity className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
}

export const NewsAgentsView: React.FC<NewsAgentsViewProps> = ({
  onPinBlackoutEvent,
  externalFlashTs = 0,
}) => {
  const timePrefs = useTimePrefs();
  const [roster, setRoster] = useState<NewsAgentDefinition[]>([]);
  const [enabled247, setEnabled247] = useState(true);
  const [scanIntervalMin, setScanIntervalMin] = useState<5 | 15 | 30 | 60>(15);
  const [activeAgentIds, setActiveAgentIds] = useState<NewsAgentId[]>([]);
  const [lastSweepAt, setLastSweepAt] = useState<string | null>(null);
  const [nextSweepAt, setNextSweepAt] = useState<string | null>(null);
  const [totalScansCompleted, setTotalScansCompleted] = useState(0);
  const [totalHeadlinesProcessed, setTotalHeadlinesProcessed] = useState(0);
  const [agentStates, setAgentStates] = useState<Record<string, NewsAgentRuntimeState>>({});
  const [items, setItems] = useState<NewsIntelligenceItem[]>([]);
  const [customQueries, setCustomQueries] = useState<NewsCustomQueryResult[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState(true);

  const [loading, setLoading] = useState(true);
  const [scanningAll, setScanningAll] = useState(false);
  const [scanningAgentId, setScanningAgentId] = useState<NewsAgentId | null>(null);
  const [askingCustom, setAskingCustom] = useState(false);
  const [customQueryInput, setCustomQueryInput] = useState('');
  const [customFocus, setCustomFocus] = useState<NewsAgentId | 'all'>('all');

  const [deskFilter, setDeskFilter] = useState<NewsAgentId | 'all'>('all');
  const [impactFilter, setImpactFilter] = useState<NewsImpactLevel | 'all'>('all');
  const [biasFilter, setBiasFilter] = useState<NewsBias | 'all'>('all');
  const [symbolFilter, setSymbolFilter] = useState<string>('all');
  const [blackoutOnly, setBlackoutOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'impact' | 'latest'>('impact');
  const [viewMode, setViewMode] = useState<'briefs' | 'tape'>('briefs');
  const [searchQuery, setSearchQuery] = useState('');

  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Audio briefing playback via server /api/gemini/speak
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const fetchNewsState = async () => {
    try {
      const resp = await apiFetch('/api/news-agents/state');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setRoster(Array.isArray(data.roster) ? data.roster : []);
      setEnabled247(Boolean(data.enabled247));
      if (
        data.scanIntervalMin === 5 ||
        data.scanIntervalMin === 15 ||
        data.scanIntervalMin === 30 ||
        data.scanIntervalMin === 60
      ) {
        setScanIntervalMin(data.scanIntervalMin);
      }
      setActiveAgentIds(Array.isArray(data.activeAgentIds) ? data.activeAgentIds : []);
      setLastSweepAt(data.lastSweepAt || null);
      setNextSweepAt(data.nextSweepAt || null);
      setTotalScansCompleted(Number(data.totalScansCompleted || 0));
      setTotalHeadlinesProcessed(Number(data.totalHeadlinesProcessed || 0));
      setAgentStates(data.agentStates || {});
      setItems(Array.isArray(data.items) ? data.items : []);
      setCustomQueries(Array.isArray(data.customQueries) ? data.customQueries : []);
      setGeminiConfigured(Boolean(data.geminiConfigured));
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to reach News Agents server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchNewsState();
  }, [externalFlashTs]);

  useEffect(() => {
    const timer = window.setInterval(() => void fetchNewsState(), 20_000);
    return () => {
      window.clearInterval(timer);
      audioRef.current?.pause();
    };
  }, []);

  const handleUpdateConfig = async (patch: {
    enabled247?: boolean;
    scanIntervalMin?: 5 | 15 | 30 | 60;
    toggleAgentId?: NewsAgentId;
  }) => {
    try {
      const resp = await apiFetch('/api/news-agents/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed to update 24/7 news configuration');
      }
      setEnabled247(Boolean(data.enabled247));
      if (data.scanIntervalMin) setScanIntervalMin(data.scanIntervalMin);
      if (Array.isArray(data.activeAgentIds)) setActiveAgentIds(data.activeAgentIds);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to save news configuration.');
    }
  };

  const handleScanNews = async (agentId: NewsAgentId | 'all') => {
    if (agentId === 'all') setScanningAll(true);
    else setScanningAgentId(agentId);
    setStatusError(null);
    setStatusBanner(null);

    try {
      const resp = await apiFetch('/api/news-agents/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Scan failed (HTTP ${resp.status})`);
      }
      await fetchNewsState();
      const newCount = Array.isArray(data.newItems) ? data.newItems.length : 0;
      const baseMsg =
        agentId === 'all'
          ? `Synced ${newCount} live catalyst(s) across ${data.scannedAgentsCount || 6} news desks (${data.wireCount || 0} wire, ${data.aiCount || 0} AI grounded).`
          : `Desk scan synced ${newCount} live catalyst(s).`;
      setStatusBanner(data.aiWarning ? `${baseMsg} (${data.aiWarning})` : baseMsg);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'News scan failed.');
    } finally {
      setScanningAll(false);
      setScanningAgentId(null);
    }
  };

  const handleAskUnlimited = async (queryOverride?: string, focusOverride?: NewsAgentId | 'all') => {
    const q = (queryOverride ?? customQueryInput).trim();
    if (!q || askingCustom) return;
    setAskingCustom(true);
    setStatusError(null);
    try {
      const resp = await apiFetch('/api/news-agents/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          agentFocus: focusOverride ?? customFocus,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Research query failed (HTTP ${resp.status})`);
      }
      if (Array.isArray(data.customQueries)) {
        setCustomQueries(data.customQueries);
      } else if (data.result) {
        setCustomQueries((prev) => [data.result, ...prev]);
      }
      if (!queryOverride) setCustomQueryInput('');
      setStatusBanner(`Live news brief generated in ${data.result?.latencyMs || 0}ms.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to execute news query.');
    } finally {
      setAskingCustom(false);
    }
  };

  const handlePinBlackout = async (item: NewsIntelligenceItem) => {
    try {
      const resp = await apiFetch('/api/news-agents/pin-blackout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: item.id }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed to pin blackout event.');
      }
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, pinnedAsBlackout: true } : x)));
      const ev: EconomicEvent = {
        id: `ev-news-${item.id}`,
        timeIso: new Date(Date.now() + 2 * 60_000).toISOString(),
        displayTime: item.blackoutWindowText || 'Live Breaking Window',
        name: `[News Agent] ${item.headline.slice(0, 68)}`,
        currency: item.symbols[0] || 'USD',
        impact: item.impact === 'low' ? 'medium' : 'high',
        forecast: biasLabel(item.bias),
        previous: item.deskLabel,
      };
      onPinBlackoutEvent(ev, item.headline);
      setStatusBanner(`Pinned "${item.headline}" as a ProGuard News Blackout Event.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to pin blackout event.');
    }
  };

  const handleClearFeed = async () => {
    await apiFetch('/api/news-agents/clear', { method: 'POST' });
    setItems([]);
    setCustomQueries([]);
    setStatusBanner('Cleared archived news wire items.');
  };

  const handleSpeakBriefing = async (id: string, textToSpeak: string) => {
    if (speakingId === id) {
      audioRef.current?.pause();
      setSpeakingId(null);
      return;
    }
    audioRef.current?.pause();
    setSpeakingId(id);
    try {
      const resp = await apiFetch('/api/ai/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToSpeak.slice(0, 900) }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok || !data.audioBase64) {
        throw new Error(data.error || 'Voice briefing unavailable.');
      }
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => setSpeakingId(null);
      audio.onerror = () => setSpeakingId(null);
      await audio.play();
    } catch (err) {
      setSpeakingId(null);
      setStatusError(err instanceof Error ? err.message : 'Unable to play voice briefing.');
    }
  };

  const impactRank: Record<NewsImpactLevel, number> = { high: 3, medium: 2, low: 1 };

  const impactCounts = useMemo(() => {
    return items.reduce(
      (acc, i) => {
        acc[i.impact] += 1;
        return acc;
      },
      { high: 0, medium: 0, low: 0 }
    );
  }, [items]);

  const biasCounts = useMemo(() => {
    return items.reduce(
      (acc, i) => {
        acc[i.bias] += 1;
        return acc;
      },
      { bullish: 0, bearish: 0, volatile: 0, neutral: 0 }
    );
  }, [items]);

  const topSymbols = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      for (const sym of item.symbols) {
        map.set(sym, (map.get(sym) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (deskFilter !== 'all' && item.agentId !== deskFilter) return false;
      if (impactFilter !== 'all' && item.impact !== impactFilter) return false;
      if (biasFilter !== 'all' && item.bias !== biasFilter) return false;
      if (symbolFilter !== 'all' && !item.symbols.includes(symbolFilter)) return false;
      if (blackoutOnly && !item.propBlackoutRecommended && !item.pinnedAsBlackout) return false;
      if (!q) return true;
      return (
        item.headline.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.traderTakeaway.toLowerCase().includes(q) ||
        item.symbols.some((s) => s.toLowerCase().includes(q)) ||
        item.deskLabel.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'impact') {
        const diff = impactRank[b.impact] - impactRank[a.impact];
        if (diff !== 0) return diff;
      }
      return Date.parse(b.scannedAt) - Date.parse(a.scannedAt);
    });
  }, [items, deskFilter, impactFilter, biasFilter, symbolFilter, blackoutOnly, sortBy, searchQuery]);

  const hasActiveFilters =
    deskFilter !== 'all' ||
    impactFilter !== 'all' ||
    biasFilter !== 'all' ||
    symbolFilter !== 'all' ||
    blackoutOnly ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setDeskFilter('all');
    setImpactFilter('all');
    setBiasFilter('all');
    setSymbolFilter('all');
    setBlackoutOnly(false);
    setSearchQuery('');
  };

  const highImpactCount = impactCounts.high;
  const pinnedBlackoutsCount = useMemo(() => items.filter((i) => i.pinnedAsBlackout).length, [items]);

  const headlineSummaryForTts = useMemo(() => {
    if (filteredItems.length === 0) return '';
    return filteredItems
      .slice(0, 3)
      .map((i, idx) => `Catalyst ${idx + 1}: ${i.headline}. ${i.traderTakeaway}`)
      .join(' ');
  }, [filteredItems]);

  return (
    <div className="space-y-6">
      {/* Top 24/7 Unlimited News Desk Operations Strip */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
              24/7 Unlimited Market News Agents
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Six always-on institutional news agents scanning live web wires across Macro/Fed, Index Futures, G10 FX, Commodities, Crypto, and Prop-Firm Blackout catalysts with zero query caps.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleUpdateConfig({ enabled247: !enabled247 })}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold min-h-[40px] whitespace-nowrap shrink-0 transition-colors ${
                enabled247
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] text-slate-700 dark:text-slate-300'
              }`}
            >
              {enabled247 ? <Radio className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{enabled247 ? '24/7 Auto-Scan: On' : '24/7 Auto-Scan: Paused'}</span>
            </button>

            <select
              aria-label="24/7 news scan cadence"
              value={scanIntervalMin}
              onChange={(e) =>
                void handleUpdateConfig({
                  scanIntervalMin: Number(e.target.value) as 5 | 15 | 30 | 60,
                })
              }
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-mono text-slate-900 dark:text-white min-h-[40px]"
            >
              <option value={5}>Scan every 5m</option>
              <option value={15}>Scan every 15m</option>
              <option value={30}>Scan every 30m</option>
              <option value={60}>Scan every 60m</option>
            </select>

            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => void handleSpeakBriefing('top-wire', headlineSummaryForTts)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 min-h-[40px] whitespace-nowrap shrink-0"
            >
              {speakingId === 'top-wire' ? (
                <VolumeX className="w-3.5 h-3.5 text-rose-500" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
              )}
              <span>{speakingId === 'top-wire' ? 'Stop Audio' : 'Audio Wire'}</span>
            </button>

            <button
              type="button"
              disabled={scanningAll || scanningAgentId !== null}
              onClick={() => void handleScanNews('all')}
              className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px] whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningAll ? 'animate-spin' : ''}`} />
              <span>{scanningAll ? 'Scanning 6 Desks...' : 'Scan All 6 Agents Now'}</span>
            </button>

            {(items.length > 0 || customQueries.length > 0) && (
              <button
                type="button"
                onClick={() => void handleClearFeed()}
                aria-label="Clear archived news items"
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 p-2.5 text-slate-500 hover:text-rose-500 min-h-[40px]"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* 4-Column Tabular KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Active News Desks</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {activeAgentIds.length} / {roster.length || 6} Desks · Unlimited
            </div>
          </div>
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Live Wire Coverage</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {items.length} Catalysts · {totalScansCompleted} Scans
            </div>
          </div>
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Volatility &amp; Blackouts</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {highImpactCount} High Impact · {pinnedBlackoutsCount} Pinned
            </div>
          </div>
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">24/7 Schedule Window</div>
            <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 mt-1">
              Last:{' '}
              {lastSweepAt
                ? formatTimeWithTz(lastSweepAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })
                : 'Not yet scanned'}{' '}
              · Next:{' '}
              {enabled247 && nextSweepAt
                ? formatTimeWithTz(nextSweepAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })
                : 'Paused'}
            </div>
          </div>
        </div>

        {!geminiConfigured && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              GEMINI_API_KEY is not configured in server secrets. Attach GEMINI_API_KEY in Settings &gt; Secrets to enable live Google-Search-grounded 24/7 news scanning.
            </span>
          </div>
        )}

        {statusError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{statusError}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusError(null)}
              className="rounded-md border border-rose-500/30 px-2 py-1 text-[11px] font-semibold hover:bg-rose-500/10 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {statusBanner && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusBanner}</span>
          </div>
        )}
      </div>

      {/* Unlimited Breaking News Query Bar */}
      <div className="pg-surface p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Ask Unlimited Breaking News Desk
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Query any ticker, central bank statement, CPI/FOMC surprise, or geopolitical catalyst with live web grounding and cited sources.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {totalHeadlinesProcessed} Total Headlines Indexed · Uncapped Queries
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAskUnlimited();
          }}
          className="flex flex-col md:flex-row gap-2.5"
        >
          <select
            aria-label="Target news desk specialist"
            value={customFocus}
            onChange={(e) => setCustomFocus(e.target.value as NewsAgentId | 'all')}
            className="md:w-60 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-medium text-slate-900 dark:text-white min-h-[40px]"
          >
            <option value="all">All 6 Desks (Multi-Asset)</option>
            {roster.map((ag) => (
              <option key={ag.id} value={ag.id}>
                {ag.deskLabel} Desk
              </option>
            ))}
          </select>

          <input
            type="text"
            value={customQueryInput}
            onChange={(e) => setCustomQueryInput(e.target.value)}
            placeholder="e.g. Why did NQ spike in the last hour, or what did Powell/CPI say today?"
            className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
          />

          <button
            type="submit"
            disabled={askingCustom || !customQueryInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:opacity-90 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px] whitespace-nowrap shrink-0"
          >
            {askingCustom ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{askingCustom ? 'Searching Live...' : 'Ask News Desk'}</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {QUICK_NEWS_QUERIES.map((qq) => (
            <button
              key={qq.label}
              type="button"
              disabled={askingCustom}
              onClick={() => {
                setCustomFocus(qq.focus);
                setCustomQueryInput(qq.query);
                void handleAskUnlimited(qq.query, qq.focus);
              }}
              className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] hover:border-emerald-500/50 hover:text-sky-600 dark:hover:text-sky-300 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              {qq.label}
            </button>
          ))}
        </div>

        {/* Custom Grounded Research Responses */}
        {customQueries.length > 0 && (
          <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-3">
            {customQueries.slice(0, 3).map((res) => (
              <div
                key={res.id}
                className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <Globe2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className={impactClass(res.marketImpact)}>{impactLabel(res.marketImpact)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <BiasIcon bias={res.directionalBias} />
                      <span className={biasClass(res.directionalBias)}>{biasLabel(res.directionalBias)}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {res.affectedSymbols.join(', ')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatTimeWithTz(res.createdAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} ({res.latencyMs}ms)
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void handleSpeakBriefing(
                        res.id,
                        `${res.headline}. ${res.executiveBrief} Prop firm advisory: ${res.propRiskAdvisory}`
                      )
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    {speakingId === res.id ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    <span>{speakingId === res.id ? 'Stop' : 'Listen'}</span>
                  </button>
                </div>

                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">{res.headline}</h4>
                <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">{res.executiveBrief}</p>
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Prop Risk Guard: {res.propRiskAdvisory}
                </p>

                {res.citations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Sources:</span>
                    {res.citations.map((c) => (
                      <a
                        key={c.url}
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        <span className="truncate max-w-[200px]">{c.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main 12-Column Split: 6 Specialized Agents (Left 4) + Real-Time Wire (Right 8) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 4 Cols: 24/7 Agent Roster */}
        <div className="xl:col-span-4 pg-surface overflow-hidden">
          <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                6 Always-On News Specialists
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Toggle desks in the 24/7 loop or run instant deep scans.
              </p>
            </div>
          </div>

          <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
            {roster.map((agent) => {
              const st = agentStates[agent.id];
              const isActive = activeAgentIds.includes(agent.id);
              const isScanning = scanningAll || scanningAgentId === agent.id;
              return (
                <div key={agent.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">{agent.deskLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{st?.scansCompleted || 0} scans</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{st?.headlinesLogged || 0} items</span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">{agent.name}</div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{agent.coverage}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {agent.watchSymbols.join(' / ')}
                    </span>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleUpdateConfig({ toggleAgentId: agent.id })}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                          isActive
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {isActive ? '24/7 Active' : 'Muted'}
                      </button>

                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => void handleScanNews(agent.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-slate-800 hover:opacity-90 disabled:opacity-50 px-2.5 py-1 text-[11px] font-semibold text-white whitespace-nowrap shrink-0"
                      >
                        {isScanning ? (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                        <span>{isScanning ? 'Scanning...' : 'Scan'}</span>
                      </button>
                    </div>
                  </div>

                  {st?.lastRunAt && (
                    <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-400">
                      <Clock className="w-3 h-3" />
                      <span>Last scan {formatTimeWithTz(st.lastRunAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })}</span>
                    </div>
                  )}

                  {st?.status === 'error' && st.lastError && (
                    <div className="text-[11px] text-rose-600 dark:text-rose-400">{st.lastError}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right 8 Cols: MRKT-Style Grounded News Intelligence & Impact Wire */}
        <div className="xl:col-span-8 pg-surface overflow-hidden">
          <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] space-y-3">
            {/* Row 1: Title + View Switcher (Briefs vs Compact Tape) + Sort + Search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Newspaper className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Live Market News &amp; Impact Wire
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({filteredItems.length} of {items.length})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
                <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-[#18181C] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setViewMode('briefs')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      viewMode === 'briefs'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                    <span>Briefs</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('tape')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      viewMode === 'tape'
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Tape</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSortBy((s) => (s === 'impact' ? 'latest' : 'impact'))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{sortBy === 'impact' ? 'Impact First' : 'Latest First'}</span>
                </button>

                <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter symbol, Fed, CPI..."
                    className="w-full rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Impact Severity Filter Tabs (with Counts) + Bias Tabs + Desk + Blackout Only */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-[#18181C] rounded-lg">
                {(
                  [
                    ['all', `All (${items.length})`],
                    ['high', `High (${impactCounts.high})`],
                    ['medium', `Medium (${impactCounts.medium})`],
                    ['low', `Low (${impactCounts.low})`],
                  ] as const
                ).map(([lvl, label]) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setImpactFilter(lvl)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                      impactFilter === lvl
                        ? lvl === 'high'
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-[#18181C] rounded-lg">
                {(
                  [
                    ['all', 'All Bias'],
                    ['bullish', `Bull (${biasCounts.bullish})`],
                    ['bearish', `Bear (${biasCounts.bearish})`],
                    ['volatile', `Vol (${biasCounts.volatile})`],
                  ] as const
                ).map(([b, label]) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBiasFilter(b)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                      biasFilter === b
                        ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter by news agent desk"
                value={deskFilter}
                onChange={(e) => setDeskFilter(e.target.value as NewsAgentId | 'all')}
                className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="all">All 6 Desks</option>
                {roster.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.deskLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setBlackoutOnly((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  blackoutOnly
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-600 dark:text-slate-300'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Blackout Risk</span>
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] px-2.5 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            {/* Row 3: Live Impact Distribution Bar & Clickable Ticker Quick Filters */}
            {items.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Assets:</span>
                  <button
                    type="button"
                    onClick={() => setSymbolFilter('all')}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-mono transition-colors ${
                      symbolFilter === 'all'
                        ? 'bg-slate-900 dark:bg-slate-700 text-white font-semibold'
                        : 'bg-zinc-100 dark:bg-[#18181C] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    All
                  </button>
                  {topSymbols.map(([sym, count]) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setSymbolFilter((prev) => (prev === sym ? 'all' : sym))}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-mono tabular-nums transition-colors ${
                        symbolFilter === sym
                          ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 font-semibold'
                          : 'bg-zinc-100 dark:bg-[#18181C] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {sym} ({count})
                    </button>
                  ))}
                </div>

                {/* Proportional Impact Regime Bar */}
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>Impact Mix:</span>
                  <div className="w-28 h-2 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
                    <div
                      style={{ width: `${Math.round((impactCounts.high / Math.max(1, items.length)) * 100)}%` }}
                      className="bg-rose-500 h-full"
                    />
                    <div
                      style={{ width: `${Math.round((impactCounts.medium / Math.max(1, items.length)) * 100)}%` }}
                      className="bg-amber-500 h-full"
                    />
                    <div
                      style={{ width: `${Math.round((impactCounts.low / Math.max(1, items.length)) * 100)}%` }}
                      className="bg-slate-400 h-full"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {loading ? (
            <div className="p-8 space-y-4">
              {[1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-24 rounded-lg bg-zinc-100 dark:bg-[#18181C] animate-pulse"
                />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Newspaper className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="space-y-1 max-w-md mx-auto">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {items.length === 0
                    ? 'Ready for 24/7 Live Market News Scanning'
                    : 'No news catalysts match your current filter'}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {items.length === 0
                    ? 'Launch your first multi-desk scan now to stream live grounded headlines, directional bias, and prop-firm blackout alerts.'
                    : 'Reset your desk, impact, bias, or symbol filters to view the full market wire.'}
                </p>
              </div>
              {items.length === 0 ? (
                <button
                  type="button"
                  disabled={scanningAll}
                  onClick={() => void handleScanNews('all')}
                  className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanningAll ? 'animate-spin' : ''}`} />
                  <span>{scanningAll ? 'Scanning Desks...' : 'Run First 24/7 Market Scan'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          ) : viewMode === 'tape' ? (
            /* High-Density Institutional Compact Tape Table */
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 whitespace-nowrap">Impact</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Bias</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Desk</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Assets</th>
                    <th className="py-2.5 px-3">Catalyst &amp; Execution Advisory</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Guard</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]/80">
                  {filteredItems.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-900/40 transition-colors align-top"
                    >
                      <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums">
                        <span className={impactClass(item.impact)}>{impactLabel(item.impact)}</span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <BiasIcon bias={item.bias} />
                          <span className={biasClass(item.bias)}>{biasLabel(item.bias)}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-emerald-600 dark:text-emerald-400 font-medium">
                        {item.deskLabel}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap font-mono text-slate-700 dark:text-slate-300">
                        {item.symbols.slice(0, 3).join(', ')}
                      </td>
                      <td className="py-3 px-3 space-y-1">
                        <div className="font-semibold text-slate-900 dark:text-white leading-snug">
                          {item.headline}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.traderTakeaway} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatTimeWithTz(item.publishedAtIso || item.scannedAt, {
                              timeZone: timePrefs.timeZone,
                              timeFormat: timePrefs.timeFormat,
                            })}
                          </span>
                          {item.citations[0] && (
                            <>
                              {' · '}
                              <a
                                href={item.citations[0].url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5"
                              >
                                <span>{item.citations[0].title}</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {item.pinnedAsBlackout ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Pinned</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handlePinBlackout(item)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-300 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                          >
                            <ShieldAlert className="w-3 h-3" />
                            <span>Pin</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            /* Detailed MRKT AI Structured Briefing Cards */
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
              {filteredItems.map((item) => (
                <article key={item.id} className="p-5 space-y-3">
                  {/* Top Unboxed Metadata Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1 ${impactClass(item.impact)}`}>
                        {item.impact === 'high' && <AlertTriangle className="w-3.5 h-3.5" />}
                        <span>{impactLabel(item.impact)}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">{item.deskLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <BiasIcon bias={item.bias} />
                        <span className={biasClass(item.bias)}>{biasLabel(item.bias)}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        {item.symbols.join(', ')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {(() => {
                          const src =
                            item.sourceLabel ||
                            (item.publishedHint && item.publishedHint.includes('·')
                              ? item.publishedHint.split('·')[0].trim()
                              : item.citations?.[0]?.title || 'Live Wire');
                          return `${src} · ${formatTimeWithTz(item.publishedAtIso || item.scannedAt, {
                            timeZone: timePrefs.timeZone,
                            timeFormat: timePrefs.timeFormat,
                          })}`;
                        })()}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void handleSpeakBriefing(item.id, `${item.headline}. ${item.traderTakeaway}`)
                        }
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-emerald-500 whitespace-nowrap shrink-0"
                      >
                        {speakingId === item.id ? (
                          <VolumeX className="w-3.5 h-3.5 text-rose-500" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5" />
                        )}
                        <span>{speakingId === item.id ? 'Stop' : 'Speak'}</span>
                      </button>

                      {item.pinnedAsBlackout ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Pinned Blackout</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handlePinBlackout(item)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
                        >
                          <ShieldAlert className="w-3 h-3" />
                          <span>Pin Blackout</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Primary Headline */}
                  <h4 className="text-[15px] font-semibold text-slate-900 dark:text-white leading-snug">
                    {item.headline}
                  </h4>

                  {/* Structured 2-Column MRKT Breakdown (No Nested Cards) */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-1 md:divide-x divide-zinc-900/[0.08] dark:divide-white/[0.08]">
                    <div className="md:col-span-7 md:pr-2 space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        What Happened
                      </div>
                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">{item.summary}</p>
                    </div>

                    <div className="md:col-span-5 md:pl-4 space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Prop Desk &amp; Risk Impact
                      </div>
                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {item.traderTakeaway || `Monitor ${item.symbols.join('/')} liquidity & spreads carefully.`}
                      </p>
                      {item.blackoutWindowText && (
                        <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                          Blackout Advisory: {item.blackoutWindowText}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Clickable Web Citations */}
                  {item.citations.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 border-t border-slate-100 dark:border-slate-800/70 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Verified Sources:</span>
                      {item.citations.map((c) => (
                        <a
                          key={c.url}
                          href={c.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          <span className="truncate max-w-[210px]">{c.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
