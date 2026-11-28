import { TODAY_ISO } from './defaultData.ts';
import { getInstrumentSpec } from './instruments.ts';
import type {
  LedgerEntryRecord,
  TradeEmotion,
  TradeGrade,
  TradeMistakeTag,
} from './types.ts';

export type CsvBrokerPreset =
  | 'auto'
  | 'tradezella'
  | 'tradovate'
  | 'ninjatrader'
  | 'tradingview'
  | 'mt4_mt5';

export type CsvFieldKey =
  | 'symbol'
  | 'side'
  | 'qty'
  | 'entryPrice'
  | 'exitPrice'
  | 'netPnl'
  | 'fees'
  | 'setup'
  | 'date'
  | 'entryTime'
  | 'exitTime'
  | 'notes'
  | 'accountName'
  | 'grade'
  | 'emotion'
  | 'mistakeTag'
  | 'riskUsd'
  | 'maeUsd'
  | 'mfeUsd';

export type CsvColumnMapping = Partial<Record<CsvFieldKey, number>>;

export interface ParsedCsvGrid {
  delimiter: ',' | ';' | '\t';
  headers: string[];
  rows: string[][];
  detectedPreset: Exclude<CsvBrokerPreset, 'auto'>;
}

export interface ParsedHistoricalTrade {
  rowNumber: number;
  accountName: string;
  symbol: string;
  rawSymbol: string;
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  fees: number;
  netPnl: number;
  hasExplicitPnl: boolean;
  setup: string;
  date: string; // YYYY-MM-DD
  entryTimeIso: string;
  exitTimeIso: string;
  notes?: string;
  grade?: TradeGrade;
  emotion?: TradeEmotion;
  mistakeTag?: TradeMistakeTag;
  riskUsd?: number;
  maeUsd?: number;
  mfeUsd?: number;
  isDuplicate: boolean;
  warning?: string;
  valid: boolean;
}

export const CSV_PRESET_LABELS: Record<CsvBrokerPreset, string> = {
  auto: 'Auto-Detect Format',
  tradezella: 'TradeZella / ProGuard CSV',
  tradovate: 'Tradovate / TopstepX',
  ninjatrader: 'NinjaTrader / Rithmic',
  tradingview: 'TradingView Export',
  mt4_mt5: 'MetaTrader 4 / 5',
};

export const CSV_FIELD_DEFS: Array<{
  key: CsvFieldKey;
  label: string;
  requiredHint?: string;
}> = [
  { key: 'symbol', label: 'Symbol / Contract', requiredHint: 'Core' },
  { key: 'side', label: 'Direction (Buy/Sell)', requiredHint: 'Core' },
  { key: 'qty', label: 'Quantity / Size', requiredHint: 'Core' },
  { key: 'netPnl', label: 'Net Profit / Loss ($)', requiredHint: 'PnL or Prices' },
  { key: 'entryPrice', label: 'Entry Price' },
  { key: 'exitPrice', label: 'Exit Price' },
  { key: 'date', label: 'Trade Date' },
  { key: 'exitTime', label: 'Exit Time / Close Time' },
  { key: 'entryTime', label: 'Entry Time / Open Time' },
  { key: 'fees', label: 'Fees / Commission ($)' },
  { key: 'setup', label: 'Playbook / Setup Tag' },
  { key: 'accountName', label: 'Account Name' },
  { key: 'notes', label: 'Trade Notes' },
  { key: 'grade', label: 'Execution Grade (A+/A/B/C)' },
  { key: 'emotion', label: 'Mindset / Emotion' },
  { key: 'mistakeTag', label: 'Mistake Tag' },
  { key: 'riskUsd', label: 'Planned Risk ($)' },
  { key: 'maeUsd', label: 'Worst Dip MAE ($)' },
  { key: 'mfeUsd', label: 'Best Peak MFE ($)' },
];

