# Demo State Authority

## Purpose

This document defines which component owns each kind of state during the hardened single-user demo. It prevents the browser, Firestore, and Express process from silently presenting conflicting facts.

## Authority Map

| State | Demo authority | Notes |
| --- | --- | --- |
| Signed-in owner | Firebase Authentication | Private API access requires a verified token matching the configured owner. |
| User profile and saved accounts | Firestore | Empty snapshots must clear client state. |
| Simulated market prices | Express simulation feed | Every frame is labeled `source: simulated`. |
| Risk decisions | `src/engine/` in the browser | Suitable for demonstration only; production moves enforcement server-side. |
| Simulated orders and positions | Express in-memory simulator plus UI projection | Restarting the server resets execution state. |
| Broker sandbox session | Express process memory | Only explicitly permitted sandbox environments are available. |
| Journal preferences and drafts | Browser local storage | Legacy `propguard_*` keys migrate to `proguard_*`. |
| Risk templates and alert destinations | Owner-scoped Firestore runtime snapshot | Alert destinations are encrypted and never returned in full. |
| Demo audit events | `.proguard-server-state.json` | Local demo persistence only; production audit chains use Firestore. |
| Billing plan | Fixed demo profile | Plan selection is a preview and cannot grant entitlements. |

## Code Boundaries

- `src/providers/DemoSafetyProvider.tsx` exposes the client safety boundary.
- `src/hooks/useOwnerWorkspace.ts` owns authentication and Firestore subscription lifecycle.
- `src/services/riskService.ts` and `src/services/orderService.ts` separate policy evaluation from execution transport.
- `src/services/contracts.ts` defines risk, order, broker-adapter, and repository boundaries.
- `server/routes/tradingViewRoutes.ts` owns webhook validation and secret rotation; `server/demoMode.ts` owns API access control.

## Required Invariants

1. Demo Mode blocks live broker connection and local bridge dispatch.
2. No private API mutation succeeds without the configured owner identity.
3. Failed broker or persistence operations must not be displayed as confirmed execution.
4. Simulated data must remain visibly labeled.
5. Hash chains are described as tamper-evident demo records, not independent broker verification.

## Production Migration

Phase 2 replaces process memory and the JSON store with user-scoped durable repositories. It also moves risk decisions, orders, positions, billing, and audit creation to authenticated server services.
