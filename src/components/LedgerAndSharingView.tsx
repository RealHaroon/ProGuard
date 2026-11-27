import React, { useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, FileWarning, KeyRound, Link2, Lock, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { getInstrumentSpec } from '../engine/instruments';
import { generateInvestorHtml, generateLedgerCsv, sha256Hex } from '../engine/ledger';
import { formatDateTime12h, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { LedgerEntryRecord, ShareAuditEvent, ShareLinkRecord } from '../engine/types';

interface LedgerAndSharingViewProps {
  ledger: LedgerEntryRecord[];
  chainValid: boolean;
  brokenIndex: number | null;
  headHash: string;
  shareLinks: ShareLinkRecord[];
  shareAudit: ShareAuditEvent[];
  ownerName: string;
  onVerifyChain: () => void;
  onSimulateTamper: () => void;
  onRestoreLedger: () => void;
  onAppendCorrection: (seq: number, reason: string, netPnlDelta: number) => void;
  onCreateShareLink: (label: string, scopes: string[], ttlHours: number, tokenHash: string, rawToken: string) => void;
  onTestShareAccess: (token: string, scope: string, actor: string) => void;
  onRevokeShareLink: (id: string) => void;
  onOpenPublicShare: (rawToken: string) => void;
}

export const LedgerAndSharingView: React.FC<LedgerAndSharingViewProps> = ({
  ledger,
  chainValid,
  brokenIndex,
  headHash,
  shareLinks,
  shareAudit,
  ownerName,
  onVerifyChain,
  onSimulateTamper,
  onRestoreLedger,
  onAppendCorrection,
  onCreateShareLink,
  onTestShareAccess,
  onRevokeShareLink,
  onOpenPublicShare,
}) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  const [corrSeq, setCorrSeq] = useState(0);
  const [corrReason, setCorrReason] = useState('Broker corrected exchange fee');
  const [corrNet, setCorrNet] = useState(-2.5);

  const [shareLabel, setShareLabel] = useState('Prop Desk Recruiter');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['summary', 'history']);
  const [ttlHours, setTtlHours] = useState(24);
  const [lastCreatedToken, setLastCreatedToken] = useState<string>('');
  const [probeToken, setProbeToken] = useState('');
  const [probeScope, setProbeScope] = useState('history');

  const handleDownloadInvestorHtml = () => {
    const html = generateInvestorHtml(ownerName || 'ProGuard Trader', chainValid, headHash, ledger);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-verified-record-${new Date().toISOString().slice(0, 10)}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    const csv = generateLedgerCsv(ledger);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-verified-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedScopes.length === 0) return;
    const raw = `pg_share_${crypto.randomUUID().replace(/-/g, '')}`;
    const hash = await sha256Hex(raw);
    setLastCreatedToken(raw);
    setProbeToken(raw);
    onCreateShareLink(shareLabel.trim() || 'Investor Link', selectedScopes, ttlHours, hash, raw);
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  return (
    <div className="space-y-6">
      {/* Chain Status Banner */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-4 ${
          chainValid
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
            : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
        }`}
      >
        <div className="flex items-center gap-2.5 text-sm font-medium">
          {chainValid ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
          <span>
            {chainValid
              ? `SHA-256 Chain Verified across ${ledger.length} entries · Head ${headHash.slice(0, 14)}...`
              : `CHAIN BROKEN at sequence #${brokenIndex !== null ? brokenIndex + 1 : '?'}: stored trade was altered after recording.`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onVerifyChain}
            className="rounded-lg border border-current/25 px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
          >
            Verify Chain
          </button>
          <button
            type="button"
            onClick={onSimulateTamper}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 whitespace-nowrap shrink-0"
          >
            <FileWarning className="w-3.5 h-3.5" />
            <span>Simulate Tamper</span>
          </button>
          <button
            type="button"
            onClick={onRestoreLedger}
            className="inline-flex items-center gap-1 rounded-lg border border-current/25 px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restore Original</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={ledger.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Download CSV</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadInvestorHtml}
            className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3 py-1.5 text-xs font-semibold  whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Investor Page</span>
          </button>
        </div>
      </div>

      {/* Hash-Chained Ledger Table */}
      <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] overflow-hidden">
        <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Tamper-Evident Trade Ledger
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Append-only history: edits and deletes are blocked in Firestore security rules. Fixes append a linked correction entry.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-500 dark:text-slate-400">
            <Lock className="w-3.5 h-3.5" /> Immutable Sequence
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2.5 text-left font-medium">#</th>
                <th className="px-3 py-2.5 text-left font-medium">Type</th>
                <th className="px-3 py-2.5 text-left font-medium">Exit Time ({tzAbbr})</th>
                <th className="px-3 py-2.5 text-left font-medium">Account / Firm</th>
                <th className="px-3 py-2.5 text-left font-medium">Symbol</th>
                <th className="px-3 py-2.5 text-right font-medium">Qty</th>
                <th className="px-3 py-2.5 text-right font-medium">Entry</th>
                <th className="px-3 py-2.5 text-right font-medium">Exit</th>
                <th className="px-3 py-2.5 text-right font-medium">Net P&amp;L</th>
                <th className="px-3 py-2.5 text-left font-medium">SHA-256 Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] font-mono tabular-nums">
              {ledger.map((e, i) => {
                const isBroken = !chainValid && brokenIndex !== null && i >= brokenIndex;
                return (
                  <tr
                    key={e.id}
                    className={isBroken ? 'bg-rose-500/15' : 'hover:bg-slate-50 dark:hover:bg-slate-900/40'}
                  >
                    <td className="px-3 py-2.5 text-slate-500">{e.seq + 1}</td>
                    <td className="px-3 py-2.5 font-sans font-medium text-slate-800 dark:text-slate-200">
                      {e.kind === 'correction' ? `Correction -> #${(e.correctsSeq ?? 0) + 1}` : e.side.toUpperCase()}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatDateTime12h(e.exitTime, {
                        timeZone: timePrefs.timeZone,
                        timeFormat: timePrefs.timeFormat,
                        includeSeconds: true,
                      })}
                    </td>
                    <td className="px-3 py-2.5 font-sans text-slate-700 dark:text-slate-300">
                      {e.accountId}
                    </td>
                    <td className="px-3 py-2.5 text-slate-900 dark:text-white">{e.symbol}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">{e.qty}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {e.entryPrice.toLocaleString('en-US', {
                        minimumFractionDigits: getInstrumentSpec(e.symbol).decimals,
                        maximumFractionDigits: getInstrumentSpec(e.symbol).decimals,
                      })}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {e.exitPrice.toLocaleString('en-US', {
                        minimumFractionDigits: getInstrumentSpec(e.symbol).decimals,
                        maximumFractionDigits: getInstrumentSpec(e.symbol).decimals,
                      })}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-semibold ${
                        e.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {e.netPnl >= 0 ? `+$${e.netPnl.toFixed(2)}` : `-$${Math.abs(e.netPnl).toFixed(2)}`}
                    </td>
                    <td className="px-3 py-2.5 text-slate-500">{e.hash.slice(0, 12)}...</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Append Correction Bar */}
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            onAppendCorrection(corrSeq, corrReason, corrNet);
          }}
          className="p-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Correct Entry #</label>
            <input
              type="number"
              min={1}
              max={Math.max(1, ledger.length)}
              value={corrSeq + 1}
              onChange={(e) => setCorrSeq(Math.max(0, Number(e.target.value) - 1))}
              className="w-20 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] text-slate-500 mb-1">Correction Reason</label>
            <input
              type="text"
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-1.5 text-xs text-slate-900 dark:text-white"
              required
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">P&amp;L Adjustment ($)</label>
            <input
              type="number"
              step={0.25}
              value={corrNet}
              onChange={(e) => setCorrNet(Number(e.target.value))}
              className="w-28 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white"
            />
          </div>
          <button
            type="submit"
            className="pg-btn-primary px-3.5 py-1.5 text-xs whitespace-nowrap shrink-0"
          >
            Append Correction
          </button>
        </form>
      </div>

      {/* Consent-Based Investor Sharing (ShareManager from extras.py) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Consent-Based Share Links (Scoped, Expiring, Revocable)
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Only SHA-256 token hashes are stored. Links automatically expire and can be revoked immediately.
          </p>

          <form onSubmit={(e) => void handleCreateLink(e)} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Recipient Label</label>
                <input
                  type="text"
                  value={shareLabel}
                  onChange={(e) => setShareLabel(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Expires In (hours)</label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value))}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="text-slate-500">Scopes:</span>
              {['summary', 'history', 'payouts', 'accounts'].map((sc) => (
                <label key={sc} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={selectedScopes.includes(sc)}
                    onChange={() => toggleScope(sc)}
                    className="accent-sky-600"
                  />
                  <span>{sc}</span>
                </label>
              ))}
            </div>

            <button
              type="submit"
              className="rounded-lg pg-btn-primary px-4 py-2 text-xs font-semibold  whitespace-nowrap shrink-0"
            >
              Generate Hashed Share Token
            </button>
          </form>

          {lastCreatedToken && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs space-y-2">
              <div className="font-mono text-sky-700 dark:text-sky-200 break-all">
                Public Investor URL: {window.location.origin}/?share={lastCreatedToken}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/?share=${lastCreatedToken}`)}
                  className="rounded border border-emerald-500/40 px-2.5 py-1 font-semibold text-sky-700 dark:text-sky-200 hover:bg-emerald-500/15"
                >
                  Copy Share URL
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPublicShare(lastCreatedToken)}
                  className="rounded pg-btn-primary px-2.5 py-1 font-semibold "
                >
                  Preview Public Investor Page
                </button>
              </div>
            </div>
          )}

          {shareLinks.length > 0 && (
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] pt-2">
              {shareLinks.map((l) => (
                <div key={l.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">
                      {l.label} · {l.scopes.join(', ')}
                    </div>
                    <div className="font-mono text-slate-500">
                      Hash {l.tokenHash.slice(0, 10)}... ·{' '}
                      {l.revoked
                        ? 'Revoked'
                        : `Exp ${formatDateTime12h(l.expiresAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} ${tzAbbr}`}
                    </div>
                  </div>
                  {!l.revoked && (
                    <button
                      type="button"
                      onClick={() => onRevokeShareLink(l.id)}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/40 px-2.5 py-1 text-rose-500 hover:bg-rose-500/10 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3 h-3" /> Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Access Tester & Owner Audit Log */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Token Verification &amp; Owner Access Audit Log
            </h3>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Paste share token to test access"
              value={probeToken}
              onChange={(e) => setProbeToken(e.target.value)}
              className="flex-1 min-w-[160px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
            />
            <select
              value={probeScope}
              onChange={(e) => setProbeScope(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="summary">summary</option>
              <option value="history">history</option>
              <option value="payouts">payouts</option>
              <option value="accounts">accounts</option>
            </select>
            <button
              type="button"
              onClick={() => onTestShareAccess(probeToken, probeScope, 'External Auditor')}
              className="rounded-lg bg-slate-900 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:opacity-90 whitespace-nowrap shrink-0"
            >
              Test Access
            </button>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs">
            {shareAudit.length === 0 ? (
              <div className="py-4 text-slate-500">No share events logged yet.</div>
            ) : (
              shareAudit.map((ev, idx) => (
                <div key={idx} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-700 dark:text-slate-300">
                    {ev.actor} · scope <code className="font-mono">{ev.scope}</code>
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      ev.action === 'access_denied' || ev.action === 'revoke'
                        ? 'text-rose-500'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {ev.action}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
