# ProGuard Delivery Roadmap

This roadmap moves ProGuard from its current prototype into a reliable single-user demonstration, then into a production paper-trading service and controlled live-trading product. Complete phases in order; each phase has explicit exit criteria.

## Phases

1. [Phase 0: Current Baseline](./PHASE_0_CURRENT_BASELINE.md)
2. [Phase 1: Hardened Single-User Demo](./PHASE_1_SINGLE_USER_DEMO.md)
3. [Phase 2: Production Foundation and Paper Trading](./PHASE_2_PRODUCTION_FOUNDATION.md)
4. [Phase 3: Controlled Live-Trading Beta](./PHASE_3_LIVE_BETA.md)
5. [Phase 4: Production General Availability](./PHASE_4_PRODUCTION_GA.md)

## Release Principles

- Keep live execution disabled until Phase 3 entry requirements are met.
- Treat the server as the authority for risk decisions, orders, positions, billing, and audit records.
- Promote features only after automated tests prove their safety properties.
- Add brokers one at a time and require the same conformance suite for each.
- Prefer small migrations behind interfaces over a full rewrite.

## Core Product Path

The primary path across every phase is:

```text
Account setup → firm rules → order request → risk decision
→ simulated or broker execution → position monitoring → flatten → ledger review
```

Features outside this path should not delay safety, correctness, or release gates.
