# Single-User Demo Script

## Preparation

1. Run `npm run reset:demo`, then `npm run dev`.
2. Sign in with the verified account configured by `PROGUARD_OWNER_UID` or `PROGUARD_OWNER_EMAIL`.
3. Confirm the amber **DEMO MODE**, market-source, quote-time, and **LIVE EXECUTION BLOCKED** banner is visible.

## Primary Flow

1. Open **Risk Console** and review the seeded simulated accounts, limits, and current quote age.
2. Complete the pre-session check-in and lock a risk template.
3. Submit a small MNQ simulated order. Confirm each account shows an allow, reduce, or block decision.
4. Verify the success banner explicitly says **simulated fill**; it must never imply a live fill.
5. Trigger **Fast Drop Replay**. Show warning escalation, drawdown movement, and automatic flatten behavior.
6. Open the immutable audit view and confirm risk decisions and broker-adapter acknowledgements are separate entries.
7. Open **My Account & Plan** and demonstrate that plan actions are previews only.

## Failure Checks

- Sign out and confirm a private API request returns `401`.
- Try selecting a live broker and confirm Demo Mode blocks it.
- Stop the server stream and confirm quote age grows instead of presenting stale data as current.
- Run `npm run test:core` and `npm run test:rules` before a recorded or hosted demo.

Do not enter production credentials or describe simulated prices, latency, fills, AI output, or billing as live.