export const SAMPLE_HISTORICAL_CSV = `Date,Entry Time,Exit Time,Symbol,Side,Qty,Entry Price,Exit Price,Fees,Net PnL,Setup,Grade,Emotion,Mistake,Risk,MAE,MFE,Notes
2026-11-12,09:34:00,09:51:00,NQ,Long,2,20840.00,20868.50,4.50,1135.50,NY Open Sweep,A+,Disciplined,None,300,120,1260,"Waited for overnight low sweep and clean 1m displacement."
2026-11-13,10:08:00,10:22:00,ES,Short,3,5965.25,5959.75,4.50,820.50,ORB,A,Disciplined,None,350,90,910,"Clean opening range breakdown retest."
2026-11-14,09:42:00,09:50:00,NQ,Long,2,20915.00,20902.00,4.50,-524.50,VWAP Pullback,C,FOMO,Chased Entry,300,540,80,"Entered early before candle close; respected hard stop."
2026-11-18,09:38:00,10:12:00,GC,Long,1,2648.20,2656.40,3.20,816.80,NY Open Sweep,A,Disciplined,None,280,110,890,"Held to London high liquidity target."
2026-11-19,14:10:00,14:26:00,MNQ,Long,4,20980.00,21006.00,3.60,204.40,VWAP Pullback,A,Disciplined,None,150,48,235,"Scaled micros smoothly into afternoon trend."
2026-11-21,09:48:00,10:04:00,CL,Short,2,70.85,70.42,4.20,855.80,ORB,A+,Disciplined,None,250,70,920,"Clean inventory open rejection at VWAP."`;

function detectDelimiter(headerLine: string): ',' | ';' | '\t' {
  const counts: Record<',' | ';' | '\t', number> = {
    ',': (headerLine.match(/,/g) || []).length,
    ';': (headerLine.match(/;/g) || []).length,
    '\t': (headerLine.match(/\t/g) || []).length,
  };
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[','] && counts[';'] > counts['\t']) return ';';
  return ',';
}

function splitCsvRecords(rawText: string, delimiter: ',' | ';' | '\t'): string[][] {
  const text = rawText.replace(/^\uFEFF/, ''); // strip UTF-8 BOM
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) records.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) records.push(row);
  return records;
}

export function detectBrokerPreset(headers: string[]): Exclude<CsvBrokerPreset, 'auto'> {
  const norm = headers.map((h) => h.toLowerCase().trim());
  const joined = norm.join('|');
  if (joined.includes('buyprice') || joined.includes('boughttimestamp') || joined.includes('soldtimestamp')) {
    return 'tradovate';
  }
  if (joined.includes('market pos.') || joined.includes('entry time') && joined.includes('instrument')) {
    return 'ninjatrader';
  }
  if (joined.includes('fill price') || joined.includes('closing price') || joined.includes('order id')) {
    return 'tradingview';
  }
  if (joined.includes('ticket') || (joined.includes('volume') && joined.includes('open time'))) {
    return 'mt4_mt5';
  }
  return 'tradezella';
}

export function parseCsvRawGrid(rawText: string): ParsedCsvGrid {
  const firstNonEmpty = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((l) => l.trim().length > 0) || '';
  const delimiter = detectDelimiter(firstNonEmpty);
  const allRows = splitCsvRecords(rawText, delimiter);
  if (allRows.length === 0) {
    return { delimiter, headers: [], rows: [], detectedPreset: 'tradezella' };
  }
  const headers = allRows[0];
  const rows = allRows.slice(1).filter((r) => r.some((cell) => cell.trim() !== ''));
  return {
    delimiter,
    headers,
    rows,
    detectedPreset: detectBrokerPreset(headers),
  };
}

