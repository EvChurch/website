# Giving API v1

Base URL: `https://www.ev.church/api/v1`. See the [interactive specification](https://www.ev.church/api/v1/docs) for complete response schemas.

Use the existing personal API key with `reimbursements:reports:read` and current finance membership. Keys, expiry, revocation, identity checks, 120-request-per-minute limits and audit records follow the [existing API](./reimbursement-api-v1.md). Cookie authentication is not supported. No new permission is required.

| Method | Path | Result |
|---|---|---|
| GET | `/giving/payments?month=YYYY-MM` | Confirmed production website one-off payments, each with allocations and provider references |
| GET | `/giving/summary?month=YYYY-MM` | Original gift totals by allocation; fees remain separate |

Optional `fundCode=GIVESUNDAY26` restricts both endpoints to Give Sunday. Other exact payment fund codes are supported. Month is required; unknown or repeated parameters return 400. More than 25,000 matching payments returns 400 without truncation. Empty months return empty arrays and zero totals. No pagination or incremental change feed is provided.

```bash
# Set EV_API_KEY securely to your existing finance API key first.
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer $EV_API_KEY" \
  'https://www.ev.church/api/v1/giving/payments?month=2026-11&fundCode=GIVESUNDAY26'
```

Month boundaries use Pacific/Auckland: start of selected month inclusive, start of next month exclusive. Selection uses `provider_observed_at`, falling back to `created_at`, matching the finance CSV. This is the provider observation basis, not a payout date or a closed accounting ledger. Current months are partial and historical reports can change after reconciliation. `paymentObservedAt` and `recordedAt` expose both source timestamps; `generatedAt` identifies the query response time.

All amounts are integer NZD cents. `chargedCents = giftCents + donorFeeCents`. BlinkPay processing fees are 50 cents per successful payment under the fixed contract (`processorFeeSource: fixed-contract`); net is charged less 50 cents. Stripe uses provider-recorded processing fees and net (`provider`, or null when absent). This does not change any donor charge or existing stored record.

Allocations are saved checkout snapshots and sum to the original gift. An ordinary payment has one allocation with its saved fund accounting key; campaign allocations have their own reference, GL code and project. The aggregate campaign accounting key is never posted as an extra allocation. Summary rows group by saved reference, accounting key, GL code and project. Display-name changes do not split totals; the latest matching payment supplies the display labels. Changes to accounting identifiers remain separate.

Only settled production payments with production checkout/giver provenance and checkout frequency one-off are returned. Synthetic data, failed payments, recurring payments and unverified manual transfers are excluded. This is not a Rock donation export.

Refund amounts and dispute/payout fields describe current recorded state. Null means not recorded, not zero or a confirmed payout. Original gifts, allocations, processor fees and net remain before refund adjustments. Partial refunds are not divided among funds. Summary `refundReview` counts records needing inspection; it does not subtract refunds or infer their allocation. A payment can be fully refunded and still appear as its original settled charge.

Responses are private/no-store and excluded from indexing. Errors use the existing `{ "error": { "code": "…", "message": "…" } }` shape. Missing or invalid credentials return 401, missing report permission or current finance membership 403, invalid queries 400, and infrastructure/identity failures 503. No refund, payment mutation, payout or tax-receipt endpoint is added.
