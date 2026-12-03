# Observability and Scheduled Jobs

## Request Correlation and Logs

Every request receives an `X-Request-Id`. A valid incoming identifier is propagated; otherwise the server generates a UUID. Completed requests emit one JSON log containing the request ID, method, path without query parameters, status, duration, and a truncated hash of the authenticated UID. Unhandled errors emit a separate JSON record without stack traces or credentials.

Configure the log platform to parse `severity`, `event`, `requestId`, `status`, and `durationMs`. Retain application logs for 30 days in staging and 90 days in production unless legal requirements demand a different period. Restrict log access and never add tokens, request bodies, email addresses, or broker credentials.

## Probes and Metrics

- `GET /api/ready` returns `200` only when Firebase Admin can read Firestore; failures return `503`. The dependency result is cached for ten seconds.
- `GET /api/internal/metrics` returns process uptime, memory, in-flight requests, status-class counts, latency aggregates, and reconciliation results.

Internal endpoints require `Authorization: Bearer $PROGUARD_INTERNAL_TOKEN`. Store this value in the deployment secret manager, generate at least 32 random characters, rotate it quarterly, and never expose it through `VITE_*` variables.

Alert on readiness failures for two consecutive minutes, any sustained 5xx rate above 2%, reconciliation failures in three consecutive runs, or no successful reconciliation run for five minutes. Process metrics reset after restart; the monitoring platform must retain time series and alert history.

On `SIGTERM` or `SIGINT`, the server stops accepting new connections and allows up to ten seconds for in-flight requests to finish. A forced shutdown is logged as an error and should be investigated if it repeats.

## Durable Reconciliation

Invoke `POST /api/internal/jobs/paper-orders?limit=50` and `POST /api/internal/jobs/alerts?limit=10` every minute from the platform scheduler. Configure a 30-second request timeout, no overlapping retry requirement, and the internal bearer header. Firestore is the durable queue: each job queries pending messages and expired processing leases, while transactional claims prevent concurrent schedulers from executing the same attempt. Alert batches process up to ten independent messages concurrently; channels within one message remain sequential so each success is durably checkpointed.

Deploy `firestore.indexes.json` before enabling either scheduler. A `207` response means the batch completed with one or more retained failures; later runs retry them according to outbox backoff. Alert deliveries retry at most five times, retain successful channel checkpoints, and then remain `DEAD` for investigation. A `401` or `503` indicates scheduler authentication/configuration failure and requires operator action.
