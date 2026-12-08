'use client'

import { exceedsBlinkPayPaymentLimit, blinkPayPaymentLimitMessage, BLINKPAY_MAX_PAYMENT_MINOR } from '@/lib/giving/blinkpay/limits'

import { completedApprenticeshipForFund, parseCompletedApprenticeship } from '@/lib/giving/completed-apprenticeships'
import { CompletedApprenticeshipHandoff } from './CompletedApprenticeshipHandoff'
import dynamic from 'next/dynamic'
import { CAMPAIGN_CHECKOUT_FUND_CODE, campaignGiftTotal, type CampaignCheckoutGift } from '@/lib/giving/campaign-checkout'
import { nzGivingDate } from '@/lib/giving/stripe/dates'
import { cardTransactionFeeMinor, type CardFeeSettings } from '@/lib/giving/fees'
const StripeGivingCheckout = dynamic(() => import('./StripeGivingCheckout').then(module => module.StripeGivingCheckout), { loading: () => <p role="status">Loading secure card entry…</p> })

import { loadGivingSubmissionVersion } from '@/lib/giving/submission-session'

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'

import { TurnstileWidget } from '@/components/forms/TurnstileWidget'
import { GIVING_REQUEST_MARKERS, isGivingCapabilityToken, parseGivingCheckoutStatus, type GivingCheckoutStatus, type PublicGivingFund } from '@/lib/giving/contracts'
import { trackGivingEvent, type GivingAnalyticsStep, type GivingFeedbackReason } from '@/lib/giving/analytics'
import { GIVING_BANK_ACCOUNT, type GivingBankTransferPreparation } from '@/lib/giving/bank-transfer'
import { assertRedirectUri } from '@/lib/giving/blinkpay/validation'
import { draftAnswers, createGivingState, givingReducer, previousGivingStep, type GivingAction, type GivingAnswers, type GivingFrequency, type GivingIdentityField, type GivingStep } from './giving-state'
import { AmountStep } from './steps/AmountStep'
import { FrequencyStep } from './steps/FrequencyStep'
import { FundStep } from './steps/FundStep'
import { IdentityStep } from './steps/IdentityStep'
import { givingStartDateSummary, StartingDateStep } from './steps/StartingDateStep'
import { GivingAnswerTrail, GivingFundBubble, GivingStepPreview } from './GivingAnswerTrail'
import { BankTransferHandoff } from './BankTransferHandoff'
import { GivingCompletion, GivingPreparation } from './GivingCompletion'
import { useGivingExperience } from './GivingExperienceProvider'
import { DEFAULT_GIVING_TRANSACTION_FEE_MINOR } from '@/lib/giving/fees'

export interface GivingFlowIdentity { signedIn: boolean; firstName?: string; lastName?: string; email?: string }
type CheckoutView = { type: 'configuring' } | { type: 'submitting' } | { type: 'card'; clientSecret: string; publishableKey: string; resumedGift?: GivingCheckoutStatus['gift'] } | { type: 'status'; status: GivingCheckoutStatus; delayed: boolean }

const titles: Record<GivingStep, string> = {
  amount: 'How much would you like to give?', fund: 'What fund should this be for?', frequency: 'How often?', 'starting-date': 'Starting when?', 'identity-firstName': 'What is your first name?', 'identity-lastName': 'What is your last name?', 'identity-email': 'What is your email?', 'payment-method': 'How would you like to pay?', review: 'Continue with BlinkPay',
}
const progressSteps: readonly GivingStep[] = [
  'amount',
  'frequency',
  'fund',
  'starting-date',
  'identity-firstName',
  'identity-lastName',
  'identity-email',
  'payment-method',
  'review',
]

export function givingProgress(step: GivingStep, frequency: GivingFrequency | null, directedFundId: number | null = null) {
  const steps = progressSteps.filter((candidate) =>
    (frequency !== 'one-off' || candidate !== 'starting-date') &&
    (directedFundId === null || candidate !== 'fund'))
  return Math.round(((steps.indexOf(step) + 1) / steps.length) * 100)
}

export function givingHandoffSummary(answers: GivingAnswers, transactionFeeMinor = DEFAULT_GIVING_TRANSACTION_FEE_MINOR) {
  const amount = `$${((answers.amountMinor ?? 0) / 100).toFixed(2)}`
  const fee = `$${(transactionFeeMinor / 100).toFixed(2)}`
  const total = `$${(((answers.amountMinor ?? 0) + transactionFeeMinor) / 100).toFixed(2)}`
  const fund = answers.fund?.name ?? 'your selected fund'
  if (answers.frequency === 'one-off') return transactionFeeMinor > 0
    ? `You’re giving ${amount} plus a ${fee} transaction fee to ${fund} just this once. BlinkPay will charge ${total}.`
    : `You’re giving ${amount} to ${fund} just this once.`
  const frequency = answers.frequency === 'weekly' ? 'every week'
    : answers.frequency === 'fortnightly' ? 'every two weeks'
      : answers.frequency === 'monthly' ? 'every month'
        : answers.frequency === 'annual' ? 'every year'
          : 'every day'
  const starting = answers.startDate ? `, starting ${givingStartDateSummary(answers.startDate)}` : ''
  return transactionFeeMinor > 0
    ? `You’re giving ${amount} plus a ${fee} transaction fee to ${fund} ${frequency}${starting}. BlinkPay will charge ${total} each time.`
    : `You’re giving ${amount} to ${fund} ${frequency}${starting}.`
}

type GivingScrollIntent = 'forward' | 'edit' | 'surface'

export function positionGivingSurface(scroller: HTMLElement, panel: HTMLElement, progress: HTMLElement | null, intent: GivingScrollIntent) {
  const scrollerRect = scroller.getBoundingClientRect()
  const panelRect = panel.getBoundingClientRect()
  const top = scrollerRect.top + 8
  const bottom = scrollerRect.bottom - (progress?.getBoundingClientRect().height ?? 0) - 8
  if (intent === 'edit' || panelRect.height > bottom - top || panelRect.top < top) {
    scroller.scrollTop += panelRect.top - top
    return
  }
  if (panelRect.bottom > bottom) scroller.scrollTop += panelRect.bottom - bottom
}

function analyticsStep(step:GivingStep):GivingAnalyticsStep{return step.startsWith('identity-')?'identity':step as GivingAnalyticsStep}
export function safeGivingGatewayRedirect(value: unknown, allowedOrigins: readonly string[]): string | null {
  if (typeof value !== 'string') return null
  try { return assertRedirectUri(value,allowedOrigins) } catch { return null }
}

const definitiveFailedGivingStates: readonly GivingCheckoutStatus['state'][] = ['cancelled', 'rejected', 'expired']
const GIVING_DRAFT_DISCARD_TIMEOUT_MS = 10_000
export const GIVING_SAFE_CLOSE_REASSURANCE_DELAY_MS = 30_000

export function givingCheckoutPresentation(status: GivingCheckoutStatus, delayed = false) {
  let message: string
  switch(status.state){
    case'verified':message=status.kind==='recurring'?'Your recurring gift is confirmed and its schedule is active.':'Your gift is confirmed.';break
    case'processing':message=delayed?'This is taking a little longer. You may safely close this flow while Ev keeps checking; there is no need to try again.':'We’re confirming your gift.';break
    case'unknown':message='We’re still checking the outcome. Do not try again; Ev will reconcile it safely.';break
    case'cancelled':case'expired':case'rejected':message='No gift was made.';break
  }
  return {message,showRetry:status.retryAllowed && definitiveFailedGivingStates.includes(status.state)}
}

