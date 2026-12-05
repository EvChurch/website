import { getPayloadClient } from '@/lib/payload'
import { requireGivingPostgresPool } from '@/lib/giving/postgres'
import { readCampusReceipts } from '@/lib/giving/campus-receipts'
import { LIVE_CAMPUSES, type LiveCampus } from '@/lib/giving/live-progress'
import { parseCampaignReceipts } from '@/lib/giving/campaign-progress'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
async function read(campus: LiveCampus) {
  return readCampusReceipts(requireGivingPostgresPool(await getPayloadClient()), campus)
}
export async function handleLiveProgress(request: Request, load = read) {
  const campus = new URL(request.url).searchParams.get('campus') ?? 'all'
  const choice = LIVE_CAMPUSES.find(item => item.key === campus)
  if (!choice) return Response.json({ error: 'Invalid campus' }, { status: 400, headers })
  try {
    const receipts = parseCampaignReceipts(await load(choice.key))
    return Response.json({ campus: choice.key, receipts, updatedAt: new Date().toISOString() }, { headers })
  } catch {
    return Response.json({ error: 'Campaign totals unavailable' }, { status: 503, headers })
  }
}
export async function GET(request: Request) { return handleLiveProgress(request) }
