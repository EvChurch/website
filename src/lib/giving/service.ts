import { requireOpenGivingFund } from './completed-apprenticeships'
import { CAMPAIGN_CHECKOUT_NAME, CAMPAIGN_CHECKOUT_FUND_CODE, campaignGiftsSchema, campaignGiftDefinition, campaignGiftTotal, type CampaignCheckoutGift } from './campaign-checkout'
import { assertBlinkPayPaymentDetails } from './blinkpay/payment-provenance'
import { exceedsBlinkPayPaymentLimit } from './blinkpay/limits'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'

import type { Pool, PoolClient } from 'pg'

import type { GivingIdentityInput, ResolvedGivingIdentity } from './rock-identity'
import { isGivingCapabilityToken, type GivingCheckoutStatus, type GivingContext, type ProviderOperationAction, type ProviderOperationStatus } from './contracts'
import {
  GIVING_FREQUENCIES,
  type BlinkPayAmount,
  type BlinkPayConsent,
  type BlinkPayFixedRecurringPayment,
  type BlinkPayMutationResult,
  type BlinkPayOperationKeys,
  type BlinkPayQuickPayment,
  type CreateEnduringConsentRequest,
  type CreateFixedRecurringPaymentRequest,
  type CreateQuickPaymentRequest,
  type GivingFrequency,
} from './blinkpay/types'
import { minorUnitsToNzd, validateNzDate, validatePeriod } from './blinkpay/validation'
import { blinkPayCallbackOrigin } from './blinkpay/config'
import { givingBankCode, givingBankTransferDetails, type GivingBankTransferPreparation } from './bank-transfer'
import { MAX_GIVING_TRANSACTION_FEE_MINOR } from './fees'

const CHECKOUT_CAPABILITY_TTL_MS = 30 * 60 * 1000
const BANK_TRANSFER_ACKNOWLEDGEMENT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const CONTROL = /[\u0000-\u001f\u007f]/u

export type CheckoutResultCode = 'processing' | 'cancelled' | 'rejected' | 'expired' | 'unknown' | 'verified'

export interface GivingCheckoutSubmission {
  campaignGifts?: CampaignCheckoutGift[]
  submissionKey: string
  amountMinor: number
  transactionFeeMinor: number
  fundId: number
  frequency: GivingFrequency
  firstPaymentDate: string | null
  firstName: string
  lastName: string
  email: string
  turnstileToken: string
}

export interface GivingCheckoutRecord extends GivingContext {
  id: number
  giverId: number | null
  bankReference: string | null
  bankCode: string
  fundId: number
  fundName: string
  fundCode: string
  fundAccountingKey: string
  amountMinor: number
  transactionFeeMinor: number
  frequency: GivingFrequency
  firstPaymentDate: string | null
  correlationKey: string
  submissionKeyDigest: string
  submissionDigest: string
  gatewayRedirectUri: string | null
  status: 'draft' | 'authorising' | 'verifying' | 'unknown' | 'completed' | 'failed'
  resultCode: CheckoutResultCode | null
  giverFirstName?: string
}

export interface GivingCheckoutOperation {
  id: number
  action: Extract<ProviderOperationAction, 'blinkpay.create-payment' | 'blinkpay.create-consent' | 'blinkpay.create-schedule'>
  status: ProviderOperationStatus
  providerId: string | null
  requestId: string
  idempotencyKey: string
  requestDigest: string
}

interface CreateCheckoutInput extends GivingContext {
  paymentProvider?: 'blinkpay' | 'stripe' | 'manual'
  submission: GivingCheckoutSubmission
  submissionKeyDigest: string
  submissionDigest: string
  correlationKey: string
  returnCapabilityDigest: string
  returnCapabilityExpiresAt: Date
  currentTime: Date
}

export type GivingCheckoutStartResult =
  | { outcome: 'embedded'; clientSecret: string; publishableKey: string; statusToken: string }
  | { outcome: 'redirect'; gatewayRedirectUri: string; statusToken: string; returnToken: string; correlationKey: string; reused: boolean }
  | { outcome: 'unknown'; retryAllowed: false; statusToken: string; correlationKey: string; reused: boolean }

export interface GivingCheckoutRepository {
  createOrReuse(input: CreateCheckoutInput): Promise<{ checkout: GivingCheckoutRecord; reused: boolean; disposition: 'start' | 'redirect' | 'recover' }>
  get(checkoutId: number): Promise<GivingCheckoutRecord | null>
  rotateStatusCapability(checkoutId: number, statusDigest: string, bindingDigest: string, expiresAt: Date): Promise<void>
  prepareOperation(checkout: GivingCheckoutRecord, action: GivingCheckoutOperation['action'], requestDigest: string, keys: BlinkPayOperationKeys): Promise<GivingCheckoutOperation>
  markSubmitted(operationId: number): Promise<void>
  markUnknown(operationId: number, code: string): Promise<void>
  recordAcceptedUnknown(input: { checkoutId: number; operationId: number; action: GivingCheckoutOperation['action']; providerId: string; providerRequestId?: string; code: string }): Promise<void>
  markFailed(operationId: number, code: string): Promise<void>
  recordHostedSuccess(input: { checkout: GivingCheckoutRecord; operation: GivingCheckoutOperation; providerId: string; gatewayRedirectUri: string; providerRequestId?: string }): Promise<void>
  consumeReturn(returnDigest: string, expectedProviderId: string | null, now: Date, statusDigest: string, bindingDigest: string, statusExpiresAt: Date): Promise<GivingCheckoutRecord | null>
  findByStatusCapability(statusDigest: string, now: Date): Promise<GivingCheckoutRecord | null>
  findOperation(checkoutId: number, action: GivingCheckoutOperation['action']): Promise<GivingCheckoutOperation | null>
  completeOneOff(checkout: GivingCheckoutRecord, paymentId: string, observedAt: Date, providerRequestId?: string): Promise<void>
  recordConsentAuthorised(checkout: GivingCheckoutRecord, consentId: string, observedAt: Date, providerRequestId?: string): Promise<number | null>
  bindScheduleProviderId(checkout: GivingCheckoutRecord, operation: GivingCheckoutOperation, consentId: number, providerScheduleId: string, providerRequestId?: string): Promise<void>
  completeSchedule(checkout: GivingCheckoutRecord, operation: GivingCheckoutOperation, consentId: number, provider: BlinkPayFixedRecurringPayment, observedAt: Date): Promise<void>
  setProcessing(checkoutId: number): Promise<void>
  setFailed(checkoutId: number, code: Extract<CheckoutResultCode, 'cancelled' | 'rejected' | 'expired'>): Promise<void>
  acknowledgeBankSetup(capabilityDigest: string, now: Date): Promise<boolean>
  acknowledgeBankSetupByCheckoutId(checkoutId: number, now: Date): Promise<boolean>
  markBankTransferPrepared(checkoutId: number, now: Date): Promise<number>
}

export interface GivingCheckoutBlinkPayClient {
  createQuickPayment(input: CreateQuickPaymentRequest, keys: BlinkPayOperationKeys): Promise<BlinkPayMutationResult<{ quick_payment_id: string; redirect_uri: string }>>
  getQuickPayment(id: string): Promise<BlinkPayQuickPayment>
  createEnduringConsent(input: CreateEnduringConsentRequest, keys: BlinkPayOperationKeys): Promise<BlinkPayMutationResult<{ consent_id: string; redirect_uri: string }>>
  getEnduringConsent(id: string): Promise<BlinkPayConsent>
  createFixedRecurringPayment(input: CreateFixedRecurringPaymentRequest, keys: BlinkPayOperationKeys): Promise<BlinkPayMutationResult<{ fixed_recurring_payment_id: string }>>
  getFixedRecurringPayment(id: string): Promise<BlinkPayFixedRecurringPayment>
  isPaymentSettled(value: { status: string }): boolean
  isConsentAuthorised(value: { status: string }): boolean
  isFixedRecurringPaymentActive(value: { status: string }): boolean
}

