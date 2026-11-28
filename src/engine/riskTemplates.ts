import { getInstrumentSpec, INSTRUMENTS } from './instruments.ts';
import { formatHm } from './clockFormat.ts';
import type { LedgerEntryRecord, OrderRequest, TradingAccount } from './types.ts';

export type SymbolRestrictionMode = 'unrestricted' | 'micros_only' | 'minis_only' | 'custom';

export interface RiskTemplate {
  id: string;
  name: string;
  description: string;
  dailyLossLimitUsd: number;
  sessionLossLimitUsd: number;
  dailyProfitTargetUsd: number | null;
  perPositionLossLimitUsd: number | null;
  perPositionProfitTargetUsd: number | null;
  maxTradesPerDay: number;
  maxContractsPerPosition: number;
  maxConsecutiveLosses: number;
  cooldownMinutes: number;
  enforceTradingWindow: boolean;
  tradingWindowStartEt: string; // HH:MM (24h ET)
  tradingWindowEndEt: string; // HH:MM (24h ET)
  symbolPolicy: SymbolRestrictionMode;
  allowedSymbols: string[];
  preventMicroMiniMismatch: boolean;
  lockWhenTradingStarts: boolean;
  isPreset?: boolean;
  updatedAt: string;
}

export interface AccountTemplateBinding {
  accountId: string;
  templateId: string;
  appliedAt: string;
}

export interface AccountSessionStats {
  tradesCount: number;
  consecutiveLosses: number;
  lastLossMs: number;
  realizedPnl: number;
  unrealizedPnl: number;
  sessionPnl: number;
  hasTradedThisSession: boolean;
}

export const MICRO_TO_MINI: Record<string, string> = {
  MNQ: 'NQ',
  MES: 'ES',
  MYM: 'YM',
  M2K: 'RTY',
  MGC: 'GC',
  MCL: 'CL',
  SIL: 'SI',
};

export const MINI_TO_MICRO: Record<string, string> = {
  NQ: 'MNQ',
  ES: 'MES',
  YM: 'MYM',
  RTY: 'M2K',
  GC: 'MGC',
  CL: 'MCL',
  SI: 'SIL',
};

export function isMicroSymbol(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  return s in MICRO_TO_MINI;
}

export function isMiniSymbol(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  return s in MINI_TO_MICRO;
}

