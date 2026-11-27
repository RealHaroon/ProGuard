import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  FileSpreadsheet,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { formatDateTime12h, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { ImmutableAuditCategory, ImmutableAuditEntry } from '../engine/types';

interface ImmutableAuditLogViewProps {
  entries: ImmutableAuditEntry[];
  chainValid: boolean;
  brokenIndex: number | null;
  headHash: string;
  totalSavedUsd: number;
  onVerifyChain: () => Promise<void>;
}

type FilterKey =
  | 'all'
  | 'saves'
  | 'order'
  | 'session'
  | 'template_lock'
  | 'cloud_enforcer';

const CATEGORY_LABEL: Record<ImmutableAuditCategory, string> = {
  session: 'Session',
  order: 'Order',
  blocked_override: 'Blocked Override',
  flatten: 'Auto-Flatten',
  template_lock: 'Template Lock',
  rule_change: 'Firm Rule',
  cloud_enforcer: 'Cloud Enforcer',
  system: 'System',
};

const SOURCE_LABEL: Record<ImmutableAuditEntry['source'], string> = {
  client_gate: 'Risk Gate',
  cloud_enforcer: 'Cloud Infrastructure',
  server_watchdog: 'Cloud Watchdog',
  rule_watcher: 'Rule Watcher',
  broker_adapter: 'Broker Relay',
};

export const ImmutableAuditLogView: React.FC<ImmutableAuditLogViewProps> = ({
  entries,
  chainValid,
  brokenIndex,
  headHash,
  totalSavedUsd,
  onVerifyChain,
}) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [verifying, setVerifying] = useState(false);

  const savedEntries = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.outcome === 'saved' ||
          e.category === 'blocked_override' ||
          e.category === 'flatten' ||
          e.category === 'cloud_enforcer'
      ),
    [entries]
  );

  const ordersAndSessionsCount = useMemo(
    () => entries.filter((e) => e.category === 'order' || e.category === 'session').length,
    [entries]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === 'saves') {
        const isSave =
          e.outcome === 'saved' ||
          e.category === 'blocked_override' ||
          e.category === 'flatten';
        if (!isSave) return false;
      } else if (filter === 'order' && e.category !== 'order') {
        return false;
      } else if (filter === 'session' && e.category !== 'session') {
        return false;
      } else if (filter === 'template_lock' && e.category !== 'template_lock') {
        return false;
      } else if (filter === 'cloud_enforcer' && e.category !== 'cloud_enforcer') {
        return false;
      }

      if (!q) return true;
      return (
        e.action.toLowerCase().includes(q) ||
        e.reason.toLowerCase().includes(q) ||
        (e.accountName || '').toLowerCase().includes(q) ||
        (e.firm || '').toLowerCase().includes(q) ||
        (e.symbol || '').toLowerCase().includes(q)
      );
    });
  }, [entries, filter, search]);

  const handleVerify = async () => {
    setVerifying(true);
    try {
      await onVerifyChain();
    } finally {
      setVerifying(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      appendOnly: true,
      chainValid,
      headHash,
      totalEntries: entries.length,
      estimatedSavedUsd: totalSavedUsd,
      entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-immutable-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const header = [
      'Seq',
      'TimestampUTC',
      'Category',
      'Outcome',
      'Source',
      'Account',
      'Firm',
      'Symbol',
      'Side',
      'Qty',
      'Action',
      'Reason',
      'EstimatedSavedUSD',
      'Hash',
    ].join(',');
    const esc = (v: string | number | undefined) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = entries.map((e) =>
      [
        e.seq + 1,
        esc(e.timestampIso),
        esc(e.category),
        esc(e.outcome),
        esc(e.source),
        esc(e.accountName),
        esc(e.firm),
        esc(e.symbol),
        esc(e.side),
        e.qty ?? '',
        esc(e.action),
        esc(e.reason),
        e.estimatedSavedUsd ?? 0,
        esc(e.hash),
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-immutable-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Append-Only Chain Verification Header */}
      <div
        className={`rounded-xl border px-4 py-3.5 flex flex-wrap items-center justify-between gap-4 ${
          chainValid
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
            : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          {chainValid ? (
            <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
          ) : (
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
          )}
          <div className="text-xs sm:text-sm space-y-0.5 min-w-0">
            <div className="font-semibold flex flex-wrap items-center gap-2">
              <span>
                {chainValid
                  ? `Immutable Audit Chain Verified (${entries.length} permanent events)`
                  : `Audit Chain Verification Warning at seq #${(brokenIndex ?? 0) + 1}`}
              </span>
              <span className="font-mono text-xs opacity-80">Head {headHash.slice(0, 14)}...</span>
            </div>
            <div className="text-xs opacity-85">
              Every session, order, template lock, and blocked override is written permanently on server disk. Edit and delete endpoints do not exist.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerify()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{verifying ? 'Verifying...' : 'Verify SHA-256 Chain'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40 whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3 py-1.5 text-xs font-semibold  disabled:opacity-40 whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Audit Proof</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="pg-surface p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Permanent Events Logged</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {entries.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Append-only SHA-256 sequence
          </div>
        </div>

        <div className="pg-surface p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Blocked Overrides &amp; Saves</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {savedEntries.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Rule violations &amp; overrides stopped
          </div>
        </div>

        <div className="pg-surface p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Estimated Drawdown Saved</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            ${totalSavedUsd.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Capital preserved across blocks &amp; flattens
          </div>
        </div>

        <div className="pg-surface p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Orders &amp; Sessions Recorded</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {ordersAndSessionsCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Server + client execution trace
          </div>
        </div>
      </div>

      {/* Where ProGuard Saved You */}
      <div className="pg-surface p-4 lg:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Where ProGuard Saved Your Accounts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Direct chronological proof of every blocked override, micro-mini error caught, mid-session template edit rejected, and cloud auto-flatten.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-600 dark:text-emerald-400">
            <Lock className="w-3.5 h-3.5" /> Read-Only Proof
          </span>
        </div>

        {savedEntries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-4 text-xs text-slate-500 dark:text-slate-400">
            No blocked overrides or emergency saves triggered yet. Any blocked oversized entry, cooldown violation, mid-session template edit attempt, or auto-flatten will appear here permanently.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {savedEntries.slice(0, 6).map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300 truncate">
                    {item.action}
                  </span>
                  {item.estimatedSavedUsd ? (
                    <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                      ~${item.estimatedSavedUsd.toLocaleString()} saved
                    </span>
                  ) : null}
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                  {item.reason}
                </p>
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span className="truncate">{item.accountName || SOURCE_LABEL[item.source]}</span>
                  <span className="shrink-0">
                    {formatDateTime12h(item.timestampIso, {
                      timeZone: timePrefs.timeZone,
                      timeFormat: timePrefs.timeFormat,
                      includeSeconds: true,
                    })}{' '}
                    {tzAbbr}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Full Permanent Audit Ledger Table */}
      <div className="pg-surface overflow-hidden">
        <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', `All (${entries.length})`],
              ['saves', `Blocked & Saves (${savedEntries.length})`],
              ['order', 'Orders'],
              ['session', 'Sessions'],
              ['template_lock', 'Template Locks'],
              ['cloud_enforcer', 'Cloud Enforcer'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  filter === key
                    ? 'border-emerald-500 bg-emerald-500/10 text-sky-600 dark:text-sky-300 font-semibold'
                    : 'border-zinc-900/[0.08] dark:border-white/[0.08] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search account, symbol, reason..."
              aria-label="Search immutable audit log"
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2.5 text-left font-medium">#</th>
                <th className="px-3 py-2.5 text-left font-medium">Timestamp ({tzAbbr})</th>
                <th className="px-3 py-2.5 text-left font-medium">Category</th>
                <th className="px-3 py-2.5 text-left font-medium">Account / Source</th>
                <th className="px-3 py-2.5 text-left font-medium">Event &amp; Discipline Reason</th>
                <th className="px-3 py-2.5 text-right font-medium">Saved</th>
                <th className="px-3 py-2.5 text-left font-medium">Outcome</th>
                <th className="px-3 py-2.5 text-left font-medium">SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                    No immutable audit entries match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((e) => {
                  const outcomeColor =
                    e.outcome === 'saved' || e.outcome === 'blocked'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : e.outcome === 'enforced'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : e.outcome === 'executed'
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400';

                  return (
                    <tr key={e.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 align-top">
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">{e.seq + 1}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDateTime12h(e.timestampIso, {
                          timeZone: timePrefs.timeZone,
                          timeFormat: timePrefs.timeFormat,
                          includeSeconds: true,
                        })}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">
                        <span className="inline-flex items-center gap-1">
                          {e.source === 'cloud_enforcer' && <Cloud className="w-3 h-3 text-emerald-500 shrink-0" />}
                          {CATEGORY_LABEL[e.category]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <div className="font-medium">{e.accountName || 'Portfolio / System'}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {SOURCE_LABEL[e.source]}
                          {e.symbol ? ` · ${e.symbol}${e.qty ? ` x${e.qty}` : ''}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 min-w-[260px]">
                        <div className="font-semibold text-slate-900 dark:text-white">{e.action}</div>
                        <div className="text-slate-500 dark:text-slate-400 mt-0.5">{e.reason}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {e.estimatedSavedUsd ? (
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            ${e.estimatedSavedUsd.toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className={`px-3 py-2.5 font-mono font-semibold uppercase whitespace-nowrap ${outcomeColor}`}>
                        {e.outcome}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                        {e.hash.slice(0, 10)}...
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
