# Phase 1: Hardened Single-User Demo

## Objective

Deliver a stable, private demonstration that accurately labels simulated behavior and reliably demonstrates the core ProGuard workflow. This phase does not authorize live trading.

## Product Scope

- One owner account.
- Simulated and broker sandbox environments only.
- Account setup, rules, order risk checks, simulated fills, drawdown monitoring, flattening, and ledger review.
- Clearly labeled optional AI, journal, news, and reporting features.

## Work Items

### Safety and Access

- [ ] Add a persistent `DEMO MODE` indicator and environment configuration.
- [ ] Reject live broker environments and production credentials in demo mode.
- [ ] Protect every non-public API with a single verified owner identity.
- [ ] Remove the default TradingView secret and protect secret rotation.
- [ ] Disable fake paid-plan activation and label billing screens as previews.
- [ ] Add request validation, safe error responses, and basic rate limits.

### Correctness

- [ ] Fix empty Firestore snapshots so local collections clear correctly.
- [ ] Define one authoritative state source for accounts, orders, and positions.
- [ ] Separate simulated fills from broker-confirmed fills in data types and UI.
- [ ] Make timestamps, market-data source, and quote age visible.
- [ ] Handle failed and partial actions without silently reporting success.

### Maintainability and Tests

- [ ] Extract API routes and services from `server.ts`.
- [ ] Extract feature hooks and state providers from `App.tsx`.
- [ ] Introduce `RiskService`, `OrderService`, `BrokerAdapter`, and repository interfaces.
- [ ] Add unit tests for risk, copier, ledger, templates, CSV parsing, and time zones.
- [ ] Turn the Dirty Dozen Firestore cases into emulator tests.
- [ ] Add CI for install, type checking, tests, and production build.
- [ ] Replace the generic README with accurate setup and demo limitations.

## Deliverables

- Reproducible local and hosted demo environments.
- Seeded demo workspace and reset command.
- Automated core test suite and CI report.
- Demo script covering the complete primary product path.

## Exit Criteria

- All core tests and Firestore rule tests pass.
- No API mutation works without the owner identity.
- Live execution is technically blocked.
- A clean browser can complete the full demo without manual data repair.
- Simulated, fallback, and AI-generated information is visibly identified.
