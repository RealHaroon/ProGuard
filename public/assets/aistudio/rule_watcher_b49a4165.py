"""Rule-change watcher prototype.

Polls each firm's official rules/FAQ pages, detects any change (added OR removed
text), instantly quarantines that firm's profiles so the copier blocks NEW entries,
then waits for a human reviewer to confirm the new rules before resuming.
Exits and the auto-flatten protection keep running during quarantine.
"""
import difflib
import hashlib
import re
import time
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Callable, Dict, List

from proguard_suite import RuleBook


@dataclass
class Source:
    firm: str
    url: str
    ignore: List[str] = field(default_factory=list)   # regexes for dynamic junk (dates, counters)


@dataclass
class Change:
    id: int
    firm: str
    url: str
    added: List[str]
    removed: List[str]
    detected_at: float
    status: str = "pending"      # pending | approved
    reviewer: str = ""


def normalize(text: str, ignore: List[str]) -> List[str]:
    for pat in ignore:
        text = re.sub(pat, "", text)
    return [ln.strip() for ln in text.splitlines() if ln.strip()]


class RuleWatcher:
    FAIL_LIMIT = 3   # consecutive fetch failures before we stop trusting the rules

    def __init__(self, book: RuleBook, sources: List[Source], fetcher: Callable[[str], str],
                 notify: Callable[[str, str], None], clock: Callable[[], float] = time.time):
        self.book, self.sources, self.fetch, self.notify, self.clock = book, sources, fetcher, notify, clock
        self.snap: Dict[str, List[str]] = {}
        self.fails: Dict[str, int] = {}
        self.changes: List[Change] = []
        self.audit: List[str] = []

    def _profiles(self, firm):
        return [p for p in self.book._p.values() if p.firm == firm]

    def _quarantine(self, firm, why):
        for p in self._profiles(firm):
            p.verified_on = None    # copier gate now blocks new entries for this firm
        self.notify(firm, f"{firm}: new entries paused. {why}")
        self.audit.append(f"{datetime.fromtimestamp(self.clock()).isoformat()} QUARANTINE {firm}: {why}")

    def check_once(self) -> List[Change]:
        found = []
        for s in self.sources:
            try:
                lines = normalize(self.fetch(s.url), s.ignore)
                self.fails[s.url] = 0
            except Exception:
                self.fails[s.url] = self.fails.get(s.url, 0) + 1
                if self.fails[s.url] == self.FAIL_LIMIT:
                    self._quarantine(s.firm, "Cannot reach the firm's rules page, rules cannot be confirmed.")
                continue
            old = self.snap.get(s.url)
            self.snap[s.url] = lines
            if old is None or old == lines:
                continue
            added, removed = [], []
            for d in difflib.ndiff(old, lines):
                if d.startswith("+ "):
                    added.append(d[2:])
                elif d.startswith("- "):
                    removed.append(d[2:])
            ch = Change(len(self.changes) + 1, s.firm, s.url, added, removed, self.clock())
            self.changes.append(ch)
            found.append(ch)
            self._quarantine(s.firm, f"Rule page changed ({len(added)} added, {len(removed)} removed). Review required.")
        return found

    def run(self, interval_sec: float = 15, stop: Callable[[], bool] = lambda: False):
        while not stop():
            self.check_once()
            time.sleep(interval_sec)

    def pending(self) -> List[Change]:
        return [c for c in self.changes if c.status == "pending"]

    def approve(self, change_id: int, reviewer: str, updates: Dict[str, dict], today: date):
        """updates: {account_type: {"max_contracts": 3, ...}}. A human supplies the confirmed values."""
        ch = next(c for c in self.changes if c.id == change_id)
        for p in self._profiles(ch.firm):
            for k, v in updates.get(p.account_type, {}).items():
                if hasattr(p.rules, k):
                    setattr(p.rules, k, v)
                else:
                    setattr(p, k, v)
            p.verified_on = today.isoformat()
        ch.status, ch.reviewer = "approved", reviewer
        self.notify(ch.firm, f"{ch.firm}: rules confirmed by {reviewer}. Trading resumed.")
        self.audit.append(f"APPROVE change {ch.id} by {reviewer}")


# ---------------- tests ----------------
def test_all():
    from datetime import datetime as dt
    from proguard_suite import (FirmProfile, Rules, Copier, Follower, MockAdapter, Order, State)

    today = date(2026, 11, 23)
    prof = FirmProfile("DemoFirm", "50K", Rules(50000, 2500, 1000), max_contracts=5,
                       copier_policy="allowed", verified_on="2026-11-22")
    book = RuleBook(); book.add(prof)
    page = {"text": "Max contracts: 5\nDaily loss: 1000\nCopying allowed\nUpdated 11:00:01"}
    alerts = []
    now = {"t": 1000.0}
    w = RuleWatcher(book, [Source("DemoFirm", "https://demo/rules", ignore=[r"Updated \d\d:\d\d:\d\d"])],
                    lambda url: page["text"], lambda f, m: alerts.append((f, m)), clock=lambda: now["t"])

    assert w.check_once() == []                               # baseline stored
    page["text"] = page["text"].replace("11:00:01", "11:00:09")
    assert w.check_once() == [] and prof.is_verified(today)   # dynamic timestamp ignored, no false alarm

    # a rule is REMOVED and another ADDED
    page["text"] = "Max contracts: 5\nDaily loss: 1000\nNo copying across firms\nUpdated 11:05:00"
    ch = w.check_once()
    assert len(ch) == 1 and "Copying allowed" in ch[0].removed and "No copying across firms" in ch[0].added
    assert not prof.is_verified(today) and alerts

    # copier immediately blocks new entries but still lets exits through
    f = Follower("A", MockAdapter(), prof, State(50000, 50000, 50000, 50000, 50000))
    c = Copier([f]); t0 = dt(2026, 11, 23, 14, 31)
    assert c.on_master_fill(Order("e1", "NQ", "buy", 1, t0, stop_ticks=20), today)["A"][0] == "block"
    f.adapter.pos["NQ"] = 1
    assert c.on_master_fill(Order("x1", "NQ", "sell", 1, t0, is_exit=True), today)["A"][0] == "allow"

    # human confirms the new values -> resume with updated rules
    w.approve(ch[0].id, "analyst_1", {"50K": {"max_contracts": 3, "copier_policy": "banned"}}, today)
    assert prof.is_verified(today) and prof.max_contracts == 3 and not w.pending()
    assert c.on_master_fill(Order("e2", "NQ", "buy", 1, t0, stop_ticks=20), today)["A"][0] == "block"  # now banned

    # unreachable rules page -> fail safe
    prof.verified_on = "2026-11-22"
    def boom(url): raise ConnectionError()
    w.fetch = boom
    for _ in range(3): w.check_once()
    assert not prof.is_verified(today)
    assert any("QUARANTINE" in a for a in w.audit)
    print("All rule-watcher tests passed.")


if __name__ == "__main__":
    test_all()
