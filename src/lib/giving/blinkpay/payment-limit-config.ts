import { BLINKPAY_MAX_PAYMENT_MINOR } from './limits'

/** Server configuration shared by the displayed options and checkout admission. */
export async function getGivingBlinkPayMaximumPaymentMinor(): Promise<number> {
  const configured = process.env.GIVING_BLINKPAY_MAX_PAYMENT_MINOR?.trim()
  if (!configured) return BLINKPAY_MAX_PAYMENT_MINOR
  const value = Number(configured)
  if (!/^\d+$/.test(configured) || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error('GIVING_BLINKPAY_MAX_PAYMENT_MINOR must be a positive whole number of NZD cents')
  }
  return value
}
