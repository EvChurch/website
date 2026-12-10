import type { Pool } from 'pg'
import { rockFetch, RockAPIError } from '@/lib/rock-api'
import { parseCampaignReceipts, type CampaignReceipts } from './campaign-progress'
import { CAMPAIGN_CHECKOUT_FUND_CODE } from './campaign-checkout'
import type { LiveCampus } from './live-progress'

const campusById: Record<number, LiveCampus> = { 2: 'north', 3: 'central', 4: 'unichurch' }
const cache = new Map<number, { expires: number; value: Promise<LiveCampus> }>()

// Cache only campus membership. A failed Rock request must not classify a giver as Unknown.
export async function giverCampus(aliasId: number): Promise<LiveCampus> {
  if (!Number.isSafeInteger(aliasId) || aliasId < 1) throw new Error('Invalid giver alias')
  const cached = cache.get(aliasId)
  if (cached && cached.expires > Date.now()) return cached.value
  const value = (async (): Promise<LiveCampus> => {
    try {
      const person = await rockFetch<{ Id: number; PrimaryCampusId?: number | null }>({
        endpoint: `People/GetByPersonAliasId/${aliasId}`, params: { $select: 'Id,PrimaryCampusId' },
        timeoutMs: 5_000, retries: 0,
      })
      if (!person || !Number.isSafeInteger(person.Id) || person.Id < 1) throw new Error('Invalid Rock person')
      if (person.PrimaryCampusId === null) return 'unknown'
      if (!Number.isSafeInteger(person.PrimaryCampusId)) throw new Error('Invalid Rock campus')
      return campusById[person.PrimaryCampusId!] ?? 'unknown'
    } catch (error) {
      if (error instanceof RockAPIError && error.status === 404) return 'unknown'
      throw error
    }
  })()
  cache.set(aliasId, { expires: Date.now() + 300_000, value })
  try { return await value } catch (error) { cache.delete(aliasId); throw error }
}

export async function readCampusReceipts(pool: Pick<Pool, 'query'>, campus: LiveCampus,
  resolveCampus: (aliasId: number) => Promise<LiveCampus> = giverCampus): Promise<CampaignReceipts> {
  return (await readCampusProgress(pool, campus, resolveCampus)).receipts
}

export async function readCampusProgress(pool: Pick<Pool, 'query'>, campus: LiveCampus,
  resolveCampus: (aliasId: number) => Promise<LiveCampus> = giverCampus) {
  const result = await pool.query<{ contributor_id: string | null; alias_id: string | null; opportunity_id: string; amount_minor: string }>(`
    SELECT COALESCE('rock:' || giver.rock_person_alias_id::text, 'giver:' || checkout.giver_id::text) contributor_id,
      giver.rock_person_alias_id::text alias_id, allocation.opportunity_id, SUM(allocation.amount_minor)::text amount_minor
    FROM giving_checkout_allocations allocation
    JOIN giving_checkouts checkout ON checkout.id=allocation.checkout_id
    LEFT JOIN giving_givers giver ON giver.id=checkout.giver_id AND giver.context_key=checkout.context_key
      AND giver.environment='production' AND giver.synthetic=false
    WHERE checkout.context_key='production' AND checkout.environment='production' AND checkout.synthetic=false
      AND checkout.status='completed' AND checkout.result_code='verified' AND checkout.frequency='one-off'
      AND checkout.fund_code=$1
      AND EXISTS (SELECT 1 FROM giving_gifts gift
        WHERE gift.checkout_id=checkout.id AND gift.context_key=checkout.context_key
          AND gift.environment='production' AND gift.synthetic=false AND gift.status='settled'
          AND gift.amount_minor=checkout.amount_minor)
    GROUP BY contributor_id, giver.rock_person_alias_id, allocation.opportunity_id`, [CAMPAIGN_CHECKOUT_FUND_CODE])
  const aliases = [...new Set(result.rows.flatMap(row => row.alias_id === null ? [] : [Number(row.alias_id)]))]
  const campuses = new Map<number, LiveCampus>()
  // Bound concurrent Rock requests on a cold cache; repeated gifts share one lookup.
  for (let i = 0; campus !== 'all' && i < aliases.length; i += 6) {
    await Promise.all(aliases.slice(i, i + 6).map(async alias => { campuses.set(alias, await resolveCampus(alias)) }))
  }
  const receipts = { plant: 0, train: 0, grow: 0, build: 0, 'greatest-need': 0 }
  const contributors = new Set<string>()
  for (const row of result.rows) {
    if (!Object.hasOwn(receipts, row.opportunity_id)) throw new Error('Unknown campaign allocation')
    const amount = Number(row.amount_minor)
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid campaign amount')
    const membership = row.alias_id === null ? 'unknown' : campuses.get(Number(row.alias_id))
    if (campus === 'all' || membership === campus) {
      receipts[row.opportunity_id as keyof typeof receipts] += amount
      if (amount > 0 && row.contributor_id) contributors.add(row.contributor_id)
    }
  }
  return { receipts: parseCampaignReceipts(receipts), contributorCount: contributors.size }
}
