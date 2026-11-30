import type { NextRequest } from 'next/server'
import { handleGivingApiRequest } from '@/lib/giving/api/http'
export const dynamic = 'force-dynamic'
async function handle(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return handleGivingApiRequest(request, (await context.params).path)
}
export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as HEAD }
