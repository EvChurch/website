import type { Pool } from 'pg'
import { z } from 'zod-v3'
import { ApiError } from '@/lib/api/keys'

const querySchema = z.object({
  month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/),
  fundCode: z.string().min(1).max(100).optional(),
}).strict()
export function parseGivingQuery(params: URLSearchParams) {
  if (new Set(params.keys()).size !== [...params.keys()].length) throw new ApiError('invalid_request', 'Query parameters must not be repeated.', 400)
  return querySchema.parse(Object.fromEntries(params))
}
export interface GivingAllocation {
  reference: string; fundName: string; accountingKey: string | null;
  glCode: string | null; glName: string | null; project: string | null; amountCents: number;
}
export interface GivingPayment {
  id: number; checkoutReference: string; paymentObservedAt: string | null; recordedAt: string;
  rockPersonAliasId: number | null; provider: 'blinkpay' | 'stripe'; status: 'settled';
  fundCode: string; giftCents: number; donorFeeCents: number; chargedCents: number;
  processorFeeCents: number | null; processorNetCents: number | null;
  processorFeeSource: 'fixed-contract' | 'provider' | null;
  refundedCents: number | null; refundPendingCents: number | null; refundsVerifiedAt: string | null;
  disputeStatus: string | null; providerPaymentId: string; providerChargeId: string | null;
  providerInvoiceId: string | null; payoutId: string | null; payoutStatus: string | null;
  allocations: GivingAllocation[];
}
interface PaymentRow {
  id: number; checkout_reference: string; provider_observed_at: Date | null; created_at: Date;
  rock_person_alias_id: string | null; payment_provider: GivingPayment['provider']; fund_code: string;
  amount_minor: string; transaction_fee_minor: string; processing_fee_minor: string | null; net_minor: string | null;
  refunded_minor: string | null; refund_pending_minor: string | null; refunds_verified_at: Date | null;
  dispute_status: string | null; provider_payment_id: string; provider_charge_id: string | null;
  provider_invoice_id: string | null; payout_id: string | null; payout_status: string | null;
  allocations: GivingAllocation[];
}
function safeInteger(value: string | number): number {
  const result = Number(value)
  if (!Number.isSafeInteger(result)) throw new Error('Invalid integer value')
  return result
}
function nullableInteger(value: string | null) { return value === null ? null : safeInteger(value) }

