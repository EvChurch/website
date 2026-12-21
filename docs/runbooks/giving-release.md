# Giving release controls

BlinkPay is available to signed-out visitors and signed-in members with any email address when the server's selected BlinkPay environment is configured. Member chrome must load successfully before BlinkPay is offered, and admin impersonation remains excluded. Invalid server configuration, unavailable member chrome, and impersonation use the direct bank-transfer path. PostHog is not a giving rollout control.

`BLINKPAY_DEFAULT_ENVIRONMENT` selects the server-owned BlinkPay environment and defaults to `sandbox`. Keep Sandbox credentials in the `BLINKPAY_SANDBOX_*` variables. Change the selector to `production` only after the production evidence below is complete; never place Sandbox credentials in the production variables.

## Evidence boundaries

- Vitest and PostgreSQL tests prove local contracts, failure handling, idempotency and concurrency without provider writes.
- BlinkPay sandbox evidence must be labelled provider-backed. A signature-valid mocked failed webhook is acceptable only where the sandbox cannot produce that lifecycle.
- Only controlled real-money tests can prove production credentials and settlement.

## Operational verification

These checks are operational guidance rather than runtime blockers:

- BlinkPay production certification and Going Live review.
- Exact production OAuth scopes for payments, enduring consents, fixed recurring payments and registered webhooks.
- Merchant-supported recovery or deduplication for ambiguous enduring-consent and fixed-schedule creation.
- Tenant-proven production hosted Gateway origin.
- Registered callback aliases and webhook subscription delivery proof.
- Isolated production credentials and webhook secrets, with named owners and rotation evidence.
- Controlled real-money one-off settlement test.
- Controlled real-money recurring setup, scheduled execution and cancellation test.
- Verified Ev reconciliation, alerting and operator response evidence.
- Acquisition shutdown and lifecycle-sustainment rehearsal.

The server accepts BlinkPay checkouts when the selected environment configuration is valid. Public access does not change same-origin request controls, Turnstile, rate limits, identity resolution, or payment idempotency.

## Required evidence sequence

1. Complete focused tests, guarded PostgreSQL migrations, generated types and production build.
2. Complete BlinkPay sandbox one-off, enduring-consent, fixed-schedule, return, cancellation and scheduled-completion evidence. Record which failures are provider-backed versus mocked.
3. Confirm production endpoint/credential pairing, callback origin, Gateway origin, issued scopes and webhook keyring. Inspect the client bundle for secrets.
4. Register or allow the production webhook callback URL `https://www.ev.church/api/webhooks/blinkpay/production` in BlinkPay before creating the subscription. This is separate from the hosted Gateway return URL `https://www.ev.church/give/return`.
5. Register the production Fixed Recurring Payment webhook subscription through BlinkPay's API for `https://www.ev.church/api/webhooks/blinkpay/production`, and retain the returned subscription ID. Store the returned `whsec_...` signing secret immediately; BlinkPay returns it only when the subscription is created.
6. Configure monitoring for settlement, consent state, schedule state, webhook exceptions, unknown age and flow completion.
7. Execute approved low-value real-money one-off and recurring setup/cancellation tests, reconcile all records, and confirm operator ownership.
8. Enable public giving eligibility only after verifying the production evidence above.

To enable consent updates on an existing BlinkPay integration, deploy the webhook handler first. Add a subscription for `urn:nz:co:blinkpay:debit:events:consent-updated` at the existing callback URL and add its signing secret alongside the Fixed Recurring Payment secret in the comma-separated `BLINKPAY_PRODUCTION_WEBHOOK_SECRETS` (or the sandbox equivalent). Verify a signed consent event is processed and payment events still arrive. The recurring sweep checks each scheduled consent once per 24 hours, including for revocations that the bank has yet to report to BlinkPay. See the [BlinkPay webhooks guide](https://merchants.blinkpay.co.nz/docs/debit/guides/webhooks).

## Credential rotation

BlinkPay OAuth credentials, BlinkPay webhook secrets and the shared Rock credential each require a named owner, new-secret provisioning, overlapping verification where supported, deployment, authoritative read/health checks, old-secret revocation and post-rotation monitoring. Never place secret values in this runbook, tickets, screenshots or test artifacts. If overlap is unsupported, schedule a controlled change window and preserve the last verified application release for rollback.

For `GIVING_CHECKOUT_DIGEST_SECRET`, use a controlled acquisition pause. First deploy the submission-version guard from merged `main` with `GIVING_ACQUISITION_PAUSED=true` and the existing secret. Confirm all prior application instances have stopped before changing the secret. New submissions on both giving paths return 503 during the pause; existing return capabilities, provider operation IDs, reconciliation and bank-transfer capability acknowledgements remain unchanged. Do not replay unknown operations.

Save the replacement secret while the pause remains enabled, restart the same successful image, and verify the active snapshot and new signatures. Rotating this secret immediately expires old bank-confirmation email links; agree that outcome before proceeding. Then set the pause to false, restart the same image, and verify new form sessions. A form retains its initial runtime version for its lifetime: stale or unversioned forms return 409 before identity, rate-limit or provider work and require a page reload. Never retry a stale submission automatically with a newly fetched version. Do not roll back to an image without the guard after rotation.

## Rollback and incidents

Rollback has two independent planes:

- **Website acquisition shutdown:** set `blinkPayEligible` to `false` in `PublicChrome` and deploy through a PR to send new gifts through the direct bank-transfer path instead of BlinkPay. Do not disable production provider credentials or change `BLINKPAY_DEFAULT_ENVIRONMENT`; existing obligations still need production lifecycle handling. Existing same-origin request controls, Turnstile and rate limits remain the public API protections.
- **Lifecycle sustainment:** keep compatible webhook ingestion, scheduled reconciliation, Payload financial administration and schedule cancellation deployed while any real recurring obligation exists.

Do not roll back the giving schema after financial or audit writes. Unknown provider mutations remain blocked from retry until authoritative reconciliation. Use [giving operations](./giving-operations.md) for everyday tracing and exceptions.

## Release record

Before expanding the BlinkPay audience, record owner, timestamp, commit and deployment, target cohort, monitoring owner, acquisition-disable action and lifecycle-sustainment version.
