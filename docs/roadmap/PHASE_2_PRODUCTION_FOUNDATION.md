# Phase 2: Production Foundation and Paper Trading

## Objective

Build a multi-user, production-grade paper-trading service. The server becomes authoritative for identity, tenancy, risk, orders, positions, entitlements, and audit records.

## Architecture Work

- [x] Verify Firebase ID tokens with Firebase Admin on every private request.
- [x] Derive `uid` from the verified token and enforce object-level ownership for `/api/v2` resources.
- [ ] Partition every record, stream, job, cache, and broker session by user and account.
- [ ] Replace `.proguard-server-state.json` and process memory with durable storage.
- [ ] Move timers to durable scheduled jobs or task queues.
- [x] Create authenticated, user-scoped event delivery for Phase 2 order events.
- [ ] Store secrets in a managed secret service and broker credentials with managed encryption.

### Milestone 1: Server Order Core

- [x] Define the complete paper-order state machine and validated transitions.
- [x] Add a user-scoped order repository contract with optimistic version checks.
- [x] Add idempotent order receipt scoped by owner identity.
- [x] Add server-side quantity, kill-switch, session, stale-quote, and price-collar checks.
- [x] Cover duplicate, partial-fill, terminal-state, conflict, and cross-user repository paths.

### Milestone 2: Authenticated Durable Paper Orders

- [x] Replace manual JWT verification with lazy Firebase Admin verification and revocation checks.
- [x] Preserve single-owner isolation for legacy APIs while enabling multi-user `/api/v2` routes.
- [x] Persist paper orders, idempotency records, and lifecycle events atomically in Firestore.
- [x] Load account ownership and limits from the authenticated user's Firestore partition.
- [x] Use server quotes and expose an authenticated per-user order event stream.
- [x] Add middleware, cross-user, restart-reconstruction, and optimistic-conflict tests.

### Milestone 3: Transactional Paper Execution

- [x] Create the execution outbox atomically with the `RISK_APPROVED` transition.
- [x] Lease messages so concurrent workers cannot process the same attempt.
- [x] Reconcile approved orders through sent, acknowledged, and filled states idempotently.
- [x] Retain failed work with bounded exponential backoff and a dead-letter state.
- [x] Expose an authenticated, user-scoped reconciliation endpoint.
- [x] Test durable claims, duplicate processing, lease exclusion, and failure retention.

### Milestone 4: Authoritative Positions and Fill Ledger

- [x] Materialize user-, account-, and symbol-scoped positions from server fill events.
- [x] Update order, position, and immutable fill records in one Firestore transaction.
- [x] Calculate weighted entry prices, reversals, and realized P&L points server-side.
- [x] Make fill replay idempotent across retries and process restarts.
- [x] Expose authenticated, owner-scoped paper-position reads.
- [x] Test partial fills, reversals, duplicate processing, persistence, and cross-user access.

### Milestone 5: Billing and Entitlement Authority

- [x] Create Stripe customers and Checkout sessions from verified Firebase identities.
- [x] Use configured Stripe Price IDs instead of browser-provided prices or plans.
- [x] Verify webhook signatures against the exact raw request body with replay tolerance.
- [x] Project subscription events into durable, server-only entitlements idempotently.
- [x] Hydrate current Stripe subscription state for out-of-order events and suspend delinquent access.
- [x] Enforce account and paper-trading limits at the production API boundary.
- [x] Test signatures, tampering, event replay, out-of-order delivery, checkout metadata, and limits.

### Milestone 6: Observability and Durable Reconciliation

- [x] Propagate validated request IDs and emit structured JSON request/error logs.
- [x] Record bounded request, latency, memory, and reconciliation metrics.
- [x] Add a public readiness probe backed by a cached Firestore dependency check.
- [x] Protect metrics and scheduler endpoints with a separate constant-time bearer check.
- [x] Discover pending work and expired leases through an indexed Firestore collection-group query.
- [x] Run bounded reconciliation batches without one failed order stopping the remaining work.
- [x] Document scheduler setup, alerts, incident response, rollback, retention, and restore drills.

### Milestone 7: Server-Authoritative Account Management

