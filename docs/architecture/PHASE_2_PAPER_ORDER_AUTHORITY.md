# Phase 2 Paper-Order Authority

## Request Boundary

Firebase Admin verifies every private bearer token, including revocation status. Demo Mode still requires the configured owner. With Demo Mode disabled, only `/api/v2/*` is multi-user; legacy APIs remain owner-restricted until their process-global state is partitioned.

The paper-order API derives `ownerUid` exclusively from the verified token. It does not accept owner identity, quote price, quote timestamp, quantity limits, or account status from the client.

## Durable Records

Firestore Admin transactions maintain four server-only collections beneath each user:

- `paperOrders/{orderId}`: current materialized order state and optimistic version.
- `orderIdempotency/{sha256}`: unique mapping from an idempotency key to an order.
- `paperOrderEvents/{sha256}`: append-only lifecycle events used for reconstruction and audit.
- `paperOrderOutbox/{sha256}`: leased execution work created atomically with risk approval.

Client Firestore rules do not grant access to these collections. Access is through authenticated `/api/v2/paper-orders` endpoints.

## Risk Inputs

The server loads the user-owned account, contract limit, instrument, and status from Firestore. It then applies the server quote, five-second freshness limit, 20-basis-point price collar, futures session window, and account kill-switch state before producing `RISK_APPROVED` or `REJECTED`.

`/api/v2/events` delivers updates only to connections sharing the verified UID. This stream is advisory; Firestore order and event documents remain authoritative after reconnects.

## Paper Execution

Risk approval and its outbox message commit in the same transaction. A worker leases that message, advances the simulated order through `SENT`, `ACKNOWLEDGED`, and `FILLED`, then marks the message complete. Failures remain durable with exponential retry backoff and move to `DEAD` after five attempts. An authenticated reconciliation endpoint can resume eligible work after a process restart.
