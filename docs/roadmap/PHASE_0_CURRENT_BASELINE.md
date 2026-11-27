# Phase 0: Current Baseline

## Status

ProGuard is a feature-rich prototype and should currently be operated as a single-user demonstration with simulated or sandbox execution. It combines a React/Vite PWA, an Express API, Firebase authentication and Firestore, risk and copier engines, broker adapters, AI features, and a local JSON server-state store.

## Working Capabilities

- Drawdown, daily-loss, safety-buffer, and auto-flatten calculations.
- Copier gates for limits, news windows, stops, and account policies.
- Simulated market data, orders, positions, alerts, and ledger entries.
- Firestore-backed profiles, accounts, payouts, rules, and ledger records.
- Broker adapter prototypes and local bridge support.
- PWA, journaling, templates, news agents, sharing, and AI assistance.

## Known Constraints

- Express APIs do not verify Firebase ID tokens.
- Broker sessions, watchdog state, streams, and durable JSON data are global rather than user-scoped.
- Billing entitlements can be controlled by client state.
- Safety decisions and some flattening behavior depend on the browser.
- The hash chain proves internal consistency, not broker-confirmed execution.
- There is no executable application or Firestore-rules test suite.
- `App.tsx` and `server.ts` contain too many responsibilities.
- Firestore listeners retain stale client data when a collection becomes empty.
- Dependencies are not installed in the current checkout, so build and type-check status is unverified.

## Immediate Operating Rules

- Use simulated or broker demo accounts only.
- Do not store production broker credentials.
- Do not market records as independently verified.
- Do not expose the server publicly without an external access gate.
- Back up the workspace before restructuring large files.

## Exit Criteria

Phase 0 is complete when the team accepts these constraints, freezes live-execution claims, and schedules every Phase 1 release gate.
