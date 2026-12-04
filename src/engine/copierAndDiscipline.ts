import { calcUsage, levelFor } from './riskEngine.ts';
import { getInstrumentSpec, INSTRUMENTS } from './instruments.ts';
import { formatHour } from './clockFormat.ts';
import {
  computeAccountSessionStats,
  evaluateAccountTemplateGate,
} from './riskTemplates.ts';
import type { AccountTemplateBinding, RiskTemplate } from './riskTemplates.ts';
import { RiskLevel } from './types.ts';
import type {
  CopierAccountResult,
  DisciplineRules,
  EconomicEvent,
  FirmRuleRecord,
  LedgerEntryRecord,
  OrderRequest,
  TradingAccount,
} from './types.ts';

export const ROOT_MAP: Record<string, string> = {
  ...Object.fromEntries(INSTRUMENTS.map((i) => [i.symbol, i.root])),
  NAS100: 'NQ',
  US100: 'NQ',
  SPX500: 'ES',
  XAUUSD: 'GC',
  USOIL: 'CL',
};

export function parseVerifiedTimestampMs(verifiedOn: string | null): number {
  if (!verifiedOn) return Number.NaN;
  const iso = verifiedOn.includes('T') ? verifiedOn : `${verifiedOn}T00:00:00Z`;
  return new Date(iso).getTime();
}

export function isVerifiedWithinHours(
  verifiedOn: string | null,
  referenceIso?: string,
  maxAgeHours = 1
): boolean {
  const v = parseVerifiedTimestampMs(verifiedOn);
  const t =
    referenceIso && referenceIso.includes('T')
      ? new Date(referenceIso).getTime()
      : Date.now();
  if (Number.isNaN(v) || Number.isNaN(t)) return false;
  return (t - v) / 3_600_000 <= maxAgeHours;
}

export function isVerifiedWithinDays(
  verifiedOn: string | null,
  todayIso: string,
  maxAgeDays = 1 / 24
): boolean {
  return isVerifiedWithinHours(verifiedOn, todayIso, maxAgeDays * 24);
}

export function inNewsBlackout(events: EconomicEvent[], orderTimeIso: string, blackoutMin: number): EconomicEvent | null {
  if (blackoutMin <= 0) return null;
  const tMs = new Date(orderTimeIso).getTime();
  if (Number.isNaN(tMs)) return null;
  const windowMs = blackoutMin * 60000;
  for (const ev of events) {
    if (ev.impact !== 'high') continue;
    const evMs = new Date(ev.timeIso).getTime();
    if (!Number.isNaN(evMs) && Math.abs(tMs - evMs) <= windowMs) {
      return ev;
    }
  }
  return null;
}

export interface CopierTemplateContext {
  templates: RiskTemplate[];
  bindings: Record<string, AccountTemplateBinding>;
  ledger: LedgerEntryRecord[];
  sessionStartMs: number;
}

