import { requireGivingFundOpen } from '@/lib/giving/fund-admission'
import { CompletedApprenticeshipError, apprenticeshipSupportHref } from '@/lib/giving/completed-apprenticeships'
import { campaignGivingEnabled } from '@/lib/giving/campaign-enabled'
import { NextRequest, NextResponse } from 'next/server'

import { currentGivingMemberSubject, givingIdentityForMemberSubmission, resolveCurrentGivingMemberIdentity } from '@/auth/giving-member-identity'
import type { GivingBankTransferPreparation } from '@/lib/giving/bank-transfer'
import { GIVING_REQUEST_MARKERS } from '@/lib/giving/contracts'
import { createPostgresGivingRateLimitStore, enforceGivingRateLimits, GivingRateLimitError, trustedGivingClientAddress, type GivingRateLimitStore } from '@/lib/giving/rate-limit'
import { requireGivingPostgresPool } from '@/lib/giving/postgres'
import { boundedGivingJson, GIVING_PRIVATE_HEADERS, InvalidGivingRequestError, isGivingJson, trustedGivingMutation } from '@/lib/giving/request-boundary'
import { createGivingRockClient } from '@/lib/giving/rock-client'
import { createGivingIdentityRepository, resolveGivingIdentity } from '@/lib/giving/rock-identity'
import { createPostgresGivingCheckoutRepository, GivingCheckoutError, prepareGivingBankTransfer, validateGivingCheckoutSubmission, type GivingCheckoutSubmission } from '@/lib/giving/service'
import { GivingSubmissionAdmissionError, requireCurrentGivingSubmission } from '@/lib/giving/submission-version'
import { getPayloadClient } from '@/lib/payload'
import { verifyTurnstileToken } from '@/lib/turnstile'
import { SEND_GIVING_EMAIL_TASK } from '@/jobs/giving-emails'
import { SITE_FEEDBACK_NOTIFICATION_QUEUE } from '@/jobs/site-feedback-notification'

export const dynamic = 'force-dynamic'
const TURNSTILE_ACTION = 'giving-checkout'

export interface GivingBankTransferRouteDependencies {
  requireFundOpen?(fundId: number): Promise<void>
  rateLimitStore: GivingRateLimitStore
  verifyTurnstile(input: { token: string; remoteIp: string; expectedHostname: string | null; expectedAction: string }): Promise<void>
  memberSubject?(request: NextRequest): Promise<string | null>
  prepare(submission: GivingCheckoutSubmission, request: NextRequest): Promise<GivingBankTransferPreparation & { checkoutId?: number; emailDeliveryId?: number }>
}

function response(value: unknown, status: number, retryAfter?: number) {
  return NextResponse.json(value, {
    status,
    headers: { ...GIVING_PRIVATE_HEADERS, ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}) },
  })
}

async function defaultPrepare(submission: GivingCheckoutSubmission) {
  const payload = await getPayloadClient()
  const pool = requireGivingPostgresPool(payload)
  const rock = createGivingRockClient()
  const member = await resolveCurrentGivingMemberIdentity({ rockClient: rock })
  const prepared = await prepareGivingBankTransfer({
    contextKey: 'production',
    environment: 'production',
    synthetic: false,
    submission,
  }, {
    repository: createPostgresGivingCheckoutRepository(pool),
    digestSecret: process.env.GIVING_CHECKOUT_DIGEST_SECRET ?? '',
    resolveIdentity(input) {
      const identity = member.signedIn
        ? givingIdentityForMemberSubmission(member, {
            firstName: submission.firstName,
            lastName: submission.lastName,
            email: submission.email,
          })
        : input.identity
      return resolveGivingIdentity({ ...input, identity }, {
        rockClient: rock,
        repository: createGivingIdentityRepository(pool),
        fingerprintSecret: process.env.GIVING_CHECKOUT_DIGEST_SECRET ?? '',
      })
    },
  })
  await payload.jobs.queue({ task:SEND_GIVING_EMAIL_TASK,input:{id:prepared.emailDeliveryId},queue:SITE_FEEDBACK_NOTIFICATION_QUEUE }).catch(() => undefined)
  return prepared
}

const defaults: GivingBankTransferRouteDependencies = {
  requireFundOpen: requireGivingFundOpen,
  rateLimitStore: {
    async increment(input) {
      const payload = await getPayloadClient()
      return createPostgresGivingRateLimitStore(requireGivingPostgresPool(payload)).increment(input)
    },
  },
  verifyTurnstile: verifyTurnstileToken,
  memberSubject: () => currentGivingMemberSubject(),
  prepare: defaultPrepare,
}

export async function handleGivingBankTransferPost(request: NextRequest, dependencies: GivingBankTransferRouteDependencies = defaults) {
  try {
    if (!trustedGivingMutation(request, GIVING_REQUEST_MARKERS.bankTransfer)) return response({ error: 'Giving unavailable' }, 403)
    if (!isGivingJson(request)) return response({ error: 'Giving unavailable' }, 415)
    requireCurrentGivingSubmission(request.headers)
    const submission = validateGivingCheckoutSubmission(await boundedGivingJson(request))
    await dependencies.requireFundOpen?.(submission.fundId)
    if (submission.campaignGifts && !campaignGivingEnabled()) return response({error:'Campaign giving unavailable'},403)
    if (submission.transactionFeeMinor !== 0) throw new GivingCheckoutError('invalid')
    const address = trustedGivingClientAddress(request.headers)
    await dependencies.verifyTurnstile({
      token: submission.turnstileToken,
      remoteIp: address,
      expectedHostname: process.env.NODE_ENV === 'production' ? 'www.ev.church' : null,
      expectedAction: TURNSTILE_ACTION,
    })
    const memberSubject = await dependencies.memberSubject?.(request) ?? null
    await enforceGivingRateLimits({ address, email: submission.email, memberSubject, store: dependencies.rateLimitStore })
    const prepared = await dependencies.prepare(submission, request)
    const { checkoutId: _checkoutId, emailDeliveryId: _emailDeliveryId, ...details } = prepared
    return response(details, 200)
  } catch (error) {
    if (error instanceof CompletedApprenticeshipError) return response({ error: 'Apprenticeship giving has finished', supportFund: error.person, supportUrl: apprenticeshipSupportHref(error.person) }, 409)
    if (error instanceof GivingSubmissionAdmissionError) return response(error.reason === 'restart'
      ? { error: 'Giving form expired', restartRequired: true }
      : { error: 'Giving temporarily unavailable' }, error.reason === 'restart' ? 409 : 503)
    if (error instanceof GivingRateLimitError) return response({ error: 'Giving unavailable' }, 429, error.retryAfterSeconds)
    if (error instanceof InvalidGivingRequestError || error instanceof GivingCheckoutError && error.code === 'invalid') return response({ error: 'Giving unavailable' }, 400)
    return response({ error: 'Giving unavailable' }, 503)
  }
}

export async function POST(request: NextRequest) {
  return handleGivingBankTransferPost(request)
}