- [x] Add authenticated, owner-scoped account list, create, update, and archive endpoints.
- [x] Validate account identifiers, financial values, risk settings, brokers, and instruments on the server.
- [x] Enforce subscription account quotas transactionally during account creation.
- [x] Prevent browser clients from writing account documents directly through Firestore rules.
- [x] Route account creation and legacy simulated-state updates through the authenticated API.
- [x] Require flat positions before an account can be archived and retain archived records for auditability.
- [x] Test validation, quota enforcement, duplicate IDs, owner partitioning, updates, and archive safety.

### Milestone 8: Fill-Driven Account Financial State

- [x] Project account balance, equity, peak equity, position, and average price from server fill events.
- [x] Update the order, position, fill ledger, and account financial projection in one transaction.
- [x] Convert realized points to account currency using the server-stored instrument point value.
- [x] Version account financial projections and retain the last applied fill identity.
- [x] Evaluate daily-loss and drawdown status during the fill transaction.
- [x] Force production accounts to start flat and ignore browser-provided financial-state updates.
- [x] Keep full simulated-state mutation available only when the server is explicitly in Demo Mode.
- [x] Test opens, closes, reversals, risk locking, replay identity, and production mutation restrictions.

### Milestone 9: Tenant Runtime Isolation

- [x] Partition primary broker sessions, credentials, adapter instances, and idempotency sets by verified user.
- [x] Partition per-account broker bindings and simulated positions by verified user.
- [x] Partition watchdog state, cloud-account snapshots, counters, and enforcement events by verified user.
- [x] Execute scheduled watchdog and cloud sweeps inside an explicit tenant context.
- [x] Move tenant safety events off the public market stream and onto an authenticated owner-scoped stream.
- [x] Bound registry growth, lazily allocate protocol adapters, and evict only inactive tenant runtimes.
- [x] Close tenant event streams during graceful shutdown.
- [x] Test concurrent context isolation, missing-context failure, capacity limits, and safe idle cleanup.

### Milestone 10: Durable Runtime Coordination

- [x] Persist owner-scoped watchdog, cloud-enforcer, and broker recovery snapshots in Firestore.
- [x] Version runtime snapshots and detect concurrent server write conflicts.
- [x] Hydrate tenant safety state before authenticated runtime requests.
- [x] Checkpoint successful mutations, scheduled safety work, and graceful shutdown state.
- [x] Require a stable 32-byte production key for durable broker credential encryption.
- [x] Restore broker metadata fail-closed with an explicit reconnect requirement.
- [x] Coordinate watchdog and cloud workers through renewable owner-scoped Firestore leases.
- [x] Deny browser access to runtime snapshots and lease documents.
- [x] Test snapshot isolation, optimistic conflicts, lease exclusion, renewal, and expiry takeover.

### Milestone 11: Tenant Risk-Policy Authority

- [x] Move risk-template catalogs, account bindings, and session locks into owner-scoped runtime snapshots.
- [x] Expose risk-template operations only through authenticated multi-user `/api/v2` endpoints.
- [x] Restore each tenant's risk policy before serving reads or mutations.
- [x] Make the cloud enforcer resolve limits from the active tenant's template bindings.
- [x] Validate identifiers, monetary limits, trading windows, symbols, and collection sizes at the server boundary.
- [x] Preserve preset defaults for new tenants while preventing cross-user policy sharing.
- [x] Keep direct browser access to the containing runtime snapshot denied by Firestore rules.
- [x] Test persisted policy recovery, owner isolation, invalid snapshots, and runtime-route selection.

### Milestone 12: Immutable Tenant Audit Authority

- [x] Replace the production shared-file audit chain with owner-scoped Firestore entries and chain heads.
- [x] Serialize concurrent appends transactionally through each owner's head document.
- [x] Preserve SHA-256 sequence, previous-hash, and content-hash verification.
- [x] Maintain trusted chain totals for blocked overrides and estimated losses prevented.
- [x] Expose audit reads, appends, and verification through authenticated `/api/v2/audit-log` endpoints.
- [x] Mark all browser-submitted events as client-originated while retaining trusted server sources internally.
- [x] Deny direct browser access to immutable entries and chain-head documents.
- [x] Test owner isolation, append ordering, summary projection, invalid heads, and tamper detection.