const givingFeedbackOptions: readonly { value: GivingFeedbackReason; label: string }[] = [
  { value: 'change-something', label: 'I went back to change something' },
  { value: 'decided-not-to-give', label: 'I decided not to give' },
  { value: 'testing', label: 'I was testing' },
  { value: 'technical-problem', label: 'Something didn\u2019t work' },
  { value: 'prefer-not-to-say', label: 'Prefer not to say' },
]

function GivingOutcomeFeedback() {
  const [reason, setReason] = useState<GivingFeedbackReason | null>(null)
  const [sent, setSent] = useState(false)

  const submit = () => {
    if (!reason || sent) return
    trackGivingEvent('giving_outcome_feedback', { step: 'result', outcome: 'failed', feedback_reason: reason })
    setSent(true)
  }

  if (sent) return <p role="status" className="mt-6 border-t border-warm-grey pt-5 text-sm font-semibold">Thanks for letting us know.</p>

  return <form className="mt-6 border-t border-warm-grey pt-5" onSubmit={(event) => { event.preventDefault();submit() }}>
    <fieldset>
      <legend className="font-semibold">Would you tell us what happened? <span className="font-normal text-dark-grey">(Optional)</span></legend>
      <div className="mt-3 space-y-3">
        {givingFeedbackOptions.map((option) => <label key={option.value} className="flex cursor-pointer items-start gap-3 text-sm text-dark-grey"><input type="radio" name="giving-feedback-reason" value={option.value} checked={reason === option.value} onChange={() => setReason(option.value)} className="mt-0.5 size-4 accent-rich-red" /> <span>{option.label}</span></label>)}
      </div>
    </fieldset>
    <button type="submit" disabled={!reason} className="mt-5 min-h-11 rounded-full bg-rich-red px-5 font-semibold text-white transition hover:bg-deep-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rich-red focus-visible:ring-offset-2 disabled:opacity-50">Send feedback</button>
  </form>
}

export function givingStatusPollDelay(attempt:number){
  if(attempt<4)return 2_000
  return Math.min(30_000,4_000*(2**(attempt-4)))
}
export const GIVING_STATUS_POLL_LIMIT=12
const GIVING_SUBMIT_TIMEOUT_MS=20_000

function submissionKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/gu, '')
}

export interface GivingCampaignPayment { gifts: CampaignCheckoutGift[]; onBack(): void; onVerified(): void }

