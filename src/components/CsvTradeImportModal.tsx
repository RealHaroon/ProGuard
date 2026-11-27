import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  FileUp,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  autoMapCsvColumns,
  buildHistoricalTradesFromCsv,
  CSV_FIELD_DEFS,
  CSV_PRESET_LABELS,
  CsvBrokerPreset,
  CsvColumnMapping,
  CsvFieldKey,
  parseCsvRawGrid,
  SAMPLE_HISTORICAL_CSV,
} from '../engine/csvTradeParser';
import { LedgerEntryRecord, TradingAccount } from '../engine/types';
import type { ManualTradeDraft } from './JournalAndPayoutsView';

interface CsvTradeImportModalProps {
  open: boolean;
  accounts: TradingAccount[];
  existingLedger: LedgerEntryRecord[];
  onClose: () => void;
  onImportTrades: (
    drafts: ManualTradeDraft[],
    summary: { count: number; netPnl: number; latestDate: string; fileName: string }
  ) => Promise<void>;
}

const fmtUsdSigned = (n: number) =>
  (n > 0 ? '+$' : n < 0 ? '-$' : '$') +
  Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const CsvTradeImportModal: React.FC<CsvTradeImportModalProps> = ({
  open,
  accounts,
  existingLedger,
  onClose,
  onImportTrades,
}) => {
  const defaultAccount = accounts[0]?.accountName ?? 'Apex PA · 50K #1';

  const [fileName, setFileName] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteDraft, setPasteDraft] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [preset, setPreset] = useState<CsvBrokerPreset>('auto');
  const [targetAccount, setTargetAccount] = useState<string>(defaultAccount);
  const [mapping, setMapping] = useState<CsvColumnMapping>({});
  const [showMapper, setShowMapper] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'ready' | 'duplicate'>('all');
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const grid = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseCsvRawGrid(rawText);
  }, [rawText]);

  const loadCsvContent = (text: string, sourceLabel: string) => {
    setErrorMsg('');
    const parsed = parseCsvRawGrid(text);
    if (parsed.headers.length < 2 || parsed.rows.length === 0) {
      setErrorMsg('That CSV needs a header row and at least 1 trade row.');
      return;
    }
    const effectivePreset = preset === 'auto' ? parsed.detectedPreset : preset;
    const autoMapped = autoMapCsvColumns(parsed.headers, effectivePreset);
    setRawText(text);
    setFileName(sourceLabel);
    setMapping(autoMapped);
    setPasteMode(false);

    const hasCorePnlOrPrices =
      autoMapped.netPnl !== undefined ||
      (autoMapped.entryPrice !== undefined && autoMapped.exitPrice !== undefined);
    setShowMapper(autoMapped.symbol === undefined || !hasCorePnlOrPrices);
  };

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      loadCsvContent(String(reader.result || ''), file.name);
    };
    reader.onerror = () => {
      setErrorMsg('Could not read that file. Please try another CSV file.');
    };
    reader.readAsText(file);
  };

  const handlePresetChange = (nextPreset: CsvBrokerPreset) => {
    setPreset(nextPreset);
    if (grid) {
      const effective = nextPreset === 'auto' ? grid.detectedPreset : nextPreset;
      setMapping(autoMapCsvColumns(grid.headers, effective));
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([SAMPLE_HISTORICAL_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'proguard-journal-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const parsedTrades = useMemo(() => {
    if (!grid) return [];
    return buildHistoricalTradesFromCsv(grid, mapping, {
      defaultAccountName: targetAccount,
      existingLedger,
    });
  }, [grid, mapping, targetAccount, existingLedger]);

  const importableTrades = useMemo(
    () =>
      parsedTrades.filter(
        (t) => t.valid && (!skipDuplicates || !t.isDuplicate)
      ),
    [parsedTrades, skipDuplicates]
  );

  const stats = useMemo(() => {
    const readyCount = importableTrades.length;
    const dupCount = parsedTrades.filter((t) => t.isDuplicate).length;
    const invalidCount = parsedTrades.filter((t) => !t.valid).length;
    const netPnl = Math.round(importableTrades.reduce((s, t) => s + t.netPnl, 0) * 100) / 100;
    const wins = importableTrades.filter((t) => t.netPnl > 0).length;
    const winRate = readyCount > 0 ? Math.round((wins / readyCount) * 100) : 0;
    const dates = importableTrades.map((t) => t.date).sort();
    const dateRange =
      dates.length === 0
        ? '—'
        : dates[0] === dates[dates.length - 1]
        ? dates[0]
        : `${dates[0]} → ${dates[dates.length - 1]}`;
    const latestDate = dates[dates.length - 1] ?? '';

    return { readyCount, dupCount, invalidCount, netPnl, winRate, dateRange, latestDate };
  }, [importableTrades, parsedTrades]);

  const visibleRows = useMemo(() => {
    return parsedTrades.filter((t) => {
      if (previewFilter === 'ready') return t.valid && (!skipDuplicates || !t.isDuplicate);
      if (previewFilter === 'duplicate') return t.isDuplicate;
      return true;
    });
  }, [parsedTrades, previewFilter, skipDuplicates]);

  const mappedFieldCount = Object.values(mapping).filter((v) => v !== undefined).length;

  const handleConfirmImport = async () => {
    if (importableTrades.length === 0 || importing) return;
    setImporting(true);
    setErrorMsg('');
    try {
      const drafts: ManualTradeDraft[] = importableTrades.map((t) => {
        const matchedAccount = accounts.find((a) => a.accountName === t.accountName);
        return {
          accountName: t.accountName,
          propFirm: matchedAccount?.firm ?? accounts[0]?.firm ?? 'Apex Trader Funding',
          symbol: t.symbol,
          side: t.side,
          qty: t.qty,
          entryPrice: t.entryPrice,
          exitPrice: t.exitPrice,
          fees: t.fees,
          setup: t.setup,
          date: t.date,
          netPnlOverride: t.hasExplicitPnl ? t.netPnl : undefined,
          entryTimeIso: t.entryTimeIso,
          exitTimeIso: t.exitTimeIso,
          notes: t.notes,
          grade: t.grade,
          emotion: t.emotion,
          mistakeTag: t.mistakeTag,
          riskUsd: t.riskUsd,
          maeUsd: t.maeUsd,
          mfeUsd: t.mfeUsd,
        };
      });

      await onImportTrades(drafts, {
        count: drafts.length,
        netPnl: stats.netPnl,
        latestDate: stats.latestDate,
        fileName: fileName || 'Historical CSV',
      });
      setRawText('');
      setFileName('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed. Please check your CSV format.');
    } finally {
      setImporting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-import-title"
    >
      <div className="fixed inset-0 bg-black/65 backdrop-blur-xs" onClick={onClose} />

      <div className="relative z-10 w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">
              Historical Journal Import Studio
            </div>
            <h2 id="csv-import-title" className="text-xl font-extrabold text-zinc-950 dark:text-white mt-0.5 font-display">
              Import Historical Trades from CSV
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Compatible with TradeZella, Tradovate, TopstepX, NinjaTrader, TradingView, MetaTrader, and custom spreadsheets.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Template CSV</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05]"
              aria-label="Close CSV importer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Stage 1: Upload / Drag-Drop / Paste / Try Sample */}
          {!grid ? (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFile(f);
                }}
                className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-emerald-500 bg-emerald-500/10'
                    : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-[#141418]'
                }`}
              >
                <div className="mx-auto w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-600 dark:text-emerald-400 mb-3">
                  <FileUp className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-zinc-950 dark:text-white font-display">
                  Drop your broker or journal CSV file here
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-md mx-auto">
                  Supports comma, semicolon, or tab-separated exports, accounting negatives like ($125.50), dates, setups, and notes.
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <label className="pg-btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-xs cursor-pointer">
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>Choose CSV File</span>
                    <input
                      type="file"
                      accept=".csv,.tsv,.txt,text/csv,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFile(f);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => setPasteMode((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900/[0.12] dark:border-white/[0.12] bg-white dark:bg-[#18181C] px-3.5 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06]"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>{pasteMode ? 'Hide Paste Box' : 'Paste CSV Text'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => loadCsvContent(SAMPLE_HISTORICAL_CSV, 'sample-historical-trades.csv')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900/[0.12] dark:border-white/[0.12] bg-white dark:bg-[#18181C] px-3.5 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06]"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Preview Sample CSV</span>
                  </button>

                  <button
                    type="button"
                    disabled={importing}
                    onClick={async () => {
                      const parsed = parseCsvRawGrid(SAMPLE_HISTORICAL_CSV);
                      const mapped = autoMapCsvColumns(parsed.headers, parsed.detectedPreset);
                      const rows = buildHistoricalTradesFromCsv(parsed, mapped, {
                        defaultAccountName: targetAccount,
                        existingLedger,
                      }).filter((t) => t.valid && !t.isDuplicate);

                      if (rows.length === 0) {
                        setErrorMsg('All sample historical trades are already in your journal.');
                        return;
                      }

                      setImporting(true);
                      setErrorMsg('');
                      try {
                        const drafts: ManualTradeDraft[] = rows.map((t) => {
                          const matchedAccount = accounts.find((a) => a.accountName === t.accountName);
                          return {
                            accountName: t.accountName,
                            propFirm: matchedAccount?.firm ?? accounts[0]?.firm ?? 'Apex Trader Funding',
                            symbol: t.symbol,
                            side: t.side,
                            qty: t.qty,
                            entryPrice: t.entryPrice,
                            exitPrice: t.exitPrice,
                            fees: t.fees,
                            setup: t.setup,
                            date: t.date,
                            netPnlOverride: t.hasExplicitPnl ? t.netPnl : undefined,
                            entryTimeIso: t.entryTimeIso,
                            exitTimeIso: t.exitTimeIso,
                            notes: t.notes,
                            grade: t.grade,
                            emotion: t.emotion,
                            mistakeTag: t.mistakeTag,
                            riskUsd: t.riskUsd,
                            maeUsd: t.maeUsd,
                            mfeUsd: t.mfeUsd,
                          };
                        });
                        const net = Math.round(drafts.reduce((s, d) => s + (d.netPnlOverride ?? 0), 0) * 100) / 100;
                        const latest = rows.map((r) => r.date).sort().slice(-1)[0] ?? '';
                        await onImportTrades(drafts, {
                          count: drafts.length,
                          netPnl: net,
                          latestDate: latest,
                          fileName: 'sample-historical-trades.csv',
                        });
                        onClose();
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Auto-import failed.');
                      } finally {
                        setImporting(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{importing ? 'Importing...' : '1-Click Auto-Import Sample History'}</span>
                  </button>
                </div>
              </div>

              {pasteMode && (
                <div className="rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-4 space-y-3 text-xs">
                  <label className="block font-semibold text-zinc-800 dark:text-zinc-200">
                    Paste CSV Rows (including header row)
                  </label>
                  <textarea
                    rows={6}
                    value={pasteDraft}
                    onChange={(e) => setPasteDraft(e.target.value)}
                    placeholder="Date,Symbol,Side,Qty,Entry Price,Exit Price,Net PnL,Setup,Notes&#10;2026-11-18,NQ,Long,2,20910,20935,995.50,NY Open Sweep,Clean entry"
                    className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] p-3 font-mono text-zinc-950 dark:text-white"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!pasteDraft.trim()}
                      onClick={() => loadCsvContent(pasteDraft, 'pasted-trades.csv')}
                      className="pg-btn-primary disabled:opacity-40 px-4 py-2 text-xs"
                    >
                      Parse Pasted Trades
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Stage 2: Mapping + Validation + Live Historical Preview */
            <div className="space-y-5">
              {/* File Strip & Controls */}
              <div className="rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  <div className="inline-flex items-center gap-2 font-semibold text-zinc-950 dark:text-white">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span className="truncate max-w-[200px]">{fileName}</span>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                    {grid.rows.length} row(s) · Detected {CSV_PRESET_LABELS[grid.detectedPreset]}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMapper((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-semibold transition-colors ${
                      showMapper
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#18181C]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Columns ({mappedFieldCount} matched)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRawText('');
                      setFileName('');
                    }}
                    className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#18181C]"
                  >
                    Change File
                  </button>
                </div>
              </div>

              {/* Format Preset + Account Target + Duplicate Guard */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    Broker / Journal Format
                  </label>
                  <select
                    value={preset}
                    onChange={(e) => handlePresetChange(e.target.value as CsvBrokerPreset)}
                    className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-2 text-zinc-950 dark:text-white"
                  >
                    {(Object.keys(CSV_PRESET_LABELS) as CsvBrokerPreset[]).map((k) => (
                      <option key={k} value={k}>
                        {CSV_PRESET_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                    Fallback Account
                  </label>
                  <select
                    value={targetAccount}
                    onChange={(e) => setTargetAccount(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3 py-2 text-zinc-950 dark:text-white"
                  >
                    {(accounts.length ? accounts : [{ id: 'default', accountName: 'Apex PA · 50K #1' }]).map((a) => (
                      <option key={a.id} value={a.accountName}>
                        {a.accountName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end">
                  <label className="w-full flex items-center gap-2 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] px-3 py-2 cursor-pointer font-medium text-zinc-800 dark:text-zinc-200 min-h-[38px]">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    <span>Skip duplicates already in journal</span>
                  </label>
                </div>
              </div>

              {/* Interactive Column Mapper */}
              {showMapper && (
                <div className="rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/60 dark:bg-[#141418] p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-zinc-950 dark:text-white">
                      Match Your CSV Columns to ProGuard Fields
                    </span>
                    <span className="text-zinc-500 dark:text-zinc-400">
                      Auto-matched by header name — adjust any field below.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {CSV_FIELD_DEFS.map((f) => {
                      const val = mapping[f.key as CsvFieldKey];
                      return (
                        <div key={f.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">{f.label}</span>
                            {f.requiredHint && (
                              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                {f.requiredHint}
                              </span>
                            )}
                          </div>
                          <select
                            value={val === undefined ? '' : String(val)}
                            onChange={(e) => {
                              const nextIdx = e.target.value === '' ? undefined : Number(e.target.value);
                              setMapping((prev) => ({ ...prev, [f.key]: nextIdx }));
                            }}
                            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2.5 py-1.5 text-xs text-zinc-950 dark:text-white"
                          >
                            <option value="">— Not Mapped —</option>
                            {grid.headers.map((h, idx) => (
                              <option key={`${h}-${idx}`} value={idx}>
                                {h} (Col {idx + 1})
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Pre-Import Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-900/[0.08] dark:divide-white/[0.08] rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] overflow-hidden">
                <div className="p-3.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Ready to Import</div>
                  <div className="text-xl font-extrabold pg-kpi-value text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {stats.readyCount}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {stats.invalidCount > 0 ? `${stats.invalidCount} skipped invalid` : 'All rows valid'}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Duplicates Found</div>
                  <div className="text-xl font-extrabold pg-kpi-value text-zinc-950 dark:text-white mt-0.5">
                    {stats.dupCount}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {skipDuplicates ? 'Auto-skipped safely' : 'Will import anyway'}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Batch Net P&amp;L</div>
                  <div
                    className={`text-xl font-extrabold pg-kpi-value mt-0.5 ${
                      stats.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                    }`}
                  >
                    {fmtUsdSigned(stats.netPnl)}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {stats.winRate}% win rate
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Historical Span</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-zinc-950 dark:text-white mt-1.5 truncate">
                    {stats.dateRange}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Syncs to calendar &amp; stats
                  </div>
                </div>
              </div>

              {/* Filter + Live Preview Table */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                    Trade Preview ({visibleRows.length} shown)
                  </span>
                  <div className="inline-flex rounded-xl bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08]">
                    {(['all', 'ready', 'duplicate'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setPreviewFilter(f)}
                        className={`px-2.5 py-1 rounded-lg font-medium capitalize ${
                          previewFilter === f
                            ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] overflow-hidden">
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-zinc-100 dark:bg-[#18181C] border-b border-zinc-900/[0.08] dark:border-white/[0.08] text-zinc-500 dark:text-zinc-400">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold">#</th>
                          <th className="px-3 py-2 text-left font-semibold">Status</th>
                          <th className="px-3 py-2 text-left font-semibold">Date</th>
                          <th className="px-3 py-2 text-left font-semibold">Trade</th>
                          <th className="px-3 py-2 text-right font-semibold">Entry → Exit</th>
                          <th className="px-3 py-2 text-left font-semibold">Setup</th>
                          <th className="px-3 py-2 text-right font-semibold">Net P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
                        {visibleRows.slice(0, 150).map((t) => {
                          const willSkip = !t.valid || (skipDuplicates && t.isDuplicate);
                          return (
                            <tr
                              key={t.rowNumber}
                              className={willSkip ? 'opacity-55 bg-zinc-50/40 dark:bg-white/[0.02]' : ''}
                            >
                              <td className="px-3 py-2 font-mono text-zinc-400">{t.rowNumber}</td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {!t.valid ? (
                                  <span className="text-rose-500 font-semibold">Invalid</span>
                                ) : t.isDuplicate ? (
                                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                    Duplicate
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono tabular-nums text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
                                {t.date}
                              </td>
                              <td className="px-3 py-2 font-semibold text-zinc-950 dark:text-white whitespace-nowrap">
                                {t.symbol} · {t.side.toUpperCase()} {t.qty}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                                {t.entryPrice.toLocaleString('en-US', { maximumFractionDigits: 4 })} →{' '}
                                {t.exitPrice.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                              </td>
                              <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300 truncate max-w-[140px]">
                                {t.setup}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                                  t.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                                }`}
                              >
                                {fmtUsdSigned(t.netPnl)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-zinc-50/70 dark:bg-[#0C0C0F]">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            {grid
              ? `${stats.readyCount} trade(s) ready · ${stats.dupCount} duplicate(s) detected`
              : 'Upload a file, paste CSV text, or preview the sample dataset.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!grid || stats.readyCount === 0 || importing}
              onClick={() => void handleConfirmImport()}
              className="pg-btn-primary disabled:opacity-40 disabled:cursor-not-allowed px-5 py-2 text-xs min-h-[40px]"
            >
              {importing
                ? 'Importing...'
                : `Import ${stats.readyCount} Historical ${stats.readyCount === 1 ? 'Trade' : 'Trades'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
