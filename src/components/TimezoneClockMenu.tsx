import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Clock, Globe2, Search } from 'lucide-react';
import {
  formatTime12h,
  getBrowserLocalTimeZone,
  getTimeZoneAbbr,
  getTimeZoneOffsetLabel,
  setTimePrefs,
  TRADINGVIEW_TIMEZONES,
  useTimePrefs,
} from '../engine/timeFormat';

export const TimezoneClockMenu: React.FC = () => {
  const prefs = useTimePrefs();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => new Date());
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const browserTz = useMemo(() => getBrowserLocalTimeZone(), []);

  const allOptions = useMemo(() => {
    const hasLocal = TRADINGVIEW_TIMEZONES.some((z) => z.id === browserTz);
    if (hasLocal) return TRADINGVIEW_TIMEZONES;
    return [
      {
        id: browserTz,
        label: `Local (${browserTz.split('/').pop()?.replace(/_/g, ' ') || browserTz})`,
        region: 'Detected Country Timezone',
        keywords: `local country auto ${browserTz.toLowerCase()}`,
      },
      ...TRADINGVIEW_TIMEZONES,
    ];
  }, [browserTz]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter((opt) => {
      const offset = getTimeZoneOffsetLabel(opt.id, now).toLowerCase();
      return (
        opt.label.toLowerCase().includes(q) ||
        opt.region.toLowerCase().includes(q) ||
        opt.id.toLowerCase().includes(q) ||
        opt.keywords.includes(q) ||
        offset.includes(q)
      );
    });
  }, [allOptions, now, search]);

  const activeTimeText = formatTime12h(now, {
    timeZone: prefs.timeZone,
    timeFormat: prefs.timeFormat,
    includeSeconds: false,
  });
  const activeAbbr = getTimeZoneAbbr(prefs.timeZone, now);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Select global timezone and 12h/24h clock format"
        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.09] bg-white dark:bg-[#141418] hover:bg-zinc-100 dark:hover:bg-[#1C1C22] px-3 py-2 text-xs font-mono tabular-nums text-zinc-700 dark:text-zinc-200 whitespace-nowrap shrink-0 min-h-[40px] transition-colors"
      >
        <Globe2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        <span className="font-semibold">{activeTimeText}</span>
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">{activeAbbr}</span>
        <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Timezone and clock settings"
          className="absolute right-0 mt-2 w-[340px] sm:w-[370px] rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#111114] shadow-2xl z-50 overflow-hidden"
        >
          {/* Header + 12H/24H Switch */}
          <div className="p-3.5 border-b border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-white">
              <Clock className="w-3.5 h-3.5 text-emerald-500" />
              <span>Timezone &amp; Clock</span>
            </div>
            <div
              className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-0.5 border border-zinc-200/80 dark:border-white/[0.08] text-[11px]"
              role="group"
              aria-label="Clock format"
            >
              <button
                type="button"
                onClick={() => setTimePrefs({ timeFormat: '12h' })}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  prefs.timeFormat === '12h'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                12H (AM/PM)
              </button>
              <button
                type="button"
                onClick={() => setTimePrefs({ timeFormat: '24h' })}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  prefs.timeFormat === '24h'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                24H
              </button>
            </div>
          </div>

          {/* Search Bar + Quick Actions */}
          <div className="p-3 border-b border-zinc-200/80 dark:border-white/[0.08] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search country, city, or UTC offset..."
                className="w-full rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#18181C] pl-8 pr-3 py-1.5 text-xs text-zinc-900 dark:text-white placeholder:text-zinc-400"
              />
            </div>
            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setTimePrefs({ timeZone: browserTz });
                  setOpen(false);
                }}
                className={`flex-1 rounded-lg border px-2 py-1.5 font-medium transition-colors truncate ${
                  prefs.timeZone === browserTz
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#18181C]'
                }`}
              >
                My Country ({getTimeZoneAbbr(browserTz, now)})
              </button>
              <button
                type="button"
                onClick={() => {
                  setTimePrefs({ timeZone: 'America/New_York' });
                  setOpen(false);
                }}
                className={`flex-1 rounded-lg border px-2 py-1.5 font-medium transition-colors truncate ${
                  prefs.timeZone === 'America/New_York'
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#18181C]'
                }`}
              >
                Exchange NY (ET)
              </button>
            </div>
          </div>

          {/* Scrollable TradingView-Style Timezone List */}
          <div className="max-h-72 overflow-y-auto divide-y divide-zinc-100 dark:divide-white/[0.05]">
            {filteredOptions.length === 0 ? (
              <div className="p-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                No matching country or city timezone.
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const selected = prefs.timeZone === opt.id;
                const offset = getTimeZoneOffsetLabel(opt.id, now);
                const tzTime = formatTime12h(now, {
                  timeZone: opt.id,
                  timeFormat: prefs.timeFormat,
                });
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setTimePrefs({ timeZone: opt.id });
                      setOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                      selected
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-[#18181C]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {selected ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <span className="w-3.5 shrink-0" />
                        )}
                        <span className={`truncate ${selected ? 'font-semibold' : 'font-medium'}`}>
                          ({offset}) {opt.label}
                        </span>
                      </div>
                      <div className="pl-5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {opt.region}
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {tzTime}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