export function autoMapCsvColumns(
  headers: string[],
  preset: CsvBrokerPreset = 'auto'
): CsvColumnMapping {
  const norm = headers.map((h) => h.toLowerCase().replace(/[\s_.-]+/g, ''));
  const findExactOrPartial = (candidates: string[], exclude: number[] = []): number | undefined => {
    for (const c of candidates) {
      const idx = norm.findIndex((h, i) => !exclude.includes(i) && h === c);
      if (idx >= 0) return idx;
    }
    for (const c of candidates) {
      const idx = norm.findIndex((h, i) => !exclude.includes(i) && h.includes(c));
      if (idx >= 0) return idx;
    }
    return undefined;
  };

  const used: number[] = [];
  const take = (candidates: string[]): number | undefined => {
    const idx = findExactOrPartial(candidates, used);
    if (idx !== undefined) used.push(idx);
    return idx;
  };

  if (preset === 'tradovate') {
    return {
      symbol: take(['symbol', 'contract', 'product']),
      qty: take(['qty', 'quantity', 'size']),
      entryPrice: take(['buyprice', 'entryprice', 'entry']),
      exitPrice: take(['sellprice', 'exitprice', 'exit']),
      entryTime: take(['boughttimestamp', 'entrytime', 'opentime']),
      exitTime: take(['soldtimestamp', 'exittime', 'closetime', 'timestamp']),
      netPnl: take(['pnl', 'profit', 'netpnl']),
      fees: take(['commission', 'fees', 'fee']),
      side: take(['side', 'action', 'type']),
      accountName: take(['account', 'accountname']),
      setup: take(['setup', 'strategy', 'tag']),
      date: take(['date', 'tradedate']),
      notes: take(['notes', 'comment']),
    };
  }

  return {
    symbol: take(['symbol', 'instrument', 'contract', 'ticker', 'pair', 'asset']),
    side: take(['side', 'marketpos', 'direction', 'action', 'type', 'buysell']),
    qty: take(['qty', 'quantity', 'contracts', 'volume', 'lots', 'size', 'shares']),
    netPnl: take(['netpnl', 'pnl', 'profitloss', 'netprofit', 'profit', 'pl', 'realizedpnl']),
    entryPrice: take(['entryprice', 'buyprice', 'openprice', 'fillprice', 'entry', 'open']),
    exitPrice: take(['exitprice', 'sellprice', 'closeprice', 'closingprice', 'exit', 'close']),
    fees: take(['fees', 'commission', 'commissions', 'fee', 'comm']),
    date: take(['tradedate', 'date', 'day']),
    exitTime: take(['exittime', 'closetime', 'soldtimestamp', 'time', 'timestamp', 'datetime']),
    entryTime: take(['entrytime', 'opentime', 'boughttimestamp']),
    setup: take(['setup', 'playbook', 'strategy', 'tag', 'model']),
    accountName: take(['accountname', 'account', 'accountid']),
    notes: take(['notes', 'note', 'comment', 'comments', 'journal']),
    grade: take(['grade', 'rating']),
    emotion: take(['emotion', 'mindset', 'mood']),
    mistakeTag: take(['mistake', 'mistaketag', 'error']),
    riskUsd: take(['risk', 'riskusd', 'plannedrisk']),
    maeUsd: take(['mae', 'maeusd', 'worstdip']),
    mfeUsd: take(['mfe', 'mfeusd', 'bestpeak']),
  };
}

export function parseCsvNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned.toLowerCase() === 'n/a') return undefined;
  const isParenNegative = cleaned.startsWith('(') && cleaned.endsWith(')');
  if (isParenNegative) cleaned = cleaned.slice(1, -1);
  cleaned = cleaned.replace(/[$€£¥,\s]/g, '');
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return undefined;
  return isParenNegative ? -Math.abs(n) : n;
}

