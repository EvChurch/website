import { POST_APPRENTICE_GIVING_FUNDS_UP_SQL, POST_APPRENTICE_GIVING_FUNDS_DOWN_SQL } from '@/migrations/20261209_010000_post_apprentice_giving_funds'
import { GIVING_FUND_GENDER_UP_SQL } from '@/migrations/20261209_020000_giving_fund_gender'
import { randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import { GIVING_PILOT_UP_SQL } from '@/migrations/20260815_170000_giving_pilot'
import { GIVING_CHECKOUT_ORCHESTRATION_UP_SQL } from '@/migrations/20260815_230000_giving_checkout_orchestration'
import { GIVING_BANK_CODE_UP_SQL } from '@/migrations/20260817_010000_giving_bank_code'
import { GIVING_TRANSACTION_FEES_UP_SQL } from '@/migrations/20260903_010000_giving_transaction_fees'
import { createPostgresGivingCheckoutRepository, prepareGivingBankTransfer, type GivingCheckoutRepository } from './service'
import { startStripeGiving } from './stripe/service'
import { CompletedApprenticeshipError } from './completed-apprenticeships'

const url = process.env.GIVING_COMPLETED_TEST_DATABASE_URL
const context = { contextKey: 'sandbox', environment: 'sandbox' as const, synthetic: true }
const submission = () => ({ submissionKey: randomBytes(32).toString('base64url'), amountMinor: 2500, transactionFeeMinor: 0, fundId: 2, frequency: 'one-off' as const, firstPaymentDate: null, firstName: 'Fictional', lastName: 'Example', email: 'example@example.invalid', turnstileToken: 'not-submitted' })
function input(fundId: number) {
  return { ...context, submission: { ...submission(), fundId }, submissionKeyDigest: randomBytes(32).toString('hex'), submissionDigest: randomBytes(32).toString('hex'), correlationKey: crypto.randomUUID(), returnCapabilityDigest: randomBytes(32).toString('base64url'), returnCapabilityExpiresAt: new Date(Date.now() + 60000), currentTime: new Date() }
}

describe.skipIf(!url)('completed apprenticeship payment boundary in PostgreSQL', () => {
  let pool: Pool
  let repository: GivingCheckoutRepository
  beforeAll(async () => {
    const target = new URL(url!)
    if (!['','localhost','127.0.0.1'].includes(target.hostname) || target.pathname !== '/giving_completed_apprenticeship_test') throw new Error('Requires dedicated local giving_completed_apprenticeship_test')
    pool = new Pool({ connectionString: url })
    // A dedicated, disposable test database; never a website database.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE TABLE users(id serial PRIMARY KEY); CREATE TABLE payload_locked_documents_rels(id serial PRIMARY KEY)')
    for (const sql of [GIVING_PILOT_UP_SQL, GIVING_CHECKOUT_ORCHESTRATION_UP_SQL, GIVING_BANK_CODE_UP_SQL, GIVING_TRANSACTION_FEES_UP_SQL]) await pool.query(sql)
    await pool.query("ALTER TABLE giving_checkouts ADD COLUMN payment_provider varchar DEFAULT 'blinkpay'; INSERT INTO giving_funds(id,name,code,accounting_key,is_default) VALUES(1,'General','GEN','example-general',true),(2,'Completed apprentice','MANLONG','example-retired',false)")
    await pool.query(POST_APPRENTICE_GIVING_FUNDS_UP_SQL)
    await pool.query(GIVING_FUND_GENDER_UP_SQL)
    repository = createPostgresGivingCheckoutRepository(pool)
  })
  afterAll(async () => { await pool?.end(); vi.unstubAllEnvs() })

  it('blocks a new checkout before any record or provider work, even if the fund remains active', async () => {
    await pool.query("UPDATE giving_funds SET gender='male' WHERE id=2")
    await expect(repository.createOrReuse(input(2))).rejects.toMatchObject({ person: { id: 2, gender: 'male' } })
    expect((await pool.query('SELECT count(*) FROM giving_checkouts')).rows[0].count).toBe('0')
  })
  it('preserves adjacent active checkout behavior and blocks a replay after retirement', async () => {
    const request = input(1)
    const started = await repository.createOrReuse(request)
    expect(started.checkout).toMatchObject({ fundCode: 'GEN', amountMinor: 2500 })
    await pool.query("UPDATE giving_funds SET post_apprentice_related=true WHERE id=1")
    try { await expect(repository.createOrReuse(request)).rejects.toBeInstanceOf(CompletedApprenticeshipError) }
    finally { await pool.query("UPDATE giving_funds SET post_apprentice_related=false WHERE id=1") }
    expect((await pool.query('SELECT count(*) FROM giving_checkouts')).rows[0].count).toBe('1')
  })
  it('blocks direct bank preparation and Stripe setup before donor resolution or provider configuration', async () => {
    const resolveIdentity = vi.fn(async () => { throw new Error('Must not resolve donor') })
    vi.stubEnv('GIVING_CHECKOUT_DIGEST_SECRET', 'fictional-test-secret-'.repeat(3))
    const value = { ...context, submission: submission() }
    await expect(prepareGivingBankTransfer(value, { repository, resolveIdentity, digestSecret: 'fictional-test-secret-'.repeat(3) })).rejects.toBeInstanceOf(CompletedApprenticeshipError)
    await expect(startStripeGiving(value, { pool, resolveIdentity })).rejects.toBeInstanceOf(CompletedApprenticeshipError)
    expect(resolveIdentity).not.toHaveBeenCalled()
    expect((await pool.query('SELECT count(*) FROM giving_checkouts')).rows[0].count).toBe('1')
  })
  it('stores account fields on the fund and refuses a destructive lifecycle rollback', async () => {
    await pool.query("UPDATE giving_funds SET bank_account_name='Fictional Example Only',bank_account_number='00-0000-0000000-000' WHERE id=2")
    const saved = (await pool.query('SELECT bank_account_name,bank_account_number,bank_details_approved FROM giving_funds WHERE id=2')).rows[0]
    expect(saved.bank_account_name).toBe('Fictional Example Only')
    expect(saved.bank_details_approved).toBe(false)
    await expect(pool.query(POST_APPRENTICE_GIVING_FUNDS_DOWN_SQL)).rejects.toThrow('Retain the post-apprentice guard')
  })

})
