# PropGuard prototype code
Run all checks: `python run_all_tests.py`   (Python 3.10+, standard library only)

risk_engine.py        drawdown math, alert ladder, predictive close, watchdog
fast_core.py          fast hot path, parallel flatten, webhook gate, adapter conformance suite
propguard_suite.py    rules book, copier, journal, payouts, briefing, dashboard
rule_watcher.py       detects firm rule changes, pauses entries until a human approves
trader_features.py    tilt guard, profit lock, consistency, payout readiness, sizer, flatten countdown
trade_ledger.py       hash-chained trade history
extras.py             pass probability, exposure stress, P&L calendar, consent sharing, alert escalation, AI review prompt, investor page
tradovate_adapter.py  Tradovate connection: NOT tested live, verify against current Tradovate docs
propguard_console.html web and phone console demo (demo data)
Everything uses simulated brokers. Do not connect a real account before demo-account testing.
