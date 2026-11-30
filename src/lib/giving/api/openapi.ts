const object = (properties: Record<string, object>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) })
const text = { type: 'string' }
const nullableText = { type: ['string', 'null'] }
const cents = { type: 'integer', description: 'NZD cents.' }
const nullableCents = { type: ['integer', 'null'], description: 'NZD cents; null means not recorded.' }
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const allocationFields = { reference: text, fundName: text, accountingKey: nullableText, glCode: nullableText, glName: nullableText, project: nullableText }
const metadata = {
  month: { type: 'string', pattern: '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' },
  timezone: { const: 'Pacific/Auckland' }, currency: { const: 'NZD' }, frequency: { const: 'one-off' },
  fundCode: nullableText, basis: { const: 'confirmed-gifts-before-refunds' },
  generatedAt: { type: 'string', format: 'date-time' }, paymentCount: { type: 'integer' },
}
export const givingApiSchemas = {
  GivingAllocation: object({ ...allocationFields, amountCents: cents }),
  GivingPayment: object({
    id: { type: 'integer' }, checkoutReference: text,
    paymentObservedAt: { type: ['string', 'null'], format: 'date-time' }, recordedAt: { type: 'string', format: 'date-time' },
    rockPersonAliasId: { type: ['integer', 'null'] }, provider: { enum: ['blinkpay', 'stripe'] }, status: { const: 'settled' }, fundCode: text,
    giftCents: cents, donorFeeCents: cents, chargedCents: cents,
    processorFeeCents: nullableCents, processorNetCents: nullableCents,
    processorFeeSource: { enum: ['fixed-contract', 'provider', null], description: 'BlinkPay uses the fixed 50-cent contract rate; Stripe uses recorded provider values.' },
    refundedCents: nullableCents, refundPendingCents: nullableCents, refundsVerifiedAt: { type: ['string', 'null'], format: 'date-time' },
    disputeStatus: nullableText, providerPaymentId: text, providerChargeId: nullableText, providerInvoiceId: nullableText,
    payoutId: nullableText, payoutStatus: nullableText,
    allocations: { type: 'array', items: ref('GivingAllocation') },
  }),
  GivingPaymentReport: object({ ...metadata, payments: { type: 'array', maxItems: 25000, items: ref('GivingPayment') } }),
  GivingSummary: object({ ...metadata, giftCents: cents, donorFeeCents: cents, chargedCents: cents,
    funds: { type: 'array', items: object({ ...allocationFields, giftCents: cents }) },
    refundReview: object({ paymentsWithoutVerification: { type: 'integer' }, paymentsWithRefunds: { type: 'integer' }, paymentsWithDisputes: { type: 'integer' } }),
  }),
}
export function givingApiPaths(errorResponses: Record<string, object>) {
  const operation = (operationId: string, summary: string, schema: string) => ({
    operationId, summary, tags: ['Giving'], 'x-required-scopes': ['reimbursements:reports:read'],
    description: 'Requires an existing API key with reimbursements:reports:read and current finance membership. Confirmed production one-off gifts only. Month bounds are inclusive start/exclusive next-month start in Pacific/Auckland, using provider observation time (recorded time if absent), matching the finance CSV. Original gifts and allocations are not reduced by refunds. Historical results can change after reconciliation. Maximum 25,000 payments; no truncation or pagination. Unknown and repeated query parameters return 400.',
    parameters: [
      { name: 'month', in: 'query', required: true, schema: metadata.month, example: '2026-11' },
      { name: 'fundCode', in: 'query', schema: { type: 'string', minLength: 1, maxLength: 100 }, example: 'GIVESUNDAY26', description: 'Exact original payment fund code. GIVESUNDAY26 selects Give Sunday payments and all their allocations.' },
    ],
    responses: { '200': { description: 'Current report; all monetary amounts are NZD cents. Missing payout references do not establish payout status.', content: { 'application/json': { schema: ref(schema) } } }, ...errorResponses },
  })
  return {
    '/giving/payments': { get: operation('givingPayments', 'Retrieve confirmed one-off payments and their fund splits', 'GivingPaymentReport') },
    '/giving/summary': { get: operation('givingSummary', 'Retrieve monthly one-off giving totals by fund allocation', 'GivingSummary') },
  }
}
