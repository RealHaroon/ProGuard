import { RiskLevel } from './types.ts';
import type { AccountState, Rules, TradingAccount } from './types.ts';

export const RISK_THRESHOLDS: Array<[number, RiskLevel]> = [
  [0.92, RiskLevel.HARD],
  [0.85, RiskLevel.FINAL],
  [0.80, RiskLevel.EMERGENCY],
  [0.70, RiskLevel.WARNING],
];

export function drawdownFloor(r: Rules, s: AccountState): number {
  if (r.ddType === 'static') {
    return r.startBalance - r.maxDrawdown;
  }
  const peak = r.ddType === 'trailing_intraday' ? s.peakEquity : s.peakEodBalance;
  let floor = peak - r.maxDrawdown;
  if (r.lockAtStart) {
    floor = Math.min(floor, r.startBalance);
  }
  return floor;
}

export function dailyFloor(r: Rules, s: AccountState): number {
  return s.dayStartBalance - r.dailyLossLimit;
}

export function calcUsage(r: Rules, s: AccountState): { drawdown: number; daily: number; worst: number; worstName: 'drawdown' | 'daily'; roomDollars: number } {
  const ddFloor = drawdownFloor(r, s);
  const ddUsed = r.maxDrawdown > 0 ? Math.max(1 - (s.equity - ddFloor) / r.maxDrawdown, 0) : 0;
  const current = r.dailyBasis === 'equity' ? s.equity : s.balance;
  const dFloor = dailyFloor(r, s);
  const dailyUsed = r.dailyLossLimit > 0 ? Math.max((s.dayStartBalance - current) / r.dailyLossLimit, 0) : 0;
  const worst = Math.max(ddUsed, dailyUsed);
  const worstName = ddUsed >= dailyUsed ? 'drawdown' : 'daily';
  const roomDollars = Math.max(0, Math.min(s.equity - ddFloor, current - dFloor));
  return { drawdown: ddUsed, daily: dailyUsed, worst, worstName, roomDollars };
}

export function levelFor(fraction: number): RiskLevel {
  for (const [cutoff, lvl] of RISK_THRESHOLDS) {
    if (fraction >= cutoff) return lvl;
  }
  return RiskLevel.OK;
}

export function computeHotTrigger(account: TradingAccount): number {
  const ddTrig = drawdownFloor(account.rules, account.state) + (1 - account.safetyPct) * account.rules.maxDrawdown;
  const dailyTrig = (account.state.dayStartBalance - account.rules.dailyLossLimit) + (1 - account.safetyPct) * account.rules.dailyLossLimit;
  return Math.max(ddTrig, dailyTrig);
}

export function predictiveClose(roomDollars: number, lossPerSec: number, horizonSec = 10): boolean {
  return lossPerSec > 0 && roomDollars / lossPerSec <= horizonSec;
}

export class SpeedTracker {
  private points: Array<{ ts: number; equity: number }> = [];
  private windowMs: number;

  constructor(windowSec = 5) {
    this.windowMs = windowSec * 1000;
  }

  update(tsMs: number, equity: number): number {
    this.points.push({ ts: tsMs, equity });
    while (this.points.length > 0 && tsMs - this.points[0].ts > this.windowMs) {
      this.points.shift();
    }
    if (this.points.length < 2) return 0;
    const first = this.points[0];
    const dt = (tsMs - first.ts) / 1000;
    return dt > 0 ? Math.max((first.equity - equity) / dt, 0) : 0;
  }

  reset() {
    this.points = [];
  }
}

export function stepAccountOnTick(account: TradingAccount, marketPrice: number): {
  updated: TradingAccount;
  triggeredAutoClose: boolean;
  level: RiskLevel;
  usageData: ReturnType<typeof calcUsage>;
} {
  if (account.status === 'closed' || account.position === 0) {
    const u = calcUsage(account.rules, account.state);
    return {
      updated: account,
      triggeredAutoClose: false,
      level: levelFor(u.worst),
      usageData: u,
    };
  }

  const nextEquity = account.state.balance + account.position * (marketPrice - account.avgPrice) * account.pointValue;
  const nextPeak = Math.max(account.state.peakEquity, nextEquity);
  const nextState: AccountState = {
    ...account.state,
    equity: nextEquity,
    peakEquity: nextPeak,
  };

  const nextUsage = calcUsage(account.rules, nextState);
  const lvl = levelFor(nextUsage.worst);
  const triggerEquity = computeHotTrigger({ ...account, state: nextState });

  if (nextEquity <= triggerEquity || lvl >= RiskLevel.FINAL) {
    // Auto-flatten triggered at safety threshold (default 85%)
    const closedAccount: TradingAccount = {
      ...account,
      state: {
        ...nextState,
        balance: nextEquity,
        equity: nextEquity,
      },
      position: 0,
      status: 'closed',
    };
    return {
      updated: closedAccount,
      triggeredAutoClose: true,
      level: lvl,
      usageData: calcUsage(closedAccount.rules, closedAccount.state),
    };
  }

  const nextStatus =
    account.status === 'quarantined'
      ? 'quarantined'
      : lvl === RiskLevel.EMERGENCY
      ? 'emergency'
      : lvl === RiskLevel.WARNING
      ? 'warning'
      : 'protected';

  return {
    updated: {
      ...account,
      state: nextState,
      status: nextStatus,
    },
    triggeredAutoClose: false,
    level: lvl,
    usageData: nextUsage,
  };
}
