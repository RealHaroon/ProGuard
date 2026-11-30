# Phase 2 Billing Authority

## Trust Boundary

The browser can request Checkout but cannot grant a plan. `/api/v2/billing/checkout` derives the customer identity from the verified Firebase token, accepts only known plan/cycle pairs, uses deployment-configured Stripe Price IDs, pins the configured Stripe API version, and requires an idempotency key. Stripe receives a deterministic hash of the owner and request IDs rather than those identifiers themselves. Client-supplied email, price, customer, and entitlement values are ignored.

`POST /api/billing/webhook` is registered before JSON parsing so Stripe's signature is checked against the exact raw bytes. The timestamp must be within five minutes and at least one `v1` HMAC-SHA256 signature must match using constant-time comparison. Configure this as a Stripe snapshot-event destination for Checkout and subscription lifecycle events.

## Durable Projection

Verified Checkout and subscription events update these server-only records:

- `stripeCustomers/{uidHash}` maps one Firebase owner to a Stripe customer.
- `stripeWebhookEvents/{eventHash}` records each processed event for idempotency.
- `users/{uid}/billing/entitlement` stores the authoritative plan, status, limits, features, and provider event time.
- `users/{uid}/billingCheckout/current` leases one pending Checkout attempt to prevent duplicate subscriptions.

Before projecting Checkout or subscription updates, the server retrieves the current Subscription from Stripe; this avoids relying on webhook delivery order or the event's second-resolution `created` field. The event receipt, entitlement, Checkout lease, and public profile projection are then written in one Firestore transaction. Duplicate event IDs are ignored. Canceled subscriptions downgrade to free limits. Past-due, unpaid, incomplete, expired, and paused paid subscriptions suspend paper trading until Stripe reports recovery.

## Enforcement

Production paper-order requests load the authoritative entitlement and an aggregate Firestore account count. Requests exceeding the plan's account limit are rejected before risk evaluation. Demo Mode keeps billing as a preview and does not mutate entitlements.
