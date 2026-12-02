# Phase 2 Tenant Risk-Policy Authority

## Ownership Boundary

Every authenticated owner now has an independent risk-template catalog, account bindings, and session-lock state. The server stores this policy inside `users/{uid}/runtime/tenant`, hydrates it before handling risk-policy requests, and checkpoints successful mutations with the tenant runtime version. New tenants receive a cloned set of built-in templates; one tenant cannot read or modify another tenant's policy.

Risk-template operations use `/api/v2/risk-templates`. Production identity comes only from the verified Firebase token, never a request-body owner ID. Firestore rules deny browser access to runtime documents, so policy mutations must pass through server validation and authorization.

## Enforcement and Validation

The cloud safety sweep resolves account bindings and templates from the current tenant context. Mid-session locks continue to block edits, deletion, replacement, or removal when protected accounts are active.

The API bounds template and binding counts, text lengths, dollar limits, contract and trade counts, cooldowns, allowed symbols, and batch sizes. It also validates template/account identifiers, time values, and policy enums. This prevents malformed or unbounded client data from entering durable enforcement state.

## Persistence Behavior

Template creation, updates, deletion, binding changes, and session-lock changes are included in the normal runtime checkpoint. Restart hydration restores the same catalog and bindings. Older snapshots without `riskPolicy` remain compatible and start with built-in defaults.

The legacy audit log is still stored in shared demo state. Migrating audit records to immutable owner-scoped production storage remains separate work; this milestone only makes the active risk policy tenant-safe and durable.
