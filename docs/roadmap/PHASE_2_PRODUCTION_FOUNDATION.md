# Phase 2: Production Foundation and Paper Trading

## Objective

Build a multi-user, production-grade paper-trading service. The server becomes authoritative for identity, tenancy, risk, orders, positions, entitlements, and audit records.

## Architecture Work

- [ ] Verify Firebase ID tokens with Firebase Admin on every private request.
- [ ] Derive `uid` from the verified token and enforce object-level ownership.
- [ ] Partition every record, stream, job, cache, and broker session by user and account.
- [ ] Replace `.proguard-server-state.json` and process memory with durable storage.
- [ ] Move timers to durable scheduled jobs or task queues.
- [ ] Create authenticated, user-scoped event delivery.
- [ ] Store secrets in a managed secret service and broker credentials with managed encryption.

## Trading Domain

- [ ] Implement the durable order states `RECEIVED`, `RISK_APPROVED`, `SENT`, `ACKNOWLEDGED`, `PARTIALLY_FILLED`, `FILLED`, `REJECTED`, and `CANCELED`.
- [ ] Persist idempotency keys and enforce uniqueness.
- [ ] Add server-side risk evaluation, kill switch, quantity limits, price collars, session checks, and stale-quote rejection.
- [ ] Reconcile orders and positions after retries, disconnects, and restarts.
- [ ] Use an outbox or queue so database state and execution requests cannot diverge silently.
- [ ] Generate audit and ledger events on the server.

## Accounts and Billing

- [ ] Prevent clients from writing plan or subscription fields.
- [ ] Create Stripe customers and checkout sessions for authenticated users.
- [ ] Verify Stripe webhook signatures from the raw body.
- [ ] Process subscription events idempotently and derive entitlements server-side.
- [ ] Enforce account and feature limits in the API, not only in the UI.

## Quality and Operations

- [ ] Add API authorization and cross-user isolation tests.
- [ ] Add integration, browser, replay, restart, duplicate-order, and failure-path tests.
- [ ] Establish staging and production projects with separate data and secrets.
- [ ] Add structured logs, request IDs, metrics, alerting, backups, and restore drills.
- [ ] Document incident response, rollback, data retention, and support procedures.

## Exit Criteria

- Cross-user access tests pass for every private resource.
- Paper orders survive duplicate requests, restarts, and delayed events without double execution.
- Billing access changes only from verified provider events.
- Risk and position state can be reconstructed from durable events.
- Staging meets its availability, latency, recovery, and security test targets.
