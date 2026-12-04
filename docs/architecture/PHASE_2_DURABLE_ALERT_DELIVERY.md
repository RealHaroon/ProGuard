# Phase 2 Durable Alert Delivery

## Queue and Idempotency

`POST /api/v2/alerts/dispatch` validates the alert and requires an `Idempotency-Key`. The server hashes the key, request, selected channels, and alert-configuration version before creating `users/{uid}/alertOutbox/{messageId}`. Repeating the same key and content returns the existing job; using that key for different content returns a conflict.

The API returns `202 Queued` and starts a background attempt. It does not claim provider delivery before an external service responds successfully. Clients can inspect redacted status through `GET /api/v2/alerts/deliveries/{id}`.

## Leases and Channel Checkpoints

A worker claims each job with a 30-second Firestore lease. Concurrent workers cannot claim an active lease. Webhook, Telegram, SMS, and voice successes are checkpointed separately, so a later channel failure does not cause recorded successes to be resent during normal retries.

The message stores the encrypted configuration version used when it was queued. A configuration change before delivery permanently rejects the old job instead of sending it to a newly configured destination.

## Retry and Recovery

A provider-specific rejection is recorded in `rejectedChannels`. The worker continues with the remaining channels and retries transient failures within the job's attempt budget. Once those channels finish, a job with any permanent rejection ends in `DEAD`. Inspect `deliveredChannels` before replaying it. A configuration-version mismatch stops the entire job.

Each lease claim consumes an attempt, including when a worker crashes. After the fifth lease expires, the scheduler marks a job completed if every channel has a recorded confirmation. Otherwise it marks the job dead and preserves the confirmations for incident review. An unconfirmed provider call can still have reached its recipient.

Network failures, timeouts, HTTP 408, HTTP 429, and provider 5xx responses retry with bounded exponential backoff. Other provider 4xx responses, missing credentials, removed destinations, and configuration changes dead-letter immediately. Transient failures dead-letter after five attempts.

The deployment scheduler calls `POST /api/internal/jobs/alerts?limit=10` every minute with `PROGUARD_INTERNAL_TOKEN`. It discovers pending jobs and expired leases across tenants, processing up to ten independent messages concurrently while preserving sequential channel checkpoints within each message. Firestore rules deny all browser access to the queue.

Delivery is at-least-once across the small interval between provider acceptance and the success checkpoint. Provider-native idempotency should be added where supported; operators should retain dead-letter records for incident review rather than editing them.
