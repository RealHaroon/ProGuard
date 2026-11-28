import React, { useEffect, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import { ArrowLeft, CheckCircle2, Download, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { generateInvestorHtml, verifyLedgerChain } from '../engine/ledger';
import { getInstrumentSpec } from '../engine/instruments';
import { formatDateTime12h, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { LedgerEntryRecord, PayoutRecord } from '../engine/types';

interface PublicSharePortalProps {
  token: string;
  onExitShare: () => void;
}

interface SharePortalPayload {
  ok: boolean;
  label: string;
  ownerName: string;
  scopes: string[];
  expiresAt: number;
  headHash: string;
  data: {
    summary?: {
      netPnl: number;
      winRate: number;
      totalTrades: number;
      profitFactor: number;
    };
    history?: LedgerEntryRecord[];
    payouts?: PayoutRecord[];
    accounts?: Array<{
      id: string;
      accountName: string;
      firm: string;
      equity: number;
      status: string;
      symbol: string;
    }>;
  };
  error?: string;
}

export const PublicSharePortal: React.FC<PublicSharePortalProps> = ({ token, onExitShare }) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState<SharePortalPayload | null>(null);
  const [chainVerified, setChainVerified] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    apiFetch(`/api/share/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const data = (await r.json()) as SharePortalPayload;
        if (!r.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${r.status}`);
        }
        if (cancelled) return;
        setPayload(data);
        if (Array.isArray(data.data?.history) && data.data.history.length > 0) {
          const check = await verifyLedgerChain(data.data.history);
          if (!cancelled) setChainVerified(check.valid);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load shared investor record');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleDownloadReport = () => {
    if (!payload) return;
    const html = generateInvestorHtml(
      payload.ownerName,
      chainVerified ?? true,
      payload.headHash,
      payload.data.history || []
    );
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-investor-record-${new Date().toISOString().slice(0, 10)}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="ProGuard" className="w-8 h-8 rounded-lg" />
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                ProGuard Verified Investor Record
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Read-only cryptographic proof · Consent-scoped sharing
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {payload && (
              <button
                type="button"
                onClick={handleDownloadReport}
                className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3.5 py-2 text-xs font-semibold  whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download HTML Proof</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExitShare}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Open Main App</span>
            </button>
          </div>
        </header>

        {loading && (
          <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-8 text-center text-sm text-slate-500">
            Verifying SHA-256 share token and ledger chain...
          </div>
        )}

        {!loading && error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 flex items-start gap-3 text-sm text-rose-700 dark:text-rose-200">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Access Denied or Unavailable</div>
              <p className="text-xs mt-1 opacity-90">{error}</p>
            </div>
          </div>
        )}

        {!loading && payload && (
          <>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-700 dark:text-emerald-200">
              <div className="flex items-center gap-2 font-medium">
                {chainVerified === false ? (
                  <ShieldAlert className="w-4 h-4 text-rose-500" />
                ) : (
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                )}
                <span>
                  Owner: <strong>{payload.ownerName}</strong> · Recipient: <strong>{payload.label}</strong> ·{' '}
                  {chainVerified === false
                    ? 'Ledger chain verification warning'
                    : 'SHA-256 Hash-Chained Record Verified'}
                </span>
              </div>
              <div className="font-mono tabular-nums opacity-90 flex items-center gap-3">
                <span>Scopes: {payload.scopes.join(', ')}</span>
                <span>Head: {payload.headHash.slice(0, 14)}...</span>
                <span>
                  Expires {formatDateTime12h(payload.expiresAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} {tzAbbr}
                </span>
              </div>
            </div>

            {payload.scopes.includes('summary') && payload.data.summary && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Verified Net P&amp;L</div>
                  <div
                    className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                      payload.data.summary.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                    }`}
                  >
                    {payload.data.summary.netPnl >= 0 ? '+' : '-'}$
                    {Math.abs(payload.data.summary.netPnl).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Win Rate</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {payload.data.summary.winRate.toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Profit Factor</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {payload.data.summary.profitFactor.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Verified Trades</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {payload.data.summary.totalTrades}
                  </div>
                </div>
              </div>
            )}

            {payload.scopes.includes('accounts') && payload.data.accounts && (
              <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Authorized Prop Accounts
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {payload.data.accounts.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] p-3 flex items-center justify-between"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{a.accountName}</div>
                        <div className="text-slate-500">
                          {a.firm} · {a.symbol}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="font-bold text-slate-900 dark:text-white">
                          ${a.equity.toLocaleString()}
                        </div>
                        <div className="text-emerald-600 dark:text-emerald-400 uppercase">{a.status}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {payload.scopes.includes('history') && payload.data.history && (
              <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] overflow-hidden">
                <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Hash-Chained Trade History ({payload.data.history.length} entries)
                  </h2>
                  <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-600 dark:text-emerald-400">
                    {chainVerified ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    Immutable Audit
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500">
                        <th className="px-3 py-2 text-left font-medium">#</th>
                        <th className="px-3 py-2 text-left font-medium">Exit Time</th>
                        <th className="px-3 py-2 text-left font-medium">Firm</th>
                        <th className="px-3 py-2 text-left font-medium">Symbol</th>
                        <th className="px-3 py-2 text-right font-medium">Qty</th>
                        <th className="px-3 py-2 text-right font-medium">Entry</th>
                        <th className="px-3 py-2 text-right font-medium">Exit</th>
                        <th className="px-3 py-2 text-right font-medium">Net P&amp;L</th>
                        <th className="px-3 py-2 text-left font-medium">Hash</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
                      {payload.data.history.map((e) => {
                        const dec = getInstrumentSpec(e.symbol).decimals;
                        return (
                          <tr key={e.id}>
                            <td className="px-3 py-2 text-slate-500">{e.seq + 1}</td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatDateTime12h(e.exitTime, {
                                timeZone: timePrefs.timeZone,
                                timeFormat: timePrefs.timeFormat,
                                includeSeconds: true,
                              })}{' '}
                              {tzAbbr}
                            </td>
                            <td className="px-3 py-2 font-sans text-slate-700 dark:text-slate-300">{e.propFirm}</td>
                            <td className="px-3 py-2 text-slate-900 dark:text-white">{e.symbol}</td>
                            <td className="px-3 py-2 text-right">{e.qty}</td>
                            <td className="px-3 py-2 text-right">{e.entryPrice.toFixed(dec)}</td>
                            <td className="px-3 py-2 text-right">{e.exitPrice.toFixed(dec)}</td>
                            <td
                              className={`px-3 py-2 text-right font-semibold ${
                                e.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                              }`}
                            >
                              {e.netPnl >= 0 ? `+$${e.netPnl.toFixed(2)}` : `-$${Math.abs(e.netPnl).toFixed(2)}`}
                            </td>
                            <td className="px-3 py-2 text-slate-500">{e.hash.slice(0, 12)}...</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {payload.scopes.includes('payouts') && payload.data.payouts && (
              <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Verified Payouts &amp; Firm ROI
                </h2>
                <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs font-mono tabular-nums">
                  {payload.data.payouts.map((p) => (
                    <div key={p.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="font-sans">
                        <span className="font-semibold text-slate-900 dark:text-white">{p.firm}</span>
                        <span className="text-slate-500"> · {p.category} ({p.recordedDate})</span>
                      </div>
                      <span
                        className={`font-semibold ${
                          p.kind === 'payout' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {p.kind === 'payout' ? `+$${p.amount.toLocaleString()}` : `-$${p.amount.toLocaleString()}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