export const PREBUILT_RISK_TEMPLATES: RiskTemplate[] = [
  {
    id: 'tpl-funded-micros',
    name: 'Funded Preservation · Micros Only',
    description: 'Capital-first funded template with tight per-trade SL/TP, strict micro-only protection, and 2-loss cooldown.',
    dailyLossLimitUsd: 600,
    sessionLossLimitUsd: 400,
    dailyProfitTargetUsd: 1200,
    perPositionLossLimitUsd: 150,
    perPositionProfitTargetUsd: 350,
    maxTradesPerDay: 6,
    maxContractsPerPosition: 3,
    maxConsecutiveLosses: 2,
    cooldownMinutes: 15,
    enforceTradingWindow: true,
    tradingWindowStartEt: '09:30',
    tradingWindowEndEt: '15:45',
    symbolPolicy: 'micros_only',
    allowedSymbols: ['MNQ', 'MES', 'MGC', 'MCL'],
    preventMicroMiniMismatch: true,
    lockWhenTradingStarts: true,
    isPreset: true,
    updatedAt: '2026-11-24T00:00:00Z',
  },
  {
    id: 'tpl-ny-scalp-minis',
    name: 'NY Open Scalper · Max 2 Minis',
    description: 'High-conviction NY cash session ruleset capped at 2 minis with micro-mini protection and afternoon cutoff.',
    dailyLossLimitUsd: 1000,
    sessionLossLimitUsd: 750,
    dailyProfitTargetUsd: 1800,
    perPositionLossLimitUsd: 300,
    perPositionProfitTargetUsd: 600,
    maxTradesPerDay: 8,
    maxContractsPerPosition: 2,
    maxConsecutiveLosses: 3,
    cooldownMinutes: 20,
    enforceTradingWindow: true,
    tradingWindowStartEt: '09:30',
    tradingWindowEndEt: '12:00',
    symbolPolicy: 'minis_only',
    allowedSymbols: ['NQ', 'ES', 'GC', 'CL'],
    preventMicroMiniMismatch: true,
    lockWhenTradingStarts: true,
    isPreset: true,
    updatedAt: '2026-11-24T00:00:00Z',
  },
  {
    id: 'tpl-eval-pass',
    name: 'Eval Pass Accelerator · Balanced',
    description: 'Structured evaluation template balancing profit target growth against automatic per-position stops.',
    dailyLossLimitUsd: 1200,
    sessionLossLimitUsd: 900,
    dailyProfitTargetUsd: 2400,
    perPositionLossLimitUsd: 350,
    perPositionProfitTargetUsd: 800,
    maxTradesPerDay: 10,
    maxContractsPerPosition: 4,
    maxConsecutiveLosses: 3,
    cooldownMinutes: 10,
    enforceTradingWindow: true,
    tradingWindowStartEt: '08:30',
    tradingWindowEndEt: '16:00',
    symbolPolicy: 'unrestricted',
    allowedSymbols: INSTRUMENTS.map((i) => i.symbol),
    preventMicroMiniMismatch: true,
    lockWhenTradingStarts: true,
    isPreset: true,
    updatedAt: '2026-11-24T00:00:00Z',
  },
  {
    id: 'tpl-london-fx-metals',
    name: 'London / NY Forex & Metals',
    description: 'Disciplined multi-asset FX & gold setup restricted to core pairs with hard session drawdown cap.',
    dailyLossLimitUsd: 800,
    sessionLossLimitUsd: 500,
    dailyProfitTargetUsd: 1500,
    perPositionLossLimitUsd: 250,
    perPositionProfitTargetUsd: 550,
    maxTradesPerDay: 5,
    maxContractsPerPosition: 2,
    maxConsecutiveLosses: 2,
    cooldownMinutes: 30,
    enforceTradingWindow: true,
    tradingWindowStartEt: '03:00',
    tradingWindowEndEt: '11:30',
    symbolPolicy: 'custom',
    allowedSymbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'GC', 'MGC'],
    preventMicroMiniMismatch: true,
    lockWhenTradingStarts: true,
    isPreset: true,
    updatedAt: '2026-11-24T00:00:00Z',
  },
];

function toMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function getEtClockTime(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).format(valid);
}

export function isWithinTradingWindowEt(
  isoOrDate: string | Date,
  startHHMM: string,
  endHHMM: string
): { ok: boolean; currentEt: string } {
  const currentEt = getEtClockTime(isoOrDate);
  const currMin = toMinutes(currentEt);
  const startMin = toMinutes(startHHMM);
  const endMin = toMinutes(endHHMM);
  if (currMin === null || startMin === null || endMin === null) {
    return { ok: true, currentEt };
  }
  if (startMin === endMin) return { ok: true, currentEt };
  const ok =
    startMin < endMin
      ? currMin >= startMin && currMin <= endMin
      : currMin >= startMin || currMin <= endMin; // Supports overnight sessions e.g. 18:00 -> 16:00
  return { ok, currentEt };
}