interface GivingCheckoutDependencies {
  maximumPaymentMinor?: number
  repository: GivingCheckoutRepository
  blinkPay: GivingCheckoutBlinkPayClient | ((environment: GivingContext['environment']) => GivingCheckoutBlinkPayClient)
  resolveIdentity(input: GivingContext & { checkoutId: number; identity: GivingIdentityInput }): Promise<ResolvedGivingIdentity>
  digestSecret: string
  now?: () => Date
  randomBytes?: (size: number) => Buffer
  uuid?: () => string
}

interface GivingBankTransferDependencies {
  repository: GivingCheckoutRepository
  resolveIdentity(input: GivingContext & { checkoutId: number; identity: GivingIdentityInput }): Promise<ResolvedGivingIdentity>
  digestSecret: string
  now?: () => Date
  randomBytes?: (size: number) => Buffer
  uuid?: () => string
}

export class GivingCheckoutError extends Error {
  constructor(public readonly code: 'invalid' | 'unavailable' | 'unknown' | 'conflict') {
    super('Giving checkout unavailable')
    this.name = 'GivingCheckoutError'
  }
}

function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function boundedText(value: unknown, maximum: number) {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum && !CONTROL.test(value)
}

export function validateGivingCheckoutSubmission(value: unknown): GivingCheckoutSubmission {
  const keys = ['submissionKey','amountMinor','transactionFeeMinor','fundId','frequency','firstPaymentDate','firstName','lastName','email','turnstileToken']
  if (value && typeof value === 'object' && 'campaignGifts' in value) keys.push('campaignGifts')
  if (!exactObject(value, keys)) throw new GivingCheckoutError('invalid')
  const frequency = String(value.frequency)
  if (!isGivingCapabilityToken(value.submissionKey) || !Number.isSafeInteger(value.amountMinor) || Number(value.amountMinor) <= 0 ||
      !Number.isSafeInteger(value.transactionFeeMinor) || Number(value.transactionFeeMinor) < 0 || Number(value.transactionFeeMinor) > MAX_GIVING_TRANSACTION_FEE_MINOR ||
      !Number.isSafeInteger(Number(value.amountMinor) + Number(value.transactionFeeMinor)) ||
      !Number.isSafeInteger(value.fundId) || Number(value.fundId) <= 0 ||
      !GIVING_FREQUENCIES.includes(frequency as GivingFrequency) ||
      !boundedText(value.firstName, 100) || !boundedText(value.lastName, 100) || !boundedText(value.email, 320) || !boundedText(value.turnstileToken, 4096)) {
    throw new GivingCheckoutError('invalid')
  }
  if ('campaignGifts' in value) {
    const gifts = campaignGiftsSchema.safeParse(value.campaignGifts)
    if (!gifts.success || frequency !== 'one-off' || campaignGiftTotal(gifts.data) !== value.amountMinor) throw new GivingCheckoutError('invalid')
  }
  const firstPaymentDate = value.firstPaymentDate
  if (frequency === 'one-off') {
    if (firstPaymentDate !== null) throw new GivingCheckoutError('invalid')
  } else {
    if (typeof firstPaymentDate !== 'string') throw new GivingCheckoutError('invalid')
    validatePeriod(frequency)
    validateNzDate(firstPaymentDate)
  }
  return value as unknown as GivingCheckoutSubmission
}

function hmac(secret: string, value: string) {
  if (Buffer.byteLength(secret) < 32) throw new GivingCheckoutError('unavailable')
  return createHmac('sha256', secret).update(value).digest('hex')
}

export function submissionKeyDigest(secret: string, context: GivingContext, submissionKey: string) {
  return hmac(secret, `giving-checkout-key-v1\0${context.contextKey}\0${context.environment}\0${submissionKey}`)
}

export function canonicalSubmissionDigest(secret: string, submission: GivingCheckoutSubmission) {
  const canonical = JSON.stringify({
    ...(submission.campaignGifts ? { campaignGifts: [...submission.campaignGifts].sort((a,b) => a.opportunityId.localeCompare(b.opportunityId)) } : {}),
    amountMinor: submission.amountMinor,
    transactionFeeMinor: submission.transactionFeeMinor,
    fundId: submission.fundId,
    frequency: submission.frequency,
    firstPaymentDate: submission.firstPaymentDate,
    firstName: submission.firstName.normalize('NFC').trim(),
    lastName: submission.lastName.normalize('NFC').trim(),
    email: submission.email.normalize('NFC').trim().toLowerCase(),
  })
  return hmac(secret, `giving-checkout-request-v1\0${canonical}`)
}

export function capabilityDigest(purpose: 'return' | 'status', token: string) {
  return createHash('sha256').update(`giving-checkout-v1\0${purpose}\0${token}`).digest('base64url')
}

function requestDigest(action: string, checkout: GivingCheckoutRecord) {
  return createHash('sha256').update(JSON.stringify({ action, checkoutId: checkout.id, contextKey: checkout.contextKey, amountMinor: checkout.amountMinor, transactionFeeMinor: checkout.transactionFeeMinor, frequency: checkout.frequency, firstPaymentDate: checkout.firstPaymentDate, fundCode: checkout.fundCode, bankReference: checkout.bankReference })).digest('hex')
}

export async function prepareGivingBankTransfer(
  input: GivingContext & { submission: GivingCheckoutSubmission },
  dependencies: GivingBankTransferDependencies,
): Promise<GivingBankTransferPreparation & { checkoutId: number; emailDeliveryId: number }> {
  const submission = validateGivingCheckoutSubmission(input.submission)
  const now = dependencies.now?.() ?? new Date()
  const random = dependencies.randomBytes ?? randomBytes
  const uuid = dependencies.uuid ?? randomUUID
  const capability = random(32).toString('base64url')
  const created = await dependencies.repository.createOrReuse({
    ...input,
    submission,
    submissionKeyDigest: submissionKeyDigest(dependencies.digestSecret, input, submission.submissionKey),
    submissionDigest: canonicalSubmissionDigest(dependencies.digestSecret, submission),
    correlationKey: uuid(),
    returnCapabilityDigest: capabilityDigest('return', capability),
    returnCapabilityExpiresAt: new Date(now.getTime() + BANK_TRANSFER_ACKNOWLEDGEMENT_TTL_MS),
    currentTime: now,
  })
  if (created.disposition !== 'start') throw new GivingCheckoutError('conflict')

  let bankReference = created.checkout.bankReference
  if (!bankReference) {
    const resolved = await dependencies.resolveIdentity({
      contextKey: created.checkout.contextKey,
      environment: created.checkout.environment,
      synthetic: created.checkout.synthetic,
      checkoutId: created.checkout.id,
      identity: {
        kind: 'guest',
        firstName: submission.firstName,
        lastName: submission.lastName,
        email: submission.email,
      },
    })
    bankReference = resolved.bankReference
  }
  const emailDeliveryId = await dependencies.repository.markBankTransferPrepared(created.checkout.id, now)
  return {
    ...givingBankTransferDetails(created.checkout.fundCode, created.checkout.bankCode, bankReference),
    acknowledgementToken: capability,
    checkoutId: created.checkout.id,
    emailDeliveryId,
  }
}

export async function acknowledgeGivingBankSetup(
  token: string,
  dependencies: Pick<GivingBankTransferDependencies, 'repository'> & { now?: () => Date },
) {
  if (!isGivingCapabilityToken(token)) throw new GivingCheckoutError('invalid')
  return dependencies.repository.acknowledgeBankSetup(capabilityDigest('return', token), dependencies.now?.() ?? new Date())
}

export async function acknowledgeGivingBankSetupByCheckoutId(
  checkoutId: number,
  dependencies: Pick<GivingBankTransferDependencies, 'repository'> & { now?: () => Date },
) {
  if (!Number.isSafeInteger(checkoutId) || checkoutId < 1) throw new GivingCheckoutError('invalid')
  return dependencies.repository.acknowledgeBankSetupByCheckoutId(checkoutId, dependencies.now?.() ?? new Date())
}

