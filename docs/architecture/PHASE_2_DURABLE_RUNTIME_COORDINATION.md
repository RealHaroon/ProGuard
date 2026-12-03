# Phase 2 Durable Runtime Coordination

## Durable Snapshot

Each authenticated tenant can now checkpoint its watchdog configuration and events, cloud-enforcer configuration and account snapshots, risk-template policy, and broker recovery metadata to `users/{uid}/runtime/tenant`. Snapshots use optimistic versions so concurrent server instances detect conflicting writes instead of silently overwriting one another.

Runtime routes hydrate the snapshot before handling a request. Successful mutations checkpoint after the response, scheduled safety work checkpoints at a bounded interval, and graceful shutdown attempts a final flush. Browser clients cannot read or write runtime snapshots or leases under Firestore rules.

## Credential Recovery

Broker credentials and tenant alert destinations remain AES-256-GCM encrypted in the durable recovery record. Production requires `PROGUARD_RUNTIME_ENCRYPTION_KEY`, supplied as 32-byte base64 or 64-character hex through the deployment secret manager. A development process without the key uses an ephemeral key and therefore cannot recover credentials or alert destinations after restart.

A restored network session is marked `reconnect_required`. ProGuard validates that stored credential envelopes can be decrypted but does not pretend the broker's TCP, WebSocket, or HTTP session survived a process restart. The session metadata endpoint reports recovery availability without returning credentials.

## Distributed Safety Lease

Before running watchdog or cloud-enforcer work, a server instance acquires or renews `users/{uid}/runtimeLeases/safety-sweep`. Another instance cannot acquire the lease until it expires. Leases last 30 seconds and are renewed before their final five seconds. Production fails closed when Firestore coordination is unavailable; Demo Mode may temporarily use its local worker.

## Remaining Migration

The tenant safety and risk-policy paths no longer depend on `.proguard-server-state.json`, but other legacy features still do. Broker reconnection is intentionally manual, snapshot conflicts currently require a later retry, and production should eventually move encryption from an environment-managed key to a cloud KMS envelope-key workflow.
