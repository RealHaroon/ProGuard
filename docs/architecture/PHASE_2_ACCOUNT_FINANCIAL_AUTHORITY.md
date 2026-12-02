# Phase 2 Account Financial Authority

## Fill-Driven Projection

Production account balances and positions are updated from durable paper fills, not browser calculations. When a new fill event is accepted, one Firestore transaction now updates all of the following:

- the order and immutable order event;
- the account-and-symbol position projection;
- the immutable fill record;
- the account balance, equity, peak equity, position, and average price projection.

Realized P&L is calculated by the position domain in points and converted to account currency with the server-stored point value. Each account projection records `lastPaperFillId` and increments `financialVersion`. Replayed order events return before projection, while duplicate fill documents make transaction divergence fail closed.

## Server Risk Status

The fill transaction evaluates both the daily loss limit and the configured drawdown model. Static drawdown uses starting balance, intraday trailing drawdown uses peak equity, and end-of-day trailing drawdown uses peak EOD balance. Accounts enter `warning` at 80% usage and `emergency` at the hard limit. Closed, quarantined, and emergency states are not automatically unlocked by a later fill.

## Client Mutation Policy

In production mode, account creation always starts flat at the configured starting balance with protected status. Normal account updates may change validated configuration, but browser-provided balance, equity, peaks, position, average price, starting balance, and status are ignored. Instrument and point-value changes are accepted only while the authoritative position is flat.

Demo Mode intentionally retains full simulated-state updates so the original single-user demonstration continues to work. This exception is controlled by server configuration, not a request field.

## Remaining Work

Fill-time equity is authoritative, but continuous unrealized equity still needs a durable server market-data projection between fills. Production completion also requires removing the remaining legacy process-memory broker and watchdog state and reconstructing account projections from the immutable fill ledger during recovery drills.
