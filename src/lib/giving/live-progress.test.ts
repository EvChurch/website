import { expect, it } from 'vitest'
import { LIVE_GOAL, liveContribution, liveTotal, parseLiveProgress } from './live-progress'

it('excludes Greatest Need and caps each fund without changing the actual receipts', () => {
  const receipts = { plant: 7_500_000, train: 10_000_000, grow: 5_000_000, build: 27_500_000, 'greatest-need': 20_000_000 }
  expect(liveTotal(receipts)).toBe(LIVE_GOAL)
  expect(liveContribution(receipts, 'plant')).toBe(5_000_000)
  expect(liveContribution(receipts, 'greatest-need')).toBe(0)
  expect(receipts.plant).toBe(7_500_000)
})
it('never lets an overfunded fund fill another fund target', () => {
  expect(liveTotal({ plant: 50_000_000, train: 0, grow: 0, build: 0, 'greatest-need': 1_000_000 })).toBe(5_000_000)
})
it('rejects mismatched campus responses and invalid receipt values', () => {
  const data = { campus: 'north', updatedAt: new Date().toISOString(), receipts: { plant: 0, train: 0, grow: 0, build: 0, 'greatest-need': 0 } }
  expect(() => parseLiveProgress(data, 'central')).toThrow()
  expect(() => parseLiveProgress({ ...data, receipts: { ...data.receipts, plant: -1 } }, 'north')).toThrow()
})
