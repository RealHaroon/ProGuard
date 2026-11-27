"""Prop-firm risk engine prototype: drawdown calculators + tiered emergency notices.

Educational prototype. Prop firms calculate on their own servers, so always keep
a safety buffer and treat the firm's dashboard as the source of truth.
"""
from dataclasses import dataclass, field
from enum import Enum


class Level(Enum):
    OK = 0
    WARNING = 1      # 70% of a limit used
    EMERGENCY = 2    # 80%: emergency notice, auto-close is coming
    FINAL = 3        # 85%: final countdown, then flatten
    HARD = 4         # 92%: flatten immediately, no countdown


THRESHOLDS = [(0.92, Level.HARD), (0.85, Level.FINAL), (0.80, Level.EMERGENCY), (0.70, Level.WARNING)]


@dataclass
class Rules:
    start_balance: float
    max_drawdown: float
    daily_loss_limit: float
    dd_type: str = "trailing_intraday"   # static | trailing_intraday | trailing_eod
    lock_at_start: bool = True           # trailing floor stops rising once it reaches start balance
    daily_basis: str = "equity"          # equity | balance


@dataclass
class State:
    balance: float            # closed-trade balance
    equity: float             # balance + floating P&L
    peak_equity: float        # highest intraday equity seen
    peak_eod_balance: float   # highest end-of-day balance seen
    day_start_balance: float  # balance at the day's reset time


def drawdown_floor(r: Rules, s: State) -> float:
    """Account value below which the max-drawdown rule is breached."""
    if r.dd_type == "static":
        return r.start_balance - r.max_drawdown
    peak = s.peak_equity if r.dd_type == "trailing_intraday" else s.peak_eod_balance
    floor = peak - r.max_drawdown
    if r.lock_at_start:
        floor = min(floor, r.start_balance)
    return floor


def daily_floor(r: Rules, s: State) -> float:
    return s.day_start_balance - r.daily_loss_limit


def usage(r: Rules, s: State) -> dict:
    """Fraction (0..1+) of each limit already used."""
    dd_floor = drawdown_floor(r, s)
    dd_used = (s.equity - 0) and (1 - (s.equity - dd_floor) / r.max_drawdown)
    current = s.equity if r.daily_basis == "equity" else s.balance
    daily_used = (s.day_start_balance - current) / r.daily_loss_limit
    return {"drawdown": max(dd_used, 0.0), "daily": max(daily_used, 0.0)}


def level_for(fraction: float) -> Level:
    for cutoff, lvl in THRESHOLDS:
        if fraction >= cutoff:
            return lvl
    return Level.OK


@dataclass
class Notice:
    level: Level
    message: str
    flatten_now: bool = False
    countdown_sec: int = 0


@dataclass
class Monitor:
    rules: Rules
    sent: set = field(default_factory=set)   # avoid spamming the same level

    def check(self, s: State, stale_feed: bool = False) -> list:
        notices = []
        if stale_feed:
            return [Notice(Level.EMERGENCY, "Data feed stale: new entries blocked until restored.")]

        u = usage(self.rules, s)
        worst_name, worst = max(u.items(), key=lambda kv: kv[1])
        lvl = level_for(worst)
        if lvl == Level.OK:
            self.sent.clear()
            return notices

        dd_room = s.equity - drawdown_floor(self.rules, s)
        d_room = (s.equity if self.rules.daily_basis == "equity" else s.balance) - daily_floor(self.rules, s)
        room = min(dd_room, d_room)
        key = (worst_name, lvl)

        if lvl == Level.WARNING and key not in self.sent:
            notices.append(Notice(lvl, f"WARNING: {worst:.0%} of {worst_name} limit used. ${room:,.0f} left."))
        elif lvl == Level.EMERGENCY and key not in self.sent:
            notices.append(Notice(lvl,
                f"EMERGENCY NOTICE: {worst:.0%} of {worst_name} limit used. ${room:,.0f} left. "
                "New entries blocked. Auto-close triggers at 85%. Reduce or close now."))
        elif lvl == Level.FINAL and key not in self.sent:
            notices.append(Notice(lvl,
                f"FINAL NOTICE: auto-closing all positions in 5 seconds. ({worst:.0%} of {worst_name}).",
                flatten_now=True, countdown_sec=5))
        elif lvl == Level.HARD:
            notices.append(Notice(lvl,
                f"LIMIT PROTECTION: {worst:.0%} of {worst_name} used. Closing all positions NOW.",
                flatten_now=True, countdown_sec=0))
        self.sent.add(key)
        return notices