function amount(amountMinor: number): BlinkPayAmount { return { total: minorUnitsToNzd(amountMinor), currency: 'NZD' } }
function chargedAmountMinor(checkout: GivingCheckoutRecord) { return checkout.amountMinor + checkout.transactionFeeMinor }
function keys(operation: GivingCheckoutOperation): BlinkPayOperationKeys { return { requestId: operation.requestId, idempotencyKey: operation.idempotencyKey } }
function failedConsent(status: string): 'cancelled' | 'rejected' | 'expired' | null {
  const normal = status.toLowerCase()
  switch (normal) {
    case 'cancelled': case 'canceled': case 'revoked': return 'cancelled'
    case 'expired': case 'gatewaytimeout': return 'expired'
    case 'rejected': case 'failed': return 'rejected'
    default: return null
  }
}

export function createGivingCheckoutService(dependencies: GivingCheckoutDependencies) {
  const now = dependencies.now ?? (() => new Date())
  const random = dependencies.randomBytes ?? randomBytes
  const uuid = dependencies.uuid ?? randomUUID
  const operationKeys = () => ({ requestId: uuid(), idempotencyKey: uuid() })
  const blinkPayFor = (checkout: GivingCheckoutRecord) => typeof dependencies.blinkPay === 'function' ? dependencies.blinkPay(checkout.environment) : dependencies.blinkPay

  async function executeHosted(checkout: GivingCheckoutRecord, action: Extract<GivingCheckoutOperation['action'], 'blinkpay.create-payment' | 'blinkpay.create-consent'>) {
    const blinkPay = blinkPayFor(checkout)
    let operation = await dependencies.repository.prepareOperation(checkout, action, requestDigest(action, checkout), operationKeys())
    if (operation.status === 'succeeded') {
      if (!checkout.gatewayRedirectUri) throw new GivingCheckoutError('unknown')
      return checkout.gatewayRedirectUri
    }
    if (operation.status !== 'prepared') throw new GivingCheckoutError('unknown')
    await dependencies.repository.markSubmitted(operation.id)
    operation = { ...operation, status: 'submitted' }
    const redirectUri = `${blinkPayCallbackOrigin()}/give/return`
    if (!checkout.bankReference) throw new GivingCheckoutError('conflict')
    const pcr = { particulars: checkout.fundCode.slice(0, 12), code: checkout.bankCode, reference: checkout.bankReference }
    let result
    try {
      result = action === 'blinkpay.create-payment'
        ? await blinkPay.createQuickPayment({ type: 'single', flow: { detail: { type: 'gateway', redirect_uri: redirectUri } }, amount: amount(chargedAmountMinor(checkout)), pcr }, keys(operation))
        : await blinkPay.createEnduringConsent({ type: 'enduring', flow: { detail: { type: 'gateway', redirect_uri: redirectUri } }, from_timestamp: now().toISOString(), period: checkout.frequency as Exclude<GivingFrequency, 'one-off'>, maximum_amount_period: amount(chargedAmountMinor(checkout)), maximum_amount_payment: amount(chargedAmountMinor(checkout)) }, keys(operation))
    } catch (error) {
      const rejected = typeof error === 'object' && error !== null && 'code' in error && error.code === 'request-rejected'
      if (rejected) {
        await dependencies.repository.markFailed(operation.id, 'rejected')
        await dependencies.repository.setFailed(checkout.id, 'rejected')
      } else {
        await dependencies.repository.markUnknown(operation.id, 'request-ambiguous')
      }
      throw new GivingCheckoutError(rejected ? 'unavailable' : 'unknown')
    }
    if (result.outcome === 'unknown') {
      await dependencies.repository.markUnknown(operation.id, result.reason)
      throw new GivingCheckoutError('unknown')
    }
    const providerId = 'quick_payment_id' in result.value ? result.value.quick_payment_id : result.value.consent_id
    try {
      await dependencies.repository.recordHostedSuccess({ checkout, operation, providerId, gatewayRedirectUri: result.value.redirect_uri, providerRequestId: result.metadata.correlationId })
    } catch {
      await dependencies.repository.recordAcceptedUnknown({ checkoutId: checkout.id, operationId: operation.id, action, providerId, providerRequestId: result.metadata.correlationId, code: 'provider-accepted-binding-failed' }).catch(() => undefined)
      throw new GivingCheckoutError('unknown')
    }
    return result.value.redirect_uri
  }

  async function start(input: GivingContext & { submission: GivingCheckoutSubmission }) {
    const submission = validateGivingCheckoutSubmission(input.submission)
    if (exceedsBlinkPayPaymentLimit(submission.amountMinor, submission.transactionFeeMinor, dependencies.maximumPaymentMinor)) throw new GivingCheckoutError('invalid')
    const current = now()
    const returnToken = random(32).toString('base64url')
    const statusToken = random(32).toString('base64url')
    const keyDigest = submissionKeyDigest(dependencies.digestSecret, input, submission.submissionKey)
    const submissionDigest = canonicalSubmissionDigest(dependencies.digestSecret, submission)
    const created = await dependencies.repository.createOrReuse({
      ...input, submission, submissionKeyDigest: keyDigest, submissionDigest, correlationKey: uuid(),
      returnCapabilityDigest: capabilityDigest('return', returnToken),
      returnCapabilityExpiresAt: new Date(current.getTime() + CHECKOUT_CAPABILITY_TTL_MS),
      currentTime: current,
    })
    let checkout = created.checkout
    await dependencies.repository.rotateStatusCapability(checkout.id, capabilityDigest('status', statusToken), capabilityDigest('status', statusToken), new Date(current.getTime() + CHECKOUT_CAPABILITY_TTL_MS))
    if (created.disposition === 'redirect' && checkout.gatewayRedirectUri) return { outcome: 'redirect', gatewayRedirectUri: checkout.gatewayRedirectUri, statusToken, returnToken, correlationKey: checkout.correlationKey, reused: true } satisfies GivingCheckoutStartResult
    if (created.disposition === 'recover') return { outcome: 'unknown', retryAllowed: false, statusToken, correlationKey: checkout.correlationKey, reused: created.reused } satisfies GivingCheckoutStartResult
    const identity: GivingIdentityInput = { kind: 'guest', firstName: submission.firstName, lastName: submission.lastName, email: submission.email }
    const resolvedIdentity = await dependencies.resolveIdentity({ contextKey: checkout.contextKey, environment: checkout.environment, synthetic: checkout.synthetic, checkoutId: checkout.id, identity })
    checkout = { ...checkout, giverId: resolvedIdentity.giverId, bankReference: resolvedIdentity.bankReference }
    try {
      const gatewayRedirectUri = await executeHosted(checkout, checkout.frequency === 'one-off' ? 'blinkpay.create-payment' : 'blinkpay.create-consent')
      return { outcome: 'redirect', gatewayRedirectUri, statusToken, returnToken, correlationKey: checkout.correlationKey, reused: false } satisfies GivingCheckoutStartResult
    } catch (error) {
      if (error instanceof GivingCheckoutError && error.code === 'unknown') {
        return { outcome: 'unknown', retryAllowed: false, statusToken, correlationKey: checkout.correlationKey, reused: false } satisfies GivingCheckoutStartResult
      }
      throw error
    }
  }

  async function continueRecurring(checkout: GivingCheckoutRecord, consentId: string) {
    const blinkPay = blinkPayFor(checkout)
    const consent = await blinkPay.getEnduringConsent(consentId)
    if (!blinkPay.isConsentAuthorised(consent)) {
      const failure = failedConsent(consent.status)
      if (failure) await dependencies.repository.setFailed(checkout.id, failure)
      else await dependencies.repository.setProcessing(checkout.id)
      return
    }
    const localConsentId = await dependencies.repository.recordConsentAuthorised(checkout, consentId, new Date(consent.status_updated_timestamp), consent.provider_correlation_id)
    if (localConsentId === null) return
    let operation = await dependencies.repository.prepareOperation(checkout, 'blinkpay.create-schedule', requestDigest('blinkpay.create-schedule', checkout), operationKeys())
    if (operation.status === 'unknown' || operation.status === 'submitted') {
      if (!operation.providerId) return
    } else if (operation.status === 'prepared') {
      await dependencies.repository.markSubmitted(operation.id)
      operation = { ...operation, status: 'submitted' }
      let result
      try {
        result = await blinkPay.createFixedRecurringPayment({
          consent_id: consentId, consent_status: consent.status, period: checkout.frequency as Exclude<GivingFrequency, 'one-off'>,
          start_date: checkout.firstPaymentDate!, amount: amount(chargedAmountMinor(checkout)), amount_minor: chargedAmountMinor(checkout),
          maximum_amount_payment_minor: chargedAmountMinor(checkout), maximum_amount_period_minor: chargedAmountMinor(checkout),
          pcr: { particulars: checkout.fundCode.slice(0, 12), code: checkout.bankCode, reference: checkout.bankReference ?? (() => { throw new GivingCheckoutError('conflict') })() }, retry_strategy: 'same_day',
        }, keys(operation))
      } catch (error) {
        const rejected = typeof error === 'object' && error !== null && 'code' in error && error.code === 'request-rejected'
        if (rejected) {
          await dependencies.repository.markFailed(operation.id, 'rejected')
          await dependencies.repository.setFailed(checkout.id, 'rejected')
        } else {
          await dependencies.repository.markUnknown(operation.id, 'request-ambiguous')
        }
        return
      }
      if (result.outcome === 'unknown') { await dependencies.repository.markUnknown(operation.id, result.reason); return }
      try {
        await dependencies.repository.bindScheduleProviderId(checkout, operation, localConsentId, result.value.fixed_recurring_payment_id, result.metadata.correlationId)
      } catch {
        await dependencies.repository.recordAcceptedUnknown({ checkoutId: checkout.id, operationId: operation.id, action: 'blinkpay.create-schedule', providerId: result.value.fixed_recurring_payment_id, providerRequestId: result.metadata.correlationId, code: 'provider-accepted-binding-failed' })
        return
      }
      operation = { ...operation, status: 'succeeded', providerId: result.value.fixed_recurring_payment_id }
    }
    if (!operation.providerId) return
    const schedule = await blinkPay.getFixedRecurringPayment(operation.providerId)
    if (schedule.fixed_recurring_payment_id !== operation.providerId || schedule.consent_id !== consentId ||
        schedule.amount.currency !== 'NZD' || schedule.amount.total !== minorUnitsToNzd(chargedAmountMinor(checkout)) ||
        schedule.start_date !== checkout.firstPaymentDate) throw new GivingCheckoutError('conflict')
    if (blinkPay.isFixedRecurringPaymentActive(schedule)) await dependencies.repository.completeSchedule(checkout, operation, localConsentId, schedule, now())
    else await dependencies.repository.setProcessing(checkout.id)
  }

  async function verify(checkoutId: number) {
    const checkout = await dependencies.repository.get(checkoutId)
    if (!checkout) throw new GivingCheckoutError('unavailable')
    if (checkout.frequency === 'one-off') {
      const blinkPay = blinkPayFor(checkout)
      const operation = await dependencies.repository.findOperation(checkout.id, 'blinkpay.create-payment')
      if (!operation?.providerId) return dependencies.repository.setProcessing(checkout.id)
      const quick = await blinkPay.getQuickPayment(operation.providerId)
      const settled = quick.consent.payments.find((payment) => blinkPay.isPaymentSettled(payment))
      const rejected = quick.consent.payments.find((payment) => payment.status === 'Rejected')
      if (settled) {
        if (quick.quick_payment_id !== operation.providerId || !checkout.bankReference ||
            settled.detail.consent_id !== quick.consent.consent_id) throw new GivingCheckoutError('conflict')
        const expected = { amountMinor: chargedAmountMinor(checkout), fundCode: checkout.fundCode, bankCode: checkout.bankCode, bankReference: checkout.bankReference }
        // Successful single payments inherit amount/PCR from the single consent.
        assertBlinkPayPaymentDetails(quick.consent.detail, expected)
        if (settled.detail.amount !== undefined || settled.detail.pcr !== undefined) assertBlinkPayPaymentDetails({ ...quick.consent.detail, ...settled.detail }, expected)
        await dependencies.repository.completeOneOff(checkout, settled.payment_id, new Date(settled.status_updated_timestamp), settled.provider_correlation_id)
      }
      else if (rejected) await dependencies.repository.setFailed(checkout.id, 'rejected')
      else {
        const failure = failedConsent(quick.consent.status)
        if (failure) await dependencies.repository.setFailed(checkout.id, failure)
        else await dependencies.repository.setProcessing(checkout.id)
      }
      return
    }
    const operation = await dependencies.repository.findOperation(checkout.id, 'blinkpay.create-consent')
    if (!operation?.providerId) return dependencies.repository.setProcessing(checkout.id)
    await continueRecurring(checkout, operation.providerId)
  }

  return {
    start,
    verify,
    continueRecurring,
    async consumeReturn(token: string, expectedProviderId: string | null = null) {
      if (!isGivingCapabilityToken(token)) throw new GivingCheckoutError('unavailable')
      const statusToken = random(32).toString('base64url')
      const current = now()
      const checkout = await dependencies.repository.consumeReturn(capabilityDigest('return', token), expectedProviderId, current, capabilityDigest('status', statusToken), capabilityDigest('status', statusToken), new Date(current.getTime() + CHECKOUT_CAPABILITY_TTL_MS))
      if (!checkout) throw new GivingCheckoutError('unavailable')
      try {
        await verify(checkout.id)
      } catch {
        await dependencies.repository.setProcessing(checkout.id).catch(() => undefined)
      }
      return { statusToken, checkoutId: checkout.id }
    },
    async status(token: string) {
      if (!isGivingCapabilityToken(token)) throw new GivingCheckoutError('unavailable')
      const statusDigest = capabilityDigest('status', token)
      let checkout = await dependencies.repository.findByStatusCapability(statusDigest, now())
      if (!checkout) throw new GivingCheckoutError('unavailable')
      if (checkout.status !== 'completed' && checkout.status !== 'failed') {
        try {
          await verify(checkout.id)
        } catch {
          await dependencies.repository.setProcessing(checkout.id).catch(() => undefined)
        }
        checkout = await dependencies.repository.findByStatusCapability(statusDigest, now())
        if (!checkout) throw new GivingCheckoutError('unavailable')
      }
      const state = checkout.status === 'completed' ? 'verified' : checkout.status === 'failed' ? checkout.resultCode ?? 'rejected' : checkout.status === 'unknown' ? 'unknown' : 'processing'
      return {
        state,
        retryAllowed: checkout.status === 'failed',
        kind: checkout.frequency === 'one-off' ? 'one-off' : 'recurring',
        ...(checkout.giverFirstName ? { firstName: checkout.giverFirstName } : {}),
        gift: {
          amountMinor: checkout.amountMinor,
          transactionFeeMinor: checkout.transactionFeeMinor,
          fundName: checkout.fundName,
          frequency: checkout.frequency,
          firstPaymentDate: checkout.firstPaymentDate,
        },
      } satisfies GivingCheckoutStatus
    },
  }
}