export function normalizeTradingSymbol(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/^\//, '').replace(/[^A-Z0-9./-]/g, '');
  if (!clean) return 'NQ';
  // Strip futures contract month/year codes like NQH5, MNQZ24, ESZ2025, CLF26
  const futuresMatch = clean.match(/^([A-Z]{1,4})[FGHJKMNQUVXZ]\d{1,4}$/);
  if (futuresMatch) return futuresMatch[1];
  return clean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseTimePart(rawTime: string): { hh: number; mm: number; ss: number } | null {
  const m = rawTime.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = Number(m[3] || 0);
  const ampm = m[4]?.toUpperCase();
  if (ampm === 'PM' && hh < 12) hh += 12;
  if (ampm === 'AM' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
  return { hh, mm, ss };
}

function parseDateAndTime(
  rawDate: string | undefined,
  rawTime: string | undefined,
  fallbackDate: string,
  fallbackTime: { hh: number; mm: number; ss: number }
): { dateIso: string; timestampIso: string } {
  const combined = [rawDate?.trim(), rawTime?.trim()].filter(Boolean).join(' ').trim();
  if (combined) {
    // Exact ISO-like timestamp
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/.test(combined)) {
      const dt = new Date(combined.includes('T') ? combined : combined.replace(' ', 'T'));
      if (!Number.isNaN(dt.getTime())) {
        const dateIso = combined.slice(0, 10);
        return { dateIso, timestampIso: dt.toISOString() };
      }
    }

    // YYYY-MM-DD or YYYY/MM/DD
    const ymdMatch = combined.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(.+))?$/);
    if (ymdMatch) {
      const y = Number(ymdMatch[1]);
      const m = Number(ymdMatch[2]);
      const d = Number(ymdMatch[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        const dateIso = `${y}-${pad2(m)}-${pad2(d)}`;
        const tp = ymdMatch[4] ? parseTimePart(ymdMatch[4]) : rawTime ? parseTimePart(rawTime) : null;
        const t = tp ?? fallbackTime;
        return {
          dateIso,
          timestampIso: `${dateIso}T${pad2(t.hh)}:${pad2(t.mm)}:${pad2(t.ss)}Z`,
        };
      }
    }

    // MM/DD/YYYY or MM-DD-YYYY (or DD/MM/YYYY if first > 12)
    const slashMatch = combined.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(.+))?$/);
    if (slashMatch) {
      let a = Number(slashMatch[1]);
      let b = Number(slashMatch[2]);
      let y = Number(slashMatch[3]);
      if (y < 100) y += 2000;
      if (a > 12 && b <= 12) {
        // DD/MM/YYYY
        const tmp = a;
        a = b;
        b = tmp;
      }
      if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
        const dateIso = `${y}-${pad2(a)}-${pad2(b)}`;
        const tp = slashMatch[4] ? parseTimePart(slashMatch[4]) : rawTime ? parseTimePart(rawTime) : null;
        const t = tp ?? fallbackTime;
        return {
          dateIso,
          timestampIso: `${dateIso}T${pad2(t.hh)}:${pad2(t.mm)}:${pad2(t.ss)}Z`,
        };
      }
    }

    // Fallback native Date.parse if month name like "Nov 20, 2026"
    const parsed = new Date(combined);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2000) {
      const dateIso = `${parsed.getUTCFullYear()}-${pad2(parsed.getUTCMonth() + 1)}-${pad2(parsed.getUTCDate())}`;
      return { dateIso, timestampIso: parsed.toISOString() };
    }
  }

  // Time only provided? Attach to fallbackDate
  if (rawTime) {
    const tp = parseTimePart(rawTime);
    if (tp) {
      return {
        dateIso: fallbackDate,
        timestampIso: `${fallbackDate}T${pad2(tp.hh)}:${pad2(tp.mm)}:${pad2(tp.ss)}Z`,
      };
    }
  }

  return {
    dateIso: fallbackDate,
    timestampIso: `${fallbackDate}T${pad2(fallbackTime.hh)}:${pad2(fallbackTime.mm)}:${pad2(fallbackTime.ss)}Z`,
  };
}

function normalizeGrade(raw: string | undefined): TradeGrade | undefined {
  if (!raw) return undefined;
  const g = raw.trim().toUpperCase();
  if (g === 'A+' || g === 'A' || g === 'B' || g === 'C') return g;
  return undefined;
}

function normalizeEmotion(raw: string | undefined): TradeEmotion | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v.includes('disciplin') || v.includes('calm') || v.includes('focus')) return 'Disciplined';
  if (v.includes('fomo') || v.includes('chas')) return 'FOMO';
  if (v.includes('revenge') || v.includes('tilt') || v.includes('angry')) return 'Revenge';
  if (v.includes('hesitat')) return 'Hesitated';
  if (v.includes('overtrad')) return 'Overtraded';
  return undefined;
}

function normalizeMistake(raw: string | undefined): TradeMistakeTag | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (!v || v === 'none' || v === 'no') return 'None';
  if (v.includes('stop')) return 'Moved Stop';
  if (v.includes('early')) return 'Early Exit';
  if (v.includes('size') || v.includes('big') || v.includes('lot')) return 'Oversized';
  if (v.includes('chas')) return 'Chased Entry';
  if (v.includes('news')) return 'Ignored News';
  return undefined;
}

