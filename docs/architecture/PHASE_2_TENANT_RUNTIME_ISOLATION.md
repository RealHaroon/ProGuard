# Phase 2 Tenant Runtime Isolation

## Runtime Boundary

Broker and safety runtime state is partitioned by the UID from a verified Firebase token. Each tenant receives an independent primary broker session, protocol-adapter set, simulated adapter, Rithmic adapter, account-binding map, order-deduplication set, watchdog state, synced cloud-account map, cloud-enforcer counters, and private event-client set.

The registry uses asynchronous request context so existing broker and enforcement handlers resolve state for the current authenticated owner even after awaited operations. Scheduled watchdog and cloud sweeps do not rely on ambient context: they enumerate registered tenants and explicitly run each task inside that tenant's context.

## Event Isolation

Market ticks and public webhook/news notices remain on the public demonstration stream. Watchdog flatten and cloud-enforcer events moved to authenticated `GET /api/v2/runtime/events`, where each connection is stored only in its owner's runtime. Tenant safety events are no longer broadcast to public market clients.

## Resource Controls

The registry rejects invalid owner keys, caps total entries, lazily constructs heavyweight protocol adapters, and avoids allocating a runtime for ordinary account, billing, or paper-order requests. Inactive runtimes are removed after 30 minutes only when they have no event clients, broker bindings, sent-order identities, synced cloud accounts, or reported open positions. Graceful shutdown closes both public and tenant event streams.

## Remaining Durability Work

This milestone prevents process-local cross-user state contamination, but broker sessions and watchdog/cloud runtime state still disappear on process restart. Production completion requires durable encrypted broker-session metadata, a distributed lease for active workers, Firestore-backed cloud/watchdog configuration and events, and replacement of the remaining shared legacy `.proguard-server-state.json` data.