export function checkTemplateSymbolAllowed(
  orderSymbol: string,
  accountSymbol: string,
  template: RiskTemplate
): { ok: boolean; reason?: string } {
  const sym = orderSymbol.trim().toUpperCase();
  const acctSym = accountSymbol.trim().toUpperCase();

  // Explicit Micro-Mini Mistake Protection
  if (template.preventMicroMiniMismatch) {
    if (isMicroSymbol(acctSym) && MICRO_TO_MINI[acctSym] === sym) {
      return {
        ok: false,
        reason: `Micro-Mini Guard: Account trades ${acctSym} (micro) — blocked full-size ${sym} order`,
      };
    }
    if (isMiniSymbol(acctSym) && MINI_TO_MICRO[acctSym] === sym) {
      return {
        ok: false,
        reason: `Micro-Mini Guard: Account trades ${acctSym} (mini) — blocked micro ${sym} mismatch`,
      };
    }
  }

  if (template.symbolPolicy === 'micros_only') {
    if (!isMicroSymbol(sym)) {
      const microHint = MINI_TO_MICRO[sym] ? ` (use ${MINI_TO_MICRO[sym]} instead)` : '';
      return {
        ok: false,
        reason: `Template [${template.name}] allows micros only — blocked ${sym}${microHint}`,
      };
    }
  } else if (template.symbolPolicy === 'minis_only') {
    if (!isMiniSymbol(sym)) {
      const miniHint = MICRO_TO_MINI[sym] ? ` (use ${MICRO_TO_MINI[sym]} instead)` : '';
      return {
        ok: false,
        reason: `Template [${template.name}] allows standard minis only — blocked ${sym}${miniHint}`,
      };
    }
  } else if (template.symbolPolicy === 'custom') {
    const allowedSet = new Set(template.allowedSymbols.map((s) => s.trim().toUpperCase()));
    if (!allowedSet.has(sym)) {
      return {
        ok: false,
        reason: `Template [${template.name}] restricts symbols to [${template.allowedSymbols.join(', ')}] — blocked ${sym}`,
      };
    }
  }

  return { ok: true };
}

export function computeAccountSessionStats(
  account: TradingAccount,
  ledger: LedgerEntryRecord[],
  sessionStartMs: number
): AccountSessionStats {
  const acctTrades = ledger.filter(
    (entry) =>
      entry.kind === 'trade' &&
      entry.accountId === account.accountName &&
      new Date(entry.exitTime).getTime() >= sessionStartMs
  );

  let consecutiveLosses = 0;
  let lastLossMs = 0;
  let realizedPnl = 0;

  for (const t of acctTrades) {
    realizedPnl += t.netPnl;
    if (t.netPnl < 0) {
      consecutiveLosses += 1;
      const exitMs = new Date(t.exitTime).getTime();
      if (!Number.isNaN(exitMs)) lastLossMs = exitMs;
    } else {
      consecutiveLosses = 0;
    }
  }

  const sessionPnl = Math.round((account.state.equity - account.state.dayStartBalance) * 100) / 100;
  const unrealizedPnl = Math.round((account.state.equity - account.state.balance) * 100) / 100;

  return {
    tradesCount: acctTrades.length,
    consecutiveLosses,
    lastLossMs,
    realizedPnl: Math.round(realizedPnl * 100) / 100,
    unrealizedPnl,
    sessionPnl,
    hasTradedThisSession: account.position !== 0 || acctTrades.length > 0,
  };
}

export function isAccountMidSessionLocked(
  account: TradingAccount,
  template: RiskTemplate | undefined,
  sessionStats: AccountSessionStats,
  manualSessionStarted: boolean
): { locked: boolean; reason?: string } {
  if (!template) return { locked: false };
  if (!template.lockWhenTradingStarts) return { locked: false };
  if (manualSessionStarted || sessionStats.hasTradedThisSession) {
    const why =
      account.position !== 0
        ? 'open position active'
        : sessionStats.tradesCount > 0
        ? `${sessionStats.tradesCount} trade(s) executed this session`
        : 'trading session started';
    return {
      locked: true,
      reason: `Locked mid-session (${why}) — reset session after flattening to edit or switch templates`,
    };
  }
  return { locked: false };
}