export function evaluateCopierOrder(
  order: OrderRequest,
  accounts: TradingAccount[],
  events: EconomicEvent[],
  killSwitchLocked: boolean,
  todayIso: string,
  marketPrice: number,
  symbolPrices?: Record<string, number>,
  templateContext?: CopierTemplateContext
): { results: CopierAccountResult[]; updatedAccounts: TradingAccount[] } {
  const direction = order.side === 'buy' ? 1 : -1;
  const spec = getInstrumentSpec(order.symbol);
  const execPrice = symbolPrices?.[order.symbol] ?? (spec.symbol === 'NQ' ? marketPrice : spec.basePrice);
  const execPointValue = spec.pointValue;
  if (killSwitchLocked) {
    return {
      results: accounts.map((a) => ({
        accountId: a.id,
        accountName: a.accountName,
        decision: 'block',
        qty: 0,
        reason: 'Kill switch active: flatten lock engaged',
      })),
      updatedAccounts: accounts,
    };
  }

  const root = ROOT_MAP[order.symbol] ?? order.symbol;
  if (!order.isExit) {
    const wouldHedge = accounts.some((a) => {
      const aRoot = ROOT_MAP[a.symbol] ?? a.symbol;
      return aRoot === root && a.position * direction < 0;
    });
    if (wouldHedge) {
      return {
        results: accounts.map((a) => ({
          accountId: a.id,
          accountName: a.accountName,
          decision: 'block',
          qty: 0,
          reason: 'Blocked: would create a cross-account hedge',
        })),
        updatedAccounts: accounts,
      };
    }
  }

  const results: CopierAccountResult[] = [];
  const updatedAccounts: TradingAccount[] = accounts.map((acct) => {
    if (order.targetAccountIds && !order.targetAccountIds.includes(acct.id)) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'skip', qty: 0, reason: 'Excluded by copy group filter' });
      return acct;
    }
    if (order.isExit) {
      if ((ROOT_MAP[acct.symbol] ?? acct.symbol) !== root || acct.position === 0 || acct.position * direction > 0) {
        results.push({
          accountId: acct.id,
          accountName: acct.accountName,
          decision: 'skip',
          qty: 0,
          reason: 'No opposing position to close',
        });
        return acct;
      }
      const closeQty = Math.min(Math.abs(acct.position), Math.max(1, Math.round(order.qty * acct.multiplier)));
      const nextPos = acct.position + direction * closeQty;
      const acctPx = symbolPrices?.[acct.symbol] ?? execPrice;
      const realized = closeQty * (acctPx - acct.avgPrice) * acct.pointValue * (acct.position > 0 ? 1 : -1);
      results.push({
        accountId: acct.id,
        accountName: acct.accountName,
        decision: 'allow',
        qty: closeQty,
        reason: `Exit copied (${closeQty} ${spec.unitLabel} closed)`,
      });
      return {
        ...acct,
        position: nextPos,
        state: {
          ...acct.state,
          balance: Math.round((acct.state.balance + realized) * 100) / 100,
          equity: Math.round((acct.state.balance + realized + nextPos * (acctPx - acct.avgPrice) * acct.pointValue) * 100) / 100,
        },
      };
    }

    // Entry gate checks
    if (acct.status === 'closed') {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: 'Account closed for session' });
      return acct;
    }
    if (acct.status === 'quarantined' || !isVerifiedWithinHours(acct.verifiedOn, todayIso, 1)) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: 'Firm rules quarantined, unverified, or stale (>1h)' });
      return acct;
    }
    if (acct.copierPolicy === 'banned' || acct.copierPolicy === 'unknown') {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: `Copier policy is '${acct.copierPolicy}'` });
      return acct;
    }
    if (acct.copierPolicy === 'conditional' && !acct.copierAck) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: 'Conditional copier terms not acknowledged' });
      return acct;
    }
    if (order.stopTicks === null || order.stopTicks <= 0) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: 'No stop loss attached: cannot measure risk' });
      return acct;
    }
    const blackoutEv = inNewsBlackout(events, order.timeIso, acct.newsBlackoutMin);
    if (blackoutEv) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: `News blackout (${blackoutEv.name} +/-${acct.newsBlackoutMin}m)` });
      return acct;
    }
    const u = calcUsage(acct.rules, acct.state);
    if (levelFor(u.worst) >= RiskLevel.EMERGENCY) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: 'Account at 80%+ limit usage: entries blocked' });
      return acct;
    }

    // Reusable Risk Template enforcement (window, micro-mini guard, session/daily loss, trade cap, cooldown, position sizing)
    const binding = templateContext?.bindings?.[acct.id];
    const boundTemplate = binding
      ? templateContext?.templates.find((t) => t.id === binding.templateId)
      : undefined;
    let templateQtyCap = acct.maxContracts;
    let templateReasonPrefix: string | null = null;

    const scaled = Math.max(1, Math.round(order.qty * acct.multiplier));
    if (boundTemplate && templateContext) {
      const sessionStats = computeAccountSessionStats(acct, templateContext.ledger, templateContext.sessionStartMs);
      const tGate = evaluateAccountTemplateGate(
        { ...order, qty: scaled },
        acct,
        boundTemplate,
        sessionStats,
        Date.now()
      );
      if (tGate.decision === 'block') {
        results.push({
          accountId: acct.id,
          accountName: acct.accountName,
          decision: 'block',
          qty: 0,
          reason: tGate.reason || `Blocked by template ${boundTemplate.name}`,
        });
        return acct;
      }
      templateQtyCap = tGate.maxQtyAllowed + Math.abs(acct.position);
      if (tGate.decision === 'reduce' && tGate.reason) {
        templateReasonPrefix = tGate.reason;
      }
    }

    const remain = Math.min(
      (acct.safetyPct - u.daily) * acct.rules.dailyLossLimit,
      (acct.safetyPct - u.drawdown) * acct.rules.maxDrawdown
    );
    const riskEach = order.stopTicks * order.tickValue;
    const byRisk = riskEach > 0 ? Math.floor(remain / riskEach) : 0;
    const held = Math.abs(acct.position);
    const finalQty = Math.min(scaled, byRisk, acct.maxContracts - held, templateQtyCap - held);

    if (finalQty <= 0) {
      results.push({ accountId: acct.id, accountName: acct.accountName, decision: 'block', qty: 0, reason: 'No room left under safety buffer or max contract cap' });
      return acct;
    }

    const decision = finalQty < scaled ? 'reduce' : 'allow';
    const reason =
      finalQty < scaled
        ? templateReasonPrefix || `Size reduced ${scaled} -> ${finalQty} to fit risk buffer`
        : boundTemplate
        ? `Passed all rules + [${boundTemplate.name}]`
        : 'Passed all rule gates';
    results.push({ accountId: acct.id, accountName: acct.accountName, decision, qty: finalQty, reason });

    const prevPos = acct.position;
    const isSameSymbol = (ROOT_MAP[acct.symbol] ?? acct.symbol) === root;
    const newPos = isSameSymbol ? prevPos + direction * finalQty : direction * finalQty;
    const newAvg =
      !isSameSymbol || prevPos === 0
        ? execPrice
        : (prevPos * acct.avgPrice + direction * finalQty * execPrice) / (newPos || 1);

    // Derive automatic per-position bracket prices if bound template sets per-position SL / TP ($)
    let nextSl = acct.stopLoss ?? null;
    let nextTp = acct.takeProfit ?? null;
    if (boundTemplate && newPos !== 0 && execPointValue > 0) {
      const denom = Math.abs(newPos) * execPointValue;
      const posDir = newPos > 0 ? 1 : -1;
      if (boundTemplate.perPositionLossLimitUsd && boundTemplate.perPositionLossLimitUsd > 0) {
        const slOffset = boundTemplate.perPositionLossLimitUsd / denom;
        nextSl = Math.round((newAvg - posDir * slOffset) * 10000) / 10000;
      }
      if (boundTemplate.perPositionProfitTargetUsd && boundTemplate.perPositionProfitTargetUsd > 0) {
        const tpOffset = boundTemplate.perPositionProfitTargetUsd / denom;
        nextTp = Math.round((newAvg + posDir * tpOffset) * 10000) / 10000;
      }
    }

    return {
      ...acct,
      symbol: order.symbol,
      pointValue: execPointValue,
      position: newPos,
      avgPrice: Math.round(newAvg * 10000) / 10000,
      stopLoss: nextSl,
      takeProfit: nextTp,
    };
  });

  return { results, updatedAccounts };
}

