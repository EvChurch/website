import { CompletedApprenticeshipError } from '@/lib/giving/completed-apprenticeships'
const campaignAccess = vi.hoisted(() => vi.fn(async () => ({allowed:false})))
vi.mock('@/lib/giving/campaign-access-server', () => ({getCampaignGivingAccess:campaignAccess}))
import { givingSubmissionVersion } from '@/lib/giving/submission-version'
import { NextRequest } from 'next/server'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { configuredGivingCheckoutAuthority,handleGivingCheckoutPost,resolveGivingCheckoutAuthority,type GivingCheckoutRouteDependencies } from './route'
import type { BlinkPayConfig } from '@/lib/giving/blinkpay/types'

vi.mock('@/lib/payload', () => ({ getPayloadClient: vi.fn() }))

const body={submissionKey:'A'.repeat(43),amountMinor:2500,transactionFeeMinor:50,fundId:1,frequency:'one-off',firstPaymentDate:null,firstName:'Ada',lastName:'Lovelace',email:'ada@example.com',turnstileToken:'token'}
function request(value:unknown=body,headers:Record<string,string>={}){return new NextRequest('https://www.ev.church/api/giving/checkouts',{method:'POST',headers:{origin:'https://www.ev.church','sec-fetch-site':'same-origin','x-ev-giving-request':'checkout-v1','content-type':'application/json','x-ev-giving-version':givingSubmissionVersion('s'.repeat(32))!,...headers},body:JSON.stringify(value)})}
function dependencies():GivingCheckoutRouteDependencies{ return {authority:vi.fn(async()=>({contextKey:'production',environment:'production' as const,synthetic:false})),transactionFeeMinor:vi.fn(async()=>50),rateLimitStore:{increment:vi.fn(async()=>1)},verifyTurnstile:vi.fn(async()=>undefined),startCheckout:vi.fn(async()=>({outcome:'redirect' as const,gatewayRedirectUri:'https://secure.blinkpay.co.nz/gateway',statusToken:'S'.repeat(43),returnToken:'R'.repeat(43),correlationKey:'correlation',reused:false}))} }

