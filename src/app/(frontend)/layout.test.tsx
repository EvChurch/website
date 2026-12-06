import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadLauncherData: vi.fn().mockResolvedValue({ available: false, campuses: [], items: [] }),
  loadSiteFeedbackSettings: vi.fn().mockResolvedValue(null),
  getCachedActiveGivingFunds: vi.fn().mockResolvedValue([
    { id: 1, name: 'General', code: 'GENERAL', sortOrder: 0, isDefault: true, apprenticeRelated: false },
  ]),
  getCachedPublicSupportProfiles: vi.fn().mockResolvedValue([]),
  getCachedGivingTransactionFeeMinor: vi.fn().mockResolvedValue(50),
  getCachedGivingCardFees: vi.fn().mockResolvedValue({fixedMinor:30,percentageBasisPoints:250}),
  resolveGivingPaymentRuntimeConfiguration: vi.fn().mockReturnValue(null),
  publicChrome: vi.fn(({ children }: {
    children: React.ReactNode
    givingFunds: unknown[]
    givingRuntime: unknown
  }) => children),
}))

vi.mock('next/font/google', () => ({
  Albert_Sans: () => ({ variable: 'font-albert-sans' }),
  Source_Serif_4: () => ({ variable: 'font-source-serif' }),
}))
vi.mock('@/lib/launcher/service-guide', () => ({ loadLauncherData: mocks.loadLauncherData }))
vi.mock('@/lib/site-feedback/settings', () => ({ loadSiteFeedbackSettings: mocks.loadSiteFeedbackSettings }))
vi.mock('@/lib/giving/funds', () => ({ getCachedActiveGivingFunds: mocks.getCachedActiveGivingFunds }))
vi.mock('@/lib/giving/support-profiles', () => ({ getCachedPublicSupportProfiles: mocks.getCachedPublicSupportProfiles }))
vi.mock('@/lib/giving/settings', () => ({ getCachedGivingTransactionFeeMinor: mocks.getCachedGivingTransactionFeeMinor, getCachedGivingCardFees: mocks.getCachedGivingCardFees }))
vi.mock('@/lib/giving/availability', () => ({ resolveGivingPaymentRuntimeConfiguration: mocks.resolveGivingPaymentRuntimeConfiguration }))
vi.mock('@/components/layout/PublicChrome', () => ({ PublicChrome: mocks.publicChrome }))
vi.mock('@/components/layout/AnnouncementBanner', () => ({ AnnouncementBanner: () => null }))
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }))
vi.mock('@/components/seo/OrganizationJsonLd', () => ({ OrganizationJsonLd: () => null }))

import FrontendLayout from './layout'

describe('FrontendLayout public rendering boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('GIVING_CAMPAIGN_ENABLED','false')
    vi.stubEnv('GIVING_BLINKPAY_MAX_PAYMENT_MINOR','1000000')
    mocks.loadSiteFeedbackSettings.mockResolvedValue(null)
    mocks.getCachedActiveGivingFunds.mockResolvedValue([
      { id: 1, name: 'General', code: 'GENERAL', sortOrder: 0, isDefault: true, apprenticeRelated: false },
    ])
    mocks.resolveGivingPaymentRuntimeConfiguration.mockReturnValue(null)
    mocks.getCachedGivingTransactionFeeMinor.mockResolvedValue(50)
  })

  it('does not import request headers, session readers, or admin authentication', () => {
    const source = readFileSync(new URL('./layout.tsx', import.meta.url), 'utf8')

    expect(source).not.toContain("from 'next/headers'")
    expect(source).not.toContain('@/auth/member-session')
    expect(source).not.toContain('@/auth/member-impersonation')
    expect(source).not.toContain('@/auth/payload-admin-session')
    expect(source).not.toContain("export const dynamic = 'force-dynamic'")
  })

  it('passes public giving configuration through the client chrome', async () => {
    const launcher = { available: true, campuses: [{ slug: 'north', name: 'North' }], items: [] }
    const feedback = {
      modalTitle: 'Share your feedback',
      modalIntro: 'Tell us what is working well or what we could improve.',
      turnstileSiteKey: 'site-key',
    }
    const givingRuntime = {
      eligibility: 'production' as const,
      gatewayOrigins: ['https://secure.blinkpay.co.nz'],
      bankAvailable: true,
      card: {publishableKey:'pk_live_example',fees:{fixedMinor:30,percentageBasisPoints:250}},
    }
    mocks.loadLauncherData.mockResolvedValue(launcher)
    mocks.loadSiteFeedbackSettings.mockResolvedValue(feedback)
    mocks.resolveGivingPaymentRuntimeConfiguration.mockReturnValue(givingRuntime)
    mocks.getCachedGivingTransactionFeeMinor.mockResolvedValue(75)
    vi.stubEnv('GIVING_BLINKPAY_MAX_PAYMENT_MINOR','2000000')

    const markup = renderToStaticMarkup(await FrontendLayout({ children: <section>Public page</section> }))

    expect(markup).toContain('Public page')
    expect(mocks.resolveGivingPaymentRuntimeConfiguration).toHaveBeenCalledWith({fixedMinor:30,percentageBasisPoints:250})
    expect(mocks.publicChrome).toHaveBeenCalledWith({
      announcement: expect.anything(),
      children: expect.anything(),
      feedback,
      footer: expect.anything(),
      launcher,
      givingFunds: [{ id: 1, name: 'General', code: 'GENERAL', sortOrder: 0, isDefault: true, apprenticeRelated: false }],
      givingTransactionFeeMinor: 75,
      givingBlinkPayMaximumPaymentMinor: 2000000,
      givingRuntime,
      campaignGivingEnabled: false,
      supportProfiles: [],
    }, undefined)
    expect(JSON.stringify(mocks.publicChrome.mock.calls)).not.toContain('memberProfile')
    expect(JSON.stringify(mocks.publicChrome.mock.calls)).not.toContain('impersonation')
  })

  it('keeps public pages available when loading giving funds fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.getCachedActiveGivingFunds.mockRejectedValueOnce(new Error('database unavailable'))

    renderToStaticMarkup(await FrontendLayout({ children: <main>Page</main> }))

    expect(mocks.publicChrome.mock.calls.at(-1)?.[0]?.givingFunds).toEqual([])
    expect(error).toHaveBeenCalledWith('Giving funds are unavailable.')
    error.mockRestore()
  })
})
