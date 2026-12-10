import { CAMPAIGN_FUND_GOALS, parseCampaignReceipts, type CampaignReceipts } from './campaign-progress'

export const LIVE_CAMPUSES = [
  { key: 'all', label: 'All campuses' },
  { key: 'north', label: 'North' },
  { key: 'central', label: 'Central' },
  { key: 'unichurch', label: 'Unichurch' },
  { key: 'unknown', label: 'Unknown' },
] as const
export type LiveCampus = typeof LIVE_CAMPUSES[number]['key']
export const LIVE_GOAL = Object.values(CAMPAIGN_FUND_GOALS).reduce((sum, goal) => sum + goal, 0)
export const LIVE_FUNDS = [
  { key: 'plant', label: 'Plant', color: '#E66A59' },
  { key: 'train', label: 'Train', color: '#E6B868' },
  { key: 'grow', label: 'Grow', color: '#8CAC93' },
  { key: 'build', label: 'Build', color: '#859DC9' },
  { key: 'greatest-need', label: 'Greatest Need', color: '#C59BBF' },
] as const

export function liveContribution(receipts: CampaignReceipts, key: keyof CampaignReceipts) {
  const amount = receipts[key] ?? 0
  return key === 'greatest-need' ? amount : Math.min(amount, CAMPAIGN_FUND_GOALS[key])
}
export function liveTotal(receipts: CampaignReceipts) {
  return LIVE_FUNDS.reduce((sum, { key }) => sum + liveContribution(receipts, key), 0)
}
export function liveOverage(receipts: CampaignReceipts) {
  return LIVE_FUNDS.reduce((sum, { key }) => sum + (receipts[key] ?? 0) - liveContribution(receipts, key), 0)
}
export interface LiveProgress {
  campus: LiveCampus
  contributorCount: number
  receipts: CampaignReceipts
  updatedAt: string
}
export function parseLiveProgress(value: unknown, campus: LiveCampus): LiveProgress {
  if (!value || typeof value !== 'object' || !('campus' in value) || value.campus !== campus ||
    !('updatedAt' in value) || typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) || !('receipts' in value)) throw new Error('Invalid live totals')
  if (!('contributorCount' in value) || typeof value.contributorCount !== 'number' || !Number.isSafeInteger(value.contributorCount) || value.contributorCount < 0) throw new Error('Invalid contributor count')
  return { campus, contributorCount: value.contributorCount, receipts: parseCampaignReceipts(value.receipts), updatedAt: value.updatedAt }
}
