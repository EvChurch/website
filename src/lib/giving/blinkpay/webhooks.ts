import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

const SIGNATURE = /^t=(0|[1-9]\d{0,10}),v1=([a-f0-9]{64})$/u
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const CONSENT_UPDATED = 'urn:nz:co:blinkpay:debit:events:consent-updated'
const FIXED_RECURRING_EVENT_TYPES = new Set([
  'urn:nz:co:blinkpay:debit:events:fixed-recurring-payment-completed',
  'urn:nz:co:blinkpay:debit:events:fixed-recurring-payment-failed',
  'urn:nz:co:blinkpay:debit:events:fixed-recurring-payment-cancelled',
])

export const BLINKPAY_WEBHOOK_RELEASE_BLOCKER = 'BlinkPay tenant evidence must confirm the configured signature header, signing grammar, event envelope and acknowledgement semantics before activation.'

export interface VerifyBlinkPayWebhookInput {
  rawBody: Buffer
  signature: string | null
  now: Date
  secrets: readonly string[]
  contractVersion: string
  signatureFormat: string
  maximumAgeSeconds?: number
  maximumFutureSkewSeconds?: number
}

function fail(message: string): never { throw new Error(message) }

export function verifyBlinkPayWebhook(input: VerifyBlinkPayWebhookInput): { timestamp: number; signingKeyIndex: number } {
  if (!input.contractVersion) fail('Webhook contract is not configured')
  if (input.signatureFormat !== 'timestamp-sha256-v1') fail('Webhook signature format is not configured')
  if (!input.signature) fail('Webhook signature is missing')
  if (
    input.secrets.length < 1 ||
    input.secrets.length > 2 ||
    input.secrets.some((secret) => !/^whsec_[A-Za-z0-9._:+/=-]{6,}$/u.test(secret))
  ) fail('Webhook keyring is not configured')
  const match = SIGNATURE.exec(input.signature)
  if (!match) fail('Webhook signature is malformed')
  const timestamp = Number(match[1])
  const nowSeconds = Math.floor(input.now.getTime() / 1000)
  if (timestamp < nowSeconds - (input.maximumAgeSeconds ?? 300) || timestamp > nowSeconds + (input.maximumFutureSkewSeconds ?? 30)) fail('Webhook signature is outside the accepted time window')
  const received = Buffer.from(match[2], 'hex')
  let signingKeyIndex = -1
  for (const [index, secret] of input.secrets.entries()) {
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(input.rawBody).digest()
    const matches = expected.length === received.length && timingSafeEqual(expected, received)
    if (matches && signingKeyIndex === -1) signingKeyIndex = index
  }
  if (signingKeyIndex === -1) fail('Webhook signature is invalid')
  return { timestamp, signingKeyIndex }
}

export type WebhookReferenceType = 'payment' | 'schedule' | 'consent'
export interface ParsedBlinkPayWebhookEvent {
  eventId: string
  eventType: string
  referenceType: WebhookReferenceType
  referenceId: string
  payload: Record<string, unknown>
}

export function parseWebhookEvent(rawBody: Buffer, eventFormat: string): ParsedBlinkPayWebhookEvent {
  if (eventFormat !== 'fixed-recurring-payment-event-v1') fail('Webhook event format is not configured')
  let parsed: unknown
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody)) } catch { fail('Webhook body is not valid JSON') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('Webhook event envelope is invalid')
  const payload = parsed as Record<string, unknown>
  const keys = Object.keys(payload).sort()
  const eventType = payload.event_type
  const isConsent = eventType === CONSENT_UPDATED
  const hasPayment = keys.includes('payment_id')
  const expected = isConsent
    ? ['consent_id', 'event_id', 'event_type', 'timestamp']
    : ['consent_id', 'event_id', 'event_type', 'frp_id', ...(hasPayment ? ['payment_id'] : []), 'timestamp']
  if (
    keys.length !== expected.length ||
    !keys.every((key, index) => key === expected[index]) ||
    typeof payload.event_id !== 'string' || !UUID.test(payload.event_id) ||
    typeof eventType !== 'string' || (!isConsent && !FIXED_RECURRING_EVENT_TYPES.has(eventType)) ||
    typeof payload.consent_id !== 'string' || !UUID.test(payload.consent_id) ||
    typeof payload.timestamp !== 'string' ||
    Number.isNaN(Date.parse(payload.timestamp))
  ) fail('Webhook event envelope is invalid')
  const event = { eventId: payload.event_id, eventType, payload }
  if (isConsent) return { ...event, referenceType: 'consent', referenceId: payload.consent_id }
  if (typeof payload.frp_id !== 'string' || !UUID.test(payload.frp_id)) fail('Webhook event envelope is invalid')
  if (!hasPayment) return { ...event, referenceType: 'schedule', referenceId: payload.frp_id }
  if (typeof payload.payment_id !== 'string' || !UUID.test(payload.payment_id)) fail('Webhook event envelope is invalid')
  return { ...event, referenceType: 'payment', referenceId: payload.payment_id }
}

export function webhookPayloadDigest(rawBody: Buffer): string { return createHash('sha256').update(rawBody).digest('hex') }

export async function readBoundedRawBody(request: Request, maximumBytes = 64 * 1024): Promise<Buffer> {
  const declared = request.headers.get('content-length')
  if (declared && (!/^\d{1,10}$/u.test(declared) || Number(declared) > maximumBytes)) fail('Webhook body is too large')
  if (!request.body) return Buffer.alloc(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maximumBytes) { await reader.cancel(); fail('Webhook body is too large') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total)
}
