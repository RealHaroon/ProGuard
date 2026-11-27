"""Tradovate adapter. WRITTEN FROM THE PUBLIC API AS I KNOW IT AND NOT TESTED LIVE:
verify every endpoint and field against Tradovate's current docs, then run on the DEMO
environment with real credentials before any real account. `http` is injected so
auth, token refresh, and rate limits live in one place you control."""
from typing import Callable, Dict
from proguard_suite import Adapter
from fast_core import run_conformance


class TradovateAdapter(Adapter):
    def __init__(self, http: Callable, account_id: int, account_spec: str, contract_ids: Dict[str, int]):
        self.http, self.account_id, self.spec, self.ids = http, account_id, account_spec, contract_ids
        self.sent = set()   # idempotency guard: a retried order id is never sent twice

    def place(self, symbol: str, side: str, qty: int, order_id: str) -> bool:
        if order_id in self.sent:
            return False
        self.sent.add(order_id)
        self.http("POST", "/order/placeorder", {
            "accountSpec": self.spec, "accountId": self.account_id,
            "action": "Buy" if side == "buy" else "Sell", "symbol": symbol,
            "orderQty": qty, "orderType": "Market", "isAutomated": True, "clOrdId": order_id})
        return True

    def position(self, symbol: str) -> int:
        cid = self.ids.get(symbol)
        rows = self.http("GET", "/position/list", None)
        return sum(r["netPos"] for r in rows if r["contractId"] == cid and r["accountId"] == self.account_id)

    def flatten(self) -> None:
        for cid in self.ids.values():
            self.http("POST", "/order/liquidateposition",
                      {"accountId": self.account_id, "contractId": cid, "admin": False})


class FakeTradovate:
    """Stand-in transport so the adapter logic is tested without network access."""
    def __init__(self):
        self.pos = {}

    def __call__(self, method, path, body):
        if path == "/order/placeorder":
            d = 1 if body["action"] == "Buy" else -1
            self.pos[1] = self.pos.get(1, 0) + d * body["orderQty"]
            return {}
        if path == "/position/list":
            return [{"contractId": c, "accountId": 7, "netPos": n} for c, n in self.pos.items()]
        if path == "/order/liquidateposition":
            self.pos[body["contractId"]] = 0
            return {}
        raise ValueError(path)


if __name__ == "__main__":
    fails = run_conformance(lambda: TradovateAdapter(FakeTradovate(), 7, "DEMO7", {"NQ": 1}))
    assert fails == [], fails
    print("Tradovate adapter passes the conformance suite (fake transport only).")
