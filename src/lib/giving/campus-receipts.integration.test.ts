import { Pool } from 'pg'
import { expect, it } from 'vitest'
import { readCampusProgress } from './campus-receipts'

const url = process.env.GIVING_STRIPE_TEST_DATABASE_URL
it.skipIf(!url)('campus groups partition exactly the eligible campaign allocations in PostgreSQL', async () => {
  const target = new URL(url!)
  if (!['', 'localhost', '127.0.0.1'].includes(target.hostname) || target.pathname !== '/giving_stripe_test') throw new Error('Requires local giving_stripe_test')
  const pool = new Pool({ connectionString: url })
  const client = await pool.connect()
  try {
    await client.query(`
      CREATE TEMP TABLE giving_givers (id int, context_key text, environment text, synthetic bool, rock_person_alias_id int);
      CREATE TEMP TABLE giving_checkouts (id int, giver_id int, context_key text, environment text, synthetic bool, status text, result_code text, frequency text, fund_code text, amount_minor int);
      CREATE TEMP TABLE giving_checkout_allocations (checkout_id int, opportunity_id text, amount_minor int);
      CREATE TEMP TABLE giving_gifts (checkout_id int, context_key text, environment text, synthetic bool, status text, amount_minor int);
      INSERT INTO giving_givers VALUES (1,'production','production',false,10),(2,'production','production',false,20);
      INSERT INTO giving_checkouts SELECT id,CASE WHEN id=1 THEN 1 WHEN id=2 THEN 2 ELSE null END,'production','production',false,'completed','verified','one-off','GIVESUNDAY26',1000 FROM generate_series(1,9) id;
      INSERT INTO giving_checkout_allocations SELECT id,'plant',1000 FROM giving_checkouts;
      INSERT INTO giving_gifts SELECT id,context_key,environment,synthetic,'settled',amount_minor FROM giving_checkouts;
      UPDATE giving_checkouts SET synthetic=true WHERE id=4;
      UPDATE giving_checkouts SET result_code='pending' WHERE id=5;
      UPDATE giving_checkouts SET frequency='monthly' WHERE id=6;
      UPDATE giving_gifts SET status='pending' WHERE checkout_id=7;
      UPDATE giving_gifts SET amount_minor=500 WHERE checkout_id=8;
      UPDATE giving_checkouts SET fund_code='OTHER' WHERE id=9;
    `)
    await client.query(`
      INSERT INTO giving_checkouts VALUES (10,1,'production','production',false,'completed','verified','one-off','GIVESUNDAY26',1000);
      INSERT INTO giving_checkout_allocations VALUES (10,'plant',600),(10,'build',400);
      INSERT INTO giving_gifts VALUES (10,'production','production',false,'settled',1000);
    `)
    const resolve = async (alias: number) => alias === 10 ? 'north' as const : 'central' as const
    const all = await readCampusProgress(client, 'all', resolve)
    expect(all.receipts.plant).toBe(3600)
    expect(all.contributorCount).toBe(2)
    const parts = []
    for (const campus of ['north', 'central', 'unichurch', 'unknown'] as const) {
      parts.push(await readCampusProgress(client, campus, resolve))
    }
    expect(parts.map(item => item.receipts.plant)).toEqual([1600, 1000, 0, 1000])
    expect(parts.reduce((sum, item) => sum + (item.receipts.plant ?? 0), 0)).toBe(all.receipts.plant)
    expect(parts.map(item => item.contributorCount)).toEqual([1, 1, 0, 0])
  } finally { client.release(); await pool.end() }
})
