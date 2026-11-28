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

- [x] Add a persistent `DEMO MODE` indicator and environment configuration.
- [x] Reject live broker environments and production credentials in demo mode.
- [x] Protect every non-public API with a single verified owner identity.
- [x] Remove the default TradingView secret and protect secret rotation.
- [x] Disable fake paid-plan activation and label billing screens as previews.
- [x] Add request validation, safe error responses, and basic rate limits.

### Correctness

- [x] Fix empty Firestore snapshots so local collections clear correctly.
- [x] Define one authoritative state source for accounts, orders, and positions.
- [x] Separate simulated fills from broker-confirmed fills in data types and UI.
- [x] Make timestamps, market-data source, and quote age visible.
- [x] Handle failed and partial actions without silently reporting success.

### Maintainability and Tests

- [x] Extract API routes and services from `server.ts`.
- [x] Extract feature hooks and state providers from `App.tsx`.
- [x] Introduce `RiskService`, `OrderService`, `BrokerAdapter`, and repository interfaces.
- [x] Add unit tests for risk, copier, ledger, templates, CSV parsing, and time zones.
- [x] Turn the Dirty Dozen Firestore cases into emulator tests.
- [x] Add CI for install, type checking, tests, and production build.
- [x] Replace the generic README with accurate setup and demo limitations.

## Deliverables

- [x] Reproducible local and hosted demo definitions.
- [x] Seeded demo workspace and reset command.
- [x] Automated core test suite and CI workflow.
- [x] Demo script covering the complete primary product path.

## Exit Criteria

- [ ] All core tests and Firestore rule tests pass.
- [x] No non-public API mutation bypasses the owner-identity middleware.
- [x] Live execution is technically blocked in Demo Mode.
- [ ] A clean browser completes the full demo without manual data repair.
- [x] Simulated, fallback, and AI-generated information is visibly identified.

## Verification Status

- `npm run test:core`: passing (8 test files).
- Server TypeScript syntax and patch whitespace checks: passing.
- `npm run lint`, `npm run build`, `npm run test:rules`, and the Docker build: pending a successful dependency install; the current workspace has no `node_modules` and package-network access is unavailable.
