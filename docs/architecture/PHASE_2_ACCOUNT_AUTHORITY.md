# Phase 2 Account Authority

## Security Boundary

Account lifecycle mutations are available only through authenticated `/api/v2/accounts` routes. The API derives the owner from the verified Firebase token; it never accepts an owner ID from the request body. Account documents remain readable by their owner for real-time UI snapshots, but Firestore rules deny browser create, update, and delete operations.

## Endpoints

- `GET /api/v2/accounts` lists the authenticated owner's active accounts.
- `POST /api/v2/accounts` creates a validated account inside the owner's partition.
- `PUT /api/v2/accounts/:accountId` validates and updates the matching owned account.
- `DELETE /api/v2/accounts/:accountId` archives a flat account without erasing its history.

Creation validates identifiers, broker and instrument values, risk limits, contract limits, financial values, and account state. The repository checks the active subscription quota and existing account set in the same Firestore transaction, preventing concurrent requests from bypassing the limit. Duplicate IDs return a conflict. Update and archive operations resolve only inside `users/{verifiedUid}/accounts`, so another user's identifier cannot escape the authenticated partition.

## Archive Policy

Accounts are soft-deleted with `archivedAt` and `status: closed`. An account with a non-zero legacy position cannot be archived. Archived documents are excluded from API lists and browser workspace snapshots but remain available to server-side audit and recovery work.

## Financial-State Boundary

Production account creation starts flat, normal account edits cannot change financial state, and durable server fills project balance, equity, position, average price, and risk status. The single-user demonstration still calculates simulated values in the browser, but full-state writes are accepted only when the server itself is explicitly running in Demo Mode. Continuous server-side mark-to-market equity between fills remains future work.
