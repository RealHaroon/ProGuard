"""Runs every module's tests. Use this in CI and before every release."""
import importlib

for name in ["risk_engine", "trade_ledger", "proguard_suite", "rule_watcher",
             "trader_features", "fast_core", "extras"]:
    importlib.import_module(name).test_all()

from tradovate_adapter import TradovateAdapter, FakeTradovate
from fast_core import run_conformance
assert run_conformance(lambda: TradovateAdapter(FakeTradovate(), 7, "DEMO7", {"NQ": 1})) == []
print("Tradovate adapter conformance (fake transport) passed.")
print("ALL MODULES PASSED.")
