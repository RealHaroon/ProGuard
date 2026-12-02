import type { PaperFillRecord } from './paperPosition.ts';

export interface AccountFinancialSource {
  ownerId: string;
  symbol: string;
  balance: number;
  equity: number;
  peakEquity: number;
  pointValue: number;
  startBalance: number;
  dayStartBalance: number;
  peakEodBalance: number;
  maxDrawdown: number;
  dailyLossLimit: number;
  ddType: 'static' | 'trailing_intraday' | 'trailing_eod';
  status: 'protected' | 'warning' | 'emergency' | 'closed' | 'quarantined';
  archivedAt?: unknown;
}

export interface AccountFinancialProjection {
  balance: number;
  equity: number;
  peakEquity: number;
  position: number;
  avgPrice: number;
  lastPaperFillId: string;
  financialVersion: number;
  status: AccountFinancialSource['status'];
  updatedAt: Date;
}

export function projectAccountFinancials(
  account: AccountFinancialSource & { financialVersion?: unknown; lastPaperFillId?: unknown },
  fill: PaperFillRecord
): AccountFinancialProjection {
  if (account.ownerId !== fill.ownerUid) throw new Error('Account projection ownership mismatch.');
  if (account.symbol.toUpperCase() !== fill.symbol.toUpperCase()) {
    throw new Error('Account projection instrument mismatch.');
  }
  if (account.archivedAt) throw new Error('Archived accounts cannot receive fills.');
  if (account.lastPaperFillId === fill.id) throw new Error('Account fill projection was already applied.');
  if (
    !Number.isFinite(account.balance)
    || !Number.isFinite(account.equity)
    || !Number.isFinite(account.peakEquity)
    || !Number.isFinite(account.pointValue)
    || account.pointValue <= 0
    || !Number.isFinite(account.startBalance)
    || !Number.isFinite(account.dayStartBalance)
    || !Number.isFinite(account.peakEodBalance)
    || !Number.isFinite(account.maxDrawdown)
    || account.maxDrawdown < 0
    || !Number.isFinite(account.dailyLossLimit)
    || account.dailyLossLimit < 0
    || !['static', 'trailing_intraday', 'trailing_eod'].includes(account.ddType)
    || !['protected', 'warning', 'emergency', 'closed', 'quarantined'].includes(account.status)
  ) throw new Error('Stored account financial state is invalid.');
  const occurredAtMs = Date.parse(fill.occurredAt);
  if (!Number.isFinite(occurredAtMs)) throw new Error('Fill timestamp is invalid.');

  const realizedDollars = fill.realizedPnlPoints * account.pointValue;
  const balance = account.balance + realizedDollars;
  const unrealizedDollars = fill.positionAfter
    * (fill.price - fill.averagePriceAfter)
    * account.pointValue;
  const equity = balance + unrealizedDollars;
  const peakEquity = Math.max(account.peakEquity, equity);
  const drawdownAnchor = account.ddType === 'static'
    ? account.startBalance
    : account.ddType === 'trailing_eod'
      ? account.peakEodBalance
      : peakEquity;
  const drawdownUsage = account.maxDrawdown > 0
    ? Math.max(0, drawdownAnchor - equity) / account.maxDrawdown
    : 0;
  const dailyUsage = account.dailyLossLimit > 0
    ? Math.max(0, account.dayStartBalance - equity) / account.dailyLossLimit
    : 0;
  const riskUsage = Math.max(drawdownUsage, dailyUsage);
  const status = ['closed', 'quarantined', 'emergency'].includes(account.status)
    ? account.status
    : riskUsage >= 1
      ? 'emergency'
      : riskUsage >= 0.8
        ? 'warning'
        : 'protected';
  const currentVersion = Number.isSafeInteger(account.financialVersion)
    && Number(account.financialVersion) >= 0
    ? Number(account.financialVersion)
    : 0;

  return {
    balance,
    equity,
    peakEquity,
    position: fill.positionAfter,
    avgPrice: fill.averagePriceAfter,
    lastPaperFillId: fill.id,
    financialVersion: currentVersion + 1,
    status,
    updatedAt: new Date(occurredAtMs),
  };
}
