import { getPayloadClient } from '@/lib/payload'
import { requireGivingPostgresPool } from '@/lib/giving/postgres'
import { readCampusProgress } from '@/lib/giving/campus-receipts'
import { LIVE_CAMPUSES, type LiveCampus } from '@/lib/giving/live-progress'
import { parseLiveProgress } from '@/lib/giving/live-progress'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
async function read(campus: LiveCampus) {
  return readCampusProgress(requireGivingPostgresPool(await getPayloadClient()), campus)
}
export async function handleLiveProgress(request: Request, load = read) {
  const campus = new URL(request.url).searchParams.get('campus') ?? 'all'
  const choice = LIVE_CAMPUSES.find(item => item.key === campus)
  if (!choice) return Response.json({ error: 'Invalid campus' }, { status: 400, headers })
  try {
    const progress = parseLiveProgress({ ...await load(choice.key), campus: choice.key, updatedAt: new Date().toISOString() }, choice.key)
    return Response.json(progress, { headers })
  } catch {
    return Response.json({ error: 'Campaign totals unavailable' }, { status: 503, headers })
  }
}
export async function GET(request: Request) { return handleLiveProgress(request) }