export function buildHistoricalTradesFromCsv(
  grid: ParsedCsvGrid,
  mapping: CsvColumnMapping,
  options: {
    defaultAccountName: string;
    existingLedger: LedgerEntryRecord[];
  }
): ParsedHistoricalTrade[] {
  const existingSignatures = new Set(
    options.existingLedger
      .filter((e) => e.kind === 'trade')
      .map((e) => {
        const d = e.exitTime.slice(0, 10);
        return `${d}|${e.symbol.toUpperCase()}|${e.side}|${e.qty}|${Math.round(e.netPnl * 100)}`;
      })
  );

  const cell = (row: string[], key: CsvFieldKey): string | undefined => {
    const idx = mapping[key];
    if (idx === undefined || idx < 0 || idx >= row.length) return undefined;
    return row[idx]?.trim() || undefined;
  };

  return grid.rows.map((row, i) => {
    const rawSymbol = cell(row, 'symbol') || '';
    const symbol = normalizeTradingSymbol(rawSymbol || 'NQ');
    const spec = getInstrumentSpec(symbol);

    const rawSide = (cell(row, 'side') || 'long').toLowerCase();
    let side: 'long' | 'short' =
      rawSide.includes('short') || rawSide.includes('sell') || rawSide === 's' ? 'short' : 'long';

    const qtyParsed = parseCsvNumber(cell(row, 'qty'));
    const qty = qtyParsed !== undefined && qtyParsed > 0 ? Math.abs(qtyParsed) : 1;

    const entryParsed = parseCsvNumber(cell(row, 'entryPrice'));
    const exitParsed = parseCsvNumber(cell(row, 'exitPrice'));
    const feesParsed = parseCsvNumber(cell(row, 'fees'));
    const pnlParsed = parseCsvNumber(cell(row, 'netPnl'));

    // Tradovate style: boughtTimestamp vs soldTimestamp determines side if no explicit side column
    const rawEntryTime = cell(row, 'entryTime');
    const rawExitTime = cell(row, 'exitTime');
    const rawDate = cell(row, 'date');

    if (
      mapping.side === undefined &&
      rawEntryTime &&
      rawExitTime &&
      !Number.isNaN(Date.parse(rawEntryTime)) &&
      !Number.isNaN(Date.parse(rawExitTime))
    ) {
      if (Date.parse(rawExitTime) < Date.parse(rawEntryTime)) {
        side = 'short';
      }
    }

    const entryPrice = entryParsed ?? spec.basePrice;
    const exitPrice = exitParsed ?? entryPrice;
    const fees = feesParsed !== undefined ? Math.abs(feesParsed) : 4.5;

    let netPnl = 0;
    let hasExplicitPnl = false;
    if (pnlParsed !== undefined) {
      netPnl = Math.round(pnlParsed * 100) / 100;
      hasExplicitPnl = true;
    } else if (entryParsed !== undefined && exitParsed !== undefined) {
      const gross = (exitPrice - entryPrice) * qty * spec.pointValue * (side === 'long' ? 1 : -1);
      netPnl = Math.round((gross - fees) * 100) / 100;
    }

    const exitParsedDt = parseDateAndTime(rawDate, rawExitTime, TODAY_ISO, { hh: 14, mm: 52, ss: 0 });
    const entryParsedDt = parseDateAndTime(
      rawDate || exitParsedDt.dateIso,
      rawEntryTime,
      exitParsedDt.dateIso,
      { hh: 14, mm: 30, ss: 0 }
    );

    const date = exitParsedDt.dateIso;
    const setup = cell(row, 'setup') || 'CSV Import';
    const accountName = cell(row, 'accountName') || options.defaultAccountName;

    const valid = Boolean(rawSymbol || hasExplicitPnl || (entryParsed !== undefined && exitParsed !== undefined));
    let warning: string | undefined;
    if (!rawSymbol) warning = 'Missing symbol (defaulted to NQ)';
    else if (!hasExplicitPnl && (entryParsed === undefined || exitParsed === undefined)) {
      warning = 'No P&L or Entry/Exit price found';
    }

    const sig = `${date}|${symbol}|${side}|${qty}|${Math.round(netPnl * 100)}`;
    const isDuplicate = valid && existingSignatures.has(sig);

    return {
      rowNumber: i + 1,
      accountName,
      symbol,
      rawSymbol: rawSymbol || symbol,
      side,
      qty,
      entryPrice,
      exitPrice,
      fees,
      netPnl,
      hasExplicitPnl,
      setup,
      date,
      entryTimeIso: entryParsedDt.timestampIso,
      exitTimeIso: exitParsedDt.timestampIso,
      notes: cell(row, 'notes'),
      grade: normalizeGrade(cell(row, 'grade')),
      emotion: normalizeEmotion(cell(row, 'emotion')),
      mistakeTag: normalizeMistake(cell(row, 'mistakeTag')),
      riskUsd: parseCsvNumber(cell(row, 'riskUsd')),
      maeUsd: parseCsvNumber(cell(row, 'maeUsd')),
      mfeUsd: parseCsvNumber(cell(row, 'mfeUsd')),
      isDuplicate,
      warning,
      valid,
    };
  });
}
