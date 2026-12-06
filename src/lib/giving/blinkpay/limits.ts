// Merchant payment limit includes the transaction fee.
export const BLINKPAY_MAX_PAYMENT_MINOR = 1_000_000

export function exceedsBlinkPayPaymentLimit(amountMinor: number, transactionFeeMinor: number, maximumPaymentMinor = BLINKPAY_MAX_PAYMENT_MINOR): boolean {
  return amountMinor + transactionFeeMinor > maximumPaymentMinor
}

export function blinkPayPaymentLimitMessage(maximumPaymentMinor: number): string {
  const maximum = new Intl.NumberFormat('en-NZ', {style:'currency',currency:'NZD',maximumFractionDigits:2}).format(maximumPaymentMinor / 100)
  return `BlinkPay supports a maximum total of ${maximum} including the payment fee. Use manual bank transfer for a larger gift.`
}
