# ProGuard

ProGuard is a prop-firm risk, trade-copying, and journaling demonstration built with React, TypeScript, Express, Firebase, and Vite. The current release is a **single-owner demo** intended for simulated and named broker sandbox environments. It is not approved for live trading.

## Current Safety Boundary

- Demo Mode is enabled unless both server and client configuration explicitly disable it.
- Live broker environments and direct local-bridge execution are blocked in Demo Mode.
- Private API routes require a verified Firebase token matching the configured owner.
- Billing controls are previews and do not activate subscriptions or quotas.
- Market prices, fills, latency, and audit events shown by the demo may be simulated.

See [Phase 1](./docs/roadmap/PHASE_1_SINGLE_USER_DEMO.md) for the active hardening checklist.

## Local Setup

Requirements: Node.js 22 or newer and a Firebase project configured for Authentication and Firestore.

```bash
npm install
cp .env.example .env
npm run dev
```

Configure these values in `.env`:

```dotenv
PROGUARD_DEMO_MODE=true
VITE_PROGUARD_DEMO_MODE=true
PROGUARD_OWNER_UID=your_verified_firebase_uid
FIREBASE_PROJECT_ID=your_firebase_project_id
TRADINGVIEW_WEBHOOK_SECRET=a_random_secret
GEMINI_API_KEY=your_key_if_ai_features_are_needed
```

Use `PROGUARD_OWNER_EMAIL` in addition to, or instead of, the UID when appropriate.
On the first verified owner sign-in, Demo Mode seeds empty Firestore account, payout, and firm-rule collections. Existing collections are never overwritten.

Server authentication uses Firebase Admin with Application Default Credentials. For local development, export `GOOGLE_APPLICATION_CREDENTIALS` with the path to an uncommitted service-account file. Phase 2 multi-user paper-order endpoints live under `/api/v2`; legacy APIs remain restricted to the configured owner. Approved paper orders create a durable execution outbox record and may be resumed with `POST /api/v2/paper-orders/:orderId/reconcile`. Materialized positions are available from `GET /api/v2/paper-positions/:accountId/:symbol`.

Production billing uses authenticated `/api/v2/billing/*` endpoints and the raw-body Stripe webhook at `/api/billing/webhook`. Configure the Stripe secret, webhook secret, and all six Price IDs from `.env.example`; only verified webhook events can change entitlements. See [Billing Authority](./docs/architecture/PHASE_2_BILLING_AUTHORITY.md).

Account lifecycle operations use authenticated `/api/v2/accounts` endpoints. The server validates account settings, enforces subscription quotas, scopes every operation to the verified owner, and archives flat accounts instead of deleting their history. Firestore rules deny direct account writes from browser clients. See [Account Authority](./docs/architecture/PHASE_2_ACCOUNT_AUTHORITY.md).

Operational endpoints include public `GET /api/ready` and internal metrics/reconciliation routes protected by `PROGUARD_INTERNAL_TOKEN`. Deploy the Firestore indexes and scheduler using [Observability and Scheduled Jobs](./docs/operations/OBSERVABILITY_AND_JOBS.md); incident and restore procedures are in the [Recovery Runbook](./docs/operations/INCIDENT_AND_RECOVERY_RUNBOOK.md).

## Verification

```bash
npm run test:core  # dependency-free core domain tests on Node 24+
npm test           # complete TypeScript test suite after npm install
npm run test:rules # execute the Dirty Dozen against the Firestore emulator
npm run lint       # TypeScript checking
npm run build      # production client build
npm run reset:demo # back up local state and restore built-in demo seed data
```

## Structure

- `src/components/`: application views and interaction flows.
- `src/engine/`: risk, copier, ledger, templates, parsing, and time logic.
- `src/services/`: Firebase synchronization, API client, and browser broker routing.
- `src/hooks/`: owner-workspace synchronization and reusable React behavior.
- `server/routes/`: extracted HTTP route modules.
- `server/`: server adapters, authentication, validation, persistent demo state, AI, and news services.
- `tests/`: automated domain and safety tests.
- `docs/roadmap/`: staged path from the current demo to production.

Use the [single-user demo script](./docs/DEMO_SCRIPT.md) for a repeatable walkthrough and failure checks.
For a containerized hosted demo, follow the [hosting guide](./docs/HOSTING.md).

## Data and Execution Authority

Read [Demo State Authority](./docs/architecture/DEMO_STATE_AUTHORITY.md) before changing account, order, position, billing, or audit behavior.
The Phase 2 server boundary is documented in [Paper-Order Authority](./docs/architecture/PHASE_2_PAPER_ORDER_AUTHORITY.md).
Fill-driven production balances, positions, and risk status are documented in [Account Financial Authority](./docs/architecture/PHASE_2_ACCOUNT_FINANCIAL_AUTHORITY.md).
Process-local broker, watchdog, cloud-enforcer, and private event state is partitioned as described in [Tenant Runtime Isolation](./docs/architecture/PHASE_2_TENANT_RUNTIME_ISOLATION.md).
Firestore snapshots, encrypted recovery metadata, and distributed safety-worker leases are described in [Durable Runtime Coordination](./docs/architecture/PHASE_2_DURABLE_RUNTIME_COORDINATION.md).
Owner-scoped template catalogs, account bindings, and session locks are described in [Tenant Risk-Policy Authority](./docs/architecture/PHASE_2_TENANT_RISK_POLICY.md).
Transactional owner-scoped discipline records and tamper verification are described in [Immutable Tenant Audit Authority](./docs/architecture/PHASE_2_IMMUTABLE_AUDIT_AUTHORITY.md).
Encrypted webhook, Telegram, SMS, and voice configuration is described in [Tenant Alert-Channel Security](./docs/architecture/PHASE_2_TENANT_ALERT_SECURITY.md).
Idempotent queued delivery, channel checkpoints, retries, and dead-letter handling are described in [Durable Alert Delivery](./docs/architecture/PHASE_2_DURABLE_ALERT_DELIVERY.md).
