# Phase 4: Production General Availability

## Objective

Operate ProGuard as a supported production service with measured reliability, controlled feature delivery, and repeatable broker onboarding.

## Platform Readiness

- [ ] Define and publish service-level objectives for API availability, quote freshness, risk-decision latency, order acknowledgment, and reconciliation.
- [ ] Use multi-zone durable services where required and test failover.
- [ ] Automate backups, restoration, deployment rollback, migrations, and secret rotation.
- [ ] Add capacity tests, cost controls, dependency health monitoring, and queue backpressure.
- [ ] Maintain tamper-evident server audit checkpoints with documented retention.

## Security and Governance

- [ ] Complete independent application and infrastructure security reviews.
- [ ] Establish vulnerability management, dependency updates, access reviews, and incident notification procedures.
- [ ] Apply least-privilege service identities and separate administrative duties.
- [ ] Finalize privacy, retention, deletion, billing, support, and jurisdiction-specific obligations.
- [ ] Review product claims so they match measured behavior and evidence.

## Product Operations

- [ ] Provide account onboarding, broker connection diagnostics, billing self-service, and support escalation.
- [ ] Add feature flags and progressive rollout for risky changes.
- [ ] Track risk decisions, prevented orders, broker errors, user-impacting incidents, and support trends.
- [ ] Maintain public status communication and internal incident runbooks.
- [ ] Define deprecation and migration policies for rules and broker adapters.

## Broker Expansion Gate

Each additional broker must pass the same sandbox, contract, reconciliation, failure, load, security, and operational-readiness tests as the first broker. Adapter count is not a release goal by itself.

## Exit Criteria

- Reliability and recovery objectives are met over a representative operating period.
- Production incidents have named owners, alerts, runbooks, and escalation paths.
- Billing, entitlement, audit, and support processes are routinely reconciled.
- Security and legal launch blockers are resolved.
- The team can deploy, roll back, disable live execution, and restore data without improvisation.
