import { NextResponse } from 'next/server'
import { approvedApprenticeshipSupport } from '@/lib/giving/apprenticeship-support'
import { GIVING_PRIVATE_HEADERS } from '@/lib/giving/request-boundary'
import { getPayloadClient } from '@/lib/payload'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, context: { params: Promise<{ fundId: string }> }) {
  const { fundId } = await context.params
  const id = /^\d+$/u.test(fundId) ? Number(fundId) : 0
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Support unavailable' }, { status: 404, headers: GIVING_PRIVATE_HEADERS })
  try {
    const payload = await getPayloadClient()
    const fund = await payload.findByID({ collection: 'giving-funds', id, depth: 0, overrideAccess: true, select: { postApprenticeRelated: true, bankAccountName: true, bankAccountNumber: true, bankDetailsApproved: true } })
    if (!fund.postApprenticeRelated) return NextResponse.json({ error: 'Support unavailable' }, { status: 404, headers: GIVING_PRIVATE_HEADERS })
    return NextResponse.json({ instructions: approvedApprenticeshipSupport(fund) }, { headers: GIVING_PRIVATE_HEADERS })
  } catch {
    return NextResponse.json({ instructions: null }, { headers: GIVING_PRIVATE_HEADERS })
  }
}
