import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { reimbursementEmailHealth } from './health'

const url = process.env.REIMBURSEMENT_TEST_DATABASE_URL || process.env.GIVING_STRIPE_TEST_DATABASE_URL

describe.skipIf(!url)('Reimbursement delivery monitoring', () => {
  let pool: Pool
  beforeAll(async () => {
    const target = new URL(url!)
    const testDatabase = target.pathname.startsWith('/evchurch_dev_wt_') || target.pathname === '/giving_stripe_test'
    if (!testDatabase || !['', 'localhost', '127.0.0.1'].includes(target.hostname)) throw new Error('Use a local test database only')
    // One connection keeps these temporary tables isolated from the real tables.
    pool = new Pool({ connectionString: url, max: 1 })
    await pool.query(`
      CREATE TEMP TABLE reimbursement_email_deliveries (state text, created_at timestamptz);
      CREATE TEMP TABLE payload_jobs (task_slug text, completed_at timestamptz, has_error boolean, processing boolean, updated_at timestamptz);
    `)
  })
  beforeEach(async () => { await pool.query('TRUNCATE reimbursement_email_deliveries, payload_jobs') })
  afterAll(async () => { await pool?.end() })

  it('detects the incident: unattempted emails and a stranded processing job', async () => {
    await pool.query(`INSERT INTO reimbursement_email_deliveries VALUES ('pending', now()-interval '7 days');
      INSERT INTO payload_jobs VALUES ('reconcileReimbursementEmails', NULL, false, true, now()-interval '7 days')`)
    expect(await reimbursementEmailHealth(pool)).toBe(false)
  })

  it.each(['pending', 'sending', 'failed'])('detects %s delivery without relying on the job runner', async state => {
    await pool.query("INSERT INTO reimbursement_email_deliveries VALUES ($1, now()-interval '16 minutes')", [state])
    expect(await reimbursementEmailHealth(pool)).toBe(false)
  })

  it('detects a stranded job even without queued emails', async () => {
    await pool.query("INSERT INTO payload_jobs VALUES ('reconcileReimbursementEmails', NULL, false, true, now()-interval '31 minutes')")
    expect(await reimbursementEmailHealth(pool)).toBe(false)
  })

  it('detects a failed reconciliation job', async () => {
    await pool.query("INSERT INTO payload_jobs VALUES ('reconcileReimbursementEmails', NULL, true, false, now())")
    expect(await reimbursementEmailHealth(pool)).toBe(false)
  })

  it('allows normal processing and ignores completed or unrelated jobs', async () => {
    await pool.query(`INSERT INTO reimbursement_email_deliveries VALUES ('pending',now()-interval '14 minutes'),('sent',now()-interval '7 days'),('cancelled',now()-interval '7 days');
      INSERT INTO payload_jobs VALUES
      ('reconcileReimbursementEmails',NULL,false,true,now()-interval '29 minutes'),
      ('reconcileReimbursementEmails',now(),true,true,now()-interval '7 days'),
      ('unrelated',NULL,true,true,now()-interval '7 days')`)
    expect(await reimbursementEmailHealth(pool)).toBe(true)
  })
})
