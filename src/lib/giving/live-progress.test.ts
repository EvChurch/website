import { expect, it } from 'vitest'
import { LIVE_GOAL, liveContribution, liveOverage, liveTotal, parseLiveProgress } from './live-progress'

it('keeps Greatest Need separate and excludes category overages from target progress', () => {
  const receipts = { plant: 7_500_000, train: 0, grow: 0, build: 0, 'greatest-need': 1_000_001 }
  expect(LIVE_GOAL).toBe(47_500_000)
  expect(liveTotal(receipts)).toBe(6_000_001)
  expect(liveContribution(receipts, 'greatest-need')).toBe(1_000_001)
  expect(liveContribution(receipts, 'train')).toBe(0)
  expect(liveContribution(receipts, 'plant')).toBe(5_000_000)
  expect(liveOverage(receipts)).toBe(2_500_000)
  expect(liveTotal(receipts) + liveOverage(receipts)).toBe(8_500_001)
})
it('rejects mismatched campus responses and invalid receipt values', () => {
  const data = { campus: 'north', contributorCount: 2, updatedAt: new Date().toISOString(), receipts: { plant: 0, train: 0, grow: 0, build: 0, 'greatest-need': 0 } }
  expect(() => parseLiveProgress(data, 'central')).toThrow()
  expect(() => parseLiveProgress({ ...data, receipts: { ...data.receipts, plant: -1 } }, 'north')).toThrow()
})

it.each([-1, 1.5, NaN, undefined, '2'])('rejects invalid contributor counts: %s', contributorCount => {
  expect(() => parseLiveProgress({ campus: 'all', contributorCount, updatedAt: new Date().toISOString(), receipts: {} }, 'all')).toThrow('Invalid contributor count')
})
