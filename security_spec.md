# ProGuard Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Owner Isolation**: Every user profile, trading account, ledger entry, payout record, share link, firm rule, and audit log resides under `/users/{userId}` and can only be read or written by the authenticated, email-verified user whose `request.auth.uid == userId`.
2. **Append-Only Ledger & Audit Trail**: Documents in `/users/{userId}/ledger/{entryId}` and `/users/{userId}/auditLogs/{logId}` are strictly immutable after creation (`allow update, delete: if false`). Mistakes are corrected only by appending a correction record.
3. **Anti-Shadow-Write & Type Enforcement**: Every `create` validates exact `hasAll` and `hasOnly` key sets, string length bounds, ID regex (`^[a-zA-Z0-9_\-]+$`), enum allowlists, and `request.time` server timestamps.
4. **Action-Based Updates**: Every `update` on mutable collections (`users`, `accounts`, `shareLinks`, `firmRules`) validates `isValid[Entity](incoming())`, restricts modified keys with `affectedKeys().hasOnly(...)`, preserves immutable `ownerId`/`createdAt`, and enforces `updatedAt == request.time`.
5. **PII Isolation**: User email and billing tier live strictly inside `/users/{userId}` with no cross-user `list` permission.

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated read of user accounts**: `GET /users/u1/accounts/a1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Cross-user access**: User `u2` reads `/users/u1/accounts/a1` -> `PERMISSION_DENIED`.
3. **Unverified email write**: User `u1` with `email_verified: false` creates `/users/u1/accounts/a1` -> `PERMISSION_DENIED`.
4. **Identity spoofing**: User `u1` creates `/users/u1/accounts/a1` with `ownerId: "u2"` -> `PERMISSION_DENIED`.
5. **Shadow field injection (Ghost field)**: User `u1` creates `/users/u1` with extra `isAdmin: true` -> `PERMISSION_DENIED`.
6. **ID poisoning**: User `u1` creates `/users/u1/accounts/bad$id..` -> `PERMISSION_DENIED`.
7. **Ledger tampering (update)**: User `u1` updates `netPnl` on `/users/u1/ledger/e1` -> `PERMISSION_DENIED`.
8. **Ledger deletion**: User `u1` deletes `/users/u1/ledger/e1` -> `PERMISSION_DENIED`.
9. **Audit log tampering**: User `u1` updates `/users/u1/auditLogs/l1` -> `PERMISSION_DENIED`.
10. **Client-forged timestamp**: User `u1` creates `/users/u1/payouts/p1` with backdated `createdAt` -> `PERMISSION_DENIED`.
11. **Unbounded array injection**: User `u1` creates `/users/u1/shareLinks/s1` with 10 scopes -> `PERMISSION_DENIED`.
12. **Blanket list scraping**: User `u2` lists `/users/u1/ledger` -> `PERMISSION_DENIED`.
