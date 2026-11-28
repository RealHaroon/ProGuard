import type { LedgerEntryRecord } from './types.ts';

export const GENESIS_HASH = '0'.repeat(64);

function canonicalPayload(entry: {
  seq: number;
  kind: 'trade' | 'correction';
  recordedAt: number;
  accountId: string;
  brokerOrderId: string;
  symbol: string;
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  netPnl: number;
  correctsSeq?: number;
  reason?: string;
}): string {
  return JSON.stringify({
    seq: entry.seq,
    kind: entry.kind,
    recordedAt: entry.recordedAt,
    accountId: entry.accountId,
    brokerOrderId: entry.brokerOrderId,
    symbol: entry.symbol,
    side: entry.side,
    qty: entry.qty,
    entryPrice: entry.entryPrice,
    exitPrice: entry.exitPrice,
    netPnl: entry.netPnl,
    correctsSeq: entry.correctsSeq ?? null,
    reason: entry.reason ?? '',
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeEntryHash(
  entry: Omit<LedgerEntryRecord, 'hash'>,
  prevHash: string
): Promise<string> {
  return sha256Hex(prevHash + canonicalPayload(entry));
}

export async function buildChainedLedger(
  rawTrades: Array<Omit<LedgerEntryRecord, 'seq' | 'prevHash' | 'hash'>>
): Promise<LedgerEntryRecord[]> {
  const out: LedgerEntryRecord[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < rawTrades.length; i++) {
    const base = { ...rawTrades[i], seq: i, prevHash: prev };
    const hash = await computeEntryHash(base, prev);
    out.push({ ...base, hash });
    prev = hash;
  }
  return out;
}

export async function verifyLedgerChain(entries: LedgerEntryRecord[]): Promise<{
  valid: boolean;
  brokenIndex: number | null;
  headHash: string;
}> {
  let prev = GENESIS_HASH;
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.seq !== i || e.prevHash !== prev) {
      return { valid: false, brokenIndex: i, headHash: sorted[sorted.length - 1]?.hash ?? GENESIS_HASH };
    }
    const expected = await computeEntryHash(e, prev);
    if (expected !== e.hash) {
      return { valid: false, brokenIndex: i, headHash: sorted[sorted.length - 1]?.hash ?? GENESIS_HASH };
    }
    prev = e.hash;
  }
  return { valid: true, brokenIndex: null, headHash: prev };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateInvestorHtml(
  ownerName: string,
  chainValid: boolean,
  headHash: string,
  entries: LedgerEntryRecord[]
): string {
  const trades = entries.filter((e) => e.kind === 'trade');
  const wins = trades.filter((t) => t.netPnl > 0).length;
  const net = trades.reduce((s, t) => s + t.netPnl, 0);
  const winRate = trades.length > 0 ? Math.round((wins / trades.length) * 100) : 0;
  const badge = chainValid ? 'CHAIN VERIFIED (SHA-256)' : 'CHAIN INTEGRITY BROKEN';
  const rows = trades
    .map(
      (t) =>
        `<tr><td>${escapeHtml(t.exitTime)}</td><td>${escapeHtml(t.propFirm)}</td><td>${escapeHtml(
          t.symbol
        )}</td><td>${escapeHtml(t.side)}</td><td>${t.qty}</td><td>$${t.netPnl.toFixed(2)}</td><td><code>${escapeHtml(
          t.hash.slice(0, 12)
        )}...</code></td></tr>`
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ProGuard Verified Track Record — ${escapeHtml(ownerName)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#0f172a}
table{width:100%;border-collapse:collapse;font-size:14px;margin-top:16px}
th,td{border-bottom:1px solid #e2e8f0;padding:8px 10px;text-align:left}
.badge{display:inline-block;padding:4px 10px;border-radius:6px;font-weight:600;background:${
    chainValid ? '#dcfce7' : '#fee2e2'
  };color:${chainValid ? '#166534' : '#991b1b'}}</style>
</head>
<body>
<h1>Verified Track Record: ${escapeHtml(ownerName)}</h1>
<p><span class="badge">${badge}</span></p>
<p><strong>Head Hash:</strong> <code>${escapeHtml(headHash)}</code></p>
<p><strong>Trades:</strong> ${trades.length} · <strong>Win Rate:</strong> ${winRate}% · <strong>Net P&amp;L:</strong> $${net.toFixed(
    2
  )}</p>
<table><thead><tr><th>Exit Time</th><th>Firm</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Net P&amp;L</th><th>Hash</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str) && Number.isNaN(Number(str))) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateLedgerCsv(entries: LedgerEntryRecord[]): string {
  const headers = [
    'seq',
    'kind',
    'recorded_at_utc',
    'account_id',
    'prop_firm',
    'broker_order_id',
    'symbol',
    'side',
    'qty',
    'entry_time',
    'exit_time',
    'entry_price',
    'exit_price',
    'point_value',
    'margin_used',
    'commission',
    'fees',
    'gross_pnl',
    'net_pnl',
    'result',
    'setup',
    'corrects_seq',
    'reason',
    'prev_hash',
    'hash',
  ];

  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  const rows = sorted.map((e) =>
    [
      e.seq,
      e.kind,
      new Date(e.recordedAt * 1000).toISOString(),
      e.accountId,
      e.propFirm,
      e.brokerOrderId,
      e.symbol,
      e.side,
      e.qty,
      e.entryTime,
      e.exitTime,
      e.entryPrice,
      e.exitPrice,
      e.pointValue,
      e.marginUsed,
      e.commission,
      e.fees,
      e.grossPnl,
      e.netPnl,
      e.result,
      e.setup,
      e.correctsSeq ?? '',
      e.reason ?? '',
      e.prevHash,
      e.hash,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\r\n');
}

