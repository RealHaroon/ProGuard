# Phase 2 Tenant Alert-Channel Security

## Ownership and Encryption

Webhook URLs, Telegram bot tokens and chat IDs, SMS phone numbers, and the voice-alert setting belong to the verified Firebase owner. They are stored in `users/{uid}/runtime/tenant` as independent AES-256-GCM envelopes. `PROGUARD_RUNTIME_ENCRYPTION_KEY` must be stable and supplied through the production secret manager; an unreadable recovery record fails closed by clearing the in-memory destinations.

Clients configure and dispatch alerts through `/api/v2/alerts`. Configuration reads return only channel-enabled flags and a phone preview containing the final four digits. Tokens, URLs, chat IDs, and complete phone numbers are never returned. Firestore rules already deny browser access to the containing runtime snapshot.

## Outbound Request Controls

Webhook URLs must use HTTPS, contain no embedded credentials or custom port, and target a built-in Discord, Slack, or Microsoft webhook domain. Operators can add trusted hostnames through the comma-separated `PROGUARD_ALERT_WEBHOOK_HOSTS` environment variable. The allowlist is checked during both configuration and delivery, so removing a host immediately prevents further requests.

Telegram tokens and chat IDs use strict format checks. SMS destinations require E.164 format. Dispatch requests accept only warning, emergency, or critical severity, bound account and message lengths, and known escalation stages. Provider calls time out after five seconds, and each owner is limited to 30 dispatch requests per minute.

Twilio provider credentials remain deployment secrets. Tenant snapshots store only the destination and whether voice escalation is enabled. Delivery currently occurs directly during the request; durable delivery attempts, retries, deduplication, and dead-letter handling remain future queue work.