async function tx<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function queueGivingCompletionEmails(client: PoolClient, checkoutId: number, provider: 'blinkpay' | 'stripe' = 'blinkpay') {
  await client.query(`INSERT INTO giving_email_deliveries(checkout_id,kind)
    VALUES($1,$2) ON CONFLICT DO NOTHING`, [checkoutId, `${provider}-thanks`])
  // Snapshot the recipient only at the verified completion transition, never in outbox recovery.
  await client.query(`INSERT INTO giving_email_deliveries(checkout_id,kind,recipient_email,recipient_name)
    SELECT checkout.id,$2,BTRIM(profile.email),profile.name
    FROM giving_checkouts checkout
    JOIN giving_funds fund ON fund.id=checkout.fund_id
    JOIN support_profiles profile ON profile.id=fund.support_profile_id
    WHERE checkout.id=$1 AND checkout.environment='production' AND checkout.synthetic=false
      AND checkout.status='completed' AND checkout.result_code='verified'
      AND NULLIF(BTRIM(profile.email),'') IS NOT NULL
    ON CONFLICT DO NOTHING`, [checkoutId, `${provider}-support`])
}

type CheckoutRow = Record<string, unknown>
function postgresDate(value: unknown): string | null {
  if (!value) return null
  if (!(value instanceof Date)) return String(value).slice(0, 10)
  return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`
}
function checkoutRow(row: CheckoutRow | undefined): GivingCheckoutRecord | null {
  if (!row) return null
  return {
    id: Number(row.id),
    contextKey: String(row.context_key),
    environment: row.environment as GivingContext['environment'],
    synthetic: Boolean(row.synthetic),
    giverId: row.giver_id === null ? null : Number(row.giver_id),
    bankReference: row.bank_reference ? String(row.bank_reference) : null,
    bankCode: String(row.bank_code),
    fundId: Number(row.fund_id),
    fundName: String(row.fund_name),
    fundCode: String(row.fund_code),
    fundAccountingKey: String(row.fund_accounting_key),
    amountMinor: Number(row.amount_minor),
    transactionFeeMinor: Number(row.transaction_fee_minor),
    frequency: row.frequency as GivingFrequency,
    firstPaymentDate: postgresDate(row.first_payment_date),
    correlationKey: String(row.correlation_key),
    submissionKeyDigest: String(row.submission_key_digest),
    submissionDigest: String(row.submission_digest),
    gatewayRedirectUri: row.gateway_redirect_uri ? String(row.gateway_redirect_uri) : null,
    status: row.status as GivingCheckoutRecord['status'],
    resultCode: row.result_code as CheckoutResultCode | null,
    ...(row.giver_first_name ? { giverFirstName: String(row.giver_first_name).slice(0, 80) } : {}),
  }
}
function operationRow(row: CheckoutRow | undefined): GivingCheckoutOperation | null {
  if (!row || typeof row.request_id !== 'string' || typeof row.idempotency_key !== 'string') return null
  return {
    id: Number(row.id),
    action: row.action as GivingCheckoutOperation['action'],
    status: row.status as ProviderOperationStatus,
    providerId: row.provider_id ? String(row.provider_id) : null,
    requestId: row.request_id,
    idempotencyKey: row.idempotency_key,
    requestDigest: String(row.request_digest),
  }
}
const CHECKOUT_COLUMNS = 'id,context_key,environment,synthetic,giver_id,fund_id,fund_name,fund_code,fund_accounting_key,bank_code,amount_minor,transaction_fee_minor,frequency,first_payment_date,correlation_key,submission_key_digest,submission_digest,gateway_redirect_uri,status,result_code'
const CHECKOUT_SELECT = `${CHECKOUT_COLUMNS},(SELECT bank_reference FROM giving_givers WHERE giving_givers.id=giving_checkouts.giver_id) AS bank_reference,(SELECT split_part(name,' ',1) FROM giving_givers WHERE giving_givers.id=giving_checkouts.giver_id) AS giver_first_name`

export function createPostgresGivingCheckoutRepository(pool: Pool): GivingCheckoutRepository {
  return {
    createOrReuse(input) {
      return tx(pool, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [input.submissionKeyDigest])
        const currentFund = (await client.query<{ id: number; name: string; gender: import('./contracts').GivingFundGender | null; postApprenticeRelated: boolean }>('SELECT id,name,gender,post_apprentice_related AS \"postApprenticeRelated\" FROM giving_funds WHERE id=$1 FOR UPDATE', [input.submission.fundId])).rows[0]
        if (currentFund) requireOpenGivingFund(currentFund)
        const existingResult = (await client.query(
          `SELECT ${CHECKOUT_SELECT},return_capability_consumed_at,return_capability_expires_at FROM giving_checkouts WHERE submission_key_digest=$1 FOR UPDATE`,
          [input.submissionKeyDigest],
        )).rows[0]
        const existing = checkoutRow(existingResult)
        if (existing) {
          const sameRequest = existing.submissionDigest === input.submissionDigest &&
            existing.contextKey === input.contextKey &&
            existing.environment === input.environment &&
            existing.synthetic === input.synthetic
          if (!sameRequest) throw new GivingCheckoutError('conflict')
          if (existing.gatewayRedirectUri) {
            const returnCapabilityLive = existingResult.return_capability_consumed_at === null &&
              existingResult.return_capability_expires_at instanceof Date &&
              existingResult.return_capability_expires_at.getTime() > input.currentTime.getTime()
            if (!returnCapabilityLive && existing.status !== 'completed' && existing.status !== 'failed') {
              await client.query(`UPDATE giving_checkouts SET status='unknown',result_code='unknown',updated_at=now() WHERE id=$1`, [existing.id])
              existing.status = 'unknown'
              existing.resultCode = 'unknown'
            }
            if (returnCapabilityLive) {
              await client.query(`
                UPDATE giving_checkouts
                SET return_capability_digest=$2,return_capability_expires_at=$3,return_capability_consumed_at=NULL,updated_at=now()
                WHERE id=$1
              `, [existing.id, input.returnCapabilityDigest, input.returnCapabilityExpiresAt])
            }
            return { checkout: existing, reused: true, disposition: returnCapabilityLive ? 'redirect' : 'recover' }
          }
          const reached = (await client.query<{ blinkpay: boolean; rock: boolean }>(`
            SELECT
              EXISTS(SELECT 1 FROM giving_provider_operations WHERE checkout_id=$1 AND provider IN ('blinkpay','stripe')) AS blinkpay,
              EXISTS(SELECT 1 FROM giving_provider_operations WHERE checkout_id=$1 AND provider='rock' AND status IN ('submitted','succeeded','unknown')) AS rock
          `, [existing.id])).rows[0]
          if (reached?.blinkpay && !existing.gatewayRedirectUri) {
            await client.query(`UPDATE giving_checkouts SET status='unknown',result_code='unknown',updated_at=now() WHERE id=$1`, [existing.id])
            return { checkout: { ...existing, status: 'unknown', resultCode: 'unknown' }, reused: true, disposition: 'recover' }
          }
          if (reached?.rock) {
            await client.query(`
              UPDATE giving_checkouts
              SET return_capability_digest=$2,return_capability_expires_at=$3,return_capability_consumed_at=NULL,updated_at=now()
              WHERE id=$1
            `, [existing.id, input.returnCapabilityDigest, input.returnCapabilityExpiresAt])
            return { checkout: existing, reused: true, disposition: 'start' }
          }
          const rotated = checkoutRow((await client.query(`
            UPDATE giving_checkouts
            SET return_capability_digest=$2,return_capability_expires_at=$3,return_capability_consumed_at=NULL,updated_at=now()
            WHERE id=$1 RETURNING ${CHECKOUT_SELECT}
          `, [existing.id, input.returnCapabilityDigest, input.returnCapabilityExpiresAt])).rows[0])
          if (!rotated) throw new GivingCheckoutError('conflict')
          return { checkout: rotated, reused: true, disposition: 'start' }
        }

        const fund = (await client.query(
          'SELECT id,name,code,accounting_key FROM giving_funds WHERE id=$1 AND active FOR UPDATE',
          [input.submission.fundId],
        )).rows[0]
        if (!fund) throw new GivingCheckoutError('invalid')
        const campaign = input.submission.campaignGifts
        if (fund.code === CAMPAIGN_CHECKOUT_FUND_CODE && !campaign) throw new GivingCheckoutError('invalid')
        if (campaign) {
          const checked = campaignGiftsSchema.safeParse(campaign)
          if (!checked.success || input.submission.frequency !== 'one-off' || campaignGiftTotal(checked.data) !== input.submission.amountMinor || fund.code !== CAMPAIGN_CHECKOUT_FUND_CODE) throw new GivingCheckoutError('invalid')
        }
        const result = await client.query(`
          INSERT INTO giving_checkouts(
            context_key,environment,synthetic,fund_id,fund_name,fund_code,fund_accounting_key,
            bank_code,amount_minor,transaction_fee_minor,frequency,first_payment_date,correlation_key,submission_key_digest,submission_digest,
            return_capability_digest,return_capability_expires_at,payment_provider,status
          ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'draft')
          RETURNING ${CHECKOUT_COLUMNS}
        `, [
          input.contextKey, input.environment, input.synthetic,
          fund.id, campaign ? CAMPAIGN_CHECKOUT_NAME : fund.name, fund.code, fund.accounting_key,
          givingBankCode(input.submission.firstName, input.submission.lastName),
          input.submission.amountMinor, input.submission.transactionFeeMinor, input.submission.frequency, input.submission.firstPaymentDate,
          input.correlationKey, input.submissionKeyDigest, input.submissionDigest,
          input.returnCapabilityDigest, input.returnCapabilityExpiresAt, input.paymentProvider ?? 'blinkpay',
        ])
        for (const gift of campaign ?? []) {
          const definition = campaignGiftDefinition(gift.opportunityId)
          await client.query(`INSERT INTO giving_checkout_allocations(checkout_id,opportunity_id,fund_name,reference,gl_code,gl_name,project,amount_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [result.rows[0].id,gift.opportunityId,definition.title,definition.reference,definition.glCode,definition.glName,definition.project,gift.amountMinor])
        }
        return { checkout: { ...checkoutRow(result.rows[0])!, bankReference: null }, reused: false, disposition: 'start' }
      })
    },
    async get(id) {
      return checkoutRow((await pool.query(`SELECT ${CHECKOUT_SELECT} FROM giving_checkouts WHERE id=$1`, [id])).rows[0])
    },
    async rotateStatusCapability(id, digest, binding, expires) {
      const result = await pool.query(`
        UPDATE giving_checkouts
        SET status_capability_digest=$2,status_binding_digest=$3,status_capability_expires_at=$4,updated_at=now()
        WHERE id=$1
      `, [id, digest, binding, expires])
      if (result.rowCount !== 1) throw new GivingCheckoutError('unavailable')
    },
    prepareOperation(checkout,action,digest,operationKeys) { return tx(pool, async (client) => {
      await client.query(`INSERT INTO giving_provider_operations(context_key,environment,synthetic,checkout_id,provider,action,logical_version,request_digest,correlation_key,request_id,idempotency_key,status)
        VALUES($1,$2,$3,$4,'blinkpay',$5,1,$6,$7,$8,$9,'prepared') ON CONFLICT(checkout_id,provider,action,logical_version) DO NOTHING`, [checkout.contextKey,checkout.environment,checkout.synthetic,checkout.id,action,digest,checkout.correlationKey,operationKeys.requestId,operationKeys.idempotencyKey])
      const row = (await client.query('SELECT id,action,status,provider_id,request_id,idempotency_key,request_digest FROM giving_provider_operations WHERE checkout_id=$1 AND provider=\'blinkpay\' AND action=$2 AND logical_version=1 FOR UPDATE',[checkout.id,action])).rows[0]
      const operation = operationRow(row)
      if (!operation || operation.requestDigest !== digest) throw new GivingCheckoutError('conflict')
      return operation
    }) },
    async markSubmitted(id) {
      const result = await pool.query(`
        WITH updated AS (
          UPDATE giving_provider_operations SET status='submitted',updated_at=now()
          WHERE id=$1 AND status='prepared' RETURNING id,request_id
        ), next_attempt AS (
          SELECT COALESCE(MAX(attempt_number),0)+1 value FROM giving_provider_operation_attempts WHERE operation_id=$1
        )
        INSERT INTO giving_provider_operation_attempts(operation_id,attempt_number,outcome,provider_request_id)
        SELECT updated.id,next_attempt.value,'submitted',updated.request_id FROM updated CROSS JOIN next_attempt RETURNING id
      `, [id])
      if (result.rowCount !== 1) throw new GivingCheckoutError('conflict')
    },
    async markUnknown(id, code) {
      const operation = await pool.query(`
        WITH updated AS (
          UPDATE giving_provider_operations SET status='unknown',updated_at=now()
          WHERE id=$1 AND status='submitted' RETURNING id
        ), next_attempt AS (
          SELECT COALESCE(MAX(attempt_number),0)+1 value FROM giving_provider_operation_attempts WHERE operation_id=$1
        )
        INSERT INTO giving_provider_operation_attempts(operation_id,attempt_number,outcome,error_code)
        SELECT updated.id,next_attempt.value,'unknown',$2 FROM updated CROSS JOIN next_attempt RETURNING id
      `, [id, code])
      if (operation.rowCount !== 1) throw new GivingCheckoutError('conflict')
      await pool.query(`
        UPDATE giving_checkouts SET status='unknown',result_code='unknown',updated_at=now()
        WHERE id=(SELECT checkout_id FROM giving_provider_operations WHERE id=$1)
      `, [id])
    },
    recordAcceptedUnknown(input) {
      return tx(pool, async (client) => {
        const result = await client.query(`
          WITH updated AS (
            UPDATE giving_provider_operations
            SET status='unknown',provider_id=$3,provider_request_id=COALESCE($4,provider_request_id),updated_at=now()
            WHERE id=$1 AND checkout_id=$2 AND action=$5 AND status='submitted'
              AND (provider_id IS NULL OR provider_id=$3)
            RETURNING id
          ), next_attempt AS (
            SELECT COALESCE(MAX(attempt_number),0)+1 value FROM giving_provider_operation_attempts WHERE operation_id=$1
          )
          INSERT INTO giving_provider_operation_attempts(operation_id,attempt_number,outcome,provider_request_id,error_code)
          SELECT updated.id,next_attempt.value,'unknown',$4,$6 FROM updated CROSS JOIN next_attempt RETURNING id
        `, [input.operationId,input.checkoutId,input.providerId,input.providerRequestId??null,input.action,input.code])
        if (result.rowCount !== 1) throw new GivingCheckoutError('conflict')
        const checkout = await client.query(`UPDATE giving_checkouts SET status='unknown',result_code='unknown',updated_at=now() WHERE id=$1 AND status NOT IN ('completed','failed') RETURNING id`, [input.checkoutId])
        if (checkout.rowCount !== 1) throw new GivingCheckoutError('conflict')
      })
    },
    async markFailed(id, _code) {
      const result = await pool.query(`
        UPDATE giving_provider_operations SET status='failed',updated_at=now()
        WHERE id=$1 AND status IN ('prepared','submitted','unknown')
      `, [id])
      if (result.rowCount !== 1) throw new GivingCheckoutError('conflict')
    },
    async acknowledgeBankSetup(digest, now) {
      return tx(pool, async (client) => {
        const eligible = await client.query<{ id: number; bank_setup_acknowledged_at: Date | null }>(`
          SELECT checkout.id,checkout.bank_setup_acknowledged_at
          FROM giving_checkouts checkout
          WHERE return_capability_digest=$1
            AND return_capability_expires_at>$2
            AND bank_details_prepared_at IS NOT NULL
            AND gateway_redirect_uri IS NULL
            AND NOT EXISTS(
              SELECT 1 FROM giving_provider_operations operation
              WHERE operation.checkout_id=checkout.id AND operation.provider IN ('blinkpay','stripe')
            )
          FOR UPDATE OF checkout
        `, [digest, now])
        if (eligible.rowCount !== 1) return false
        if (!eligible.rows[0]?.bank_setup_acknowledged_at) {
          const updated = await client.query(`
            UPDATE giving_checkouts
            SET bank_setup_acknowledged_at=$2,
                return_capability_consumed_at=COALESCE(return_capability_consumed_at,$2),
                updated_at=now()
            WHERE id=$1 AND bank_setup_acknowledged_at IS NULL
            RETURNING id
          `, [eligible.rows[0]?.id, now])
          if (updated.rowCount !== 1) throw new GivingCheckoutError('conflict')
        }
        await client.query(`INSERT INTO giving_email_deliveries(checkout_id,kind)
          VALUES($1,'bank-transfer-thanks') ON CONFLICT DO NOTHING`, [eligible.rows[0]?.id])
        return true
      })
    },
    async acknowledgeBankSetupByCheckoutId(id, now) {
      return tx(pool, async (client) => {
        const eligible = await client.query<{ id: number; bank_setup_acknowledged_at: Date | null }>(`
          SELECT checkout.id,checkout.bank_setup_acknowledged_at
          FROM giving_checkouts checkout
          WHERE checkout.id=$1 AND checkout.bank_details_prepared_at IS NOT NULL
            AND checkout.gateway_redirect_uri IS NULL
            AND NOT EXISTS(
              SELECT 1 FROM giving_provider_operations operation
              WHERE operation.checkout_id=checkout.id AND operation.provider IN ('blinkpay','stripe')
            )
          FOR UPDATE OF checkout
        `, [id])
        if (eligible.rowCount !== 1) return false
        if (!eligible.rows[0]?.bank_setup_acknowledged_at) {
          const updated = await client.query(`UPDATE giving_checkouts
            SET bank_setup_acknowledged_at=$2,updated_at=now()
            WHERE id=$1 AND bank_setup_acknowledged_at IS NULL RETURNING id`, [id, now])
          if (updated.rowCount !== 1) throw new GivingCheckoutError('conflict')
        }
        await client.query(`INSERT INTO giving_email_deliveries(checkout_id,kind)
          VALUES($1,'bank-transfer-thanks') ON CONFLICT DO NOTHING`, [id])
        return true
      })
    },
    markBankTransferPrepared(id, now) {
      return tx(pool, async (client) => {
        const eligible = await client.query(`UPDATE giving_checkouts checkout
          SET payment_provider='manual',bank_details_prepared_at=COALESCE(bank_details_prepared_at,$2),updated_at=now()
          WHERE checkout.id=$1 AND checkout.giver_id IS NOT NULL AND checkout.gateway_redirect_uri IS NULL
            AND NOT EXISTS(
              SELECT 1 FROM giving_provider_operations operation
              WHERE operation.checkout_id=checkout.id AND operation.provider IN ('blinkpay','stripe')
            )
          RETURNING checkout.id`, [id, now])
        if (eligible.rowCount !== 1) throw new GivingCheckoutError('conflict')
        const delivery = await client.query<{ id: number }>(`INSERT INTO giving_email_deliveries(checkout_id,kind)
          VALUES($1,'bank-transfer-details')
          ON CONFLICT(checkout_id,kind,event_key) DO UPDATE SET checkout_id=EXCLUDED.checkout_id
          RETURNING id`, [id])
        if (delivery.rowCount !== 1 || !delivery.rows[0]) throw new GivingCheckoutError('conflict')
        return Number(delivery.rows[0].id)
      })
    },
    recordHostedSuccess(input) {
      return tx(pool, async (client) => {
        const operation = await client.query(`
          WITH updated AS (
            UPDATE giving_provider_operations
            SET status='succeeded',provider_id=$2,provider_request_id=COALESCE($3,provider_request_id),updated_at=now()
            WHERE id=$1 AND checkout_id=$4 AND status='submitted'
            RETURNING id
          ), next_attempt AS (
            SELECT COALESCE(MAX(attempt_number),0)+1 value FROM giving_provider_operation_attempts WHERE operation_id=$1
          )
          INSERT INTO giving_provider_operation_attempts(operation_id,attempt_number,outcome,provider_request_id)
          SELECT updated.id,next_attempt.value,'succeeded',$3 FROM updated CROSS JOIN next_attempt RETURNING id
        `, [input.operation.id, input.providerId, input.providerRequestId ?? null, input.checkout.id])
        if (operation.rowCount !== 1) throw new GivingCheckoutError('conflict')
        const checkout = await client.query(`
          UPDATE giving_checkouts SET status='authorising',gateway_redirect_uri=$2,result_code='processing',updated_at=now()
          WHERE id=$1 AND context_key=$3 AND status IN ('draft','unknown') RETURNING id
        `, [input.checkout.id, input.gatewayRedirectUri, input.checkout.contextKey])
        if (checkout.rowCount !== 1) throw new GivingCheckoutError('conflict')
      })
    },
    consumeReturn(digest, expectedProviderId, now, statusDigest, binding, expires) {
      return tx(pool, async (client) => checkoutRow((await client.query(`
        UPDATE giving_checkouts
        SET return_capability_consumed_at=$3,status_capability_digest=$4,status_binding_digest=$5,
            status_capability_expires_at=$6,status='verifying',updated_at=now()
        WHERE return_capability_digest=$1
          AND return_capability_consumed_at IS NULL
          AND return_capability_expires_at>$3
          AND ($2::varchar IS NULL OR EXISTS(
            SELECT 1 FROM giving_provider_operations operation
            WHERE operation.checkout_id=giving_checkouts.id
              AND operation.provider='blinkpay'
              AND operation.action IN ('blinkpay.create-payment','blinkpay.create-consent')
              AND operation.provider_id=$2
          ))
        RETURNING ${CHECKOUT_SELECT}
      `, [digest, expectedProviderId, now, statusDigest, binding, expires])).rows[0]))
    },
    async findByStatusCapability(digest, now) {
      return checkoutRow((await pool.query(`
        SELECT ${CHECKOUT_SELECT} FROM giving_checkouts
        WHERE status_capability_digest=$1 AND status_binding_digest=$1 AND status_capability_expires_at>$2
      `, [digest, now])).rows[0])
    },
    async findOperation(id, action) {
      return operationRow((await pool.query(`
        SELECT id,action,status,provider_id,request_id,idempotency_key,request_digest
        FROM giving_provider_operations
        WHERE checkout_id=$1 AND provider='blinkpay' AND action=$2 AND logical_version=1
      `, [id, action])).rows[0])
    },
    completeOneOff(checkout, paymentId, observedAt, providerRequestId) {
      return tx(pool, async (client) => {
        if (!checkout.giverId) throw new GivingCheckoutError('conflict')
        const gift = await client.query(`
          INSERT INTO giving_gifts(
            context_key,environment,synthetic,checkout_id,giver_id,fund_id,fund_name,fund_code,
            fund_accounting_key,amount_minor,transaction_fee_minor,provider_payment_id,status,provider_observed_at,provider_request_id
          ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'settled',$13,$14)
          ON CONFLICT(environment,payment_provider,provider_payment_id) DO UPDATE SET
            provider_observed_at=GREATEST(giving_gifts.provider_observed_at,EXCLUDED.provider_observed_at)
          WHERE giving_gifts.context_key=EXCLUDED.context_key
            AND giving_gifts.environment=EXCLUDED.environment
            AND giving_gifts.checkout_id=EXCLUDED.checkout_id
            AND giving_gifts.giver_id=EXCLUDED.giver_id
            AND giving_gifts.fund_id=EXCLUDED.fund_id
            AND giving_gifts.amount_minor=EXCLUDED.amount_minor
            AND giving_gifts.transaction_fee_minor=EXCLUDED.transaction_fee_minor
            AND giving_gifts.provider_payment_id=EXCLUDED.provider_payment_id
          RETURNING id
        `, [checkout.contextKey,checkout.environment,checkout.synthetic,checkout.id,checkout.giverId,checkout.fundId,checkout.fundName,checkout.fundCode,checkout.fundAccountingKey,checkout.amountMinor,checkout.transactionFeeMinor,paymentId,observedAt,providerRequestId??null])
        if (gift.rowCount !== 1) throw new GivingCheckoutError('conflict')
        const completed = await client.query(`UPDATE giving_checkouts SET status='completed',result_code='verified',updated_at=now() WHERE id=$1 AND context_key=$2 AND status IN ('authorising','verifying','unknown') RETURNING id`, [checkout.id, checkout.contextKey])
        if (completed.rowCount !== 1) throw new GivingCheckoutError('conflict')
        await queueGivingCompletionEmails(client, checkout.id)
      })
    },
    recordConsentAuthorised(checkout, consentId, observedAt, providerRequestId) {
      return tx(pool, async (client) => {
        if (!checkout.giverId) throw new GivingCheckoutError('conflict')
        const result = await client.query(`
          INSERT INTO giving_consents(context_key,environment,synthetic,checkout_id,giver_id,provider_consent_id,status,provider_observed_at,provider_request_id)
          VALUES($1,$2,$3,$4,$5,$6,'authorised',$7,$8)
          ON CONFLICT(environment,provider_consent_id) DO UPDATE SET
            status=CASE
              WHEN giving_consents.status IN ('revoked','expired','failed') THEN giving_consents.status
              WHEN giving_consents.provider_observed_at IS NULL OR EXCLUDED.provider_observed_at>giving_consents.provider_observed_at THEN 'authorised'
              ELSE giving_consents.status
            END,
            provider_observed_at=CASE
              WHEN giving_consents.provider_observed_at IS NULL OR EXCLUDED.provider_observed_at>giving_consents.provider_observed_at THEN EXCLUDED.provider_observed_at
              ELSE giving_consents.provider_observed_at
            END,
            provider_request_id=CASE
              WHEN giving_consents.provider_observed_at IS NULL OR EXCLUDED.provider_observed_at>giving_consents.provider_observed_at THEN COALESCE(EXCLUDED.provider_request_id,giving_consents.provider_request_id)
              ELSE giving_consents.provider_request_id
            END
          WHERE giving_consents.context_key=EXCLUDED.context_key
            AND giving_consents.checkout_id=EXCLUDED.checkout_id
            AND giving_consents.giver_id=EXCLUDED.giver_id
          RETURNING id,status
        `, [checkout.contextKey,checkout.environment,checkout.synthetic,checkout.id,checkout.giverId,consentId,observedAt,providerRequestId??null])
        if (result.rowCount !== 1) throw new GivingCheckoutError('conflict')
        return result.rows[0].status === 'authorised' ? Number(result.rows[0].id) : null
      })
    },
    bindScheduleProviderId(checkout, operation, consentId, providerId, providerRequestId) {
      return tx(pool, async (client) => {
        if (!checkout.giverId) throw new GivingCheckoutError('conflict')
        const schedule = await client.query(`
          INSERT INTO giving_schedules(context_key,environment,synthetic,checkout_id,giver_id,consent_id,provider_schedule_id,status,frequency,amount_minor,transaction_fee_minor)
          VALUES($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10)
          ON CONFLICT(consent_id) DO UPDATE SET provider_schedule_id=EXCLUDED.provider_schedule_id
          WHERE giving_schedules.context_key=EXCLUDED.context_key
            AND giving_schedules.checkout_id=EXCLUDED.checkout_id
            AND giving_schedules.giver_id=EXCLUDED.giver_id
            AND giving_schedules.provider_schedule_id=EXCLUDED.provider_schedule_id
            AND giving_schedules.transaction_fee_minor=EXCLUDED.transaction_fee_minor
          RETURNING id
        `, [checkout.contextKey,checkout.environment,checkout.synthetic,checkout.id,checkout.giverId,consentId,providerId,checkout.frequency,checkout.amountMinor,checkout.transactionFeeMinor])
        if (schedule.rowCount !== 1) throw new GivingCheckoutError('conflict')
        const result = await client.query(`
          WITH updated AS (
            UPDATE giving_provider_operations
            SET status='succeeded',provider_id=$2,provider_request_id=COALESCE($3,provider_request_id),updated_at=now()
            WHERE id=$1 AND checkout_id=$4 AND status='submitted' RETURNING id
          ), next_attempt AS (
            SELECT COALESCE(MAX(attempt_number),0)+1 value FROM giving_provider_operation_attempts WHERE operation_id=$1
          )
          INSERT INTO giving_provider_operation_attempts(operation_id,attempt_number,outcome,provider_request_id)
          SELECT updated.id,next_attempt.value,'succeeded',$3 FROM updated CROSS JOIN next_attempt RETURNING id
        `, [operation.id,providerId,providerRequestId??null,checkout.id])
        if (result.rowCount !== 1) throw new GivingCheckoutError('conflict')
      })
    },
    completeSchedule(checkout, operation, consentId, provider, observedAt) {
      return tx(pool, async (client) => {
        if (!checkout.giverId || operation.providerId !== provider.fixed_recurring_payment_id) throw new GivingCheckoutError('conflict')
        const schedule = await client.query(`
          INSERT INTO giving_schedules(
            context_key,environment,synthetic,checkout_id,giver_id,consent_id,
            provider_schedule_id,status,frequency,amount_minor,transaction_fee_minor,next_payment_date,provider_observed_at
          )
          SELECT $1::varchar,$2::varchar,$3::boolean,$4::integer,$5::integer,consent.id,
                 $7::varchar,'active',$8::varchar,$9::numeric,$10::numeric,$11::timestamptz,$12::timestamptz
          FROM giving_consents consent
          WHERE consent.id=$6 AND consent.context_key=$1 AND consent.environment=$2
            AND consent.synthetic=$3
            AND consent.checkout_id=$4 AND consent.giver_id=$5
            AND consent.provider_consent_id=$13 AND consent.status='authorised'
          ON CONFLICT(consent_id) DO UPDATE SET
            status='active',next_payment_date=EXCLUDED.next_payment_date,
            provider_observed_at=GREATEST(giving_schedules.provider_observed_at,EXCLUDED.provider_observed_at),updated_at=now()
          WHERE giving_schedules.context_key=EXCLUDED.context_key
            AND giving_schedules.environment=EXCLUDED.environment
            AND giving_schedules.synthetic=EXCLUDED.synthetic
            AND giving_schedules.checkout_id=EXCLUDED.checkout_id
            AND giving_schedules.giver_id=EXCLUDED.giver_id
            AND giving_schedules.provider_schedule_id=EXCLUDED.provider_schedule_id
            AND giving_schedules.frequency=EXCLUDED.frequency
            AND giving_schedules.amount_minor=EXCLUDED.amount_minor
            AND giving_schedules.transaction_fee_minor=EXCLUDED.transaction_fee_minor
            AND giving_schedules.status IN ('pending','unknown','active')
          RETURNING id
        `, [checkout.contextKey,checkout.environment,checkout.synthetic,checkout.id,checkout.giverId,consentId,provider.fixed_recurring_payment_id,checkout.frequency,checkout.amountMinor,checkout.transactionFeeMinor,provider.next_payment_date,observedAt,provider.consent_id])
        if (schedule.rowCount !== 1) throw new GivingCheckoutError('conflict')
        const operationResult = await client.query(`
          WITH updated AS (
            UPDATE giving_provider_operations
            SET status='succeeded',updated_at=now()
            WHERE id=$1 AND checkout_id=$2 AND context_key=$3
              AND action='blinkpay.create-schedule' AND provider_id=$4
              AND status IN ('submitted','unknown')
            RETURNING id
          ), next_attempt AS (
            SELECT COALESCE(MAX(attempt_number),0)+1 value
            FROM giving_provider_operation_attempts WHERE operation_id=$1
          )
          INSERT INTO giving_provider_operation_attempts(operation_id,attempt_number,outcome)
          SELECT updated.id,next_attempt.value,'succeeded' FROM updated CROSS JOIN next_attempt
          RETURNING id
        `, [operation.id,checkout.id,checkout.contextKey,provider.fixed_recurring_payment_id])
        if (operation.status !== 'succeeded' && operationResult.rowCount !== 1) throw new GivingCheckoutError('conflict')
        if (operation.status === 'succeeded') {
          const existing = await client.query(`SELECT id FROM giving_provider_operations
            WHERE id=$1 AND checkout_id=$2 AND context_key=$3 AND action='blinkpay.create-schedule'
              AND provider_id=$4 AND status='succeeded'`, [operation.id,checkout.id,checkout.contextKey,provider.fixed_recurring_payment_id])
          if (existing.rowCount !== 1) throw new GivingCheckoutError('conflict')
        }
        const completed = await client.query(`UPDATE giving_checkouts SET status='completed',result_code='verified',updated_at=now() WHERE id=$1 AND context_key=$2 AND status IN ('authorising','verifying','unknown') RETURNING id`, [checkout.id,checkout.contextKey])
        if (completed.rowCount !== 1) throw new GivingCheckoutError('conflict')
        await queueGivingCompletionEmails(client, checkout.id)
      })
    },
    async setProcessing(id) {
      await pool.query(`
        UPDATE giving_checkouts
        SET status=CASE WHEN status='unknown' THEN status ELSE 'verifying' END,
            result_code=CASE WHEN status='unknown' THEN 'unknown' ELSE 'processing' END,
            updated_at=now()
        WHERE id=$1 AND status NOT IN ('completed','failed')
      `, [id])
    },
    async setFailed(id, code) {
      await pool.query(`
        UPDATE giving_checkouts SET status='failed',result_code=$2,updated_at=now()
        WHERE id=$1 AND status NOT IN ('completed','failed')
      `, [id, code])
    },
  }
}