/** One query gives payments and their allocation snapshots a consistent database view. */
export async function givingPayments(db: Pick<Pool, 'query'>, params: URLSearchParams) {
  const query = parseGivingQuery(params)
  const result = await db.query<PaymentRow>(`SELECT gift.id, checkout.correlation_key checkout_reference,
    gift.provider_observed_at, gift.created_at, giver.rock_person_alias_id, gift.payment_provider, gift.fund_code,
    gift.amount_minor, gift.transaction_fee_minor, gift.processing_fee_minor, gift.net_minor,
    gift.refunded_minor, gift.refund_pending_minor, gift.refunds_verified_at, gift.dispute_status,
    gift.provider_payment_id, gift.provider_charge_id, gift.provider_invoice_id, gift.payout_id, gift.payout_status,
    COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'reference', allocation.reference, 'fundName', allocation.fund_name, 'accountingKey', NULL,
      'glCode', allocation.gl_code, 'glName', allocation.gl_name, 'project', allocation.project,
      'amountCents', allocation.amount_minor) ORDER BY allocation.opportunity_id)
      FROM giving_checkout_allocations allocation WHERE allocation.checkout_id=checkout.id),
      jsonb_build_array(jsonb_build_object('reference', gift.fund_code, 'fundName', gift.fund_name,
        'accountingKey', gift.fund_accounting_key, 'glCode', NULL, 'glName', NULL, 'project', NULL,
        'amountCents', gift.amount_minor))) allocations
    FROM giving_gifts gift
    JOIN giving_checkouts checkout ON checkout.id=gift.checkout_id AND checkout.context_key=gift.context_key
    JOIN giving_givers giver ON giver.id=gift.giver_id AND giver.context_key=gift.context_key
    WHERE gift.context_key='production' AND gift.environment='production' AND gift.synthetic=false AND gift.status='settled'
      AND checkout.environment='production' AND checkout.synthetic=false AND checkout.frequency='one-off'
      AND giver.environment='production' AND giver.synthetic=false
      AND COALESCE(gift.provider_observed_at,gift.created_at)>=($1::date::timestamp AT TIME ZONE 'Pacific/Auckland')
      AND COALESCE(gift.provider_observed_at,gift.created_at)<(($1::date+interval '1 month')::timestamp AT TIME ZONE 'Pacific/Auckland')
      AND ($2::text IS NULL OR gift.fund_code=$2)
    ORDER BY gift.id LIMIT 25001`, [`${query.month}-01`, query.fundCode ?? null])
  if (result.rows.length > 25000) throw new ApiError('too_many_payments', 'Maximum 25,000 payments per response. Narrow the query with fundCode.', 400)
  const payments: GivingPayment[] = result.rows.map(row => {
    const giftCents = safeInteger(row.amount_minor), donorFeeCents = safeInteger(row.transaction_fee_minor)
    const chargedCents = safeInteger(giftCents + donorFeeCents)
    const allocations = row.allocations.map(allocation => ({ ...allocation, amountCents: safeInteger(allocation.amountCents) }))
    if (allocations.reduce((sum, allocation) => safeInteger(sum + allocation.amountCents), 0) !== giftCents) throw new Error('Allocation total differs from gift')
    return {
      id: row.id, checkoutReference: row.checkout_reference, paymentObservedAt: row.provider_observed_at?.toISOString() ?? null,
      recordedAt: row.created_at.toISOString(), rockPersonAliasId: nullableInteger(row.rock_person_alias_id),
      provider: row.payment_provider, status: 'settled', fundCode: row.fund_code,
      giftCents, donorFeeCents, chargedCents,
      processorFeeCents: row.payment_provider === 'blinkpay' ? 50 : nullableInteger(row.processing_fee_minor),
      processorNetCents: row.payment_provider === 'blinkpay' ? chargedCents - 50 : nullableInteger(row.net_minor),
      processorFeeSource: row.payment_provider === 'blinkpay' ? 'fixed-contract' : row.processing_fee_minor === null ? null : 'provider',
      refundedCents: nullableInteger(row.refunded_minor), refundPendingCents: nullableInteger(row.refund_pending_minor),
      refundsVerifiedAt: row.refunds_verified_at?.toISOString() ?? null, disputeStatus: row.dispute_status,
      providerPaymentId: row.provider_payment_id, providerChargeId: row.provider_charge_id,
      providerInvoiceId: row.provider_invoice_id, payoutId: row.payout_id, payoutStatus: row.payout_status, allocations,
    }
  })
  return { month: query.month, timezone: 'Pacific/Auckland', currency: 'NZD', frequency: 'one-off',
    fundCode: query.fundCode ?? null, basis: 'confirmed-gifts-before-refunds', generatedAt: new Date().toISOString(),
    paymentCount: payments.length, payments }
}
export function givingSummary(report: Awaited<ReturnType<typeof givingPayments>>) {
  const { payments, ...metadata } = report
  const funds = new Map<string, GivingAllocation>()
  let giftCents = 0, donorFeeCents = 0, chargedCents = 0
  for (const payment of payments) {
    giftCents = safeInteger(giftCents + payment.giftCents)
    donorFeeCents = safeInteger(donorFeeCents + payment.donorFeeCents)
    chargedCents = safeInteger(chargedCents + payment.chargedCents)
    for (const allocation of payment.allocations) {
      const { amountCents, ...fund } = allocation
      // Display labels can change without changing the accounting destination.
      const key = JSON.stringify([fund.reference, fund.accountingKey, fund.glCode, fund.project])
      const current = funds.get(key)
      funds.set(key, { ...fund, amountCents: safeInteger((current?.amountCents ?? 0) + amountCents) })
    }
  }
  return { ...metadata, giftCents, donorFeeCents, chargedCents,
    funds: [...funds.values()].sort((a, b) => a.reference.localeCompare(b.reference)).map(({ amountCents, ...fund }) => ({ ...fund, giftCents: amountCents })),
    refundReview: { paymentsWithoutVerification: payments.filter(payment => !payment.refundsVerifiedAt).length,
      paymentsWithRefunds: payments.filter(payment => (payment.refundedCents ?? 0) > 0 || (payment.refundPendingCents ?? 0) > 0).length,
      paymentsWithDisputes: payments.filter(payment => payment.disputeStatus !== null).length },
  }
}
