"""Gap-fill features found in the review: pass probability, cross-account exposure stress,
P&L calendar, consent-based sharing (replaces any hidden access), alert escalation,
AI rule-review prompt, investor page renderer."""
import hashlib
import html
import random
import secrets
import time
from collections import defaultdict
from dataclasses import replace
from typing import Callable, Dict, List

from proguard_suite import net_root
from risk_engine import usage


# 1. Challenge pass probability (bootstrap simulation from the trader's own trade results)
def pass_probability(trade_pnls, target, max_dd, daily_limit, trades_per_day, max_days, sims=4000, seed=7):
    """Estimate only: assumes future trades resemble past ones and ignores intraday swings."""
    rng, res = random.Random(seed), {"pass": 0, "breach": 0, "timeout": 0}
    for _ in range(sims):
        cum = peak = 0.0
        outcome = "timeout"
        for _d in range(max_days):
            day = sum(rng.choice(trade_pnls) for _ in range(trades_per_day))
            if day <= -daily_limit:
                outcome = "breach"; break
            cum += day
            peak = max(peak, cum)
            if cum <= min(peak - max_dd, 0):      # trailing floor locks at the start balance
                outcome = "breach"; break
            if cum >= target:
                outcome = "pass"; break
        res[outcome] += 1
    return {k: round(v / sims, 3) for k, v in res.items()}


# 2. Cross-account exposure and stress test
def exposure_report(followers, move_points=30, root="NQ", point_value=20.0):
    per, total, at_risk = {}, 0, []
    for f in followers:
        pos = net_root(f.adapter, root)
        total += pos
        s2 = replace(f.state, equity=f.state.equity - abs(pos) * move_points * point_value)  # move AGAINST each position
        worst = max(usage(f.profile.rules, s2).values())
        per[f.account_id] = {"position": pos, "stress_used": round(worst, 2)}
        if worst >= 0.85:
            at_risk.append(f.account_id)
    return {"scenario": f"{move_points} points against every position", "net_contracts": total,
            "per_account": per, "at_risk": at_risk}


# 3. P&L calendar
def pnl_calendar(trades: List[dict]) -> dict:
    cal = defaultdict(lambda: {"net": 0.0, "trades": 0, "wins": 0})
    for t in trades:
        c = cal[t["exit_time"][:10]]
        c["net"] = round(c["net"] + t["net_pnl"], 2)
        c["trades"] += 1
        c["wins"] += t["net_pnl"] > 0
    return dict(sorted(cal.items()))


# 4. Consent-based sharing: scoped, expiring, revocable links, with an audit log the owner can read
class ShareManager:
    def __init__(self):
        self.links, self.audit = {}, []

    def create(self, owner, scopes, ttl_sec, now=None):
        now = now or time.time()
        token = secrets.token_urlsafe(24)
        h = hashlib.sha256(token.encode()).hexdigest()      # only the hash is stored
        self.links[h] = {"id": h[:8], "owner": owner, "scopes": set(scopes), "expires": now + ttl_sec, "revoked": False}
        self.audit.append((now, owner, "create", h[:8], sorted(scopes)))
        return token

    def access(self, token, scope, who, now=None) -> bool:
        now = now or time.time()
        h = hashlib.sha256(token.encode()).hexdigest()
        l = self.links.get(h)
        ok = bool(l) and not l["revoked"] and now < l["expires"] and scope in l["scopes"]
        self.audit.append((now, l["owner"] if l else "unknown", "access_ok" if ok else "access_denied", h[:8], scope, who))
        return ok

    def revoke(self, owner, link_id) -> bool:
        for l in self.links.values():
            if l["id"] == link_id and l["owner"] == owner:
                l["revoked"] = True
                return True
        return False

    def audit_for(self, owner):
        return [a for a in self.audit if a[1] == owner]


# 5. Alert escalation (the auto-close NEVER waits for an acknowledgement; this only informs the trader)
class Notifier:
    def __init__(self, senders: Dict[str, Callable], plan=(("popup", 0), ("push", 15), ("sms", 45), ("call", 90))):
        self.s, self.plan, self.alerts = senders, plan, {}

    def raise_alert(self, aid, msg, now):
        self.alerts[aid] = {"msg": msg, "t0": now, "sent": set(), "acked": False}
        self.tick(now)

    def ack(self, aid):
        self.alerts[aid]["acked"] = True

    def tick(self, now):
        for a in self.alerts.values():
            if a["acked"]:
                continue
            for ch, delay in self.plan:
                if ch not in a["sent"] and now - a["t0"] >= delay:
                    self.s[ch](a["msg"])
                    a["sent"].add(ch)


