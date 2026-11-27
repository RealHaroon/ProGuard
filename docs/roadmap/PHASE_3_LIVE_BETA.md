# Phase 3: Controlled Live-Trading Beta

## Objective

Enable one live broker for a small allowlisted cohort under strict limits, active monitoring, and immediate rollback controls.

## Entry Requirements

- Phase 2 exit criteria are complete.
- Legal terms and risk disclosures have been reviewed for target jurisdictions.
- The selected broker integration has a supported API, sandbox coverage, and clear operational ownership.
- On-call staff can inspect, stop, reconcile, and recover execution.

## Work Items

### Broker Certification

- [ ] Support one broker and one well-defined account type.
- [ ] Verify authentication, token refresh, market sessions, symbols, quantities, order types, partial fills, rejections, and disconnect behavior.
- [ ] Run deterministic adapter contract and conformance tests.
- [ ] Reconcile broker positions, orders, and fills continuously.
- [ ] Provide operator tools for cancel, flatten, disable account, and disable all live execution.

### Safety Controls

- [ ] Require explicit live-trading enrollment and multi-step confirmation.
- [ ] Apply conservative per-order, per-account, and daily exposure limits.
- [ ] Reject stale market data and uncertain account state.
- [ ] Default to blocking new entries when dependencies are degraded.
- [ ] Require server-side idempotency and broker execution identifiers.
- [ ] Alert on reconciliation differences, delayed acknowledgments, repeated rejection, and risk-limit proximity.

### Beta Operations

- [ ] Maintain a user and account allowlist.
- [ ] Start with minimal capital and documented loss limits.
- [ ] Review every live session and incident.
- [ ] Measure order acknowledgment, fill, flatten, and reconciliation latency.
- [ ] Test emergency procedures and broker outage behavior before onboarding users.

## Exit Criteria

- No unresolved order or position divergence during the acceptance window.
- Duplicate, delayed, partial, rejected, and disconnected order scenarios pass.
- Operators complete emergency flatten and live-disable drills.
- Security review finds no critical or high-severity open issues.
- Beta metrics meet documented reliability and safety targets.
