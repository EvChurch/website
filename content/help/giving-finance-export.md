## Download giving records

Website administrators can open **Giving → Gifts** in the [administration area](/admin) and choose **Finance CSV (this month)** in the giving record shortcuts.

The export contains production payment records from both online gateways. Sandbox test data and unverified manual-transfer acknowledgements are excluded.

For another period, use the [finance export](/api/admin/giving/export) with `from` and `to` dates, such as `?from=2026-10-01&to=2026-10-31`. Dates include the selected days in New Zealand time. Choose at most one year and 25,000 gifts per download.

## Give Sunday allocations

Use **Give Sunday allocations (this month)** beside the main Finance CSV, or add `format=allocations` to the export URL with the same date range. This companion file contains one row per allocation for verified campaign payments. Its checkout and provider payment references match the single payment in the main CSV.

The aggregate fund uses accounting key `GIVESUNDAY26:ALLOCATIONS` to identify payments that require this companion schedule; it is not a GL code to post as a single allocation.

Plant, Train, Grow, Build and Greatest Need retain their individual campaign references, GL codes and projects. `allocation_cents` is the original designated amount; it does not reflect later refunds. Reconcile refunds and fees from the main payment CSV and provider reports. Do not add the payment total to its allocation rows: they describe the same gift. Sandbox payments, failed payments and unverified acknowledgements are excluded.

## Read the columns

Gift amounts, donor-paid fees, processing fees and net amounts are in **NZD cents**. Fund codes and accounting keys identify the gift allocation. Checkout, payment and charge references help locate the source records.

A successful payment is separate from payout to Ev’s bank account. Payout references are recorded when available from Stripe; an empty field means no payout reference has been recorded. It does not establish that a payment failed. Compare the export with provider reports and bank deposits.

The original charge is retained after a refund. `refunded_cents` shows successful refunds, `refund_pending_cents` shows refunds still being processed, and `retained_charge_cents` is the original charge less successful refunds. Refund amounts include any returned donor-paid fee; they do not allocate a partial refund between gift and fee. Blank refund fields mean they have not yet been verified. `refunds_verified_at` records the latest check. Processor fees and processor net describe the original charge and exclude refund adjustments. Refund changes appear on the original payment’s row, so re-export that payment’s date range after a later refund.

Dispute status identifies card payments requiring review. Handle disputes and staff notifications in Stripe. This feature does not provide refund tools or generate annual charitable tax receipts. Donor-paid fees are separate and are not automatically classified as tax-receiptable donations.

The CSV contains donor information. Keep it within authorised finance workflows.

## Fetch giving through the finance API

Finance can use the same API key used to read reimbursement reports. The key needs the existing **Reimbursements: read reports** permission, and its linked person must have current finance membership. No new permission or website administrator access is needed. Keys are managed under **API → API keys** in the administration area.

Open the [API documentation](/api/v1/docs) and expand **Giving**. Both endpoints require `Authorization: Bearer YOUR_KEY`:

- `/api/v1/giving/payments?month=2026-11` returns confirmed website one-off payments with their fund allocations and provider references.
- `/api/v1/giving/summary?month=2026-11` returns totals by fund allocation.

Add `&fundCode=GIVESUNDAY26` to either URL to select Give Sunday payments only. Omit it for all website one-off giving. Manual bank-transfer acknowledgements, recurring gifts, failed payments and sandbox data are excluded. This is not a report of all donations recorded in Rock.

Choose a month as `YYYY-MM`. Months use New Zealand time, based on the provider observation timestamp, or the record creation timestamp when absent, matching the CSV date selection. Current months are partial. Reports can change after later reconciliation; `generatedAt` identifies when each response was produced. Responses contain at most 25,000 payments and fail rather than truncate if that limit is exceeded. Unknown or repeated parameters are rejected.

Amounts are NZD cents. `giftCents` is the designated gift, `donorFeeCents` is the fee added to the donor's payment, and `chargedCents` is their sum. BlinkPay has a fixed 50-cent processing fee per payment, identified by `processorFeeSource: "fixed-contract"`; its processing net is the amount charged less 50 cents. Stripe processing fees and net use recorded provider values. Missing provider values stay null.

Each payment appears once, with its allocations nested beneath it. Ordinary gifts have one allocation; Give Sunday payments may have several. Allocation amounts sum to the gift, excluding fees. The summary groups by the saved reference, accounting key, GL code and project. Display-name changes do not split totals; the latest matching payment supplies the display labels. Do not combine ordinary Building with Give Sunday Build simply because their names are similar.

Gift and allocation totals are before refunds. Successful and pending refund amounts, verification timestamps, dispute status and payout references are returned on payments. A null refund amount is not verified zero. The summary's `refundReview` counts payments with refunds, disputes or no refund verification; inspect payment records and provider reports before posting adjustments. Refunds are not automatically divided across allocations. Processor net describes the original charge before refund adjustments, not a confirmed bank payout.

Keep keys and giving records within authorised finance workflows. Never put an API key in a URL or email it.

## Match manual campaign transfers

Use the administrator export with `format=manual-allocations` and the same `from` and `to` dates to download prepared campaign transfer instructions. It contains the donor’s bank reference and code, intended total, acknowledgement time, and each saved opportunity allocation with its GL code and project.

Every row is **unverified**, even after the donor selects **I’ve set this up**. Match the actual bank deposit before recording income in finance. The transfer total repeats for each allocation: count it once per checkout, and use the allocation amounts as its breakdown. These records do not enter the confirmed payment export or campaign totals.

The deployment environment variable `GIVING_BLINKPAY_MAX_PAYMENT_MINOR` controls the BlinkPay maximum payment total in NZD cents, including the transaction fee. It defaults to `1000000` ($10,000); for example, `2000000` sets a $20,000 total cap. Confirm an increased merchant cap with BlinkPay before raising it, then redeploy the website with the updated variable. Changes apply to new checkouts; existing arrangements retain their agreed payment details.

## Post-apprentice support

In **Giving → Funds**, open the person's existing fund and select **Post-apprentice-related** when their apprenticeship has finished. This blocks new Ev checkout for that fund and sends donors to direct support instructions. Choose another active default first if this is the default fund.

The same record shows **Bank account name** and **Bank account number**. Enter the direct-support destination and save. Only approve **Bank details approved for publication** after Tatai confirms those exact details, then save again. Changing either account field clears approval. Missing or unapproved details are omitted from the handoff; Ev checkout remains blocked.

These transfers are outside Ev checkout. Existing gifts and recurring arrangements stay with Finance for separate review; changing these fields does not move or reallocate money.

Set **Gender** on the Giving Fund for an individual: **Male (he/him)** or **Female (she/her)**. Support messages use **his** or **her** accordingly. Leave **Not specified (they/them)** for neutral wording or funds that do not support an individual. The gender also appears as a column in the Giving Funds list.
