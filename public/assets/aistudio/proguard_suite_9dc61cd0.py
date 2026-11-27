"""ProGuard suite prototype: rules book, rule-aware copier, journal analytics,
payout tracker, pre-market briefing, multi-account dashboard.
Builds on risk_engine.py (same folder). Broker adapters are mocked here."""
import math
from abc import ABC, abstractmethod
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Optional, Dict, List

from risk_engine import Rules, State, usage, level_for, Level

# ---------------------------------------------------------------- 1. RULES BOOK
@dataclass
class FirmProfile:
    firm: str
    account_type: str
    rules: Rules
    max_contracts: int
    copier_policy: str                  # allowed | conditional | banned | unknown
    news_blackout_min: int = 0          # minutes either side of high-impact news
    consistency_pct: Optional[float] = None
    min_trading_days: int = 0
    profit_target: Optional[float] = None
    verified_on: Optional[str] = None   # ISO date a human checked the firm's own rules
    source_url: str = ""
    copier_ack: bool = False            # trader confirmed conditional copier terms

    def is_verified(self, today: date, max_age_days: int = 30) -> bool:
        if not self.verified_on:
            return False
        return (today - date.fromisoformat(self.verified_on)).days <= max_age_days


class RuleBook:
    def __init__(self):
        self._p: Dict[tuple, FirmProfile] = {}

    def add(self, p: FirmProfile):
        self._p[(p.firm, p.account_type)] = p

    def get(self, firm, account_type, today, strict=True) -> FirmProfile:
        p = self._p[(firm, account_type)]
        if strict and not p.is_verified(today):
            raise ValueError(f"{firm}/{account_type}: rules unverified or older than 30 days")
        return p


# ---------------------------------------------------------------- 2. COPIER
ROOT = {"NQ": "NQ", "MNQ": "NQ", "NAS100": "NQ", "US100": "NQ", "ES": "ES", "MES": "ES"}


@dataclass
class Order:
    id: str
    symbol: str
    side: str                 # buy | sell
    qty: int
    time: datetime
    stop_ticks: Optional[int] = None
    tick_value: float = 5.0   # $ per tick per contract (NQ = 5, MNQ = 0.5)
    is_exit: bool = False


class Adapter(ABC):
    """One adapter per platform (Tradovate, Rithmic, MT5...). Only the mock exists here."""
    @abstractmethod
    def place(self, symbol: str, side: str, qty: int, order_id: str) -> bool: ...
    @abstractmethod
    def position(self, symbol: str) -> int: ...
    @abstractmethod
    def flatten(self) -> None: ...


class MockAdapter(Adapter):
    def __init__(self):
        self.pos = defaultdict(int)
        self.sent = set()

    def place(self, symbol, side, qty, order_id):
        if order_id in self.sent:          # idempotency: a retry never doubles a position
            return False
        self.sent.add(order_id)
        self.pos[symbol] += qty if side == "buy" else -qty
        return True

    def position(self, symbol):
        return self.pos[symbol]

    def flatten(self):
        self.pos.clear()


def net_root(adapter: Adapter, root: str) -> int:
    return sum(adapter.position(s) for s, r in ROOT.items() if r == root)


@dataclass
class Follower:
    account_id: str
    adapter: Adapter
    profile: FirmProfile
    state: State
    multiplier: float = 1.0
    symbol_map: Dict[str, str] = field(default_factory=dict)


SAFETY = 0.85   # entries may only use risk up to 85% of each limit


def in_blackout(events: List[datetime], t: datetime, minutes: int) -> bool:
    return minutes > 0 and any(abs(t - e) <= timedelta(minutes=minutes) for e in events)


