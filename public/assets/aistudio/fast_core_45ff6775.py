"""Low-latency protection core + TradingView webhook gate + adapter conformance suite.

HOT PATH design: every threshold is precomputed, so each tick costs a few arithmetic
operations per account (O(1)). Flatten orders go out in PARALLEL (thread pool) so total
close time is about the slowest broker call, not the sum. Every decision is timed.
"""
import hmac
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, date
from typing import Callable, List, Dict

from risk_engine import Rules, State, drawdown_floor
from proguard_suite import Copier, Order, MockAdapter, Follower, FirmProfile


# ------------------------------------------------ latency measurement
class LatencyStats:
    def __init__(self):
        self.ns: List[int] = []

    def add(self, v: int):
        self.ns.append(v)

    def report(self) -> dict:
        if not self.ns:
            return {"count": 0}
        s = sorted(self.ns)
        pick = lambda p: s[min(len(s) - 1, int(p / 100 * len(s)))] / 1000
        return {"count": len(s), "p50_us": round(pick(50), 1), "p99_us": round(pick(99), 1),
                "max_us": round(s[-1] / 1000, 1)}


# ------------------------------------------------ hot path
@dataclass
class HotAccount:
    account_id: str
    rules: Rules
    state: State
    flatten_fn: Callable[[str], None]
    position: int = 0
    avg_price: float = 0.0
    point_value: float = 20.0
    safety: float = 0.85          # flatten when 85% of the tighter limit is used
    triggered: bool = False

    def __post_init__(self):
        self._retrigger()

    def _retrigger(self):
        r, s = self.rules, self.state
        dd_trig = drawdown_floor(r, s) + (1 - self.safety) * r.max_drawdown
        daily_trig = (s.day_start_balance - r.daily_loss_limit) + (1 - self.safety) * r.daily_loss_limit
        self.trigger = max(dd_trig, daily_trig)     # flatten when equity <= this

    def check(self, price: float) -> bool:
        eq = self.state.balance + self.position * (price - self.avg_price) * self.point_value
        self.state.equity = eq
        if eq > self.state.peak_equity:             # trailing drawdown ratchets up
            self.state.peak_equity = eq
            self._retrigger()
        if not self.triggered and eq <= self.trigger:
            self.triggered = True                   # fire once only
            return True
        return False


class FastGuard:
    def __init__(self, accounts: List[HotAccount], workers: int = 32):
        self.accounts = accounts
        self.pool = ThreadPoolExecutor(workers)
        self.decision = LatencyStats()      # tick received -> breach decision
        self.flatten_done = LatencyStats()  # tick received -> that account's flatten call returned
        self.futures = []

    def on_tick(self, price: float, t0_ns: int = 0):
        t0 = t0_ns or time.perf_counter_ns()
        for a in self.accounts:
            if a.check(price):
                self.decision.add(time.perf_counter_ns() - t0)
                self.futures.append(self.pool.submit(self._flatten, a, t0))

    def _flatten(self, a: HotAccount, t0: int):
        a.flatten_fn(a.account_id)
        self.flatten_done.add(time.perf_counter_ns() - t0)

    def wait(self):
        for f in self.futures:
            f.result()


# ------------------------------------------------ TradingView webhook through the rules gate
ACTIONS = {"buy": ("buy", False), "sell": ("sell", False),
           "exit_long": ("sell", True), "exit_short": ("buy", True)}


def handle_webhook(payload: dict, secret: str, copier: Copier, today: date, now: datetime = None) -> dict:
    if not hmac.compare_digest(str(payload.get("secret", "")), secret):
        return {"status": "rejected", "reason": "bad secret"}
    missing = [k for k in ("id", "symbol", "action", "qty") if k not in payload]
    if missing or payload["action"] not in ACTIONS:
        return {"status": "rejected", "reason": f"invalid payload {missing or payload.get('action')}"}
    side, is_exit = ACTIONS[payload["action"]]
    order = Order(str(payload["id"]), payload["symbol"], side, int(payload["qty"]), now or datetime.utcnow(),
                  stop_ticks=payload.get("stop_ticks"), tick_value=float(payload.get("tick_value", 5.0)),
                  is_exit=is_exit)
    return {"status": "processed", "results": copier.on_master_fill(order, today)}   # same gate as manual trades