# ---------------- early close + watchdog ----------------
from collections import deque


def predictive_close(room_dollars: float, loss_per_sec: float, horizon_sec: float = 10) -> bool:
    """Close now if, at the current loss speed, the limit would be hit within the horizon."""
    return loss_per_sec > 0 and (room_dollars / loss_per_sec) <= horizon_sec


class SpeedTracker:
    """Measures how fast equity is falling over a short rolling window."""
    def __init__(self, window_sec: float = 5):
        self.window = window_sec
        self.points = deque()  # (timestamp, equity)

    def update(self, ts: float, equity: float) -> float:
        self.points.append((ts, equity))
        while self.points and ts - self.points[0][0] > self.window:
            self.points.popleft()
        t0, e0 = self.points[0]
        dt = ts - t0
        return max((e0 - equity) / dt, 0.0) if dt > 0 else 0.0  # dollars lost per second


class Watchdog:
    """Runs server-side. If the trader's app stops sending heartbeats while
    positions are open, flatten after a short grace period."""
    def __init__(self, grace_sec: float = 8):
        self.grace = grace_sec
        self.last_beat = None

    def heartbeat(self, ts: float):
        self.last_beat = ts

    def should_flatten(self, ts: float, open_positions: int) -> bool:
        if open_positions == 0 or self.last_beat is None:
            return False
        return ts - self.last_beat > self.grace

# ---------------- tests ----------------
def _state(equity, **kw):
    base = dict(balance=50000, equity=equity, peak_equity=50000, peak_eod_balance=50000, day_start_balance=50000)
    base.update(kw)
    return State(**base)


def test_all():
    r = Rules(start_balance=50000, max_drawdown=2500, daily_loss_limit=1000)

    # static floor
    assert drawdown_floor(Rules(50000, 2500, 1000, dd_type="static"), _state(50000)) == 47500

    # trailing intraday ratchets with peak, capped at start balance when locked
    assert drawdown_floor(r, _state(51000, peak_equity=51000)) == 48500
    assert drawdown_floor(r, _state(53000, peak_equity=53000)) == 50000   # locked at start

    # EOD trailing ignores intraday peak
    eod = Rules(50000, 2500, 1000, dd_type="trailing_eod")
    assert drawdown_floor(eod, _state(51000, peak_equity=51000, peak_eod_balance=50000)) == 47500

    # escalation ladder (daily limit is the tighter one here: $1000)
    m = Monitor(r)
    assert m.check(_state(49500)) == []                                    # 50% used
    assert m.check(_state(49300))[0].level == Level.WARNING               # 70%
    n = m.check(_state(49200))[0]; assert n.level == Level.EMERGENCY and not n.flatten_now  # 80%
    n = m.check(_state(49150))[0]; assert n.level == Level.FINAL and n.flatten_now and n.countdown_sec == 5
    n = m.check(_state(49070))[0]; assert n.level == Level.HARD and n.countdown_sec == 0

    # no duplicate spam at same level
    m2 = Monitor(r)
    assert len(m2.check(_state(49300))) == 1
    assert m2.check(_state(49295)) == []

    # stale feed blocks entries
    assert "stale" in Monitor(r).check(_state(50000), stale_feed=True)[0].message

    # speed-based early close
    assert predictive_close(room_dollars=300, loss_per_sec=50) is True     # 6s to limit
    assert predictive_close(room_dollars=300, loss_per_sec=5) is False     # 60s to limit
    assert predictive_close(room_dollars=300, loss_per_sec=0) is False
    tr = SpeedTracker(window_sec=5)
    tr.update(0, 50000)
    assert round(tr.update(2, 49900), 1) == 50.0                           # $50/sec drop

    # watchdog: trader app disappears with open positions
    w = Watchdog(grace_sec=8)
    w.heartbeat(100)
    assert w.should_flatten(105, open_positions=2) is False
    assert w.should_flatten(109, open_positions=2) is True
    assert w.should_flatten(109, open_positions=0) is False
    print("All tests passed.")


if __name__ == "__main__":
    test_all()
