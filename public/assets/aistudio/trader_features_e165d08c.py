"""Trader-wanted features prototype: tilt/discipline guard, daily profit lock,
consistency + payout readiness, safe position sizer, end-of-session flatten
countdown, challenge progress. Builds on proguard_suite.py."""
from dataclasses import dataclass
from datetime import datetime, timedelta, time, date
from typing import Optional, List

from proguard_suite import FirmProfile, Rules


# ------------------------------------------------ 1. DISCIPLINE GUARD (tilt protection)
@dataclass
class DisciplineRules:
    max_consecutive_losses: int = 3
    cooldown_min: int = 15
    max_trades_per_day: int = 10
    daily_profit_lock: Optional[float] = None   # stop for the day once up this much
    giveback_pct: float = 0.5                   # lock if you give back this share of the day's peak
    giveback_min_peak: float = 400.0            # ...but only once the day's peak profit is at least this
    revenge_window_min: int = 3


class DisciplineGuard:
    def __init__(self, rules: DisciplineRules):
        self.r = rules
        self._reset(None)

    def _reset(self, day):
        self.day, self.trades, self.streak = day, 0, 0
        self.cool_until, self.pnl, self.peak = None, 0.0, 0.0
        self.lock, self.last_loss = None, None

    def _roll(self, t):
        if self.day != t.date():
            self._reset(t.date())

    def can_trade(self, t: datetime):
        self._roll(t)
        if self.lock:
            return False, self.lock
        if self.cool_until and t < self.cool_until:
            mins = int((self.cool_until - t).total_seconds() // 60) + 1
            return False, f"Cooldown after {self.r.max_consecutive_losses} losses in a row: {mins} min left"
        return True, "OK"

    def on_entry(self, qty: int, t: datetime) -> List[str]:
        """Warnings only (a nudge, not a block): bigger size right after a loss."""
        self._roll(t)
        w = []
        if self.last_loss and t - self.last_loss[0] <= timedelta(minutes=self.r.revenge_window_min) \
                and qty > self.last_loss[1]:
            w.append("Possible revenge trade: bigger size right after a loss")
        return w

    def record_result(self, net_pnl: float, qty: int, t: datetime):
        self._roll(t)
        self.trades += 1
        self.pnl += net_pnl
        self.peak = max(self.peak, self.pnl)
        if net_pnl < 0:
            self.streak += 1
            self.last_loss = (t, qty)
            if self.streak >= self.r.max_consecutive_losses:
                self.cool_until, self.streak = t + timedelta(minutes=self.r.cooldown_min), 0
        else:
            self.streak = 0
        if self.trades >= self.r.max_trades_per_day:
            self.lock = "Max trades for today reached"
        if self.r.daily_profit_lock and self.pnl >= self.r.daily_profit_lock:
            self.lock = "Daily profit target reached: protect your gains"
        if self.peak >= self.r.giveback_min_peak and self.pnl <= self.peak * (1 - self.r.giveback_pct):
            self.lock = f"You gave back {int(self.r.giveback_pct * 100)}% of today's peak profit: done for the day"


# ------------------------------------------------ 2. CONSISTENCY + PAYOUT READINESS
def consistency_status(daily_pnls: List[float], max_best_day_pct: float) -> dict:
    total = sum(daily_pnls)
    if total <= 0:
        return {"ok": False, "ratio": None, "extra_profit_needed": None, "note": "No net profit yet"}
    best = max(daily_pnls)
    ratio = best / total
    ok = ratio <= max_best_day_pct
    need = 0.0 if ok else round(best / max_best_day_pct - total, 2)
    return {"ok": ok, "ratio": round(ratio, 3), "extra_profit_needed": need, "note": ""}


def payout_readiness(p: FirmProfile, daily_pnls: List[float], today: date) -> dict:
    if not p.is_verified(today):
        return {"ready": None, "checks": [], "note": "Firm rules unverified: confirm on the firm's site"}
    checks = []
    days = sum(1 for d in daily_pnls if d != 0)
    total = sum(daily_pnls)
    if p.min_trading_days:
        checks.append(("minimum trading days", days >= p.min_trading_days, f"{days}/{p.min_trading_days}"))
    if p.profit_target:
        checks.append(("profit target", total >= p.profit_target, f"${total:,.0f}/${p.profit_target:,.0f}"))
    if p.consistency_pct:
        c = consistency_status(daily_pnls, p.consistency_pct)
        detail = "OK" if c["ok"] else f"need about ${c['extra_profit_needed']} more profit on other days"
        checks.append(("consistency rule", c["ok"], detail))
    return {"ready": all(ok for _, ok, _ in checks), "checks": checks,
            "note": "Check payout terms on the firm's own site before requesting"}


# ------------------------------------------------ 3. SAFE POSITION SIZER
def safe_size(room_dollars: float, stop_ticks: int, tick_value: float, max_contracts: int) -> dict:
    risk_each = stop_ticks * tick_value
    n = int(room_dollars // risk_each) if risk_each > 0 and room_dollars > 0 else 0
    n = max(0, min(n, max_contracts))
    return {"contracts": n, "risk_each": risk_each, "total_risk": n * risk_each,
            "pct_of_room": round(n * risk_each / room_dollars, 2) if room_dollars > 0 else None}


# ------------------------------------------------ 4. END-OF-SESSION FLATTEN COUNTDOWN
def flatten_status(now: datetime, flatten_at: time):
    mins = (datetime.combine(now.date(), flatten_at) - now).total_seconds() / 60
    if mins <= 0:
        return "FLATTEN NOW", round(mins, 1)
    for limit, label in ((1, "final warning"), (5, "warning"), (15, "heads up")):
        if mins <= limit:
            return label, round(mins, 1)
    return "none", round(mins, 1)


# ------------------------------------------------ 5. CHALLENGE PROGRESS
def challenge_progress(target: float, current: float, days_left: int, min_days_left: int = 0) -> dict:
    remaining = max(target - current, 0)
    per_day = round(remaining / days_left, 2) if days_left > 0 else None
    return {"remaining": remaining, "needed_per_day": per_day,
            "pct": round(min(current / target, 1.0), 2) if target else None,
            "min_days_gap": max(min_days_left, 0)}


# ---------------- tests ----------------
def test_all():
    d = lambda h, m, day=23: datetime(2026, 11, day, h, m)
    g = DisciplineGuard(DisciplineRules(max_trades_per_day=6, daily_profit_lock=1000))

    # 3 losses in a row -> cooldown, then free again
    for m in (30, 35, 40):
        g.record_result(-100, 1, d(14, m))
    ok, why = g.can_trade(d(14, 41))
    assert not ok and "Cooldown" in why
    assert g.can_trade(d(14, 56))[0]

    # revenge warning only for bigger size right after a loss
    assert g.on_entry(3, d(14, 42)) and not g.on_entry(1, d(14, 42))

    # profit lock on a fresh day
    g.record_result(1000, 2, d(14, 30, day=24))
    assert not g.can_trade(d(14, 31, day=24))[0]
    assert g.can_trade(d(14, 31, day=25))[0]          # next day resets

    # giveback lock: peak 600, falls to 250
    g2 = DisciplineGuard(DisciplineRules())
    g2.record_result(600, 1, d(14, 30)); assert g2.can_trade(d(14, 31))[0]
    g2.record_result(-350, 1, d(14, 40))
    assert not g2.can_trade(d(14, 41))[0]

    # consistency + payout readiness
    c = consistency_status([200, 300, 1500, 400], 0.5)
    assert not c["ok"] and c["extra_profit_needed"] == 600.0
    assert consistency_status([500] * 4, 0.5)["ok"]
    prof = FirmProfile("DemoFirm", "50K", Rules(50000, 2500, 1000), 5, "allowed",
                       consistency_pct=0.5, min_trading_days=4, profit_target=2000, verified_on="2026-11-20")
    r = payout_readiness(prof, [200, 300, 1500, 400], date(2026, 11, 23))
    assert r["ready"] is False and [n for n, ok, _ in r["checks"] if not ok] == ["consistency rule"]
    assert payout_readiness(prof, [500] * 4, date(2026, 11, 23))["ready"] is True
    prof.verified_on = None
    assert payout_readiness(prof, [500] * 4, date(2026, 11, 23))["ready"] is None

    # safe sizer
    assert safe_size(250, 40, 5.0, 5)["contracts"] == 1
    assert safe_size(850, 40, 5.0, 5)["contracts"] == 4
    assert safe_size(100, 40, 5.0, 5)["contracts"] == 0

    # flatten countdown
    t = time(16, 45)
    assert flatten_status(d(12, 0), t)[0] == "none"
    assert flatten_status(d(16, 31), t)[0] == "heads up"
    assert flatten_status(d(16, 41), t)[0] == "warning"
    assert flatten_status(d(16, 44), t)[0] == "final warning"
    assert flatten_status(d(16, 45), t)[0] == "FLATTEN NOW"

    # challenge progress
    assert challenge_progress(3000, 1200, 10)["needed_per_day"] == 180.0
    print("All trader-feature tests passed.")


if __name__ == "__main__":
    test_all()
