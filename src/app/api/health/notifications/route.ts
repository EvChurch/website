import { NextResponse } from 'next/server'
import type { Pool } from 'pg'
import { getPayloadClient } from '@/lib/payload'
import { reimbursementEmailHealth } from '@/lib/reimbursements/health'

export const dynamic = 'force-dynamic'

export async function GET() {
  let healthy = false
  try {
    const payload = await getPayloadClient()
    const pool = (payload.db as unknown as { pool: Pool }).pool
    healthy = await reimbursementEmailHealth(pool)
  } catch {
    // Public monitoring must not expose claim details or database errors.
  }
  return NextResponse.json(
    { status: healthy ? 'ok' : 'error' },
    { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  )
}
