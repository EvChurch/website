export const GIVING_ENVIRONMENTS = ['sandbox', 'production'] as const
export type GivingEnvironment = (typeof GIVING_ENVIRONMENTS)[number]

export type GivingContext = {
  contextKey: string
  environment: GivingEnvironment
  synthetic: boolean
}

export const PAYMENT_STATUSES = ['pending', 'settled', 'failed', 'cancelled'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]
export const CONSENT_STATUSES = ['pending', 'authorised', 'revoked', 'expired', 'failed'] as const
export type ConsentStatus = (typeof CONSENT_STATUSES)[number]
export const SCHEDULE_STATUSES = ['pending', 'active', 'unknown', 'cancel_pending', 'cancelled', 'failed'] as const
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number]
export const PROVIDER_OPERATION_STATUSES = ['prepared', 'submitted', 'succeeded', 'unknown', 'failed'] as const
export type ProviderOperationStatus = (typeof PROVIDER_OPERATION_STATUSES)[number]
export const PROVIDER_OPERATION_PROVIDERS = ['rock', 'blinkpay', 'stripe'] as const
export type ProviderOperationProvider = (typeof PROVIDER_OPERATION_PROVIDERS)[number]
export const PROVIDER_OPERATION_ACTIONS = [
  'rock.resolve-giver', 'rock.create-giver', 'blinkpay.create-payment',
  'blinkpay.create-consent', 'blinkpay.create-schedule', 'blinkpay.cancel-schedule',
  'stripe.create-checkout', 'stripe.cancel-schedule',
] as const
export type ProviderOperationAction = (typeof PROVIDER_OPERATION_ACTIONS)[number]

export interface ProviderOperationAttempt {
  attemptNumber: number
  attemptedAt: string
  outcome: 'submitted' | 'succeeded' | 'unknown' | 'failed'
  providerRequestId?: string
  errorCode?: string
}

export type GivingFundGender = 'male' | 'female' | 'unspecified'

export interface PublicGivingFund {
  id: number
  name: string
  code: string
  sortOrder: number
  isDefault: boolean
  apprenticeRelated: boolean
  studentMinisterRelated?: boolean
  postApprenticeRelated?: boolean
  gender?: GivingFundGender | null
}

export const GIVING_REQUEST_MARKERS = {
  checkout: 'checkout-v1',
  bankTransfer: 'bank-transfer-v1',
  bankTransferAcknowledgement: 'bank-transfer-acknowledgement-v1',
  bankTransferEmailAcknowledgement: 'bank-transfer-email-acknowledgement-v1',
} as const

export type GivingRequestMarker = typeof GIVING_REQUEST_MARKERS[keyof typeof GIVING_REQUEST_MARKERS]

const GIVING_CAPABILITY_TOKEN = /^[A-Za-z0-9_-]{43}$/u

export function isGivingCapabilityToken(value: unknown): value is string {
  return typeof value === 'string' && GIVING_CAPABILITY_TOKEN.test(value)
}

export const GIVING_CHECKOUT_STATUS_STATES = ['processing','cancelled','rejected','expired','unknown','verified'] as const
export type GivingCheckoutStatusState = typeof GIVING_CHECKOUT_STATUS_STATES[number]
export interface GivingCheckoutStatusGift {
  amountMinor: number
  transactionFeeMinor: number
  fundName: string
  frequency: 'one-off' | 'daily' | 'weekly' | 'fortnightly' | 'monthly' | 'annual'
  firstPaymentDate: string | null
}
export interface GivingCheckoutStatus { state:GivingCheckoutStatusState;retryAllowed:boolean;kind:'one-off'|'recurring';firstName?:string;gift?:GivingCheckoutStatusGift;cardCheckout?:{clientSecret:string;publishableKey:string} }
export function parseGivingCheckoutStatus(value:unknown):GivingCheckoutStatus {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid giving checkout status')
  const item=value as Record<string,unknown>
  const keys=Object.keys(item).filter(key=>key!=='cardCheckout').sort().join(',')
  if(!['gift,kind,retryAllowed,state','firstName,gift,kind,retryAllowed,state','firstName,kind,retryAllowed,state','kind,retryAllowed,state'].includes(keys)||!GIVING_CHECKOUT_STATUS_STATES.includes(item.state as GivingCheckoutStatusState)||typeof item.retryAllowed!=='boolean'||!['one-off','recurring'].includes(String(item.kind))||(item.firstName!==undefined&&(typeof item.firstName!=='string'||item.firstName.length<1||item.firstName.length>80)))throw new Error('Invalid giving checkout status')
  if(item.cardCheckout!==undefined){
    const card=item.cardCheckout
    if(item.state!=='processing'||item.retryAllowed!==false||!card||typeof card!=='object'||Array.isArray(card))throw new Error('Invalid giving checkout status')
    const entry=card as Record<string,unknown>
    // Stripe session secrets are opaque and can contain percent-encoded characters.
    if(Object.keys(entry).sort().join(',')!=='clientSecret,publishableKey'||typeof entry.clientSecret!=='string'||entry.clientSecret.length<1||entry.clientSecret.length>512||/[\s\u0000-\u001f\u007f]/u.test(entry.clientSecret)||typeof entry.publishableKey!=='string'||!/^pk_(test|live)_[A-Za-z0-9]+$/u.test(entry.publishableKey))throw new Error('Invalid giving checkout status')
  }
  if(item.gift!==undefined){
    if(!item.gift||typeof item.gift!=='object'||Array.isArray(item.gift))throw new Error('Invalid giving checkout status')
    const gift=item.gift as Record<string,unknown>
    if(Object.keys(gift).sort().join(',')!=='amountMinor,firstPaymentDate,frequency,fundName,transactionFeeMinor'||!Number.isSafeInteger(gift.amountMinor)||Number(gift.amountMinor)<=0||!Number.isSafeInteger(gift.transactionFeeMinor)||Number(gift.transactionFeeMinor)<0||typeof gift.fundName!=='string'||gift.fundName.length<1||gift.fundName.length>120||!['one-off','daily','weekly','fortnightly','monthly','annual'].includes(String(gift.frequency))||(gift.firstPaymentDate!==null&&typeof gift.firstPaymentDate!=='string'))throw new Error('Invalid giving checkout status')
  }
  return item as unknown as GivingCheckoutStatus
}
