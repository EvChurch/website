# Transactional email

`EMAIL_PROVIDER=ses` selects Amazon SES; unset or `resend` selects the retained
Resend transport. The giving, reimbursement, feedback, course invitation and
sermon review flows share this setting. Sender addresses and Reply-To behaviour
are unchanged. A provider message ID means acceptance, not inbox delivery.

Production SES resources are in account `889755723440`, region `ap-southeast-2`:

- Verified domain: `ev.church`; MAIL FROM: `m.ev.church`.
- Configuration set: `my-first-configuration-set`.
- DynamoDB delivery ledger: `ev-church-email-deliveries` (on-demand capacity).
- SNS topic and SQS event queue: `ev-church-email-events`.
- Runtime IAM user: `/ev-church/ev-church-website-email`, with sending access only
  to the verified identity/configuration set, and GetItem/PutItem/UpdateItem on
  the ledger. Dedicated `SES_*` credentials are stored in Railway variables.

SES event publishing records sends, deliveries, rejects, bounces, complaints,
delivery delays and rendering failures in the SQS queue for 14 days. Account
suppression is enabled for bounces and complaints; identity feedback forwarding
remains enabled. Review reputation and delivery in the SES console.

## Interrupted sends

SES does not deduplicate SendEmail requests. Before sending, the transport
conditionally reserves a durable ledger record keyed by SHA-256 of the existing
application idempotency key. It stores a message fingerprint, state and provider
ID and provider, without recipient addresses or bodies. Records have no expiry.
When SES variables are configured, the Resend transport also uses the same ledger
during rollout and rollback. A delivery accepted by either provider is not sent
again after changing the provider setting.

Successful retries return the saved provider ID. Explicit HTTP 4xx rejections
(except request timeout) allow another attempt. Network errors, timeouts, 5xx,
and interrupted sends remain `unknown` or `sending` and **are never resent
automatically**. Existing application queues eventually expose these as failures.
Do not delete ledger records or reset an uncertain send to retryable merely
because a lease expired or an event has not arrived.

For recovery, use the opaque `deliveryKey` in the server error log to find the
DynamoDB record. Inspect SQS event history for `mail.tags.delivery_key` matching
that key, and the SES console for provider delivery history. A SEND or DELIVERY
event proves provider acceptance: save its `mail.messageId` as `providerId` and
set the ledger state to `sent`, then recover the corresponding application queue
item through its normal delivery path. Retry only after positive evidence of
rejection. If acceptance cannot be determined, hold for manual review.

## Provider cutover and rollback

Reconcile existing Resend deliveries before switching. Drain pending/sending
queues and inspect interrupted attempts in Resend history; do not replay an
uncertain Resend send through SES. Configure SES variables with deployment
skipped, then ship code through a PR merged into `main` with Resend still selected.
Confirm no old deployment or untracked in-flight delivery remains, then select
SES and redeploy that merged commit. Verify with SES mailbox
simulator addresses and observe deployment SUCCESS before reporting completion.

Retain the Resend key during rollout. Before rolling back to Resend, reconcile
SES attempts against the ledger/events and hold any uncertain sends. The shared
ledger protects tracked deliveries across provider changes, but pre-rollout
Resend attempts still require history review. Do not use provider switching as
an automatic fallback. Keep application delivery records and the SES ledger.
