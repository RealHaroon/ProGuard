"""Tamper-evident trade ledger prototype (hash-chained, append-only).

Records come from broker API fills, never manual entry. Nothing is edited or
deleted: mistakes are fixed by appending a CORRECTION entry that points at the
original, so the full history always stays visible.
"""
import hashlib
import json
import time
from dataclasses import dataclass, asdict, field
from typing import List, Optional

GENESIS = "0" * 64


def _hash(payload: dict, prev_hash: str) -> str:
    body = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256((prev_hash + body).encode()).hexdigest()


@dataclass(frozen=True)  # frozen: a record object cannot be modified in memory
class Trade:
    account_id: str
    prop_firm: str
    broker_order_id: str      # ID from the broker/exchange, proves where it came from
    symbol: str
    side: str                 # "long" | "short"
    qty: float                # contracts or lots
    entry_time: str           # ISO 8601 UTC
    exit_time: str
    entry_price: float
    exit_price: float
    point_value: float        # $ per 1.0 price move per contract (NQ = 20, MNQ = 2)
    margin_used: float
    commission: float
    fees: float

    @property
    def gross_pnl(self) -> float:
        move = (self.exit_price - self.entry_price) * (1 if self.side == "long" else -1)
        return round(move * self.qty * self.point_value, 2)

    @property
    def net_pnl(self) -> float:
        return round(self.gross_pnl - self.commission - self.fees, 2)

    @property
    def result(self) -> str:
        return "win" if self.net_pnl > 0 else "loss" if self.net_pnl < 0 else "breakeven"


@dataclass(frozen=True)
class Entry:
    seq: int
    kind: str                 # "trade" | "correction"
    recorded_at: float        # server timestamp
    data: dict
    prev_hash: str
    hash: str
    corrects_seq: Optional[int] = None
    reason: str = ""


class Ledger:
    def __init__(self):
        self._entries: List[Entry] = []   # no update/delete methods exist, by design
        self._seen_orders = set()

    def _append(self, kind, data, corrects_seq=None, reason="") -> Entry:
        prev = self._entries[-1].hash if self._entries else GENESIS
        seq = len(self._entries)
        ts = time.time()
        payload = {"seq": seq, "kind": kind, "recorded_at": ts, "data": data,
                   "corrects_seq": corrects_seq, "reason": reason}
        e = Entry(seq, kind, ts, data, prev, _hash(payload, prev), corrects_seq, reason)
        self._entries.append(e)
        return e

    def record_trade(self, t: Trade) -> Entry:
        key = (t.account_id, t.broker_order_id)
        if key in self._seen_orders:
            raise ValueError("Duplicate broker order ID: already recorded")
        self._seen_orders.add(key)
        data = asdict(t)
        data.update(gross_pnl=t.gross_pnl, net_pnl=t.net_pnl, result=t.result)
        return self._append("trade", data)

    def record_correction(self, original_seq: int, new_data: dict, reason: str) -> Entry:
        if not reason:
            raise ValueError("A correction needs a reason")
        if not (0 <= original_seq < len(self._entries)):
            raise ValueError("Original entry does not exist")
        return self._append("correction", new_data, corrects_seq=original_seq, reason=reason)

    def verify(self) -> tuple:
        """Recompute the whole chain. Any edit, deletion or reorder breaks it."""
        prev = GENESIS
        for i, e in enumerate(self._entries):
            payload = {"seq": e.seq, "kind": e.kind, "recorded_at": e.recorded_at, "data": e.data,
                       "corrects_seq": e.corrects_seq, "reason": e.reason}
            if e.seq != i or e.prev_hash != prev or e.hash != _hash(payload, prev):
                return False, i
            prev = e.hash
        return True, None

    def head_hash(self) -> str:
        """Publish/timestamp this externally (e.g. daily) so the ledger owner cannot rewrite history."""
        return self._entries[-1].hash if self._entries else GENESIS

    def summary(self, account_id: Optional[str] = None) -> dict:
        trades = [e.data for e in self._entries if e.kind == "trade"
                  and (account_id is None or e.data["account_id"] == account_id)]
        wins = [t for t in trades if t["net_pnl"] > 0]
        return {
            "trades": len(trades),
            "win_rate": round(len(wins) / len(trades), 3) if trades else 0,
            "net_pnl": round(sum(t["net_pnl"] for t in trades), 2),
            "chain_valid": self.verify()[0],
            "head_hash": self.head_hash(),
        }


# ---------------- tests ----------------
def _trade(oid="A1", **kw):
    base = dict(account_id="FTMO-001", prop_firm="FTMO", broker_order_id=oid, symbol="NQ",
                side="long", qty=2, entry_time="2026-11-23T14:31:05Z", exit_time="2026-11-23T14:44:10Z",
                entry_price=21000.00, exit_price=21010.00, point_value=20.0,
                margin_used=33000.0, commission=4.0, fees=1.5)
    base.update(kw)
    return Trade(**base)


def test_all():
    L = Ledger()
    t = _trade()
    assert t.gross_pnl == 400.0 and t.net_pnl == 394.5 and t.result == "win"
    assert _trade("S1", side="short", exit_price=21010.0).result == "loss"

    L.record_trade(t)
    L.record_trade(_trade("A2", exit_price=20990.0))
    assert L.verify() == (True, None)

    # duplicate broker order rejected
    try:
        L.record_trade(t); assert False
    except ValueError:
        pass

    # correction keeps the original visible
    L.record_correction(0, {"commission": 5.0}, "Broker corrected commission")
    assert len(L._entries) == 3 and L._entries[0].data["commission"] == 4.0
    assert L.verify()[0]

    # tampering with a stored value is detected (simulate attacker bypassing the API)
    original = L._entries[1]
    forged_data = dict(original.data); forged_data["net_pnl"] = 9999.0
    L._entries[1] = Entry(original.seq, original.kind, original.recorded_at, forged_data,
                          original.prev_hash, original.hash)
    assert L.verify() == (False, 1)
    L._entries[1] = original
    assert L.verify()[0]

    # deleting an entry is detected
    removed = L._entries.pop(1)
    assert L.verify()[0] is False
    L._entries.insert(1, removed)

    s = L.summary("FTMO-001")
    assert s["trades"] == 2 and s["chain_valid"]
    print("All ledger tests passed.", s)


if __name__ == "__main__":
    test_all()