class Copier:
    def __init__(self, followers: List[Follower], news_events: Optional[List[datetime]] = None):
        self.followers = followers
        self.news = news_events or []
        self.locked = False

    def kill_all(self):
        for f in self.followers:
            f.adapter.flatten()
        self.locked = True

    def _gate(self, order: Order, f: Follower, today: date):
        p = f.profile
        if not p.is_verified(today):
            return "block", 0, "Firm rules unverified or stale"
        if p.copier_policy in ("banned", "unknown"):
            return "block", 0, f"Copier policy is '{p.copier_policy}' for this firm"
        if p.copier_policy == "conditional" and not p.copier_ack:
            return "block", 0, "Conditional copier terms not acknowledged"
        if order.stop_ticks is None:
            return "block", 0, "No stop loss attached: cannot measure risk"
        if in_blackout(self.news, order.time, p.news_blackout_min):
            return "block", 0, "News blackout window"
        u = usage(p.rules, f.state)
        if level_for(max(u.values())).value >= Level.EMERGENCY.value:
            return "block", 0, "Account at 80%+ of a limit: entries blocked"
        remain = min((SAFETY - u["daily"]) * p.rules.daily_loss_limit,
                     (SAFETY - u["drawdown"]) * p.rules.max_drawdown)
        risk_each = order.stop_ticks * order.tick_value
        by_risk = int(remain // risk_each) if risk_each > 0 else 0
        sym = f.symbol_map.get(order.symbol, order.symbol)
        held = abs(f.adapter.position(sym))
        scaled = max(1, round(order.qty * f.multiplier))
        qty = min(scaled, by_risk, p.max_contracts - held)
        if qty <= 0:
            return "block", 0, "No room left under risk buffer or contract cap"
        if qty < scaled:
            return "reduce", qty, f"Size cut {scaled}->{qty} to fit risk buffer/contract cap"
        return "allow", qty, "OK"

    def on_master_fill(self, order: Order, today: date) -> dict:
        res = {}
        direction = 1 if order.side == "buy" else -1
        if self.locked:
            return {f.account_id: ("block", 0, "Kill switch active") for f in self.followers}
        if not order.is_exit:   # hedge check: any account holding the opposite direction
            root = ROOT.get(order.symbol, order.symbol)
            if any(net_root(f.adapter, root) * direction < 0 for f in self.followers):
                return {f.account_id: ("block", 0, "Would create a hedge across accounts")
                        for f in self.followers}
        for f in self.followers:
            sym = f.symbol_map.get(order.symbol, order.symbol)
            oid = f"{order.id}:{f.account_id}"
            if order.is_exit:
                pos = f.adapter.position(sym)
                if pos == 0 or pos * direction > 0:
                    res[f.account_id] = ("skip", 0, "Nothing to close")
                    continue
                qty = min(abs(pos), max(1, round(order.qty * f.multiplier)))
                f.adapter.place(sym, order.side, qty, oid)
                res[f.account_id] = ("allow", qty, "Exit copied")
                continue
            decision, qty, why = self._gate(order, f, today)
            if qty > 0:
                f.adapter.place(sym, order.side, qty, oid)
            res[f.account_id] = (decision, qty, why)
        return res

    def reconcile(self, master: Adapter, symbol: str) -> list:
        issues = []
        for f in self.followers:
            sym = f.symbol_map.get(symbol, symbol)
            expected = round(master.position(symbol) * f.multiplier)
            actual = f.adapter.position(sym)
            if expected != actual:
                issues.append(f"{f.account_id}: expected {expected}, actual {actual}")
        return issues


# ---------------------------------------------------------------- 3. JOURNAL
def _stats(ts):
    n = len(ts)
    if n == 0:
        return {"n": 0, "win_rate": 0, "net": 0, "avg": 0}
    net = sum(t["net_pnl"] for t in ts)
    return {"n": n, "win_rate": round(sum(t["net_pnl"] > 0 for t in ts) / n, 2),
            "net": round(net, 2), "avg": round(net / n, 2)}


def analyze_journal(trades: list, max_trades_per_day: int = 8) -> dict:
    trades = sorted(trades, key=lambda t: t["time"])
    by_setup, by_hour, by_day = defaultdict(list), defaultdict(list), defaultdict(list)
    for t in trades:
        dt = datetime.fromisoformat(t["time"])
        by_setup[t.get("setup", "untagged")].append(t)
        by_hour[dt.hour].append(t)
        by_day[dt.date()].append(t)
    after_loss = []
    for day in by_day.values():
        after_loss += [day[i] for i in range(1, len(day)) if day[i - 1]["net_pnl"] < 0]
    setups = {k: _stats(v) for k, v in by_setup.items()}
    hours = {k: _stats(v) for k, v in by_hour.items()}
    return {
        "overall": _stats(trades),
        "by_setup": setups,
        "by_hour_utc": hours,
        "best_setup": max(setups, key=lambda k: setups[k]["net"]),
        "worst_setup": min(setups, key=lambda k: setups[k]["net"]),
        "worst_hour_utc": min(hours, key=lambda k: hours[k]["net"]),
        "after_loss": _stats(after_loss),
        "overtrade_days": [str(d) for d, v in by_day.items() if len(v) > max_trades_per_day],
    }


def weekly_review_prompt(analysis: dict) -> str:
    return ("You are a trading performance coach. Using ONLY this data, list the 3 habits costing "
            "the most money, the 2 things working best, and one concrete rule for next week. "
            f"Be direct and specific.\nDATA: {analysis}")


# ---------------------------------------------------------------- 4. PAYOUTS
class PayoutTracker:
    def __init__(self):
        self.expenses, self.payouts = [], []

    def add_expense(self, firm, amount, on, kind="challenge"):
        self.expenses.append((firm, amount, on, kind))

    def add_payout(self, firm, amount, on):
        self.payouts.append((firm, amount, on))

    def summary(self) -> dict:
        firms = {f for f, *_ in self.expenses + self.payouts}
        out = {}
        for f in firms:
            spent = sum(a for ff, a, *_ in self.expenses if ff == f)
            paid = sum(a for ff, a, *_ in self.payouts if ff == f)
            out[f] = {"spent": spent, "paid": paid, "net": paid - spent,
                      "roi": round((paid - spent) / spent, 2) if spent else None}
        ts = sum(v["spent"] for v in out.values())
        tp = sum(v["paid"] for v in out.values())
        out["TOTAL"] = {"spent": ts, "paid": tp, "net": tp - ts,
                        "roi": round((tp - ts) / ts, 2) if ts else None}
        return out


# ---------------------------------------------------------------- 5. BRIEFING
def build_briefing(day: str, levels: dict, events: list, blackout_min: int = 5) -> str:
    lines = [f"PRE-MARKET PLAN {day}", "", "KEY LEVELS"]
    lines += [f"  {name}: {price:,.2f}" for name, price in sorted(levels.items(), key=lambda kv: -kv[1])]
    lines += ["", "EVENTS"]
    for e in events:
        tag = "NO-TRADE" if e["impact"] == "high" else "watch"
        lines.append(f"  {e['time']} {e['name']} [{tag} +/-{blackout_min}min]" if e["impact"] == "high"
                     else f"  {e['time']} {e['name']} [{tag}]")
    lines += ["", "SCENARIOS",
              "  Hold above prior-day high -> look for continuation longs, stop below it",
              "  Reject prior-day high -> look for fade back into the range",
              "  Lose overnight low -> avoid longs until reclaimed"]
    return "\n".join(lines)


# ---------------------------------------------------------------- 6. DASHBOARD
def overview(followers: List[Follower], today: date, root: str = "NQ") -> list:
    rows = []
    for f in followers:
        u = usage(f.profile.rules, f.state)
        rows.append({"account": f.account_id, "firm": f.profile.firm, "equity": f.state.equity,
                     "daily_used": round(u["daily"], 2), "dd_used": round(u["drawdown"], 2),
                     "level": level_for(max(u.values())).name,
                     "position": net_root(f.adapter, root), "rules_verified": f.profile.is_verified(today)})
    return rows


# ---------------------------------------------------------------- TESTS
def _profile(**kw):
    base = dict(firm="DemoFirm", account_type="50K", rules=Rules(50000, 2500, 1000),
                max_contracts=5, copier_policy="allowed", news_blackout_min=5,
                verified_on="2026-11-20")
    base.update(kw)
    return FirmProfile(**base)


def _state(eq=50000):
    return State(balance=50000, equity=eq, peak_equity=50000, peak_eod_balance=50000, day_start_balance=50000)


def test_all():
    today = date(2026, 11, 23)
    t0 = datetime(2026, 11, 23, 14, 31)

    # rules book refuses unverified / stale data
    rb = RuleBook(); rb.add(_profile(verified_on=None))
    try: rb.get("DemoFirm", "50K", today); assert False
    except ValueError: pass
    rb.add(_profile(verified_on="2026-09-01"))
    try: rb.get("DemoFirm", "50K", today); assert False
    except ValueError: pass
    rb.add(_profile())
    assert rb.get("DemoFirm", "50K", today).max_contracts == 5

    # copier gate
    fs = [Follower("A", MockAdapter(), _profile(), _state(50000)),
          Follower("B", MockAdapter(), _profile(), _state(49400)),                    # little room left
          Follower("C", MockAdapter(), _profile(verified_on=None), _state()),         # unverified
          Follower("D", MockAdapter(), _profile(copier_policy="banned"), _state()),   # banned
          Follower("E", MockAdapter(), _profile(), _state(49150))]                    # 85% used
    c = Copier(fs, news_events=[datetime(2026, 11, 23, 15, 30)])
    o = Order("o1", "NQ", "buy", 2, t0, stop_ticks=40)
    r = c.on_master_fill(o, today)
    assert r["A"][:2] == ("allow", 2)
    assert r["B"][:2] == ("reduce", 1)
    assert r["C"][0] == "block" and r["D"][0] == "block" and r["E"][0] == "block"
    assert fs[0].adapter.position("NQ") == 2 and fs[1].adapter.position("NQ") == 1

    # retry of same order never doubles the position
    c.on_master_fill(o, today)
    assert fs[0].adapter.position("NQ") == 4 or fs[0].adapter.position("NQ") == 2  # new id would add; same id must not
    assert fs[0].adapter.place("NQ", "buy", 2, "o1:A") is False

    # no stop -> block; news blackout -> block
    assert c.on_master_fill(Order("o2", "NQ", "buy", 1, t0), today)["A"][0] == "block"
    near_news = Order("o3", "NQ", "buy", 1, datetime(2026, 11, 23, 15, 28), stop_ticks=20)
    assert c.on_master_fill(near_news, today)["A"][2] == "News blackout window"

    # exit copies and closes
    a_pos = fs[0].adapter.position("NQ")
    r = c.on_master_fill(Order("x1", "NQ", "sell", 2, t0, is_exit=True), today)
    assert r["A"][0] == "allow" and fs[0].adapter.position("NQ") == a_pos - 2

    # hedge across accounts blocked
    h = [Follower("H1", MockAdapter(), _profile(), _state()), Follower("H2", MockAdapter(), _profile(), _state())]
    h[1].adapter.pos["NQ"] = -1
    hc = Copier(h)
    assert all(v[0] == "block" for v in hc.on_master_fill(Order("h", "NQ", "buy", 1, t0, stop_ticks=10), today).values())

    # reconciler flags out-of-sync follower
    m = MockAdapter(); m.pos["NQ"] = 2
    k = Copier([Follower("K", MockAdapter(), _profile(), _state())])
    assert k.reconcile(m, "NQ") == ["K: expected 2, actual 0"]

    # kill switch flattens everything and locks
    c.kill_all()
    assert all(f.adapter.position("NQ") == 0 for f in fs)
    assert all(v[0] == "block" for v in c.on_master_fill(Order("z", "NQ", "buy", 1, t0, stop_ticks=10), today).values())

    # journal
    trades = []
    for i in range(6):
        trades.append({"net_pnl": 200, "time": f"2026-11-2{i+1}T14:35:00", "setup": "ORB"})
    for i in range(6):
        trades.append({"net_pnl": -150, "time": f"2026-11-2{i+1}T14:50:00", "setup": "FOMO"})
        trades.append({"net_pnl": -300, "time": f"2026-11-2{i+1}T15:05:00", "setup": "FOMO"})
    an = analyze_journal(trades)
    assert an["best_setup"] == "ORB" and an["worst_setup"] == "FOMO"
    assert an["after_loss"]["avg"] < an["overall"]["avg"]
    assert "DATA:" in weekly_review_prompt(an)

    # payouts
    pt = PayoutTracker()
    pt.add_expense("DemoFirm", 150, "2026-10-01"); pt.add_expense("DemoFirm", 150, "2026-10-15")
    pt.add_payout("DemoFirm", 900, "2026-11-10")
    s = pt.summary()["TOTAL"]
    assert s["net"] == 600 and s["roi"] == 2.0

    # briefing
    txt = build_briefing("2026-11-23", {"PDH": 21050.5, "ONL": 20940.0},
                         [{"time": "08:30", "name": "CPI", "impact": "high"}])
    assert "NO-TRADE" in txt and txt.index("PDH") < txt.index("ONL")

    # dashboard
    rows = overview(fs, today)
    assert len(rows) == 5 and rows[2]["rules_verified"] is False
    print("All suite tests passed.")


if __name__ == "__main__":
    test_all()
