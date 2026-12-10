import { expect, it, vi } from 'vitest'
import { handleLiveProgress } from './route'

const receipts = { plant: 100, train: 200, grow: 300, build: 400, 'greatest-need': 500 }
it('returns only aggregates and the selected campus', async () => {
  const load = vi.fn(async () => ({ receipts, contributorCount: 12 }))
  const response = await handleLiveProgress(new Request('https://www.ev.church/api/giving/campaign-progress/live?campus=north'), load)
  expect(load).toHaveBeenCalledWith('north')
  expect(await response.json()).toEqual({ receipts, contributorCount: 12, campus: 'north', updatedAt: expect.any(String) })
  expect(response.headers.get('cache-control')).toBe('no-store')
})
it('rejects invalid filters before accessing the ledger', async () => {
  const load = vi.fn()
  expect((await handleLiveProgress(new Request('https://www.ev.church/?campus=invalid'), load)).status).toBe(400)
  expect(load).not.toHaveBeenCalled()
})
it('returns a generic unavailable response on membership errors', async () => {
  const response = await handleLiveProgress(new Request('https://www.ev.church/?campus=unknown'), async () => { throw new Error('private data') })
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'Campaign totals unavailable' })
})
