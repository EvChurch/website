import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGivingBlinkPayMaximumPaymentMinor } from './payment-limit-config'

afterEach(() => vi.unstubAllEnvs())

describe('BlinkPay payment limit environment configuration', () => {
  it.each([undefined, '', ' '])('defaults an unset or blank cap to $10,000 (%s)', async value => {
    vi.stubEnv('GIVING_BLINKPAY_MAX_PAYMENT_MINOR', value)
    await expect(getGivingBlinkPayMaximumPaymentMinor()).resolves.toBe(1_000_000)
  })

  it.each(['2000000', '500000', ' 3000000 '])('reads a configured cap of %s cents', async value => {
    vi.stubEnv('GIVING_BLINKPAY_MAX_PAYMENT_MINOR', value)
    await expect(getGivingBlinkPayMaximumPaymentMinor()).resolves.toBe(Number(value))
  })

  it.each(['0', '-1', '10000.50', '1e6', 'NaN', 'Infinity', '9007199254740992', 'ten thousand'])('rejects an invalid cap (%s)', async value => {
    vi.stubEnv('GIVING_BLINKPAY_MAX_PAYMENT_MINOR', value)
    await expect(getGivingBlinkPayMaximumPaymentMinor()).rejects.toThrow('GIVING_BLINKPAY_MAX_PAYMENT_MINOR')
  })
})
