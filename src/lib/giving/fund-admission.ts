import { requireOpenGivingFund } from './completed-apprenticeships'
import { getPayloadClient } from '@/lib/payload'

export async function requireGivingFundOpen(fundId: number) {
  const payload = await getPayloadClient()
  const fund = await payload.findByID({ collection: 'giving-funds', id: fundId, depth: 0, select: { name: true, postApprenticeRelated: true, gender: true } })
  requireOpenGivingFund(fund)
}