export function isTemplateMidSessionLocked(
  template: RiskTemplate,
  accounts: TradingAccount[],
  bindings: Record<string, AccountTemplateBinding>,
  ledger: LedgerEntryRecord[],
  sessionStartMs: number,
  manualSessionStarted: boolean
): { locked: boolean; boundCount: number; lockedAccountNames: string[]; reason?: string } {
  const boundAccounts = accounts.filter((a) => bindings[a.id]?.templateId === template.id);
  if (boundAccounts.length === 0) {
    return { locked: false, boundCount: 0, lockedAccountNames: [] };
  }
  if (!template.lockWhenTradingStarts) {
    return { locked: false, boundCount: boundAccounts.length, lockedAccountNames: [] };
  }
  const lockedAccountNames: string[] = [];
  for (const acct of boundAccounts) {
    const stats = computeAccountSessionStats(acct, ledger, sessionStartMs);
    if (manualSessionStarted || stats.hasTradedThisSession) {
      lockedAccountNames.push(acct.accountName);
    }
  }
  if (lockedAccountNames.length > 0) {
    return {
      locked: true,
      boundCount: boundAccounts.length,
      lockedAccountNames,
      reason: `Session Locked on ${lockedAccountNames.join(', ')} — no mid-session edits allowed`,
    };
  }
  return { locked: false, boundCount: boundAccounts.length, lockedAccountNames: [] };
}

export function evaluateAccountTemplateGate(
  order: OrderRequest,
  account: TradingAccount,
  template: RiskTemplate,
  sessionStats: AccountSessionStats,
  nowMs = Date.now()
): { decision: 'allow' | 'reduce' | 'block'; maxQtyAllowed: number; reason?: string } {
  if (order.isExit) {
    return { decision: 'allow', maxQtyAllowed: order.qty };
  }

  // 1. Trading window restriction (America/New_York ET)
  if (template.enforceTradingWindow) {
    const win = isWithinTradingWindowEt(order.timeIso, template.tradingWindowStartEt, template.tradingWindowEndEt);
    if (!win.ok) {
      return {
        decision: 'block',
        maxQtyAllowed: 0,
        reason: `Outside trading window (${formatHm(template.tradingWindowStartEt)}–${formatHm(template.tradingWindowEndEt)} ET; now ${formatHm(win.currentEt)} ET)`,
      };
    }
  }

  // 2. Symbol restrictions + Micro/Mini Guard
  const symCheck = checkTemplateSymbolAllowed(order.symbol, account.symbol, template);
  if (!symCheck.ok) {
    return {
      decision: 'block',
      maxQtyAllowed: 0,
      reason: symCheck.reason,
    };
  }

  // 3. Session & Daily Loss Limits
  const lossSoFar = Math.max(0, account.state.dayStartBalance - account.state.equity);
  if (template.sessionLossLimitUsd > 0 && lossSoFar >= template.sessionLossLimitUsd) {
    return {
      decision: 'block',
      maxQtyAllowed: 0,
      reason: `Template session loss cap hit (-$${lossSoFar.toFixed(0)} >= -$${template.sessionLossLimitUsd})`,
    };
  }
  if (template.dailyLossLimitUsd > 0 && lossSoFar >= template.dailyLossLimitUsd) {
    return {
      decision: 'block',
      maxQtyAllowed: 0,
      reason: `Template daily loss cap hit (-$${lossSoFar.toFixed(0)} >= -$${template.dailyLossLimitUsd})`,
    };
  }

  // 4. Daily Profit Target Lock
  if (template.dailyProfitTargetUsd && template.dailyProfitTargetUsd > 0 && sessionStats.sessionPnl >= template.dailyProfitTargetUsd) {
    return {
      decision: 'block',
      maxQtyAllowed: 0,
      reason: `Daily profit target reached (+$${sessionStats.sessionPnl.toFixed(0)} >= +$${template.dailyProfitTargetUsd})`,
    };
  }

  // 5. Total Trades Limit
  if (template.maxTradesPerDay > 0 && sessionStats.tradesCount >= template.maxTradesPerDay) {
    return {
      decision: 'block',
      maxQtyAllowed: 0,
      reason: `Max trades reached (${sessionStats.tradesCount}/${template.maxTradesPerDay})`,
    };
  }

  // 6. Consecutive Losing Trades Cooldown
  if (
    template.maxConsecutiveLosses > 0 &&
    template.cooldownMinutes > 0 &&
    sessionStats.consecutiveLosses >= template.maxConsecutiveLosses &&
    sessionStats.lastLossMs > 0
  ) {
    const elapsedMs = nowMs - sessionStats.lastLossMs;
    const cooldownMs = template.cooldownMinutes * 60_000;
    if (elapsedMs < cooldownMs) {
      const minsLeft = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 60_000));
      return {
        decision: 'block',
        maxQtyAllowed: 0,
        reason: `Consecutive loss cooldown (${sessionStats.consecutiveLosses} losses · ${minsLeft}m left)`,
      };
    }
  }

  // 7. Max Contracts Per Position
  const heldQty = Math.abs(account.position);
  const remainingRoomQty = Math.max(0, template.maxContractsPerPosition - heldQty);
  if (remainingRoomQty <= 0) {
    return {
      decision: 'block',
      maxQtyAllowed: 0,
      reason: `Max contracts per position reached (${heldQty}/${template.maxContractsPerPosition})`,
    };
  }

  // 8. Per-position stop loss sizing sanity check
  if (template.perPositionLossLimitUsd && template.perPositionLossLimitUsd > 0 && order.stopTicks && order.tickValue > 0) {
    const riskPerContract = order.stopTicks * order.tickValue;
    const maxByPerPosStop = Math.floor(template.perPositionLossLimitUsd / riskPerContract);
    if (maxByPerPosStop <= 0) {
      return {
        decision: 'block',
        maxQtyAllowed: 0,
        reason: `Stop risk ($${riskPerContract.toFixed(0)}/ct) exceeds per-position loss limit ($${template.perPositionLossLimitUsd})`,
      };
    }
    const cappedQty = Math.min(remainingRoomQty, maxByPerPosStop);
    if (cappedQty < order.qty) {
      return {
        decision: 'reduce',
        maxQtyAllowed: cappedQty,
        reason: `Capped to ${cappedQty} by template sizing & $${template.perPositionLossLimitUsd} position SL`,
      };
    }
  }

  const spec = getInstrumentSpec(order.symbol);
  void spec;

  if (remainingRoomQty < order.qty) {
    return {
      decision: 'reduce',
      maxQtyAllowed: remainingRoomQty,
      reason: `Capped to ${remainingRoomQty} by template max contracts (${template.maxContractsPerPosition})`,
    };
  }

  return { decision: 'allow', maxQtyAllowed: remainingRoomQty };
}

