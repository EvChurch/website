import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ client: vi.fn(), health: vi.fn() }))
vi.mock('@/lib/payload', () => ({ getPayloadClient: mocks.client }))
vi.mock('./health', () => ({ reimbursementEmailHealth: mocks.health }))
import { GET } from '@/app/api/health/notifications/route'

beforeEach(() => {
  mocks.client.mockReset().mockResolvedValue({ db: { pool: {} } })
  mocks.health.mockReset().mockResolvedValue(true)
})

it('returns an uncached success only when delivery is healthy', async () => {
  const response = await GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toEqual({ status: 'ok' })
})

it('returns 503 for a stalled delivery queue', async () => {
  mocks.health.mockResolvedValue(false)
  const response = await GET()
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ status: 'error' })
})

it('fails closed without exposing internal errors', async () => {
  mocks.client.mockRejectedValue(new Error('private database credentials'))
  const response = await GET()
  expect(response.status).toBe(503)
  expect(await response.text()).toBe('{"status":"error"}')
})