export function safePositionSize(roomDollars: number, stopTicks: number, tickValue: number, maxContracts: number) {
  const riskEach = stopTicks * tickValue;
  const raw = riskEach > 0 && roomDollars > 0 ? Math.floor(roomDollars / riskEach) : 0;
  const contracts = Math.max(0, Math.min(raw, maxContracts));
  return {
    contracts,
    riskEach,
    totalRisk: contracts * riskEach,
    pctOfRoom: roomDollars > 0 ? Math.round(((contracts * riskEach) / roomDollars) * 100) : 0,
  };
}

export function consistencyStatus(dailyPnls: number[], maxBestDayPct: number) {
  const total = dailyPnls.reduce((acc, v) => acc + v, 0);
  if (total <= 0) {
    return { ok: false, ratio: null as number | null, extraProfitNeeded: null as number | null, note: 'No net profit yet' };
  }
  const best = Math.max(...dailyPnls);
  const ratio = best / total;
  const ok = ratio <= maxBestDayPct;
  const extraProfitNeeded = ok ? 0 : Math.round((best / maxBestDayPct - total) * 100) / 100;
  return { ok, ratio: Math.round(ratio * 1000) / 1000, extraProfitNeeded, note: ok ? 'Within limit' : 'Exceeds best-day share' };
}

