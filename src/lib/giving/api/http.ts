import { NextResponse, type NextRequest } from 'next/server'
import { apiPool } from '@/lib/api/database'
import { ApiError, authenticate, audit, requireScope, type Principal } from '@/lib/api/keys'
import { isFinance } from '@/lib/reimbursements/store'
import { API_HEADERS, apiFailure } from '@/lib/reimbursements/api/http'
import { givingPayments, givingSummary } from './reports'

export async function handleGivingApiRequest(request: NextRequest, path: string[]) {
  let principal: Principal | undefined
  let pool: Awaited<ReturnType<typeof apiPool>> | undefined
  const action = path.length === 1 && ['payments', 'summary'].includes(path[0]) ? `giving.${path[0]}.read` : 'giving.request.unknown'
  try {
    pool = await apiPool()
    principal = await authenticate(pool, request.headers.get('authorization'))
    requireScope(principal.key, 'reimbursements:reports:read')
    if (!await isFinance(pool, principal.actor.personId)) throw new ApiError('forbidden', 'Current finance membership is required.', 403)
    if (request.method !== 'GET' || path.length !== 1 || !['payments', 'summary'].includes(path[0])) throw new ApiError('not_found', 'Endpoint not found.', 404)
    const report = await givingPayments(pool, request.nextUrl.searchParams)
    const data = path[0] === 'summary' ? givingSummary(report) : report
    await audit(pool, principal.key.id, action, 200, { month: report.month, fundCode: report.fundCode })
    return NextResponse.json(data, { headers: API_HEADERS })
  } catch (error) {
    const response = apiFailure(error)
    if (pool) {
      try { await audit(pool, principal?.key.id ?? (error instanceof ApiError ? error.keyId : null) ?? null, action, response.status) }
      catch { /* Do not expose credentials, financial records or infrastructure errors. */ }
    }
    return response
  }
}