export function GivingFlow({ funds, campaign, identity = { signedIn: false }, resumeRequested = false, transactionFeeMinor = DEFAULT_GIVING_TRANSACTION_FEE_MINOR, turnstileSiteKey, gatewayOrigins, cardFees, blinkPayMaximumPaymentMinor = BLINKPAY_MAX_PAYMENT_MINOR }: { funds: PublicGivingFund[]; campaign?: GivingCampaignPayment; identity?: GivingFlowIdentity; resumeRequested?: boolean; transactionFeeMinor?: number; blinkPayMaximumPaymentMinor?: number; turnstileSiteKey: string; gatewayOrigins: readonly string[]; cardFees?: CardFeeSettings }) {
  const giving = useGivingExperience()
  const directedFundId = giving.directedFundId ?? null
  const initialGift = giving.initialGift ?? null
  const known = useMemo(() => ({ firstName: identity.firstName ?? '', lastName: identity.lastName ?? '', email: identity.email ?? '' }), [identity.email, identity.firstName, identity.lastName])
  const [state, dispatch] = useReducer(givingReducer, undefined, () => {
    if (!campaign) return createGivingState(funds, known, directedFundId, initialGift)
    const fund = funds.find(item => item.code === CAMPAIGN_CHECKOUT_FUND_CODE)
    const initial = createGivingState(funds,known,fund?.id ?? null)
    initial.answers = { ...initial.answers, amountMinor: campaignGiftTotal(campaign.gifts), frequency: 'one-off', fund: fund ? { ...fund, name: 'Give Sunday' } : null }
    initial.fundConfirmed = Boolean(fund)
    initial.step = initial.missingIdentity.length ? `identity-${initial.missingIdentity[0]}` : 'payment-method'
    return initial
  })
  const [blockedSupport, setBlockedSupport] = useState<ReturnType<typeof parseCompletedApprenticeship>>(null)
  const [choosingAnotherFund, setChoosingAnotherFund] = useState(false)
  const completedSupport = choosingAnotherFund && state.step === 'fund' ? undefined : blockedSupport ?? completedApprenticeshipForFund(state.answers.fund)
  const campaignActive = Boolean(campaign)
  const answerTrailSteps: GivingStep[] = campaign ? ['amount','frequency','fund',...state.history.filter(step => !identity.signedIn || !step.startsWith('identity-'))] : state.history
  const campaignConfigured = !campaign || funds.some(fund => fund.code === CAMPAIGN_CHECKOUT_FUND_CODE)
  const [error, setError] = useState<string>()
  const [submissionVersion, setSubmissionVersion] = useState<string | null>(null)
  const [submissionExpired, setSubmissionExpired] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void loadGivingSubmissionVersion(controller.signal).then((version) => {
      if (!controller.signal.aborted) setSubmissionVersion(version)
    }).catch(() => {
      if (!controller.signal.aborted) {
        setSubmissionExpired(true)
        setError('Giving is temporarily unavailable. Reload the page before trying again.')
      }
    })
    return () => controller.abort()
  }, [])
  const [restoring, setRestoring] = useState(false)
  const [customDateOpen, setCustomDateOpen] = useState(false)
  const [checkout, setCheckout] = useState<CheckoutView>({ type: 'configuring' })
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileReset, setTurnstileReset] = useState(0)
  const [bankTransfer, setBankTransfer] = useState<GivingBankTransferPreparation | null>(null)
  const [bankPreparationRetryRequired, setBankPreparationRetryRequired] = useState(false)
  const [bankAcknowledging, setBankAcknowledging] = useState(false)
  const [bankAcknowledged, setBankAcknowledged] = useState(false)
  const [paymentMode, setPaymentMode] = useState<'blinkpay' | 'stripe' | 'bank-transfer' | null>(null)
  const blinkPayAmountExceeded = exceedsBlinkPayPaymentLimit(state.answers.amountMinor ?? 0, transactionFeeMinor, blinkPayMaximumPaymentMinor)
  const [identityReady, setIdentityReady] = useState(!identity.signedIn || (['firstName','lastName','email'] as const).every((field) => Boolean(known[field])))
  const [savingProgress, setSavingProgress] = useState(false)
  let cardFee: number | null = null
  try { if (cardFees && state.answers.amountMinor) cardFee = cardTransactionFeeMinor(state.answers.amountMinor, cardFees) } catch { /* amount outside supported card range */ }
  const applicableTransactionFeeMinor = paymentMode === 'stripe' ? cardFee ?? 0 : giving.blinkPayEnabled && paymentMode === 'blinkpay' ? transactionFeeMinor : 0
  const flowRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const scrollIntent = useRef<GivingScrollIntent | null>(null)
  const editingName = useRef(false)
  const flowSubmissionKey = useRef<string | undefined>(undefined)
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollAttempt = useRef(0)
  const pollInFlight = useRef(false)
  const pollActive = useRef(true)
  const delayedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const trackedStart = useRef(false)
  const trackedReturn = useRef(false)
  const trackedVerified = useRef(false)
  const trackedStep = useRef<GivingAnalyticsStep | null>(null)
  const asyncGeneration = useRef(0)
  const asyncAbort = useRef(new AbortController())
  const givingWasActive = useRef(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const pendingDraftSave = useRef<Promise<void>>(Promise.resolve())
  const draftSaveAbort = useRef(new AbortController())
  const savingCompletedStep = useRef(false)
  const discardingDraft = useRef(false)
  const closeAfterDiscard = useRef(false)
  const verifiedFingerprint = useRef<string | null>(null)
  const editedIdentity = useRef(new Set<GivingIdentityField>())
  const memberIdentity = useRef<Partial<Record<GivingIdentityField,string>>>(known)
  const signedInIdentityResolved = useRef(identity.signedIn && (['firstName','lastName','email'] as const).every((field) => Boolean(known[field])))

  const answerFingerprint = useMemo(() => JSON.stringify([
    state.answers.amountMinor,
    state.answers.fund?.id ?? null,
    state.answers.frequency,
    state.answers.startDate,
    state.answers.firstName,
    state.answers.lastName,
    state.answers.email,
  ]), [state.answers])

  useEffect(() => {
    setBankTransfer(null)
    setBankAcknowledged(false)
    setBankPreparationRetryRequired(false)
  }, [answerFingerprint, paymentMode])
  useEffect(() => {
    if (!giving.givingViewActive) {
      setPaymentMode(null)
      return
    }
  }, [giving.givingViewActive])
  const currentOperation = useCallback(() => ({ generation: asyncGeneration.current, signal: asyncAbort.current.signal }), [])
  const operationIsCurrent = useCallback((operation: { generation: number; signal: AbortSignal }) => operation.generation === asyncGeneration.current && !operation.signal.aborted, [])
  const cancelAsyncWork = useCallback(() => {
    asyncGeneration.current += 1
    asyncAbort.current.abort()
    asyncAbort.current = new AbortController()
    pollActive.current = false
    if (pollTimer.current) clearTimeout(pollTimer.current)
    if (delayedTimer.current) clearTimeout(delayedTimer.current)
    pollTimer.current = null
    delayedTimer.current = null
  }, [])
  const persistDraft = useCallback(async (answers: GivingAnswers, fundConfirmed: boolean, signal?: AbortSignal) => {
    if (campaignActive) return
    const saved = draftAnswers(answers, fundConfirmed)
    if (!saved) return
    const response = await fetch('/api/giving/drafts', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(saved), signal, keepalive: true })
    if (!response.ok) throw new Error('draft unavailable')
  }, [campaignActive])
  const saveCompletedStep = useCallback((actions: readonly GivingAction[]) => {
    if (discardingDraft.current || savingCompletedStep.current) return
    const nextState = actions.reduce(givingReducer, stateRef.current)
    draftSaveAbort.current.abort()
    draftSaveAbort.current = new AbortController()
    const signal = draftSaveAbort.current.signal
    savingCompletedStep.current = true
    setSavingProgress(true)
    const save = persistDraft(nextState.answers, nextState.fundConfirmed, signal)
    pendingDraftSave.current = save
    void save.then(() => {
      if (discardingDraft.current || signal.aborted) return
      if (draftSaveAbort.current.signal === signal) {
        savingCompletedStep.current = false
        setSavingProgress(false)
      }
      setError(undefined)
      for (const action of actions) dispatch(action)
    }).catch((error: unknown) => {
      if (!discardingDraft.current && !(error instanceof DOMException && error.name === 'AbortError')) {
        setError('We could not save your progress. Please try again.')
      }
    }).finally(() => {
      if (draftSaveAbort.current.signal === signal && savingCompletedStep.current) {
        savingCompletedStep.current = false
        setSavingProgress(false)
      }
    })
  }, [persistDraft])

  if (!flowSubmissionKey.current) {
    const saved = campaignActive && typeof window !== 'undefined' ? sessionStorage.getItem('ev-give-sunday-submission-key') : null
    flowSubmissionKey.current = isGivingCapabilityToken(saved) ? saved : submissionKey()
  }
  useEffect(() => {
    if (checkout.type !== 'configuring' || state.step === 'payment-method' || state.step === 'review') headingRef.current?.focus()
  }, [state.step, checkout.type])
  useEffect(() => {
    if (state.step !== 'starting-date') setCustomDateOpen(false)
  }, [state.step])
  useLayoutEffect(() => {
    const intent = scrollIntent.current
    if (!intent || !flowRef.current) return
    scrollIntent.current = null
    let scroller = flowRef.current.querySelector<HTMLElement>('[data-giving-scroll]') ?? flowRef.current.parentElement
    while (scroller) {
      const overflowY = getComputedStyle(scroller).overflowY
      if ((overflowY === 'auto' || overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight) break
      scroller = scroller.parentElement
    }
    if (!scroller) return
    const panel = flowRef.current.querySelector<HTMLElement>('[data-giving-step]')
    if (!panel) return
    positionGivingSurface(scroller, panel, flowRef.current.querySelector<HTMLElement>('[data-giving-progress]'), intent)
  }, [checkout.type, customDateOpen, state.step])
  useEffect(() => {
    if (!giving.givingViewActive) return
    if (!trackedStart.current) {
      trackedStart.current=true
      trackGivingEvent('giving_flow_started',{outcome:'started'})
    }
    const step=analyticsStep(state.step)
    if(checkout.type==='configuring'&&trackedStep.current!==step){trackedStep.current=step;trackGivingEvent('giving_step_viewed',{step,outcome:'continued'})}
    const returning=new URLSearchParams(window.location.search).get('giving')==='return'
    if(returning&&!trackedReturn.current){trackedReturn.current=true;trackGivingEvent('giving_provider_returned',{step:'result',outcome:'returned'})}
    if(checkout.type==='status'&&checkout.status.state==='verified'&&!trackedVerified.current){trackedVerified.current=true;trackGivingEvent('giving_outcome_verified',{step:'result',outcome:'verified'})}
  },[checkout,giving.givingViewActive,state.step])
  useEffect(() => giving.registerGivingBackHandler(() => {
    if (checkout.type === 'submitting' || savingCompletedStep.current) return true
    if (checkout.type !== 'configuring') return false
    const previous = previousGivingStep(stateRef.current)
    if (campaign && (previous === null || ['amount','frequency','fund'].includes(previous))) { campaign.onBack(); return true }
    if (previous === null) return false
    scrollIntent.current = 'edit'
    setError(undefined)
    dispatch({ type: 'back' })
    return true
  }), [campaign, checkout.type, giving.registerGivingBackHandler])
  useEffect(() => {
    if (giving.givingViewActive) {
      givingWasActive.current = true
      pollActive.current = true
      return
    }
    if (givingWasActive.current) cancelAsyncWork()
  }, [cancelAsyncWork, giving.givingViewActive])
  useEffect(() => {
    if (!giving.givingViewActive || !identity.signedIn || signedInIdentityResolved.current) return
    if ((['firstName','lastName','email'] as const).every((field) => Boolean(known[field]))) {
      memberIdentity.current = known
      signedInIdentityResolved.current = true
      setIdentityReady(true)
      return
    }
    setIdentityReady(false)
    const operation = currentOperation()
    void (async () => {
      try {
        const response = await fetch('/api/giving/identity', { cache:'no-store',signal:operation.signal })
        if (!operationIsCurrent(operation)) return
        const value = response.ok ? await response.json() as unknown : null
        if (!operationIsCurrent(operation)) return
        const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : null
        const hydrated: Partial<Record<GivingIdentityField,string>> = {}
        if (record?.signedIn === true) for (const field of ['firstName','lastName','email'] as const) {
          if (typeof record[field] === 'string' && record[field].length <= 320) hydrated[field] = record[field]
        }
        memberIdentity.current = hydrated
        dispatch({type:'hydrateIdentity',identity:hydrated,unedited:(['firstName','lastName','email'] as const).filter((field)=>!editedIdentity.current.has(field))})
        if (campaignActive) dispatch({type:'next'})
        signedInIdentityResolved.current = true
      } catch {
        if (operationIsCurrent(operation)) signedInIdentityResolved.current = true
      } finally {
        if (operationIsCurrent(operation)) {
          setIdentityReady(true)
        }
      }
    })()
  }, [campaignActive,currentOperation,giving.givingViewActive,identity.signedIn,known,operationIsCurrent])
  useEffect(() => {
    if (!turnstileToken) return
    if (state.step === 'review' && verifiedFingerprint.current === answerFingerprint) return
    verifiedFingerprint.current = null
    setTurnstileToken('')
    setTurnstileReset((value) => value + 1)
  }, [answerFingerprint, state.step, turnstileToken])
  const handleTurnstileToken = useCallback((token: string) => {
    if (token) setError(message => message === 'The security check could not load. Please try again.' ? undefined : message)
    verifiedFingerprint.current = token ? answerFingerprint : null
    setTurnstileToken(token)
  }, [answerFingerprint])

  const restoreDraft = useCallback(async () => {
    if (campaignActive || initialGift) return false
    if (directedFundId !== null) return false
    const operation = currentOperation()
    const response = await fetch('/api/giving/drafts', { cache: 'no-store', signal: operation.signal })
    if (!operationIsCurrent(operation)) return false
    if (!response.ok) return false
    const payload = await response.json() as { answers?: { amountMinor: number; fundId: number | null; fundConfirmed: boolean; frequency: typeof state.answers.frequency; startDate: string | null; firstName: string; lastName: string; email: string } }
    if (!operationIsCurrent(operation)) return false
    const saved = payload.answers
    if (!saved) return false
    const fund = saved.fundId === null ? funds.find((candidate) => candidate.isDefault) ?? null : funds.find((candidate) => candidate.id === saved.fundId) ?? null
    const restored = { ...saved, fund }
    for (const field of ['firstName','lastName','email'] as const) {
      if (!editedIdentity.current.has(field)) restored[field] = memberIdentity.current[field] || known[field] || saved[field]
    }
    const requiredIdentity = (['firstName','lastName','email'] as const).filter((field) => !identity.signedIn || !restored[field])
    dispatch({ type: 'restore', answers: restored, fundConfirmed: saved.fundConfirmed && fund !== null, missingIdentity: requiredIdentity })
    return true
  }, [campaignActive, initialGift, currentOperation, directedFundId, funds, identity.signedIn, known, operationIsCurrent])

  const pollStatus = useCallback(async function poll(): Promise<void> {
    if(!pollActive.current||pollInFlight.current)return
    const operation = currentOperation()
    pollInFlight.current=true
    pollTimer.current=null
    try {
      const response = await fetch('/api/giving/checkouts/current/status', { cache: 'no-store', ...(campaignActive ? { headers: { 'x-ev-giving-submission-key': flowSubmissionKey.current! } } : {}), signal: operation.signal })
      if(!pollActive.current||!operationIsCurrent(operation))return
      if (response.status === 409) {
        const value = await response.json() as { supportFund?: unknown }
        if (parseCompletedApprenticeship(value.supportFund)) {
          setBlockedSupport(parseCompletedApprenticeship(value.supportFund))
          setCheckout({ type: 'configuring' })
          return
        }
      }
      if (!response.ok) {
        if (campaignActive && sessionStorage.getItem('ev-give-sunday-payment') === 'submitted') { setCheckout({type:'status',status:{state:'unknown',retryAllowed:false,kind:'one-off'},delayed:true}); return }
        await restoreDraft(); if (operationIsCurrent(operation)) setCheckout({ type: 'configuring' }); return
      }
      const status = parseGivingCheckoutStatus(await response.json())
      if (!operationIsCurrent(operation)) return
      if (status.cardCheckout) {
        pollAttempt.current=0
        setCheckout({type:'card',...status.cardCheckout,resumedGift:status.gift})
        return
      }
      setCheckout((current) => ({ type: 'status', status, delayed: current.type === 'status' && current.delayed }))
      if (status.state === 'processing') {
        const attempt=pollAttempt.current
        pollAttempt.current=attempt+1
        if(pollAttempt.current>=GIVING_STATUS_POLL_LIMIT){
          setCheckout({type:'status',status:{...status,state:'unknown',retryAllowed:false},delayed:true})
        }else{
          pollTimer.current=setTimeout(() => void poll(),givingStatusPollDelay(attempt))
        }
      } else pollAttempt.current=0
    } catch {
      if (operationIsCurrent(operation)) setCheckout({ type: 'status', status: { state: 'unknown', retryAllowed: false, kind: 'one-off' }, delayed: true })
    } finally { pollInFlight.current=false }
  }, [campaignActive, currentOperation, operationIsCurrent, restoreDraft])

  useEffect(() => {
    if (initialGift) return
    const campaignSubmitted = campaignActive && sessionStorage.getItem('ev-give-sunday-payment') === 'submitted'
    if (campaignActive ? !campaignSubmitted : !resumeRequested) return
    if (identity.signedIn && (!identityReady || !signedInIdentityResolved.current)) {
      setRestoring(false)
      return
    }
    const returning = new URLSearchParams(window.location.search).get('giving') === 'return'
    if (directedFundId !== null && !returning) return
    const operation = currentOperation()
    setRestoring(returning)
    void (async () => {
      try {
        await (returning || campaignSubmitted ? pollStatus() : restoreDraft())
      } catch {
        if (operationIsCurrent(operation)) setError('We could not restore your saved gift. Please try again.')
      } finally {
        if (operationIsCurrent(operation)) setRestoring(false)
      }
    })()
    if (returning) delayedTimer.current = setTimeout(() => {
      if (operationIsCurrent(operation)) setCheckout((current) => current.type === 'status' ? { ...current, delayed: true } : current)
    }, GIVING_SAFE_CLOSE_REASSURANCE_DELAY_MS)
  }, [campaignActive, initialGift, currentOperation, directedFundId, identity.signedIn, identityReady, operationIsCurrent, pollStatus, restoreDraft, resumeRequested])
  useEffect(() => giving.registerGivingCloseHandler(() => {
    if (checkout.type === 'submitting' || discardingDraft.current) return true
    if (campaignActive) return false
    if (closeAfterDiscard.current) {
      closeAfterDiscard.current = false
      return false
    }
    discardingDraft.current = true
    void (async () => {
      draftSaveAbort.current.abort()
      draftSaveAbort.current = new AbortController()
      savingCompletedStep.current = false
      setSavingProgress(false)
      const discardAbort = new AbortController()
      const discardTimer = window.setTimeout(() => discardAbort.abort(), GIVING_DRAFT_DISCARD_TIMEOUT_MS)
      try {
        const response = await fetch('/api/giving/drafts?scope=flow', { method: 'DELETE', keepalive: true, signal: discardAbort.signal })
        if (!response.ok) throw new Error('draft unavailable')
      } catch {
        discardingDraft.current = false
        setError('We could not discard your saved gift. Please try closing it again.')
        return
      } finally {
        window.clearTimeout(discardTimer)
      }
      pendingDraftSave.current = Promise.resolve()
      const resetIdentity = Object.fromEntries((['firstName','lastName','email'] as const).map((field) => [field, memberIdentity.current[field] || known[field]]))
      dispatch({ type: 'reset', funds, identity: resetIdentity })
      editedIdentity.current.clear()
      flowSubmissionKey.current = submissionKey()
      setCheckout({ type: 'configuring' })
      setError(undefined)
      setTurnstileToken('')
      setBankTransfer(null)
      closeAfterDiscard.current = true
      discardingDraft.current = false
      giving.dismissGiving()
    })()
    return true
  }), [campaignActive, checkout.type, funds, giving.dismissGiving, giving.registerGivingCloseHandler, identity.signedIn, known])
  useEffect(() => {
    pollActive.current=true
    return () => {
      cancelAsyncWork()
      draftSaveAbort.current.abort()
      savingCompletedStep.current = false
      setSavingProgress(false)
      // Explicit Close discards the draft. Remounts and navigation must preserve
      // it for saved-entry restoration; the capability expires after 15 minutes.
    }
  }, [campaignActive, cancelAsyncWork])

  const next = () => { scrollIntent.current = 'forward'; setError(undefined); saveCompletedStep([{ type: 'next' }]) }
  const submit = async () => {
    if (completedSupport) return
    if (paymentMode === 'blinkpay' && blinkPayAmountExceeded) { setError(blinkPayPaymentLimitMessage(blinkPayMaximumPaymentMinor)); return }
    if (!submissionVersion || submissionExpired || !turnstileToken || state.step !== 'review' || verifiedFingerprint.current !== answerFingerprint || !state.answers.amountMinor || !state.answers.fund || !state.answers.frequency) return
    const operation = currentOperation()
    const submitAbort = new AbortController()
    const abortSubmit = () => submitAbort.abort()
    operation.signal.addEventListener('abort', abortSubmit, { once: true })
    const submitTimer = setTimeout(abortSubmit, GIVING_SUBMIT_TIMEOUT_MS)
    let rotateSubmissionKey = false
    setCheckout({ type: 'submitting' });setError(undefined)
    try {
      draftSaveAbort.current.abort()
      savingCompletedStep.current = false
      await pendingDraftSave.current.catch(() => undefined)
      await persistDraft(state.answers, state.fundConfirmed, submitAbort.signal)
      if (!operationIsCurrent(operation)) return
      if (campaignActive) {
        sessionStorage.setItem('ev-give-sunday-submission-key',flowSubmissionKey.current!)
        sessionStorage.setItem('ev-give-sunday-payment','submitted')
      }
      const response = await fetch(paymentMode === 'stripe' ? '/api/giving/card' : '/api/giving/checkouts', { method:'POST',headers:{'content-type':'application/json','x-ev-giving-request':'checkout-v1','x-ev-giving-version':submissionVersion},body:JSON.stringify({...(campaign ? {campaignGifts:campaign.gifts} : {}),submissionKey:flowSubmissionKey.current,amountMinor:state.answers.amountMinor,transactionFeeMinor:applicableTransactionFeeMinor,fundId:state.answers.fund.id,frequency:state.answers.frequency,firstPaymentDate:state.answers.frequency==='one-off'?null:state.answers.startDate,firstName:state.answers.firstName,lastName:state.answers.lastName,email:state.answers.email,turnstileToken}),signal:submitAbort.signal })
      const value = await response.json() as { outcome?: unknown; retryAllowed?: unknown; gatewayRedirectUri?: unknown; restartRequired?: unknown; clientSecret?: unknown; publishableKey?: unknown; code?: unknown; error?: unknown; supportFund?: unknown }
      rotateSubmissionKey = response.status >= 500 && value.retryAllowed === true
      if (!operationIsCurrent(operation)) return
      if (submitAbort.signal.aborted) throw new DOMException('Checkout timed out', 'TimeoutError')
      if (response.status === 409 && parseCompletedApprenticeship(value.supportFund)) {
        setBlockedSupport(parseCompletedApprenticeship(value.supportFund))
        setCheckout({ type: 'configuring' })
        return
      }
      if (response.status === 422 && value.code === 'blinkpay-amount-limit') {
        if (campaignActive) sessionStorage.setItem('ev-give-sunday-payment','pending')
        setCheckout({ type: 'configuring' })
        setError(typeof value.error === 'string' ? value.error : blinkPayPaymentLimitMessage(blinkPayMaximumPaymentMinor))
        setPaymentMode('bank-transfer')
        return
      }
      if (response.status === 403) {
        if (campaignActive) sessionStorage.setItem('ev-give-sunday-payment','pending')
        setSubmissionExpired(true)
        setCheckout({ type: 'configuring' })
        setError('This giving session could not be authorised. Reload the page and check that you are signed into your church account. No payment was started.')
        return
      }
      if (response.status === 409 && value.restartRequired === true) {
        setSubmissionExpired(true)
        setCheckout({ type: 'configuring' })
        setError('This giving form has expired. Reload the page before trying again.')
        return
      }
      if(response.status===202&&value.outcome==='unknown'&&value.retryAllowed===false){
        setCheckout({type:'status',status:{state:'unknown',retryAllowed:false,kind:state.answers.frequency==='one-off'?'one-off':'recurring'},delayed:true})
        return
      }
      if (response.ok && value.outcome === 'embedded' && typeof value.clientSecret === 'string' && typeof value.publishableKey === 'string') {
        setCheckout({type:'card',clientSecret:value.clientSecret,publishableKey:value.publishableKey});return
      }
      const redirect = response.ok ? safeGivingGatewayRedirect(value.gatewayRedirectUri,gatewayOrigins) : null
      if (!redirect) throw new Error('checkout unavailable')
      window.location.assign(redirect)
    } catch {
      if (operationIsCurrent(operation)) { if (rotateSubmissionKey) flowSubmissionKey.current=submissionKey();verifiedFingerprint.current=null;setCheckout({ type: 'configuring' });setTurnstileToken('');setTurnstileReset((value)=>value+1);setError(paymentMode === 'stripe' ? 'We could not open secure card entry. Your gift details are saved; reload the page to check before trying again.' : 'We could not start secure bank authorisation. Your gift details are saved; please try again.') }
    } finally {
      clearTimeout(submitTimer)
      operation.signal.removeEventListener('abort', abortSubmit)
    }
  }
  const prepareBankTransfer = useCallback(async () => {
    if (completedSupport) return
    if (state.step !== 'review' || !state.answers.amountMinor || !state.answers.fund || !state.answers.frequency) return
    if (!submissionVersion || submissionExpired || !turnstileToken || verifiedFingerprint.current !== answerFingerprint) return
    const operation = currentOperation()
    const submitAbort = new AbortController()
    const abortSubmit = () => submitAbort.abort()
    operation.signal.addEventListener('abort', abortSubmit, { once: true })
    const submitTimer = setTimeout(abortSubmit, GIVING_SUBMIT_TIMEOUT_MS)
    setCheckout({ type: 'submitting' })
    setError(undefined)
    try {
      const response = await fetch('/api/giving/bank-transfer', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ev-giving-request': GIVING_REQUEST_MARKERS.bankTransfer, 'x-ev-giving-version': submissionVersion },
        body: JSON.stringify({
          ...(campaign ? {campaignGifts:campaign.gifts} : {}),
          submissionKey: flowSubmissionKey.current,
          amountMinor: state.answers.amountMinor,
          transactionFeeMinor: 0,
          fundId: state.answers.fund.id,
          frequency: state.answers.frequency,
          firstPaymentDate: state.answers.frequency === 'one-off' ? null : state.answers.startDate,
          firstName: state.answers.firstName,
          lastName: state.answers.lastName,
          email: state.answers.email,
          turnstileToken,
        }),
        signal: submitAbort.signal,
      })
      const value = await response.json() as Partial<GivingBankTransferPreparation> & { restartRequired?: unknown; supportFund?: unknown }
      if (!operationIsCurrent(operation)) return
      if (response.status === 409 && parseCompletedApprenticeship(value.supportFund)) {
        setBlockedSupport(parseCompletedApprenticeship(value.supportFund))
        setCheckout({ type: 'configuring' })
        return
      }
      if (response.status === 409 && value.restartRequired === true) {
        setSubmissionExpired(true)
        setCheckout({ type: 'configuring' })
        setError('This giving form has expired. Reload the page before trying again.')
        return
      }
      if (!response.ok ||
          value.accountName !== GIVING_BANK_ACCOUNT.accountName ||
          value.accountNumber !== GIVING_BANK_ACCOUNT.accountNumber ||
          typeof value.particulars !== 'string' || value.particulars.length < 1 || value.particulars.length > 12 ||
          typeof value.code !== 'string' || !/^[A-Z0-9]{1,12}$/u.test(value.code) ||
          typeof value.reference !== 'string' || !/^EV[1-9][0-9]*$/u.test(value.reference) ||
          !isGivingCapabilityToken(value.acknowledgementToken)) {
        throw new Error('bank transfer unavailable')
      }
      setBankTransfer(value as GivingBankTransferPreparation)
      setBankPreparationRetryRequired(false)
      setCheckout({ type: 'configuring' })
    } catch {
      if (operationIsCurrent(operation)) {
        verifiedFingerprint.current = null
        setCheckout({ type: 'configuring' })
        setTurnstileToken('')
        setBankPreparationRetryRequired(true)
        setError('We could not prepare your bank transfer details. Please try again.')
      }
    } finally {
      clearTimeout(submitTimer)
      operation.signal.removeEventListener('abort', abortSubmit)
    }
  }, [campaign, answerFingerprint, currentOperation, operationIsCurrent, state.answers, submissionVersion, submissionExpired, turnstileToken])
  useEffect(() => {
    if (paymentMode !== 'bank-transfer' || state.step !== 'review' || checkout.type !== 'configuring' || bankTransfer || bankPreparationRetryRequired || !turnstileToken) return
    void prepareBankTransfer()
  }, [bankPreparationRetryRequired, bankTransfer, checkout.type, paymentMode, prepareBankTransfer, state.step, turnstileToken])
  const retryBankTransferPreparation = () => {
    verifiedFingerprint.current = null
    setError(undefined)
    setTurnstileToken('')
    setBankPreparationRetryRequired(false)
    setTurnstileReset((value) => value + 1)
  }
  const acknowledgeBankSetup = async () => {
    if (bankAcknowledging || bankAcknowledged) return
    if (!bankTransfer) return
    const operation = currentOperation()
    setBankAcknowledging(true)
    setError(undefined)
    try {
      const response = await fetch('/api/giving/bank-transfer/acknowledge', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ev-giving-request': GIVING_REQUEST_MARKERS.bankTransferAcknowledgement },
        body: JSON.stringify({ token: bankTransfer.acknowledgementToken }),
        signal: operation.signal,
      })
      const value = await response.json() as { acknowledged?: unknown; verified?: unknown }
      if (!operationIsCurrent(operation)) return
      if (!response.ok || value.acknowledged !== true || value.verified !== false) throw new Error('acknowledgement unavailable')
      setBankAcknowledged(true)
    } catch (error) {
      if (operationIsCurrent(operation) && !(error instanceof DOMException && error.name === 'AbortError')) {
        setError('We could not record that just now. Your bank details are unchanged; please try again.')
      }
    } finally {
      if (operationIsCurrent(operation)) setBankAcknowledging(false)
    }
  }
  const returnToGift = async () => {
    if (campaign) { campaign.onBack(); return }
    if (directedFundId !== null) {
      dispatch({ type: 'reset', funds, identity: memberIdentity.current })
      flowSubmissionKey.current = submissionKey()
      setCheckout({ type: 'configuring' })
      setError(undefined)
      return
    }
    const operation = currentOperation()
    setRestoring(true)
    try {
      const restored = await restoreDraft()
      if (!operationIsCurrent(operation)) return
      setCheckout({type:'configuring'})
      if (!restored) setError('We could not restore your saved gift. Please try again.')
    } catch {
      if (operationIsCurrent(operation)) { setCheckout({type:'configuring'});setError('We could not restore your saved gift. Please try again.') }
    } finally {
      if (operationIsCurrent(operation)) setRestoring(false)
    }
  }
  const cancelCardEntry = () => {
    const url = new URL(window.location.href)
    if (url.searchParams.get('giving') === 'return') {
      url.searchParams.delete('giving')
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    void returnToGift()
  }
  const choosePaymentMethod = (mode: 'blinkpay' | 'stripe' | 'bank-transfer') => {
    if (mode === 'blinkpay' && blinkPayAmountExceeded) return
    setError(undefined)
    setPaymentMode(mode)
    scrollIntent.current = 'forward'
    dispatch({ type: 'choosePaymentMethod' })
  }

  useEffect(() => {
    if (campaign && checkout.type === 'status' && checkout.status.state === 'verified') campaign.onVerified()
  }, [campaign, checkout])

  const editAnswer = (step: GivingStep) => {
    if (campaign && ['amount','frequency','fund'].includes(step)) { campaign.onBack(); return }
    editingName.current = step === 'identity-firstName'
    scrollIntent.current = 'edit'
    setError(undefined)
    dispatch({ type: 'edit', step, returnTo: state.step })
  }

  if (completedSupport && checkout.type === 'configuring') {
    const chooseAnotherFund = directedFundId === null ? () => {
      setBlockedSupport(null)
      setChoosingAnotherFund(true)
      dispatch({ type: 'edit', step: 'fund' })
    } : undefined
    return <div className="mx-auto max-w-lg px-4 py-6"><CompletedApprenticeshipHandoff person={completedSupport} onChooseAnother={chooseAnotherFund} /></div>
  }

  let content
  if (!campaignConfigured) content = <p role="status">Giving for these opportunities is being configured. Your selected gifts have been kept.</p>
  else if (restoring) content = <p role="status">Checking your gift…</p>
  else if (checkout.type === 'card') content = <div className="rounded-2xl bg-white p-5"><p className="mb-5 font-semibold">{checkout.resumedGift ? `Your card payment hasn’t been completed. Continue your $${(checkout.resumedGift.amountMinor/100).toFixed(2)} gift to ${checkout.resumedGift.fundName} below. The total including fees is $${((checkout.resumedGift.amountMinor+checkout.resumedGift.transactionFeeMinor)/100).toFixed(2)}.` : givingHandoffSummary(state.answers, applicableTransactionFeeMinor).replaceAll('BlinkPay', 'Stripe')}</p><StripeGivingCheckout onCancel={cancelCardEntry} clientSecret={checkout.clientSecret} publishableKey={checkout.publishableKey} recurring={(checkout.resumedGift?.frequency ?? state.answers.frequency)!=='one-off'} onComplete={() => {setCheckout({type:'status',status:{state:'processing',retryAllowed:false,kind:(checkout.resumedGift?.frequency ?? state.answers.frequency)==='one-off'?'one-off':'recurring'},delayed:false});void pollStatus()}} /></div>
  else if (checkout.type === 'submitting') content = <GivingPreparation mode={paymentMode === 'stripe' ? 'stripe' : paymentMode === 'blinkpay' ? 'blinkpay' : 'bank-transfer'} />
  else if (checkout.type === 'status') {
    const { status, delayed } = checkout
    const presentation = givingCheckoutPresentation(status,delayed)
    const showFeedback = definitiveFailedGivingStates.includes(status.state)
    content = status.state === 'verified'
      ? <GivingCompletion firstName={status.firstName} kind={status.kind} gift={status.gift} onDone={() => giving.dismissGiving()} />
      : <div className="rounded-2xl bg-white p-5 shadow-sm"><p role="status" className="font-semibold">{presentation.message}</p>{presentation.showRetry && <button type="button" className="mt-5 font-semibold text-rich-red" onClick={() => void returnToGift()}>{directedFundId === null ? 'Return to your saved gift' : 'Start again'}</button>}{showFeedback && <GivingOutcomeFeedback />}</div>
  } else if (directedFundId !== null && state.answers.fund === null) {
    content = <p role="status">This fund is no longer available for giving.</p>
  } else switch (state.step) {
    case 'amount': content = <AmountStep value={state.answers.amountMinor} transactionFeeMinor={0} error={error} onContinue={(amountMinor) => { if (!amountMinor || amountMinor < 100) { setError('Enter an amount of at least $1.00.'); return };scrollIntent.current = 'forward';setError(undefined);saveCompletedStep([{ type: 'commitAmount', amountMinor }]) }} />; break
    case 'fund': content = <FundStep funds={funds} selected={state.answers.fund?.id ?? null} onSelect={(fund) => { scrollIntent.current = 'forward';saveCompletedStep([{ type: 'setFund', fund }, { type: 'next' }]) }} />; break
    case 'frequency': content = <FrequencyStep selected={state.answers.frequency} onSelect={(frequency) => { scrollIntent.current = 'forward';saveCompletedStep([{ type: 'setFrequency', frequency }, { type: 'next' }]) }} />; break
    case 'starting-date': content = <StartingDateStep value={state.answers.startDate} frequency={state.answers.frequency!} amountMinor={state.answers.amountMinor!} onCustomOpenChange={(open) => { scrollIntent.current = 'surface';setCustomDateOpen(open) }} onInvalid={() => setError('Choose a valid starting date.')} onSelect={(startDate) => { setCustomDateOpen(false); setError(undefined); scrollIntent.current = 'forward';saveCompletedStep([{ type: 'setStartDate', startDate }, { type: 'next' }]) }} />; break
    case 'identity-firstName': case 'identity-lastName': case 'identity-email': {
      const field = state.step.replace('identity-', '') as GivingIdentityField
      const continueIdentity = editingName.current && field === 'firstName' ? () => { scrollIntent.current = 'forward';saveCompletedStep([{ type: 'edit', step: 'identity-lastName' }]) } : editingName.current && field === 'lastName' ? () => { editingName.current = false;next() } : next
      content = identity.signedIn && !identityReady
        ? <p role="status">Loading your saved details…</p>
        : <IdentityStep field={field} value={state.answers[field]} onChange={(value) => {editedIdentity.current.add(field);dispatch({ type: 'setIdentity', field, value })}} onContinue={continueIdentity} />;break
    }
    case 'payment-method':
      content = <div role="group" aria-label="Payment method" className="space-y-3">
        {blinkPayAmountExceeded && <button type="button" onClick={() => choosePaymentMethod('bank-transfer')} className="min-h-14 w-full rounded-full bg-rich-red px-6 text-left font-semibold text-white">Try manual bank transfer</button>}
        <div>
          <button type="button" aria-describedby="giving-bank-payment-details" disabled={!giving.blinkPayEnabled || blinkPayAmountExceeded} onClick={() => choosePaymentMethod('blinkpay')} className="min-h-14 w-full rounded-full border border-warm-grey bg-white px-6 text-left font-semibold text-brand-black transition hover:border-rich-red/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rich-red disabled:opacity-40">Pay by bank</button>
          <p id="giving-bank-payment-details" className="mt-2 px-6 text-xs leading-relaxed text-dark-grey">
            <span className="block">ANZ · ASB · BNZ · Kiwibank · Westpac</span>
            {blinkPayAmountExceeded && <span className="block font-semibold">{blinkPayPaymentLimitMessage(blinkPayMaximumPaymentMinor)}</span>}
            <span className="block">{giving.blinkPayEnabled ? `$${(transactionFeeMinor / 100).toFixed(2)} payment fee · $${(((state.answers.amountMinor ?? 0) + transactionFeeMinor) / 100).toFixed(2)} total` : 'Temporarily unavailable'}</span>
          </p>
        </div>
        <div>
          <button type="button" aria-describedby="giving-card-payment-details" disabled={!giving.cardEnabled || cardFee === null} onClick={() => choosePaymentMethod('stripe')} className="min-h-14 w-full rounded-full border border-warm-grey bg-white px-6 text-left font-semibold text-brand-black transition hover:border-rich-red/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rich-red disabled:opacity-40">Debit or credit card</button>
          <p id="giving-card-payment-details" className="mt-2 px-6 text-xs leading-relaxed text-dark-grey">{giving.cardEnabled && cardFee !== null ? `$${(cardFee / 100).toFixed(2)} payment fee · $${(((state.answers.amountMinor ?? 0) + cardFee) / 100).toFixed(2)} total` : 'Temporarily unavailable'}</p>
        </div>
      </div>
      break
    case 'review': {
      if (paymentMode === null) {
        content = <p role="status" className="text-sm text-dark-grey">Preparing your payment options…</p>
      } else if (paymentMode === 'blinkpay' && blinkPayAmountExceeded) {
        content = <><p role="status">{blinkPayPaymentLimitMessage(blinkPayMaximumPaymentMinor)}</p><button type="button" onClick={() => choosePaymentMethod('bank-transfer')} className="mt-4 min-h-11 font-semibold text-rich-red">Try manual bank transfer</button></>
      } else if (paymentMode === 'blinkpay') {
        content = <><div className="rounded-[2rem] bg-white p-6 shadow-sm ring-1 ring-warm-grey/60"><p className="text-lg leading-relaxed text-dark-grey">You’ll now be taken to BlinkPay to complete your payment setup with your bank. BlinkPay is a trusted third party that uses open banking technology.</p><div className="mt-6"><TurnstileWidget siteKey={turnstileSiteKey} action="giving-checkout" resetKey={turnstileReset} onToken={handleTurnstileToken} onError={setError} /><p className="mt-4 rounded-2xl bg-warm-grey/35 px-5 py-4 font-semibold text-brand-black">{givingHandoffSummary(state.answers, applicableTransactionFeeMinor)}</p><button type="button" disabled={!turnstileToken || !submissionVersion || submissionExpired || blinkPayAmountExceeded} onClick={() => void submit()} className="mt-4 min-h-14 w-full rounded-full bg-rich-red px-5 font-semibold text-white transition hover:bg-deep-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rich-red focus-visible:ring-offset-2 disabled:opacity-50">Continue to BlinkPay</button><p className="mt-3 text-center text-sm leading-relaxed text-dark-grey">No credit or debit card needed. BlinkPay works with accounts from five major NZ banks: ANZ, ASB, BNZ, Kiwibank and Westpac.</p></div></div></>
      } else if (paymentMode === 'stripe') {
        content = <div className="rounded-[2rem] bg-white p-6 shadow-sm"><p className="mb-5 font-semibold">{givingHandoffSummary(state.answers, applicableTransactionFeeMinor).replaceAll('BlinkPay', 'Stripe')}</p>{state.answers.frequency!=='one-off' && state.answers.startDate===nzGivingDate() && <p className="mb-5 text-sm text-dark-grey">Your first gift will be paid now. Future gifts follow your chosen schedule.</p>}<TurnstileWidget siteKey={turnstileSiteKey} action="giving-checkout" resetKey={turnstileReset} onToken={handleTurnstileToken} onError={setError} /><button type="button" disabled={!turnstileToken || !submissionVersion || submissionExpired || cardFee===null} onClick={() => void submit()} className="mt-4 min-h-14 w-full rounded-full bg-rich-red px-5 font-semibold text-white disabled:opacity-50">Continue to secure card details</button><p className="mt-3 text-sm text-dark-grey">Card details are securely handled by Stripe.</p></div>
      } else {
        content = bankTransfer
          ? bankAcknowledged
            ? <GivingCompletion firstName={state.answers.firstName} kind="bank-transfer" onDone={() => giving.dismissGiving()} />
            : <BankTransferHandoff details={bankTransfer} summary={givingHandoffSummary(state.answers, 0)} acknowledged={false} acknowledging={bankAcknowledging} onAcknowledge={() => void acknowledgeBankSetup()} />
          : <div className="py-3"><TurnstileWidget siteKey={turnstileSiteKey} action="giving-checkout" resetKey={turnstileReset} onToken={handleTurnstileToken} onError={setError} />{bankPreparationRetryRequired ? <button type="button" className="mt-4 min-h-12 w-full rounded-full bg-rich-red px-5 font-semibold text-white transition hover:bg-deep-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rich-red focus-visible:ring-offset-2" onClick={retryBankTransferPreparation}>Try again</button> : <p role="status" className="text-sm text-dark-grey">Preparing your bank details…</p>}</div>
      }

      break
    }
  }
  const heading = checkout.type === 'configuring' && state.step.startsWith('identity-') && identity.signedIn && !identityReady ? 'Loading your saved details…' : checkout.type === 'card' ? 'Secure card details' : checkout.type === 'status' ? (checkout.status.state === 'verified' ? 'Giving complete' : definitiveFailedGivingStates.includes(checkout.status.state) ? 'Gift not completed' : 'Your giving result') : checkout.type === 'submitting' ? (paymentMode === 'stripe' ? 'Preparing secure card details' : paymentMode === 'blinkpay' ? 'Opening BlinkPay' : 'Preparing your bank details') : customDateOpen && state.step === 'starting-date' ? 'OK, choose a start date' : state.step === 'review' ? (paymentMode === 'blinkpay' ? 'Continue with BlinkPay' : paymentMode === 'bank-transfer' ? (bankAcknowledged ? 'Giving complete' : 'Bank transfer details') : 'Payment details') : titles[state.step]
  const progress = checkout.type === 'configuring' ? givingProgress(state.step, state.answers.frequency, directedFundId) : 100
  const transitionKey = checkout.type === 'configuring' ? state.step : checkout.type
  const highlightedQuestion = checkout.type === 'configuring' && state.step !== 'amount' && state.step !== 'review'
  const previewStep = checkout.type === 'configuring'
    ? state.step === 'amount' ? 'frequency' : state.step === 'frequency' ? (directedFundId === null ? 'fund' : state.answers.frequency !== 'one-off' ? 'starting-date' : null) : state.step === 'fund' && state.answers.frequency !== 'one-off' ? 'starting-date' : null
    : null
  const previewHasEditableAnswer = previewStep !== null && state.history.includes(previewStep) && (
    (previewStep === 'frequency' && state.answers.frequency !== null)
    || (previewStep === 'fund' && state.answers.fund !== null)
    || (previewStep === 'starting-date' && state.answers.startDate !== null)
  )
  const showProgress = heading !== 'Giving complete'
  const hideHeading = heading === 'Giving complete'
  return <section aria-labelledby="giving-step-heading" aria-busy={savingProgress} inert={savingProgress} className="relative mx-auto flex h-full min-h-0 w-full flex-col py-2 [overflow-anchor:none]" data-giving-private ref={flowRef}><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-giving-scroll><div className={`mx-auto flex w-full max-w-lg flex-col px-4 sm:px-6 ${showProgress ? 'pb-24' : 'pb-4'}`}>{checkout.type === 'configuring' && directedFundId !== null && state.answers.fund && <GivingFundBubble name={state.answers.fund.name} />}{checkout.type === 'configuring' && <GivingAnswerTrail answers={state.answers} transactionFeeMinor={state.step==='review'?applicableTransactionFeeMinor:0} currentStep={state.step} visitedSteps={answerTrailSteps} campaign={campaignActive} placement="before" directedFundId={directedFundId} onEdit={editAnswer} />}<div key={transitionKey} data-giving-step data-question-panel={highlightedQuestion ? 'highlighted' : undefined} className={`animate-fade-in-up motion-reduce:animate-none ${highlightedQuestion ? 'rounded-[2rem] bg-warm-grey/35 p-5 shadow-sm ring-1 ring-warm-grey/50' : ''}`}><h3 ref={headingRef} tabIndex={-1} id="giving-step-heading" className={hideHeading ? 'sr-only outline-none' : 'mb-6 text-2xl font-semibold text-brand-black outline-none'}>{heading}</h3><div>{content}{error && (checkout.type !== 'configuring' || state.step !== 'amount') && <p role="alert" className="mt-4 text-sm text-rich-red">{error}</p>}{submissionExpired && <button type="button" onClick={() => window.location.reload()} className="mt-4 min-h-11 rounded-full bg-rich-red px-5 font-semibold text-white">Reload giving form</button>}</div></div>{!blinkPayAmountExceeded && checkout.type === 'configuring' && state.step === 'payment-method' && <p className="mt-3 text-center text-sm text-mid-grey">Other methods not working? <button type="button" onClick={() => choosePaymentMethod('bank-transfer')} className="min-h-11 underline underline-offset-4">Try manual bank transfer</button></p>}{previewStep && !previewHasEditableAnswer && <GivingStepPreview step={previewStep} label={titles[previewStep]} />}{checkout.type === 'configuring' && <GivingAnswerTrail answers={state.answers} transactionFeeMinor={state.step==='review'?applicableTransactionFeeMinor:0} currentStep={state.step} visitedSteps={answerTrailSteps} campaign={campaignActive} placement="after" directedFundId={directedFundId} onEdit={editAnswer} />}</div></div>{showProgress && <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 w-full bg-gradient-to-b from-warm-white/0 from-0% via-warm-white via-30% to-warm-white to-100% px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-12 sm:px-6 sm:pb-4" data-giving-progress><div className="mx-auto max-w-lg"><div role="progressbar" aria-label="Giving progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-5 overflow-hidden rounded-full bg-warm-grey/55"><div className="h-full rounded-full bg-rich-red transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${progress}%` }} /></div></div></div>}</section>
}
