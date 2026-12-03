# Incident and Recovery Runbook

## Triage

1. Confirm `/api/ready`, deployment health, Firestore status, and scheduler history.
2. Correlate failures using `requestId`; inspect structured logs without copying secrets into tickets.
3. Disable affected ingress or scheduler traffic if continued processing could corrupt state.
4. For alert incidents, inspect `alertOutbox` jobs with `status == DEAD`; preserve them as evidence, correct the provider or tenant configuration, and enqueue a new idempotent delivery rather than rewriting the failed record.
5. Preserve webhook receipts, order events, fill records, and outbox documents for investigation.
6. Assign an incident lead, record UTC timestamps, user impact, decisions, and recovery actions.

Escalate immediately for cross-user access, credential exposure, duplicate execution, corrupted positions, lost billing events, or inability to reconcile Firestore state. Notify affected users only through the approved support channel and avoid promising recovery times before scope is known.

## Rollback

Roll back to the last verified immutable release artifact; do not rewrite Firestore documents to match old code. Keep database rules and indexes compatible with both releases. After rollback, verify readiness, authentication, one isolated paper order, position reconstruction, billing entitlement reads, and scheduler execution before reopening traffic.

## Backup and Restore

Enable Firestore point-in-time recovery where available and schedule encrypted daily exports to a separate production backup bucket with retention controls. Keep staging and production projects, service accounts, secrets, buckets, and billing products separate. Never restore production into a developer project containing broader access.

Run a quarterly restore drill into an isolated recovery project. Verify document counts, sampled ownership boundaries, order-event reconstruction, fill-to-position reconstruction, webhook receipt uniqueness, and outbox status. Record recovery-point and recovery-time results; a backup is not considered valid until a restore succeeds.

## Retention and Closure

Proposed defaults are 90 days for operational logs, 13 months for billing receipts, and seven years for financial/audit records, subject to legal review and user deletion obligations. Close an incident only after reconciliation is clean, alerts are restored, credentials are rotated when relevant, affected users receive a final update, and follow-up work has an owner and due date.