# ------------------------------------------------ adapter conformance suite
def run_conformance(make_adapter: Callable) -> List[str]:
    """Every real broker adapter (Tradovate, Rithmic, MT5...) must pass this before touching an account."""
    fails = []
    a = make_adapter()
    if a.position("NQ") != 0:
        fails.append("new adapter must start flat")
    a.place("NQ", "buy", 2, "id1")
    if a.position("NQ") != 2:
        fails.append("buy did not open position")
    again = a.place("NQ", "buy", 2, "id1")
    if again is not False or a.position("NQ") != 2:
        fails.append("retry with same order id must be ignored (idempotency)")
    a.place("NQ", "sell", 1, "id2")
    if a.position("NQ") != 1:
        fails.append("sell did not reduce position")
    a.flatten()
    if a.position("NQ") != 0:
        fails.append("flatten did not close everything")
    return fails


# ------------------------------------------------ tests + benchmark
def _acct(i, flatten, pos=2):
    s = State(50000, 50000, 50000, 50000, 50000)
    return HotAccount(f"ACC{i}", Rules(50000, 2500, 1000), s, flatten, position=pos, avg_price=21000.0)


def test_all():
    # trigger maths: daily limit is tighter -> flatten at equity 49,150 -> price <= 20,978.75
    a = _acct(1, lambda _: None)
    assert a.trigger == 49150.0
    assert a.check(20990.0) is False and a.check(20978.0) is True and a.check(20900.0) is False  # fires once

    # trailing: after a big run-up the floor locks at start, so protection moves up with the account
    b = _acct(2, lambda _: None)
    assert b.check(21100.0) is False and b.trigger == 50375.0
    assert b.check(21005.0) is True

    # parallel flatten: 10 accounts x 30ms broker call finishes far faster than 300ms sequential
    done = []
    def slow_flatten(acct_id):
        time.sleep(0.03); done.append(acct_id)
    g = FastGuard([_acct(i, slow_flatten) for i in range(10)])
    t = time.perf_counter()
    g.on_tick(20900.0); g.on_tick(20890.0)          # second tick must NOT flatten again
    g.wait()
    elapsed = time.perf_counter() - t
    assert len(done) == 10 and elapsed < 0.15, elapsed
    assert g.decision.report()["p99_us"] < 20000

    # webhook goes through the same gate
    prof = FirmProfile("DemoFirm", "50K", Rules(50000, 2500, 1000), 5, "allowed", verified_on="2026-11-22")
    f = Follower("A", MockAdapter(), prof, State(50000, 50000, 50000, 50000, 50000))
    c = Copier([f]); today = date(2026, 11, 23); now = datetime(2026, 11, 23, 14, 31)
    ok = {"secret": "s3", "id": "w1", "symbol": "NQ", "action": "buy", "qty": 1, "stop_ticks": 20}
    assert handle_webhook(ok, "s3", c, today, now)["results"]["A"][0] == "allow"
    assert handle_webhook({**ok, "secret": "bad"}, "s3", c, today, now)["status"] == "rejected"
    nostop = {**ok, "id": "w2"}; nostop.pop("stop_ticks")
    assert handle_webhook(nostop, "s3", c, today, now)["results"]["A"][0] == "block"   # alert cannot bypass the rules
    assert handle_webhook({"secret": "s3", "id": "w3"}, "s3", c, today, now)["status"] == "rejected"

    # conformance: good adapter passes, a non-idempotent one is caught
    assert run_conformance(MockAdapter) == []
    class Bad(MockAdapter):
        def place(self, symbol, side, qty, order_id):
            self.pos[symbol] += qty if side == "buy" else -qty
            return True
    assert any("idempotency" in x for x in run_conformance(Bad))
    print("All fast-core tests passed.")


def benchmark(n_accounts=50, ticks=3000):
    accts = []
    for i in range(n_accounts):
        s = State(50000, 50000, 50000, 50000, 50000)
        accts.append(HotAccount(f"B{i}", Rules(50000, 2500, 1000), s, lambda _: None, position=2, avg_price=21000.0))
    st = LatencyStats()
    price = 21000.0
    for k in range(ticks):
        price = 21000.0 + (k % 7) * 0.25
        t0 = time.perf_counter_ns()
        for a in accts:
            a.check(price)
        st.add(time.perf_counter_ns() - t0)
    return st.report()


if __name__ == "__main__":
    test_all()
    print("Benchmark, 50 accounts per tick (in-process, excludes network):", benchmark())