export function evaluateTemplateTickGuard(
  account: TradingAccount,
  template: RiskTemplate,
  currentPrice: number
): { trigger: 'per_position_sl' | 'per_position_tp' | 'session_loss_cap' | null; positionPnl: number; sessionLoss: number } {
  if (account.status === 'closed' || account.position === 0) {
    return { trigger: null, positionPnl: 0, sessionLoss: 0 };
  }
  const positionPnl = (currentPrice - account.avgPrice) * account.position * account.pointValue;
  const nextEquity = account.state.balance + positionPnl;
  const sessionLoss = Math.max(0, account.state.dayStartBalance - nextEquity);

  if (template.perPositionLossLimitUsd && template.perPositionLossLimitUsd > 0 && positionPnl <= -template.perPositionLossLimitUsd) {
    return { trigger: 'per_position_sl', positionPnl, sessionLoss };
  }
  if (template.perPositionProfitTargetUsd && template.perPositionProfitTargetUsd > 0 && positionPnl >= template.perPositionProfitTargetUsd) {
    return { trigger: 'per_position_tp', positionPnl, sessionLoss };
  }
  if (template.sessionLossLimitUsd > 0 && sessionLoss >= template.sessionLossLimitUsd) {
    return { trigger: 'session_loss_cap', positionPnl, sessionLoss };
  }
  if (template.dailyLossLimitUsd > 0 && sessionLoss >= template.dailyLossLimitUsd) {
    return { trigger: 'session_loss_cap', positionPnl, sessionLoss };
  }

  return { trigger: null, positionPnl, sessionLoss };
}