export function payoutReadiness(rule: FirmRuleRecord, dailyPnls: number[], todayIso: string) {
  if (!isVerifiedWithinHours(rule.verifiedOn, todayIso, 1) || rule.quarantined) {
    return { ready: null as boolean | null, checks: [] as Array<{ label: string; ok: boolean; detail: string }>, note: 'Rules unverified, stale (>1h), or quarantined' };
  }
  const checks: Array<{ label: string; ok: boolean; detail: string }> = [];
  const tradingDays = dailyPnls.filter((d) => d !== 0).length;
  const total = dailyPnls.reduce((a, b) => a + b, 0);
  if (rule.minTradingDays > 0) {
    checks.push({ label: 'Minimum trading days', ok: tradingDays >= rule.minTradingDays, detail: `${tradingDays}/${rule.minTradingDays} days` });
  }
  if (rule.profitTarget) {
    checks.push({ label: 'Profit target', ok: total >= rule.profitTarget, detail: `$${total.toLocaleString()} / $${rule.profitTarget.toLocaleString()}` });
  }
  if (rule.consistencyPct) {
    const c = consistencyStatus(dailyPnls, rule.consistencyPct);
    checks.push({
      label: `Consistency <= ${Math.round(rule.consistencyPct * 100)}%`,
      ok: c.ok,
      detail: c.ok ? `${Math.round((c.ratio ?? 0) * 100)}% best day` : `Need $${c.extraProfitNeeded?.toLocaleString()} more on other days`,
    });
  }
  return {
    ready: checks.every((c) => c.ok),
    checks,
    note: 'Confirm payout window on the firm portal before requesting.',
  };
}

export function evaluateDiscipline(trades: LedgerEntryRecord[], rules: DisciplineRules, todayIso: string) {
  const todayTrades = trades.filter((t) => t.kind === 'trade' && t.exitTime.startsWith(todayIso));
  let streak = 0;
  let dayPnl = 0;
  let peak = 0;
  let lastLossTs = 0;
  let lastLossQty = 0;

  for (const t of todayTrades) {
    dayPnl += t.netPnl;
    peak = Math.max(peak, dayPnl);
    if (t.netPnl < 0) {
      streak += 1;
      lastLossTs = new Date(t.exitTime).getTime();
      lastLossQty = t.qty;
    } else {
      streak = 0;
    }
  }

  let lockReason: string | null = null;
  if (todayTrades.length >= rules.maxTradesPerDay) {
    lockReason = `Max ${rules.maxTradesPerDay} trades reached for today`;
  } else if (rules.dailyProfitLock && dayPnl >= rules.dailyProfitLock) {
    lockReason = `Daily profit lock hit ($${dayPnl.toFixed(0)} >= $${rules.dailyProfitLock})`;
  } else if (peak >= rules.givebackMinPeak && dayPnl <= peak * (1 - rules.givebackPct)) {
    lockReason = `Gave back ${Math.round(rules.givebackPct * 100)}% of today's $${peak.toFixed(0)} peak`;
  }

  return {
    dayTrades: todayTrades.length,
    dayPnl: Math.round(dayPnl * 100) / 100,
    dayPeak: Math.round(peak * 100) / 100,
    lossStreak: streak,
    cooldownActive: streak >= rules.maxConsecutiveLosses,
    lockReason,
    lastLossTs,
    lastLossQty,
  };
}

