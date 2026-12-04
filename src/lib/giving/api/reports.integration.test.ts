import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { API_UP_SQL } from '@/migrations/20261029_020000_api'
import { createKey } from '@/lib/api/test-fixtures'
import { givingPayments, givingSummary, parseGivingQuery } from './reports'
import { handleGivingApiRequest } from './http'

let pool: Pool, secret: string, keyId: string
const rock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/rock-api', () => ({ rockFetch: rock }))
vi.mock('@/lib/api/database', async original => ({ ...await original<typeof import('@/lib/api/database')>(), apiPool: async () => pool }))
const url = process.env.GIVING_STRIPE_TEST_DATABASE_URL
const schema = `giving_api_${randomUUID().replaceAll('-', '')}`
const params = () => new URLSearchParams('month=2026-11&fundCode=GIVESUNDAY26')

it.each(['', 'month=2026-13', 'month=2026-00', 'month=2026-1', 'month=2026-11&month=2026-12', 'month=2026-11&unknown=x'])('rejects invalid or ambiguous query: %s', input => {
  expect(() => parseGivingQuery(new URLSearchParams(input))).toThrow()
})

describe.skipIf(!url)('giving finance API with PostgreSQL and existing credentials', () => {
  beforeAll(async () => {
    const target = new URL(url!)
    if (!['', 'localhost', '127.0.0.1'].includes(target.hostname) || !(/^\/evchurch_dev_wt_/.test(target.pathname) || target.pathname === '/giving_stripe_test')) throw new Error('Use a disposable local test database')
    pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` })
    await pool.query(`CREATE SCHEMA ${schema}`)
    await pool.query(API_UP_SQL)
    await pool.query(`CREATE TABLE reimbursement_finance_members (rock_person_id integer, last_synced_at timestamptz);
      CREATE TABLE giving_givers (id integer PRIMARY KEY, context_key text, environment text, synthetic boolean, rock_person_alias_id numeric);
      CREATE TABLE giving_checkouts (id integer PRIMARY KEY, context_key text, environment text, synthetic boolean, frequency text, correlation_key text);
      CREATE TABLE giving_gifts (id integer PRIMARY KEY, checkout_id integer, giver_id integer, context_key text DEFAULT 'production', environment text DEFAULT 'production', synthetic boolean DEFAULT false, status text DEFAULT 'settled', fund_code text DEFAULT 'GIVESUNDAY26', fund_name text DEFAULT 'Give Sunday', fund_accounting_key text DEFAULT 'GIVESUNDAY26:ALLOCATIONS', amount_minor bigint DEFAULT 10000, transaction_fee_minor bigint DEFAULT 50, payment_provider text DEFAULT 'blinkpay', provider_observed_at timestamptz, created_at timestamptz DEFAULT now(), processing_fee_minor bigint, net_minor bigint, refunded_minor bigint, refund_pending_minor bigint, refunds_verified_at timestamptz, dispute_status text, provider_payment_id text DEFAULT 'sample-payment', provider_charge_id text, provider_invoice_id text, payout_id text, payout_status text);
      CREATE TABLE giving_checkout_allocations (checkout_id integer, opportunity_id text, reference text, fund_name text, gl_code text, gl_name text, project text, amount_minor bigint);
      INSERT INTO reimbursement_finance_members VALUES(3,now());
      INSERT INTO giving_givers VALUES(1,'production','production',false,1234);
      INSERT INTO giving_checkouts VALUES(1,'production','production',false,'one-off','sample-checkout'),(2,'production','production',false,'monthly','recurring');
      INSERT INTO giving_checkout_allocations VALUES(1,'plant','GIVE26PLANT','Plant','413','Planting','T-Give26 Plant',6000),(1,'train','GIVE26TRAIN','Train','406','Donations','T-Give26 Train',4000);
      INSERT INTO giving_gifts(id,checkout_id,giver_id,provider_observed_at) VALUES
        (1,1,1,'2026-10-31T11:00:00Z'),(2,1,1,'2026-11-30T10:59:59Z'),
        (3,1,1,'2026-10-31T10:59:59Z'),(4,1,1,'2026-11-30T11:00:00Z'),
        (5,1,1,'2026-11-10T00:00:00Z'),(6,1,1,'2026-11-10T00:00:00Z'),(7,2,1,'2026-11-10T00:00:00Z');
      UPDATE giving_gifts SET environment='sandbox',context_key='sandbox',synthetic=true WHERE id=5;
      UPDATE giving_gifts SET status='failed' WHERE id=6;
      UPDATE giving_gifts SET payment_provider='stripe',transaction_fee_minor=288,processing_fee_minor=289,net_minor=9999,refunded_minor=2000,refund_pending_minor=100,refunds_verified_at=now(),dispute_status='disputed' WHERE id=2;
      INSERT INTO giving_gifts(id,checkout_id,giver_id,provider_observed_at,created_at,fund_code,fund_name,fund_accounting_key) VALUES(8,2,1,NULL,'2026-11-15T00:00:00Z','GEN','General','general');
      INSERT INTO giving_checkouts VALUES(3,'production','production',false,'one-off','ordinary');
      UPDATE giving_gifts SET checkout_id=3 WHERE id=8;`)
    rock.mockImplementation(async ({ endpoint }: { endpoint: string }) => ({ Id: Number(endpoint.split('/')[1]), NickName: 'Sample', LastName: 'Finance', Email: 'sample@example.com' }))
    const credential = await createKey(pool, 99, { name: 'Existing finance read key', personId: 3, scopes: ['reimbursements:reports:read'] })
    secret = credential.secret; keyId = credential.key.id
  }, 30000)
  afterAll(async () => { if (pool) { await pool.query(`DROP SCHEMA ${schema} CASCADE`); await pool.end() } })

  it('uses Auckland month boundaries, excludes failed/test/recurring gifts and never repeats the aggregate fund', async () => {
    const report = await givingPayments(pool, params())
    expect(report.payments.map(payment => payment.id)).toEqual([1, 2])
    expect(report.payments[0]).toMatchObject({ rockPersonAliasId: 1234, giftCents: 10000, donorFeeCents: 50, chargedCents: 10050, processorFeeCents: 50, processorNetCents: 10000, processorFeeSource: 'fixed-contract', refundedCents: null })
    expect(report.payments[1]).toMatchObject({ processorFeeCents: 289, processorNetCents: 9999, processorFeeSource: 'provider', refundedCents: 2000 })
    const summary = givingSummary(report)
    expect(summary).toMatchObject({ paymentCount: 2, giftCents: 20000, donorFeeCents: 338, chargedCents: 20338, refundReview: { paymentsWithoutVerification: 1, paymentsWithRefunds: 1, paymentsWithDisputes: 1 } })
    expect(summary.funds.map(fund => [fund.reference, fund.giftCents])).toEqual([['GIVE26PLANT', 12000], ['GIVE26TRAIN', 8000]])
    expect(summary.funds.reduce((sum, fund) => sum + fund.giftCents, 0)).toBe(summary.giftCents)
    const all = await givingPayments(pool, new URLSearchParams('month=2026-11'))
    expect(all.paymentCount).toBe(3)
    expect(all.payments[2]).toMatchObject({ paymentObservedAt: null, allocations: [{ reference: 'GEN', accountingKey: 'general', amountCents: 10000 }] })
    expect((await givingPayments(pool, new URLSearchParams('month=2020-01'))).payments).toEqual([])
  })
  it('combines changed display labels while keeping different accounting destinations separate', async () => {
    const report = await givingPayments(pool, params())
    const second = report.payments[1].allocations[0]
    second.fundName = 'Plant — updated display title'
    second.glName = 'Updated GL label'
    const combined = givingSummary(report)
    expect(combined.funds).toHaveLength(2)
    expect(combined.funds.find(fund => fund.reference === 'GIVE26PLANT')).toMatchObject({ giftCents: 12000, fundName: 'Plant — updated display title', glName: 'Updated GL label' })
    second.project = 'Different accounting project'
    expect(givingSummary(report).funds).toHaveLength(3)
  })
  it('fails rather than returning mismatched allocations or silently truncating a large month', async () => {
    await pool.query('UPDATE giving_checkout_allocations SET amount_minor=amount_minor+1 WHERE opportunity_id=\'plant\'')
    await expect(givingPayments(pool, params())).rejects.toThrow('Allocation total')
    await pool.query('UPDATE giving_checkout_allocations SET amount_minor=amount_minor-1 WHERE opportunity_id=\'plant\'')
    await pool.query("INSERT INTO giving_gifts(id,checkout_id,giver_id,provider_observed_at,fund_code) SELECT id,3,1,'2026-11-15T00:00:00Z','BULK' FROM generate_series(100,25100) id")
    try { await expect(givingPayments(pool, new URLSearchParams('month=2026-11&fundCode=BULK'))).rejects.toMatchObject({ status: 400, code: 'too_many_payments' }) }
    finally { await pool.query("DELETE FROM giving_gifts WHERE fund_code='BULK'") }
  })
  const request = (query = 'month=2026-11&fundCode=GIVESUNDAY26', authorization = `Bearer ${secret}`) => new NextRequest(`https://www.ev.church/api/v1/giving/payments?${query}`, { headers: { authorization } })
  it('works with the existing read permission, requires finance, audits, and prevents caching', async () => {
    const response = await handleGivingApiRequest(request(), ['payments'])
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('vary')).toBe('Authorization')
    expect((await response.json()).paymentCount).toBe(2)
    const summary = await handleGivingApiRequest(request(), ['summary'])
    expect((await summary.json()).giftCents).toBe(20000)
    expect((await pool.query('SELECT action FROM api_audit WHERE key_id=$1', [keyId])).rows.map(row => row.action)).toContain('giving.payments.read')
    await pool.query("UPDATE reimbursement_finance_members SET last_synced_at=now()-interval '1 hour'")
    expect((await handleGivingApiRequest(request(), ['payments'])).status).toBe(403)
    await pool.query('UPDATE reimbursement_finance_members SET last_synced_at=now()')
    await pool.query("UPDATE api_keys SET scopes='[\"reimbursements:bank:read\"]'::jsonb WHERE id=$1", [keyId])
    expect((await handleGivingApiRequest(request(), ['payments'])).status).toBe(403)
    await pool.query("UPDATE api_keys SET scopes='[\"reimbursements:reports:read\"]'::jsonb WHERE id=$1", [keyId])
  })
  it('rejects malformed requests and invalid/expired/revoked credentials and fails closed on identity failure', async () => {
    expect((await handleGivingApiRequest(request('', ''), ['payments'])).status).toBe(401)
    expect((await handleGivingApiRequest(request('month=2026-11&month=2026-12'), ['payments'])).status).toBe(400)
    expect((await handleGivingApiRequest(request(), ['missing'])).status).toBe(404)
    expect((await handleGivingApiRequest(new NextRequest(request().url, { method: 'POST', headers: { authorization: `Bearer ${secret}` } }), ['payments'])).status).toBe(404)
    rock.mockRejectedValueOnce(new Error('offline'))
    expect((await handleGivingApiRequest(request(), ['payments'])).status).toBe(503)
    await pool.query("UPDATE api_keys SET expires_at=now()-interval '1 second' WHERE id=$1", [keyId])
    expect((await handleGivingApiRequest(request(), ['payments'])).status).toBe(401)
    await pool.query("UPDATE api_keys SET expires_at=now()+interval '1 day',revoked_at=now(),revoked=true WHERE id=$1", [keyId])
    expect((await handleGivingApiRequest(request(), ['payments'])).status).toBe(401)
  })
})
