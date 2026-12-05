import { expect, it } from 'vitest'
import { LIVE_GOAL, liveContribution, liveGoal, liveTotal, parseLiveProgress } from './live-progress'

it('includes Greatest Need and overfunding in both the total and adjusted target', () => {
  const receipts = { plant: 7_500_000, train: 10_000_000, grow: 5_000_000, build: 27_500_000, 'greatest-need': 20_000_000 }
  expect(liveTotal(receipts)).toBe(LIVE_GOAL + 22_500_000)
  expect(liveGoal(receipts)).toBe(LIVE_GOAL + 22_500_000)
  expect(liveContribution(receipts, 'plant')).toBe(7_500_000)
  expect(liveContribution(receipts, 'greatest-need')).toBe(20_000_000)
  expect(receipts.plant).toBe(7_500_000)
})
it('never lets an overfunded fund fill another fund target', () => {
  const receipts = { plant: 50_000_000, train: 0, grow: 0, build: 0, 'greatest-need': 1_000_000 }
  expect(liveTotal(receipts)).toBe(51_000_000)
  expect(liveGoal(receipts)).toBe(LIVE_GOAL + 46_000_000)
  expect(liveGoal(receipts) - liveTotal(receipts)).toBe(42_500_000)
})
it('keeps the base target when no fund exceeds its goal and Greatest Need is empty', () => {
  expect(liveGoal({ plant: 1_000_000, train: 0, grow: 0, build: 0, 'greatest-need': 0 })).toBe(LIVE_GOAL)
})
it('rejects mismatched campus responses and invalid receipt values', () => {
  const data = { campus: 'north', updatedAt: new Date().toISOString(), receipts: { plant: 0, train: 0, grow: 0, build: 0, 'greatest-need': 0 } }
  expect(() => parseLiveProgress(data, 'central')).toThrow()
  expect(() => parseLiveProgress({ ...data, receipts: { ...data.receipts, plant: -1 } }, 'north')).toThrow()
})