function mulberry32(seed: number) {
  let a = seed;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function passProbabilityMonteCarlo(
  tradePnls: number[],
  target: number,
  maxDd: number,
  dailyLimit: number,
  tradesPerDay: number,
  maxDays: number,
  sims = 4000,
  seed = 7
) {
  if (tradePnls.length === 0) return { pass: 0, breach: 0, timeout: 1 };
  const rng = mulberry32(seed);
  const res = { pass: 0, breach: 0, timeout: 0 };
  for (let i = 0; i < sims; i++) {
    let cum = 0;
    let peak = 0;
    let outcome: 'pass' | 'breach' | 'timeout' = 'timeout';
    for (let d = 0; d < maxDays; d++) {
      let day = 0;
      for (let k = 0; k < tradesPerDay; k++) {
        day += tradePnls[Math.floor(rng() * tradePnls.length)];
      }
      if (day <= -dailyLimit) {
        outcome = 'breach';
        break;
      }
      cum += day;
      peak = Math.max(peak, cum);
      if (cum <= Math.min(peak - maxDd, 0)) {
        outcome = 'breach';
        break;
      }
      if (cum >= target) {
        outcome = 'pass';
        break;
      }
    }
    res[outcome] += 1;
  }
  return {
    pass: Math.round((res.pass / sims) * 1000) / 1000,
    breach: Math.round((res.breach / sims) * 1000) / 1000,
    timeout: Math.round((res.timeout / sims) * 1000) / 1000,
  };
}

export function exposureStressReport(
  accounts: TradingAccount[],
  shockPct = 0.75,
  rootFilter = 'ALL',
  symbolPrices?: Record<string, number>
) {
  let totalPositions = 0;
  const atRisk: string[] = [];
  const perAccount = accounts.map((a) => {
    const aRoot = ROOT_MAP[a.symbol] ?? a.symbol;
    const matches = rootFilter === 'ALL' || aRoot === rootFilter;
    const pos = matches ? a.position : 0;
    totalPositions += pos;
    const spec = getInstrumentSpec(a.symbol);
    const refPx = symbolPrices?.[a.symbol] ?? (a.avgPrice > 0 ? a.avgPrice : spec.basePrice);
    const priceMove = refPx * (shockPct / 100);
    const stressedEq = a.state.equity - Math.abs(pos) * priceMove * a.pointValue;
    const u = calcUsage(a.rules, { ...a.state, equity: stressedEq });
    const worst = Math.round(u.worst * 100) / 100;
    if (worst >= 0.85) atRisk.push(a.accountName);
    return {
      accountId: a.id,
      accountName: a.accountName,
      symbol: a.symbol,
      assetClass: spec.assetClass,
      position: pos,
      stressUsedPct: Math.round(worst * 100),
      stressedEquity: Math.round(stressedEq),
      atRisk: worst >= 0.85,
    };
  });
  return {
    scenario: `${shockPct}% adverse shock across ${rootFilter === 'ALL' ? 'all open symbols' : rootFilter}`,
    netContracts: totalPositions,
    perAccount,
    atRisk,
  };
}

export function analyzeJournal(entries: LedgerEntryRecord[], maxTradesPerDay = 8) {
  const trades = entries.filter((e) => e.kind === 'trade').sort((a, b) => a.exitTime.localeCompare(b.exitTime));
  const calcStats = (arr: LedgerEntryRecord[]) => {
    const n = arr.length;
    if (n === 0) return { n: 0, winRate: 0, net: 0, avg: 0 };
    const net = arr.reduce((s, t) => s + t.netPnl, 0);
    const wins = arr.filter((t) => t.netPnl > 0).length;
    return {
      n,
      winRate: Math.round((wins / n) * 100),
      net: Math.round(net * 100) / 100,
      avg: Math.round((net / n) * 100) / 100,
    };
  };

  const bySetup: Record<string, LedgerEntryRecord[]> = {};
  const byHour: Record<string, LedgerEntryRecord[]> = {};
  const byDay: Record<string, LedgerEntryRecord[]> = {};

  for (const t of trades) {
    const setup = t.setup || 'Untagged';
    (bySetup[setup] ||= []).push(t);
    const hr = formatHour(new Date(t.exitTime).getUTCHours());
    (byHour[hr] ||= []).push(t);
    const day = t.exitTime.slice(0, 10);
    (byDay[day] ||= []).push(t);
  }

  const afterLoss: LedgerEntryRecord[] = [];
  const overtradeDays: string[] = [];
  for (const [day, list] of Object.entries(byDay)) {
    if (list.length > maxTradesPerDay) overtradeDays.push(day);
    for (let i = 1; i < list.length; i++) {
      if (list[i - 1].netPnl < 0) afterLoss.push(list[i]);
    }
  }

  const setupStats = Object.entries(bySetup).map(([name, list]) => ({ name, ...calcStats(list) }));
  const hourStats = Object.entries(byHour).map(([hour, list]) => ({ hour, ...calcStats(list) }));
  const bestSetup = [...setupStats].sort((a, b) => b.net - a.net)[0] ?? null;
  const worstSetup = [...setupStats].sort((a, b) => a.net - b.net)[0] ?? null;
  const worstHour = [...hourStats].sort((a, b) => a.net - b.net)[0] ?? null;

  return {
    overall: calcStats(trades),
    setupStats,
    hourStats,
    bestSetup,
    worstSetup,
    worstHour,
    afterLoss: calcStats(afterLoss),
    overtradeDays,
  };
}

export function buildPnlCalendar(entries: LedgerEntryRecord[]) {
  const map: Record<string, { date: string; net: number; trades: number; wins: number }> = {};
  for (const t of entries) {
    if (t.kind !== 'trade') continue;
    const d = t.exitTime.slice(0, 10);
    if (!map[d]) map[d] = { date: d, net: 0, trades: 0, wins: 0 };
    map[d].net = Math.round((map[d].net + t.netPnl) * 100) / 100;
    map[d].trades += 1;
    if (t.netPnl > 0) map[d].wins += 1;
  }
  return Object.values(map).sort((a, b) => a.date.localeCompare(b.date));
}

export function buildPreMarketBriefing(
  dayIso: string,
  levels: Array<{ label: string; price: number }>,
  events: EconomicEvent[],
  blackoutMin = 5
): string {
  const sortedLevels = [...levels].sort((a, b) => b.price - a.price);
  const lines = [`PRE-MARKET PLAN · ${dayIso}`, '', 'KEY LEVELS'];
  for (const lv of sortedLevels) {
    lines.push(`  ${lv.label.padEnd(8)} ${lv.price.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  }
  lines.push('', 'ECONOMIC EVENTS');
  for (const ev of events) {
    const tag = ev.impact === 'high' ? `NO-TRADE +/-${blackoutMin}m` : 'watch';
    lines.push(`  ${ev.displayTime}  ${ev.name} [${tag}]`);
  }
  lines.push(
    '',
    'EXECUTION SCENARIOS',
    '  1. Hold above PDH -> continuation longs with stop below prior swing.',
    '  2. Reject PDH -> fade back toward VWAP / midpoint only after structure shift.',
    '  3. Break below ONL -> stand down on longs until reclaimed.'
  );
  return lines.join('\n');
}
