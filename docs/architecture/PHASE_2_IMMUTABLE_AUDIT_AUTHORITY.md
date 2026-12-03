# Phase 2 Immutable Tenant Audit Authority

## Storage and Ownership

Production audit records are stored under `users/{uid}/immutableAudit/{sequence}`. Each owner has a separate `users/{uid}/auditChain/head` document containing the entry count, current SHA-256 head hash, blocked-override count, and estimated losses prevented. The verified Firebase identity supplies `uid`; request bodies cannot select an owner.

Firestore rules deny browser reads and writes to both collections. Clients use authenticated `/api/v2/audit-log` endpoints, while Demo Mode keeps the local JSON chain for an installation that intentionally runs as one configured owner.

## Transactional Append

Every production append runs in a Firestore transaction. The transaction reads the owner's head, assigns the next sequence, hashes the normalized entry with the previous head hash, creates the immutable sequence document, and advances the head and summary totals together. Concurrent server requests therefore cannot claim the same sequence or silently fork the chain.

Browser-submitted entries are always marked `client_gate`, even if the request claims a trusted source. Watchdog, broker, rule-watcher, and cloud-enforcer sources can only be assigned by server-controlled paths.

## Verification

The verification endpoint reads the head and ordered entries from one consistent transaction snapshot. It recomputes every content hash, sequence, previous-hash link, blocked-override count, and saved-dollar total. A changed entry, missing sequence, mismatched owner, or altered head causes verification to fail with the first broken index.

The dashboard returns up to 500 recent entries while reporting totals from the complete chain. Entries have no update or delete API. Production retention, archival, and external evidence export remain future operational work.
