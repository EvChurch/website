import { beforeEach, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import { giverCampus, readCampusProgress, readCampusReceipts } from './campus-receipts'
import { RockAPIError, rockFetch } from '@/lib/rock-api'

vi.mock('@/lib/rock-api', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/rock-api')>(), rockFetch: vi.fn() }))
beforeEach(() => { vi.mocked(rockFetch).mockReset() })
const rows = [
  { contributor_id: 'rock:10', alias_id: '10', opportunity_id: 'plant', amount_minor: '1200' },
  { contributor_id: 'rock:10', alias_id: '10', opportunity_id: 'build', amount_minor: '800' },
  { contributor_id: 'rock:11', alias_id: '11', opportunity_id: 'plant', amount_minor: '2000' },
  { alias_id: null, opportunity_id: 'greatest-need', amount_minor: '500' },
]
function database() { return { query: vi.fn().mockResolvedValue({ rows }) } satisfies Pick<Pool, 'query'> }
it('groups gifts by primary campus and resolves each giver only once', async () => {
  const resolve = vi.fn(async (id: number) => id === 10 ? 'north' as const : 'central' as const)
  expect(await readCampusReceipts(database(), 'north', resolve)).toEqual({ plant: 1200, train: 0, grow: 0, build: 800, 'greatest-need': 0 })
  expect(resolve).toHaveBeenCalledTimes(2)
})
it('keeps unmatched gifts in Unknown and does not infer campus from the fund', async () => {
  expect(await readCampusReceipts(database(), 'unknown', async () => 'central')).toEqual({ plant: 0, train: 0, grow: 0, build: 0, 'greatest-need': 500 })
})
it('propagates lookup failures instead of assigning unavailable memberships to Unknown', async () => {
  await expect(readCampusReceipts(database(), 'unknown', async () => { throw new Error('Unavailable') })).rejects.toThrow()
})
it('does not require Rock for the all-campus total', async () => {
  const db = { query: vi.fn().mockResolvedValue({ rows: [{ opportunity_id: 'plant', amount_minor: '3200' }] }) }
  const resolve = vi.fn()
  expect((await readCampusReceipts(db, 'all', resolve)).plant).toBe(3200)
  expect(resolve).not.toHaveBeenCalled()
})
it('caches a resolved primary campus', async () => {
  vi.mocked(rockFetch).mockResolvedValue({ Id: 1, PrimaryCampusId: 2 })
  expect(await giverCampus(900001)).toBe('north')
  expect(await giverCampus(900001)).toBe('north')
  expect(rockFetch).toHaveBeenCalledTimes(1)
})
it('treats absent people as Unknown but retries upstream failures', async () => {
  vi.mocked(rockFetch).mockRejectedValueOnce(new RockAPIError(404, 'People', 'Not found'))
  expect(await giverCampus(900002)).toBe('unknown')
  vi.mocked(rockFetch).mockRejectedValueOnce(new RockAPIError(503, 'People', 'Unavailable'))
  await expect(giverCampus(900003)).rejects.toThrow()
  vi.mocked(rockFetch).mockResolvedValueOnce({ Id: 3, PrimaryCampusId: 3 })
  expect(await giverCampus(900003)).toBe('central')
})

it('counts each contributor once across funds and repeat gifts, following the campus filter', async () => {
  const resolve = async (id: number) => id === 10 ? 'north' as const : 'central' as const
  expect((await readCampusProgress(database(), 'all', resolve)).contributorCount).toBe(2)
  expect((await readCampusProgress(database(), 'north', resolve)).contributorCount).toBe(1)
  expect((await readCampusProgress(database(), 'central', resolve)).contributorCount).toBe(1)
  expect((await readCampusProgress(database(), 'unichurch', resolve)).contributorCount).toBe(0)
  expect((await readCampusProgress(database(), 'unknown', resolve)).contributorCount).toBe(0)
})