describe('POST giving checkout',()=>{
  it.each([999950, 999951, 1000000])('checks BlinkPay total including the fee at gift amount %i', async (amountMinor) => {
    const deps = dependencies()
    const result = await handleGivingCheckoutPost(request({...body, amountMinor}), deps)
    expect(result.status).toBe(amountMinor === 999950 ? 201 : 422)
    if (amountMinor > 999950) {
      expect(await result.json()).toMatchObject({code:'blinkpay-amount-limit'})
      expect(deps.verifyTurnstile).not.toHaveBeenCalled()
      expect(deps.rateLimitStore.increment).not.toHaveBeenCalled()
      expect(deps.startCheckout).not.toHaveBeenCalled()
    }
  })

  it('directs a retired-fund submission to instructions before identity or payment work', async () => {
    const deps = { ...dependencies(), requireFundOpen: vi.fn(async () => { throw new CompletedApprenticeshipError({ id: 5, name: 'Fictional former apprentice' }) }) }
    const result = await handleGivingCheckoutPost(request({ ...body, fundId: 5 }), deps)
    expect(result.status).toBe(409)
    expect(await result.json()).toMatchObject({ supportFund: { id: 5, name: 'Fictional former apprentice' }, supportUrl: '/about?launcher=give&fundId=5' })
    expect(deps.verifyTurnstile).not.toHaveBeenCalled()
    expect(deps.rateLimitStore.increment).not.toHaveBeenCalled()
    expect(deps.startCheckout).not.toHaveBeenCalled()
  })

  it('uses the current configured cap rather than a client value or the default', async () => {
    const deps = {...dependencies(), maximumPaymentMinor:async()=>2000000}
    expect((await handleGivingCheckoutPost(request({...body,amountMinor:1000000}),deps)).status).toBe(201)
    deps.maximumPaymentMinor=async()=>100000
    expect((await handleGivingCheckoutPost(request({...body,amountMinor:100000}),deps)).status).toBe(422)
  })
  it('does not apply the BlinkPay limit to card checkout', async () => {
    const deps = {...dependencies(), paymentProvider:'stripe' as const}
    const result = await handleGivingCheckoutPost(request({...body, amountMinor:1000000}), deps)
    expect(result.status).toBe(201)
    expect(deps.startCheckout).toHaveBeenCalled()
  })

  it.each(['sandbox', 'production'] as const)('uses normal %s checkout checks without consulting the button access gate', async environment => {
    const value={...body,amountMinor:58000,campaignGifts:[{opportunityId:'plant',amountMinor:8000},{opportunityId:'build',amountMinor:50000}]}
    const deps=dependencies()
    vi.mocked(deps.authority).mockResolvedValue({contextKey:environment,environment,synthetic:environment==='sandbox'})
    campaignAccess.mockRejectedValue(new Error('Button membership lookup unavailable'))
    vi.stubEnv('GIVING_CAMPAIGN_ENABLED','false')
    expect((await handleGivingCheckoutPost(request(value),deps)).status).toBe(403)
    expect(deps.startCheckout).not.toHaveBeenCalled()
    vi.stubEnv('GIVING_CAMPAIGN_ENABLED','true')
    expect((await handleGivingCheckoutPost(request(value),deps)).status).toBe(201)
    expect(campaignAccess).not.toHaveBeenCalled()
    expect(deps.verifyTurnstile).toHaveBeenCalledOnce()
    expect(deps.startCheckout).toHaveBeenCalledWith(expect.objectContaining({environment}),expect.objectContaining({campaignGifts:value.campaignGifts}),expect.anything())
  })
  it.each([
    [{opportunityId:'plant',amountMinor:2499}],
    [{opportunityId:'plant',amountMinor:2500},{opportunityId:'plant',amountMinor:2500}],
    [{opportunityId:'greatest-need',amountMinor:2500},{opportunityId:'plant',amountMinor:2500}],
    [{opportunityId:'cambodia',amountMinor:2500}],
    [{opportunityId:'plant',amountMinor:2500,glCode:'fake'}],
    [{opportunityId:'plant',amountMinor:2400}],
  ].map(campaignGifts => ({campaignGifts})))('rejects tampered allocations before payment: %j', async ({campaignGifts}) => {
    const deps=dependencies()
    expect((await handleGivingCheckoutPost(request({...body,campaignGifts}),deps)).status).toBe(400)
    expect(deps.startCheckout).not.toHaveBeenCalled()
  })
  it.each(['', givingSubmissionVersion('o'.repeat(32))!])('rejects missing or retired form versions before any side effects', async (version) => {
    const deps=dependencies()
    const result=await handleGivingCheckoutPost(request(body,{'x-ev-giving-version':version}),deps)
    expect(result.status).toBe(409)
    expect(await result.json()).toMatchObject({restartRequired:true})
    expect(deps.verifyTurnstile).not.toHaveBeenCalled()
    expect(deps.rateLimitStore.increment).not.toHaveBeenCalled()
    expect(deps.startCheckout).not.toHaveBeenCalled()
  })
  it('pauses new acquisition before any identity or provider work', async () => {
    vi.stubEnv('GIVING_ACQUISITION_PAUSED','true')
    const deps=dependencies()
    const result=await handleGivingCheckoutPost(request(),deps)
    expect(result.status).toBe(503)
    expect(deps.verifyTurnstile).not.toHaveBeenCalled()
    expect(deps.startCheckout).not.toHaveBeenCalled()
  })
  beforeEach(()=>{vi.stubEnv('GIVING_RATE_LIMIT_SECRET','r'.repeat(32));vi.stubEnv('GIVING_CHECKOUT_DIGEST_SECRET','s'.repeat(32));vi.stubEnv('GIVING_ACQUISITION_PAUSED','false')})
  afterEach(()=>vi.unstubAllEnvs())
  it('checks server authority and Turnstile before rate limiting or provider side effects',async()=>{const deps=dependencies();const response=await handleGivingCheckoutPost(request(),deps);expect(response.status).toBe(201);expect(deps.authority).toHaveBeenCalled();expect(vi.mocked(deps.verifyTurnstile).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.rateLimitStore.increment).mock.invocationCallOrder[0]);expect(deps.startCheckout).toHaveBeenCalled();const cookies=response.headers.get('set-cookie')??'';expect(cookies).toContain('__Host-ev_giving_checkout=');expect(cookies).toContain('__Host-ev_giving_return=');expect(cookies.toLowerCase()).toContain('samesite=lax')})
  it('stores the safe current page for the hosted BlinkPay return', async () => {
    const deps = dependencies()
    const response = await handleGivingCheckoutPost(request(body, {
      referer: 'https://www.ev.church/about?launcher=give',
    }), deps)

    expect(response.status).toBe(201)
    const cookies = response.headers.get('set-cookie') ?? ''
    expect(cookies).toContain('__Host-ev_giving_return_to=%2Fabout%3Fgiving%3Dreturn')
  })
  it('accepts configured tunnel origins in development',async()=>{vi.stubEnv('NODE_ENV','development');vi.stubEnv('APP_BASE_URL','https://cons-catch-carlos-cape.trycloudflare.com');const deps=dependencies();const response=await handleGivingCheckoutPost(new NextRequest('http://0.0.0.0:3001/api/giving/checkouts',{method:'POST',headers:{origin:'https://cons-catch-carlos-cape.trycloudflare.com','sec-fetch-site':'same-origin','x-ev-giving-request':'checkout-v1','content-type':'application/json','x-ev-giving-version':givingSubmissionVersion('s'.repeat(32))!},body:JSON.stringify(body)}),deps);expect(response.status).toBe(201);expect(deps.startCheckout).toHaveBeenCalledOnce()})
  it('verifies Turnstile against the configured app hostname in production previews',async()=>{vi.stubEnv('NODE_ENV','production');vi.stubEnv('APP_BASE_URL','https://cons-catch-carlos-cape.trycloudflare.com');vi.stubEnv('GIVING_TRUST_CF_CONNECTING_IP','true');const deps=dependencies();const response=await handleGivingCheckoutPost(new NextRequest('http://0.0.0.0:3001/api/giving/checkouts',{method:'POST',headers:{origin:'https://cons-catch-carlos-cape.trycloudflare.com','sec-fetch-site':'same-origin','x-ev-giving-request':'checkout-v1','content-type':'application/json','x-ev-giving-version':givingSubmissionVersion('s'.repeat(32))!,'cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(body)}),deps);expect(response.status).toBe(201);expect(deps.verifyTurnstile).toHaveBeenCalledWith(expect.objectContaining({expectedHostname:'cons-catch-carlos-cape.trycloudflare.com'}))})
  it('returns typed no-retry 202 and sets only the status cookie for an ambiguous provider start',async()=>{const deps=dependencies();vi.mocked(deps.startCheckout).mockResolvedValue({outcome:'unknown',retryAllowed:false,statusToken:'U'.repeat(43),correlationKey:'correlation',reused:false});const response=await handleGivingCheckoutPost(request(),deps);expect(response.status).toBe(202);expect(await response.json()).toEqual({outcome:'unknown',retryAllowed:false,correlationKey:'correlation',reused:false});const cookies=response.headers.get('set-cookie')??'';expect(cookies).toContain('U'.repeat(43));expect(cookies).not.toContain('__Host-ev_giving_return=')})
  it('does not spend a rate-limit attempt when Turnstile rejects the request',async()=>{const deps=dependencies();vi.mocked(deps.verifyTurnstile).mockRejectedValue(new Error('turnstile unavailable'));const response=await handleGivingCheckoutPost(request(),deps);expect(response.status).toBe(503);expect(deps.rateLimitStore.increment).not.toHaveBeenCalled();expect(deps.startCheckout).not.toHaveBeenCalled()})
  it('rejects a client-supplied fee that does not match the current global setting',async()=>{const deps=dependencies();const response=await handleGivingCheckoutPost(request({...body,transactionFeeMinor:0}),deps);expect(response.status).toBe(400);expect(deps.verifyTurnstile).not.toHaveBeenCalled();expect(deps.startCheckout).not.toHaveBeenCalled()})
  it('marks only a definitive provider rejection as safe for a fresh submission key',async()=>{const deps=dependencies();vi.mocked(deps.startCheckout).mockRejectedValue(new (await import('@/lib/giving/service')).GivingCheckoutError('unavailable'));const response=await handleGivingCheckoutPost(request(),deps);expect(response.status).toBe(503);expect(await response.json()).toEqual({error:'Giving unavailable',retryAllowed:true})})
  it('fails closed when the configured environment is unavailable',async()=>{const loadConfig=vi.fn(()=>{throw new Error('missing')});await expect(resolveGivingCheckoutAuthority({loadConfig})).resolves.toBeNull();expect(loadConfig).toHaveBeenCalledWith('sandbox')})
  it('rejects release-gated production and malformed authority before all downstream work',async()=>{const deps=dependencies();vi.mocked(deps.authority).mockResolvedValue(null);const response=await handleGivingCheckoutPost(request(),deps);expect(response.status).toBe(404);expect(deps.rateLimitStore.increment).not.toHaveBeenCalled();expect(deps.verifyTurnstile).not.toHaveBeenCalled();expect(deps.startCheckout).not.toHaveBeenCalled()})
  it.each([
    ['sandbox', true],
    ['production', false],
  ] as const)('derives immutable %s provenance from the server config', (environment, synthetic)=>{const config:BlinkPayConfig={environment,oauthTokenUrl:'https://identity.test/token',apiBaseUrl:'https://api.test',gatewayOrigins:['https://gateway.test'],callbackOrigin:'https://www.ev.church',clientId:'client',clientSecret:'secret',webhookSecrets:['secret']};expect(configuredGivingCheckoutAuthority(config)).toEqual({contextKey:environment,environment,synthetic})})
  it.each([{header:{origin:'https://evil.test'} as Record<string,string>},{header:{'sec-fetch-site':'cross-site'} as Record<string,string>},{header:{'x-ev-giving-request':'copied'} as Record<string,string>}])('fails canonical origin, fetch metadata and CSRF before parsing',async({header})=>{const deps=dependencies();const response=await handleGivingCheckoutPost(request(body,header),deps);expect(response.status).toBe(403);expect(deps.rateLimitStore.increment).not.toHaveBeenCalled();expect(deps.startCheckout).not.toHaveBeenCalled()})
  it('rejects mass assignment and oversized JSON without provider work',async()=>{const deps=dependencies();const altered=await handleGivingCheckoutPost(request({...body,environment:'sandbox'}),deps);expect(altered.status).toBe(400);expect(deps.startCheckout).not.toHaveBeenCalled();const large=await handleGivingCheckoutPost(request(body,{'content-length':'9000'}),deps);expect(large.status).toBe(400)})
})
