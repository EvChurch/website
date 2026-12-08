import { requireGivingFundOpen } from '@/lib/giving/fund-admission'
import { CompletedApprenticeshipError, apprenticeshipSupportHref } from '@/lib/giving/completed-apprenticeships'
import { campaignGivingEnabled } from '@/lib/giving/campaign-enabled'
import { exceedsBlinkPayPaymentLimit, blinkPayPaymentLimitMessage, BLINKPAY_MAX_PAYMENT_MINOR } from '@/lib/giving/blinkpay/limits'
import { NextRequest, NextResponse } from 'next/server'

import { currentGivingMemberSubject, resolveCurrentGivingMemberIdentity, givingIdentityForMemberSubmission } from '@/auth/giving-member-identity'
import { getBlinkPayRuntimeClient } from '@/lib/giving/blinkpay/runtime-client'
import { loadBlinkPayConfig } from '@/lib/giving/blinkpay/config'
import { configuredGivingEnvironment } from '@/lib/giving/availability'
import { GIVING_REQUEST_MARKERS, type GivingContext } from '@/lib/giving/contracts'
import { createGivingRockClient } from '@/lib/giving/rock-client'
import { createGivingIdentityRepository, resolveGivingIdentity } from '@/lib/giving/rock-identity'
import { createPostgresGivingRateLimitStore, enforceGivingRateLimits, GivingRateLimitError, trustedGivingClientAddress, type GivingRateLimitStore } from '@/lib/giving/rate-limit'
import { requireGivingPostgresPool } from '@/lib/giving/postgres'
import { boundedGivingJson, GIVING_PRIVATE_HEADERS, InvalidGivingRequestError, isGivingJson, trustedGivingMutation } from '@/lib/giving/request-boundary'
import { givingReturnDestinationFromRequest, givingReturnToCookieName } from '@/lib/giving/return-destination'
import { createGivingCheckoutService, createPostgresGivingCheckoutRepository, GivingCheckoutError, validateGivingCheckoutSubmission, type GivingCheckoutStartResult, type GivingCheckoutSubmission } from '@/lib/giving/service'
import { getGivingTransactionFeeMinor } from '@/lib/giving/settings'
import { getGivingBlinkPayMaximumPaymentMinor } from '@/lib/giving/blinkpay/payment-limit-config'
import { GivingSubmissionAdmissionError, requireCurrentGivingSubmission } from '@/lib/giving/submission-version'
import { getPayloadClient } from '@/lib/payload'
import { verifyTurnstileToken } from '@/lib/turnstile'

export const dynamic = 'force-dynamic'
export const GIVING_CHECKOUT_TURNSTILE_ACTION = 'giving-checkout'

type Authority = GivingContext | null
export function configuredGivingCheckoutAuthority(config: ReturnType<typeof loadBlinkPayConfig>): GivingContext {
  return {
    contextKey: config.environment,
    environment: config.environment,
    synthetic: config.environment === 'sandbox',
  }
}
export interface GivingCheckoutRouteDependencies {
  requireFundOpen?(fundId: number): Promise<void>
  paymentProvider?: 'blinkpay' | 'stripe'
  maximumPaymentMinor?(): Promise<number>
  authority(request: NextRequest): Promise<Authority>
  transactionFeeMinor(request: NextRequest, submission?: GivingCheckoutSubmission): Promise<number>
  rateLimitStore: GivingRateLimitStore
  verifyTurnstile(input: { token: string; remoteIp: string; expectedHostname: string | null; expectedAction: string }): Promise<void>
  memberSubject?(request: NextRequest): Promise<string | null>
  startCheckout(authority: GivingContext, submission: GivingCheckoutSubmission, request: NextRequest): Promise<GivingCheckoutStartResult>
}

function response(value: unknown, status: number, retryAfter?: number) {
  return NextResponse.json(value, {
    status,
    headers: { ...GIVING_PRIVATE_HEADERS, ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}) },
  })
}
function expectedTurnstileHostname() {
  if (process.env.NODE_ENV !== 'production') return null
  try {
    if (process.env.APP_BASE_URL) return new URL(process.env.APP_BASE_URL).hostname
    if (process.env.RAILWAY_PUBLIC_DOMAIN) return process.env.RAILWAY_PUBLIC_DOMAIN
  } catch {
    return 'www.ev.church'
  }
  return 'www.ev.church'
}
async function defaultAuthority(_request: NextRequest): Promise<Authority> {
  return resolveGivingCheckoutAuthority({
    loadConfig: loadBlinkPayConfig,
  })
}

export async function resolveGivingCheckoutAuthority(input: {
  environment?: string
  loadConfig(environment: 'sandbox' | 'production'): ReturnType<typeof loadBlinkPayConfig>
}): Promise<Authority> {
  try {
    const environment = configuredGivingEnvironment(input.environment)
    if (!environment) return null
    const config = input.loadConfig(environment)
    return config.environment === environment ? configuredGivingCheckoutAuthority(config) : null
  } catch { return null }
}