# 6. AI helper prompt for the human rule reviewer (the AI proposes, a person approves)
def rule_review_prompt(firm, added, removed) -> str:
    return ("A prop firm's rules page changed. Help a human reviewer. For each change output a JSON list of "
            "{field, old, new, quote, confidence}. Quote the exact line you rely on. If a line is unclear write UNCERTAIN. "
            "Never invent numbers.\n" f"FIRM: {firm}\nREMOVED:\n" + "\n".join(removed) + "\nADDED:\n" + "\n".join(added))


# 7. Investor page renderer (static HTML generated from the ledger)
def render_investor_html(owner, summary, trades) -> str:
    badge = "Chain verified" if summary["chain_valid"] else "CHAIN BROKEN"
    rows = "".join(f"<tr><td>{html.escape(str(t['exit_time']))}</td><td>{html.escape(t['symbol'])}</td>"
                   f"<td>{t['qty']}</td><td>{t['net_pnl']}</td></tr>" for t in trades)
    return (f"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            f"<title>Verified record</title><h1>Verified trade record: {html.escape(owner)}</h1>"
            f"<p><b>{badge}</b>. Head hash <code>{summary['head_hash']}</code></p>"
            f"<p>Trades {summary['trades']}. Win rate {summary['win_rate']:.0%}. Net P&amp;L {summary['net_pnl']}</p>"
            f"<table border=1 cellpadding=4><tr><th>Exit</th><th>Symbol</th><th>Qty</th><th>Net</th></tr>{rows}</table>")


def test_all():
    from proguard_suite import FirmProfile, Rules, Follower, MockAdapter
    from risk_engine import State
    from trade_ledger import Ledger, _trade

    assert pass_probability([100] * 5, 500, 2500, 300, 5, 10) == {"pass": 1.0, "breach": 0.0, "timeout": 0.0}
    assert pass_probability([-100] * 5, 500, 2500, 300, 5, 10)["breach"] == 1.0
    mixed = pass_probability([300, -200, 150, -100, 250, -250], 1500, 2500, 1000, 3, 20)
    assert abs(sum(mixed.values()) - 1.0) < 0.01

    def fol(i, rules, pos, bal):
        a = MockAdapter(); a.pos["NQ"] = pos
        p = FirmProfile("Demo", "x", rules, 10, "allowed", verified_on="2026-11-22")
        return Follower(i, a, p, State(bal, bal, bal, bal, bal))
    fs = [fol("A", Rules(50000, 2500, 1000), 2, 50000), fol("B", Rules(100000, 3000, 2000), 3, 100000),
          fol("C", Rules(150000, 4500, 3000), 1, 150000)]
    r = exposure_report(fs, 30)
    assert r["net_contracts"] == 6 and r["at_risk"] == ["A", "B"] and r["per_account"]["C"]["stress_used"] == 0.2

    cal = pnl_calendar([{"exit_time": "2026-11-23T14:00:00Z", "net_pnl": 100}, {"exit_time": "2026-11-23T15:00:00Z", "net_pnl": -40},
                        {"exit_time": "2026-11-24T14:00:00Z", "net_pnl": 60}])
    assert cal["2026-11-23"] == {"net": 60.0, "trades": 2, "wins": 1}

    sm = ShareManager()
    tok = sm.create("trader1", {"history", "summary"}, 3600, now=1000)
    assert sm.access(tok, "history", "investor", now=1100)
    assert not sm.access(tok, "accounts", "investor", now=1100)       # scope not granted
    assert not sm.access("wrong", "history", "stranger", now=1100)
    assert not sm.access(tok, "history", "investor", now=5000)        # expired
    tok2 = sm.create("trader1", {"history"}, 3600, now=1000)
    assert sm.revoke("trader1", sm.links[hashlib.sha256(tok2.encode()).hexdigest()]["id"])
    assert not sm.access(tok2, "history", "investor", now=1100)       # revoked
    assert not sm.revoke("someone_else", "00000000")
    assert any(a[2] == "access_denied" for a in sm.audit_for("trader1"))   # owner can see every attempt

    sent = []
    n = Notifier({c: (lambda m, c=c: sent.append(c)) for c in ("popup", "push", "sms", "call")})
    n.raise_alert("a1", "x", 0); assert sent == ["popup"]
    n.tick(14); assert sent == ["popup"]
    n.tick(16); n.tick(50); assert sent == ["popup", "push", "sms"]
    n.ack("a1"); n.tick(100); assert "call" not in sent
    n.raise_alert("a2", "y", 200); n.tick(300); assert sent.count("call") == 1

    assert "UNCERTAIN" in rule_review_prompt("F", ["Max 3 contracts"], ["Max 5 contracts"])

    L = Ledger(); L.record_trade(_trade("A1"))
    trades = [e.data for e in L._entries]
    page = render_investor_html("<script>x</script>", L.summary(), trades)
    assert "Chain verified" in page and "<script>x" not in page
    print("All extras tests passed.")


if __name__ == "__main__":
    test_all()
