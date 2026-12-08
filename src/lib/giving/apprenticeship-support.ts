import { z } from 'zod'

const text = z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f\u007f]+$/u)
const instructions = z.object({
  accountName: text,
  accountNumber: z.string().trim().regex(/^\d{2}-\d{4}-\d{7}-\d{2,3}$/u),
})

export type ApprenticeshipSupportInstructions = z.infer<typeof instructions>

// Values are read only from the giving-funds record. Never log validation errors.
export function approvedApprenticeshipSupport(fund: {
  postApprenticeRelated?: boolean | null
  bankDetailsApproved?: boolean | null
  bankAccountName?: string | null
  bankAccountNumber?: string | null
}): ApprenticeshipSupportInstructions | null {
  if (!fund.postApprenticeRelated || !fund.bankDetailsApproved) return null
  const parsed = instructions.safeParse({ accountName: fund.bankAccountName, accountNumber: fund.bankAccountNumber })
  return parsed.success ? parsed.data : null
}