async function defaultStart(authority: GivingContext, submission: GivingCheckoutSubmission, _request: NextRequest) {
  const payload = await getPayloadClient()
  const pool = requireGivingPostgresPool(payload)
  const rock = createGivingRockClient()
  const member = await resolveCurrentGivingMemberIdentity({ rockClient: rock })
  const identityRepository = createGivingIdentityRepository(pool)
  const service = createGivingCheckoutService({
    repository: createPostgresGivingCheckoutRepository(pool),
    maximumPaymentMinor: await getGivingBlinkPayMaximumPaymentMinor(),
    blinkPay: getBlinkPayRuntimeClient(authority.environment),
    digestSecret: process.env.GIVING_CHECKOUT_DIGEST_SECRET ?? '',
    resolveIdentity(input) {
      const identity = member.signedIn
        ? givingIdentityForMemberSubmission(member, {
            firstName: submission.firstName, lastName: submission.lastName, email: submission.email,
          })
        : input.identity
      return resolveGivingIdentity({ ...input, identity }, {
        rockClient: rock,
        repository: identityRepository,
        fingerprintSecret: process.env.GIVING_CHECKOUT_DIGEST_SECRET ?? '',
      })
    },
  })
  return service.start({ ...authority, submission })
}

export const givingCheckoutRouteDefaults: GivingCheckoutRouteDependencies = {
  requireFundOpen: requireGivingFundOpen,
  authority: defaultAuthority,
  maximumPaymentMinor: () => getGivingBlinkPayMaximumPaymentMinor(),
  async transactionFeeMinor() {
    return getGivingTransactionFeeMinor()
  },
  rateLimitStore: {
    async increment(input) {
      const payload = await getPayloadClient()
      return createPostgresGivingRateLimitStore(requireGivingPostgresPool(payload)).increment(input)
    },
  },
  verifyTurnstile: verifyTurnstileToken,
  memberSubject: () => currentGivingMemberSubject(),
  startCheckout: defaultStart,
}

export async function handleGivingCheckoutPost(request: NextRequest, dependencies: GivingCheckoutRouteDependencies = givingCheckoutRouteDefaults) {
  try {
    if (!trustedGivingMutation(request, GIVING_REQUEST_MARKERS.checkout)) {
      console.warn({ event: 'giving_checkout_denied', reason: 'request-boundary' })
      return response({ error: 'Giving unavailable' }, 403)
    }
    if (!isGivingJson(request)) return response({ error: 'Giving unavailable' }, 415)
    requireCurrentGivingSubmission(request.headers)
    const submission = validateGivingCheckoutSubmission(await boundedGivingJson(request))
    await dependencies.requireFundOpen?.(submission.fundId)
    const authority = await dependencies.authority(request)
    if (!authority) return response({ error: 'Giving unavailable' }, 404)
    if (submission.campaignGifts && !campaignGivingEnabled()) {
      console.warn({ event: 'giving_checkout_denied', reason: 'campaign-disabled' })
      return response({ error: 'Campaign giving unavailable' }, 403)
    }
    if (submission.transactionFeeMinor !== await dependencies.transactionFeeMinor(request, submission)) throw new GivingCheckoutError('invalid')
    if (dependencies.paymentProvider !== 'stripe') {
      const maximum = await dependencies.maximumPaymentMinor?.() ?? BLINKPAY_MAX_PAYMENT_MINOR
      if (exceedsBlinkPayPaymentLimit(submission.amountMinor, submission.transactionFeeMinor, maximum)) {
        return response({ error: blinkPayPaymentLimitMessage(maximum), code: 'blinkpay-amount-limit' }, 422)
      }
    }
    const address = trustedGivingClientAddress(request.headers)
    await dependencies.verifyTurnstile({ token: submission.turnstileToken, remoteIp: address, expectedHostname: expectedTurnstileHostname(), expectedAction: GIVING_CHECKOUT_TURNSTILE_ACTION })
    const memberSubject = await dependencies.memberSubject?.(request) ?? null
    await enforceGivingRateLimits({ address, email: submission.email, memberSubject, store: dependencies.rateLimitStore })
    const result = await dependencies.startCheckout(authority, submission, request)
    const output = result.outcome === 'embedded'
      ? response({ outcome: result.outcome, clientSecret: result.clientSecret, publishableKey: result.publishableKey }, 201)
      : result.outcome === 'redirect'
      ? response({ outcome: result.outcome, gatewayRedirectUri: result.gatewayRedirectUri, correlationKey: result.correlationKey, reused: result.reused }, 201)
      : response({ outcome: result.outcome, retryAllowed: result.retryAllowed, correlationKey: result.correlationKey, reused: result.reused }, 202)
    output.cookies.set('__Host-ev_giving_checkout', result.statusToken, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: result.outcome === 'embedded' ? 60 * 60 : 30 * 60 })
    if (result.outcome === 'redirect') {
      output.cookies.set('__Host-ev_giving_return', result.returnToken, {
        httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 30 * 60,
      })
      output.cookies.set(givingReturnToCookieName(), givingReturnDestinationFromRequest(request), {
        httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 30 * 60,
      })
    }
    return output
  } catch (error) {
    if (error instanceof CompletedApprenticeshipError) return response({ error: 'Apprenticeship giving has finished', supportFund: error.person, supportUrl: apprenticeshipSupportHref(error.person) }, 409)
    if (error instanceof GivingSubmissionAdmissionError) return response(error.reason === 'restart'
      ? { error: 'Giving form expired', restartRequired: true }
      : { error: 'Giving temporarily unavailable' }, error.reason === 'restart' ? 409 : 503)
    if (error instanceof GivingRateLimitError) return response({ error: 'Giving unavailable' }, 429, error.retryAfterSeconds)
    if (error instanceof InvalidGivingRequestError || error instanceof GivingCheckoutError && error.code === 'invalid') return response({ error: 'Giving unavailable' }, 400)
    if (error instanceof GivingCheckoutError && error.code === 'unavailable') return response({ error: 'Giving unavailable', retryAllowed: true }, 503)
    return response({ error: 'Giving unavailable' }, 503)
  }
}

export async function POST(request: NextRequest) { return handleGivingCheckoutPost(request) }