### Milestone 13: Tenant Alert-Channel Security

- [x] Move webhook, Telegram, and phone destinations out of shared local state into owner-scoped runtime snapshots.
- [x] Encrypt every tenant alert destination at rest with the production runtime encryption key.
- [x] Expose configuration and dispatch only through authenticated `/api/v2/alerts` endpoints.
- [x] Return configuration flags and a masked phone preview without returning stored credentials.
- [x] Allow only HTTPS webhook hosts approved by ProGuard or the deployment operator.
- [x] Validate Telegram credentials, E.164 phone numbers, severity, escalation stage, and message bounds.
- [x] Apply per-owner dispatch rate limits and five-second provider timeouts.
- [x] Test input validation, redaction, encrypted snapshot recovery, malformed envelopes, and tenant route selection.

### Milestone 14: Durable Alert Delivery

- [x] Replace request-bound provider calls with owner-scoped Firestore delivery jobs.
- [x] Require request idempotency keys and reject reuse with different alert content.
- [x] Lease delivery attempts transactionally so concurrent workers cannot process the same job.
- [x] Checkpoint successful channels individually and skip them during later retries.
- [x] Retry transient provider failures with bounded exponential backoff and dead-letter permanent failures.
- [x] Reject queued jobs when encrypted channel configuration changes before delivery.
- [x] Add immediate background processing plus an internal scheduler endpoint for restart recovery.
- [x] Deny browser access to delivery jobs and add the required collection-group indexes.
- [x] Test duplicate enqueueing, lease exclusion, partial success, retry recovery, dead-lettering, and due-job discovery.

### Milestone 15: Alert Worker Crash Recovery

- [x] Count expired worker attempts toward the five-attempt delivery limit.
- [x] Recover a fully confirmed final attempt as completed and retain partially confirmed jobs for investigation.

### Milestone 16: Independent Alert Channel Delivery

- [x] Continue delivery to other configured channels after a provider failure.
- [x] Persist rejected channels and retry only outstanding transient failures.

### Milestone 17: Firestore Alert Recovery Integration Test

Run `npm run test:rules` to exercise concurrent enqueue and claim transactions, cross-user access denial, and recovery from a persisted webhook confirmation. The test advances the lease clock and records simulated provider calls. CI runs this scenario alongside the Firestore rules suite.

## Trading Domain

- [x] Implement the durable order states `RECEIVED`, `RISK_APPROVED`, `SENT`, `ACKNOWLEDGED`, `PARTIALLY_FILLED`, `FILLED`, `REJECTED`, and `CANCELED`.
- [x] Persist idempotency keys and enforce uniqueness.
- [x] Add server-side risk evaluation, kill switch, quantity limits, price collars, session checks, and stale-quote rejection.
- [x] Reconcile orders and positions after retries, disconnects, and restarts.
- [x] Use an outbox or queue so database state and execution requests cannot diverge silently.
- [x] Generate audit and ledger events on the server.
- [x] Derive persisted account financial state from durable server fill events.

## Accounts and Billing

- [x] Prevent clients from writing plan or subscription fields.
- [x] Create Stripe customers and checkout sessions for authenticated users.
- [x] Verify Stripe webhook signatures from the raw body.
- [x] Process subscription events idempotently and derive entitlements server-side.
- [x] Enforce account and feature limits in the API, not only in the UI.
- [x] Make account lifecycle mutations server-authoritative and deny direct browser writes.

## Quality and Operations

- [x] Add API authorization and cross-user isolation tests for the Phase 2 boundary.
- [ ] Add integration, browser, replay, restart, duplicate-order, and failure-path tests.
- [ ] Establish staging and production projects with separate data and secrets.
- [ ] Add structured logs, request IDs, metrics, alerting, backups, and restore drills.
- [x] Document incident response, rollback, data retention, and support procedures.

## Exit Criteria

- Cross-user access tests pass for every private resource.
- Paper orders survive duplicate requests, restarts, and delayed events without double execution.
- Billing access changes only from verified provider events.
- Risk and position state can be reconstructed from durable events.
- Staging meets its availability, latency, recovery, and security test targets.
