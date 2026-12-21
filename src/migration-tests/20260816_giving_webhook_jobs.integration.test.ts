import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGivingLifecycleProcessor, createPostgresGivingLifecycleStore } from '../lib/giving/reconciliation'
import { GIVING_PILOT_UP_SQL } from '../migrations/20260815_170000_giving_pilot'
import { GIVING_CHECKOUT_ORCHESTRATION_UP_SQL } from '../migrations/20260815_230000_giving_checkout_orchestration'
import { GIVING_WEBHOOK_JOBS_DOWN_SQL, GIVING_WEBHOOK_JOBS_UP_SQL, GIVING_WEBHOOK_JOB_SLUGS } from '../migrations/20260816_000000_giving_webhook_jobs'
import { GIVING_BANK_CODE_UP_SQL } from '../migrations/20260817_010000_giving_bank_code'
import { GIVING_TRANSACTION_FEES_UP_SQL } from '../migrations/20260903_010000_giving_transaction_fees'
import { BLINKPAY_DAILY_RECONCILIATION_UP_SQL } from '../migrations/20261221_010000_blinkpay_daily_reconciliation'
import { reconcileRecurringGiving, recordRecurringObservation } from '../lib/giving/recurring-reconciliation'
import type { BlinkPayConsent, BlinkPayFixedRecurringPayment, BlinkPayPayment } from '../lib/giving/blinkpay/types'

const databaseUrl = process.env.GIVING_MIGRATION_TEST_DATABASE_URL
function assertDisposable(value: string) {
  const url = new URL(value)
  if (!['localhost','127.0.0.1'].includes(url.hostname) || url.pathname !== '/giving_pilot_test') throw new Error('GIVING_MIGRATION_TEST_DATABASE_URL must target local database giving_pilot_test')
}

describe.skipIf(!databaseUrl)('giving webhook PostgreSQL leases and failure recovery', () => {
  let pool: Pool
  beforeAll(() => { assertDisposable(databaseUrl!); pool = new Pool({ connectionString: databaseUrl, max: 6 }) })
  afterAll(async () => pool?.end())
  beforeEach(async () => {
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE TYPE enum_payload_jobs_log_task_slug AS ENUM('inline'); CREATE TYPE enum_payload_jobs_task_slug AS ENUM('inline'); CREATE TABLE users(id serial PRIMARY KEY); CREATE TABLE payload_locked_documents_rels(id serial PRIMARY KEY); INSERT INTO users DEFAULT VALUES;")
    await pool.query(GIVING_PILOT_UP_SQL)
    await pool.query(GIVING_CHECKOUT_ORCHESTRATION_UP_SQL)
    await pool.query(GIVING_WEBHOOK_JOBS_UP_SQL)
    await pool.query(GIVING_BANK_CODE_UP_SQL)
    await pool.query(GIVING_TRANSACTION_FEES_UP_SQL)
    await pool.query(BLINKPAY_DAILY_RECONCILIATION_UP_SQL)
    // Runtime reconciliation uses the provider-scoped gift key introduced by Stripe.
    await pool.query("ALTER TABLE giving_gifts ADD COLUMN payment_provider varchar NOT NULL DEFAULT 'blinkpay'; ALTER TABLE giving_gifts DROP CONSTRAINT giving_gifts_payment_unique; ALTER TABLE giving_gifts ADD CONSTRAINT giving_gifts_payment_unique UNIQUE(environment,payment_provider,provider_payment_id)")
    await pool.query("INSERT INTO giving_funds(name,code,accounting_key,is_default) VALUES('General','GEN','general',true)")
  })

  async function seed(paymentId = 'pay-1') {
    const giver = await pool.query<{id:number}>("INSERT INTO giving_givers(context_key,environment,synthetic,rock_person_alias_id,bank_reference,name,email) VALUES('production','production',false,10,'EV10','Ada','ada@example.com') RETURNING id")
    const checkout = await pool.query<{id:number}>(`INSERT INTO giving_checkouts(context_key,environment,synthetic,giver_id,fund_id,fund_name,fund_code,fund_accounting_key,bank_code,amount_minor,frequency,correlation_key,status,submission_key_digest,submission_digest) VALUES('production','production',false,$1,1,'General','GEN','general','AGIVER',2500,'monthly',$2,'verifying',$3,$4) RETURNING id`, [giver.rows[0].id,`correlation-${paymentId}`,`key-${paymentId}`,`digest-${paymentId}`])
    const gift = await pool.query<{id:number}>(`INSERT INTO giving_gifts(context_key,environment,synthetic,checkout_id,giver_id,fund_id,fund_name,fund_code,fund_accounting_key,amount_minor,provider_payment_id,status) VALUES('production','production',false,$1,$2,1,'General','GEN','general',2500,$3,'pending') RETURNING id`, [checkout.rows[0].id,giver.rows[0].id,paymentId])
    const consent=await pool.query<{id:number}>("INSERT INTO giving_consents(context_key,environment,synthetic,checkout_id,giver_id,provider_consent_id,status) VALUES('production','production',false,$1,$2,'11111111-1111-4111-8111-111111111111','authorised') RETURNING id",[checkout.rows[0].id,giver.rows[0].id])
    await pool.query('UPDATE giving_gifts SET consent_id=$2 WHERE id=$1',[gift.rows[0].id,consent.rows[0].id])
    return { checkoutId: checkout.rows[0].id, giverId: giver.rows[0].id, giftId: gift.rows[0].id, consentId:consent.rows[0].id }
  }

  function paymentProvenance(paymentId:string) {
    return {paymentId,paymentConsentId:'11111111-1111-4111-8111-111111111111',paymentDetail:{consent_id:'11111111-1111-4111-8111-111111111111',amount:{total:'25.00',currency:'NZD'},pcr:{particulars:'GEN',code:'AGIVER',reference:'EV10'}}}
  }

  async function seedRecurring() {
    const giver = await pool.query<{id:number}>("INSERT INTO giving_givers(context_key,environment,synthetic,rock_person_alias_id,bank_reference,name,email) VALUES('production','production',false,20,'EV20','Recurring','recurring@example.com') RETURNING id")
    const checkout = await pool.query<{id:number}>(`INSERT INTO giving_checkouts(context_key,environment,synthetic,giver_id,fund_id,fund_name,fund_code,fund_accounting_key,bank_code,amount_minor,frequency,correlation_key,status,submission_key_digest,submission_digest) VALUES('production','production',false,$1,1,'General','GEN','general','RGIVER',4200,'monthly','recurring-correlation','completed','recurring-key','recurring-digest') RETURNING id`, [giver.rows[0].id])
    const consent = await pool.query<{id:number}>(`INSERT INTO giving_consents(context_key,environment,synthetic,checkout_id,giver_id,provider_consent_id,status) VALUES('production','production',false,$1,$2,'22222222-2222-4222-8222-222222222222','authorised') RETURNING id`, [checkout.rows[0].id,giver.rows[0].id])
    const schedule = await pool.query<{id:number}>(`INSERT INTO giving_schedules(context_key,environment,synthetic,checkout_id,giver_id,consent_id,provider_schedule_id,status,frequency,amount_minor) VALUES('production','production',false,$1,$2,$3,'33333333-3333-4333-8333-333333333333','active','monthly',4200) RETURNING id`, [checkout.rows[0].id,giver.rows[0].id,consent.rows[0].id])
    return { giverId:giver.rows[0].id,checkoutId:checkout.rows[0].id,consentId:consent.rows[0].id,scheduleId:schedule.rows[0].id }
  }

  function recurringProvider() {
    const payment: BlinkPayPayment = {
      payment_id:'44444444-4444-4444-8444-444444444444',type:'enduring',status:'AcceptedSettlementCompleted',
      creation_timestamp:'2026-09-06T09:00:02+12:00',status_updated_timestamp:'2026-09-06T09:03:50+12:00',refunds:[],
      detail:{consent_id:'22222222-2222-4222-8222-222222222222',amount:{total:'42.00',currency:'NZD'},pcr:{particulars:'GEN',code:'RGIVER',reference:'EV20'}},
    }
    const schedule: BlinkPayFixedRecurringPayment = {
      fixed_recurring_payment_id:'33333333-3333-4333-8333-333333333333',consent_id:'22222222-2222-4222-8222-222222222222',
      status:'active',start_date:'2026-09-06',next_payment_date:'2026-10-06',amount:{total:'42.00',currency:'NZD'},
      pcr:{particulars:'GEN',code:'RGIVER',reference:'EV20'},retry_strategy:'same_day',creation_timestamp:'2026-09-05T10:00:00Z',status_updated_timestamp:'2026-09-05T10:00:00Z',
    }
    const consent: BlinkPayConsent = {consent_id:schedule.consent_id,status:'Authorised',creation_timestamp:'2026-09-05T10:00:00Z',status_updated_timestamp:'2026-09-05T10:00:00Z',detail:{},payments:[payment]}
    const provider = {getPayment:vi.fn().mockResolvedValue(payment),getFixedRecurringPayment:vi.fn().mockResolvedValue(schedule),getEnduringConsent:vi.fn().mockResolvedValue(consent)}
    return {payment,schedule,consent,provider}
  }

  it('recovers a completed checkout without webhooks, refreshes dates, and deduplicates concurrent and repeated sweeps', async () => {
    const seeded = await seedRecurring()
    await pool.query("UPDATE giving_schedules SET next_payment_date='2026-09-06',provider_status='active',provider_status_updated_at='2026-09-05T10:00:00Z'")
    const {provider,payment} = recurringProvider()
    const input = {pool,provider:()=>provider,now:()=>new Date('2026-09-08T00:00:00Z')}
    const results = await Promise.all([reconcileRecurringGiving(input),reconcileRecurringGiving(input)])
    expect(results.map(({ recurringSchedules }) => recurringSchedules).sort()).toEqual([0,1])
    expect(results.every(({ recurringFailures }) => recurringFailures === 0)).toBe(true)
    await reconcileRecurringGiving({ ...input, now: () => new Date('2026-09-08T23:59:59Z') })
    expect(provider.getEnduringConsent).toHaveBeenCalledTimes(1)
    expect(provider.getPayment).toHaveBeenCalledTimes(1)
    await reconcileRecurringGiving({ ...input, now: () => new Date('2026-09-09T00:00:00Z') })
    expect(provider.getEnduringConsent).toHaveBeenCalledTimes(2)
    expect(provider.getPayment).toHaveBeenCalledTimes(1)
    expect((await pool.query('SELECT checkout_id,schedule_id,status,amount_minor,provider_source,created_at FROM giving_gifts')).rows).toEqual([
      {checkout_id:seeded.checkoutId,schedule_id:seeded.scheduleId,status:'settled',amount_minor:'4200',provider_source:'reconciliation',created_at:new Date(payment.creation_timestamp)},
    ])
    expect((await pool.query('SELECT next_payment_date,provider_status FROM giving_schedules')).rows[0]).toEqual({next_payment_date:new Date('2026-10-06'),provider_status:'active'})
    expect((await pool.query('SELECT count(*) FROM blinkpay_webhook_events')).rows[0].count).toBe('0')
    expect((await pool.query('SELECT count(*) FROM giving_provider_operations')).rows[0].count).toBe('0')
  })

  it('recovers in-flight payments on cancelled schedules without reactivating them', async () => {
    await seedRecurring()
    await pool.query("UPDATE giving_schedules SET status='cancelled',provider_status='cancelled',provider_verified_at='2026-09-09T00:00:00Z'")
    const {provider} = recurringProvider()
    expect(await reconcileRecurringGiving({pool,provider:()=>provider,now:()=>new Date('2026-09-08T00:00:00Z')})).toEqual({recurringSchedules:1,recurringFailures:0})
    expect((await pool.query('SELECT status,provider_status FROM giving_schedules')).rows[0]).toEqual({status:'cancelled',provider_status:'cancelled'})
    expect((await pool.query('SELECT status FROM giving_gifts')).rows[0].status).toBe('settled')
  })

  it('polls intermediate payments again instead of assuming consent authorisation means settlement', async () => {
    await seedRecurring()
    const {provider,payment} = recurringProvider()
    provider.getPayment.mockResolvedValueOnce({...payment,status:'AcceptedSettlementInProcess',status_updated_timestamp:'2026-09-06T09:01:00+12:00'})
    await reconcileRecurringGiving({pool,provider:()=>provider,now:()=>new Date('2026-09-08T00:00:00Z')})
    expect((await pool.query('SELECT status FROM giving_gifts')).rows[0].status).toBe('pending')
    await reconcileRecurringGiving({pool,provider:()=>provider,now:()=>new Date('2026-09-09T00:00:00Z')})
    expect((await pool.query('SELECT status FROM giving_gifts')).rows[0].status).toBe('settled')
    expect(provider.getPayment).toHaveBeenCalledTimes(2)
  })

  it('records a bank-side revocation during a sweep without a webhook', async () => {
    await seedRecurring()
    const {provider, consent, schedule} = recurringProvider()
    const revokedAt = '2026-09-07T12:00:00Z'
    provider.getEnduringConsent.mockResolvedValue({ ...consent, status: 'Revoked', status_updated_timestamp: revokedAt })
    provider.getFixedRecurringPayment.mockImplementation(async () => {
      expect(provider.getEnduringConsent).toHaveBeenCalledOnce()
      return { ...schedule, status: 'cancelled', status_updated_timestamp: revokedAt }
    })
    await reconcileRecurringGiving({pool,provider:()=>provider,now:()=>new Date('2026-09-08T00:00:00Z')})
    expect((await pool.query('SELECT status,provider_status,provider_source FROM giving_consents')).rows).toEqual([
      { status: 'revoked', provider_status: 'Revoked', provider_source: 'reconciliation' },
    ])
    expect((await pool.query('SELECT status FROM giving_schedules')).rows[0].status).toBe('cancelled')
  })

  it('defers another background read for a day after a refused consent read', async () => {
    await seedRecurring()
    const {provider} = recurringProvider()
    provider.getEnduringConsent.mockRejectedValueOnce(new Error('provider rate limit'))
    const log = vi.spyOn(console,'error').mockImplementation(() => undefined)
    const input = {pool,provider:()=>provider}
    try {
      expect(await reconcileRecurringGiving({ ...input, now: () => new Date('2026-09-08T00:00:00Z') })).toEqual({ recurringSchedules: 1, recurringFailures: 1 })
      expect(await reconcileRecurringGiving({ ...input, now: () => new Date('2026-09-08T00:05:00Z') })).toEqual({ recurringSchedules: 0, recurringFailures: 0 })
      expect(await reconcileRecurringGiving({ ...input, now: () => new Date('2026-09-09T00:00:00Z') })).toEqual({ recurringSchedules: 1, recurringFailures: 0 })
      expect(provider.getEnduringConsent).toHaveBeenCalledTimes(2)
    } finally { log.mockRestore() }
  })

  it('processes a consent update even when the daily sweep has already run', async () => {
    await seedRecurring()
    const {provider, consent} = recurringProvider()
    const at = new Date('2026-09-08T00:00:00Z')
    await reconcileRecurringGiving({pool,provider:()=>provider,now:()=>at})
    provider.getEnduringConsent.mockResolvedValueOnce({ ...consent, status: 'Revoked', status_updated_timestamp: at.toISOString() })
    const store = createPostgresGivingLifecycleStore(pool)
    const event = await store.recordVerifiedEvent({
      environment: 'production', eventId: 'evt-consent-revoked',
      eventType: 'urn:nz:co:blinkpay:debit:events:consent-updated',
      referenceType: 'consent', referenceId: consent.consent_id,
      payloadDigest: 'a'.repeat(64), payload: {}, now: at,
    })

    expect(await createGivingLifecycleProcessor({store,provider:()=>provider,now:()=>at}).process(event.eventId)).toEqual({ status: 'processed' })
    expect((await pool.query('SELECT status,provider_source FROM giving_consents')).rows).toEqual([
      { status: 'revoked', provider_source: 'webhook' },
    ])
    expect(provider.getEnduringConsent).toHaveBeenCalledTimes(2)
  })

  it('rejects wrong amounts, fees, references, consents and cross-environment observations atomically', async () => {
    const seeded=await seedRecurring()
    const {schedule,payment}=recurringProvider()
    const candidate={id:seeded.scheduleId,environment:'production' as const,provider_schedule_id:schedule.fixed_recurring_payment_id,provider_consent_id:schedule.consent_id}
    for (const detail of [
      {...payment.detail,amount:{total:'42.50',currency:'NZD'}},
      {...payment.detail,pcr:{particulars:'GEN',code:'WRONG',reference:'EV20'}},
      {...payment.detail,consent_id:'55555555-5555-4555-8555-555555555555'},
    ]) await expect(recordRecurringObservation(pool,candidate,schedule,[{...payment,detail}],new Date())).rejects.toThrow(/mismatch/)
    await expect(recordRecurringObservation(pool,{...candidate,environment:'sandbox'},schedule,[payment],new Date())).rejects.toThrow(/provenance/)
    expect((await pool.query('SELECT count(*) FROM giving_gifts')).rows[0].count).toBe('0')
    expect((await pool.query('SELECT provider_verified_at FROM giving_schedules')).rows[0].provider_verified_at).toBeNull()
  })

  it('records transaction fees separately and refuses to roll dates or settled gifts backwards', async () => {
    const seeded=await seedRecurring()
    await pool.query('UPDATE giving_checkouts SET transaction_fee_minor=50')
    await pool.query('UPDATE giving_schedules SET transaction_fee_minor=50')
    const {schedule,payment}=recurringProvider()
    const withFee={...schedule,amount:{total:'42.50',currency:'NZD' as const}}
    const paid={...payment,detail:{...payment.detail,amount:withFee.amount}}
    const candidate={id:seeded.scheduleId,environment:'production' as const,provider_schedule_id:schedule.fixed_recurring_payment_id,provider_consent_id:schedule.consent_id}
    await recordRecurringObservation(pool,candidate,withFee,[paid],new Date('2026-09-08T00:00:00Z'))
    await recordRecurringObservation(pool,candidate,{...withFee,next_payment_date:'2026-09-06'},[{...paid,status:'Pending',status_updated_timestamp:'2026-09-06T09:00:02+12:00'}],new Date('2026-09-07T00:00:00Z'))
    expect((await pool.query('SELECT amount_minor,transaction_fee_minor,status FROM giving_gifts')).rows).toEqual([{amount_minor:'4200',transaction_fee_minor:'50',status:'settled'}])
    expect((await pool.query('SELECT next_payment_date FROM giving_schedules')).rows[0].next_payment_date).toEqual(new Date('2026-10-06'))
    await recordRecurringObservation(pool,candidate,{...withFee,next_payment_date:'2026-09-06',status_updated_timestamp:'2026-09-04T10:00:00Z'},[],new Date('2026-09-09T00:00:00Z'))
    expect((await pool.query('SELECT next_payment_date,provider_status_updated_at FROM giving_schedules')).rows[0]).toEqual({next_payment_date:new Date('2026-10-06'),provider_status_updated_at:new Date(schedule.status_updated_timestamp!)})
  })

  it('isolates a failed payment read so another payment and the schedule can still recover', async () => {
    await seedRecurring()
    const {provider,consent,payment}=recurringProvider()
    const badPayment={...payment,payment_id:'55555555-5555-4555-8555-555555555555'}
    provider.getEnduringConsent.mockResolvedValue({...consent,payments:[badPayment,payment]})
    provider.getPayment.mockRejectedValueOnce(new Error('provider unavailable'))
    const log=vi.spyOn(console,'error').mockImplementation(()=>undefined)
    try {
      expect(await reconcileRecurringGiving({pool,provider:()=>provider})).toEqual({recurringSchedules:1,recurringFailures:1})
      expect((await pool.query('SELECT status,provider_payment_id FROM giving_gifts')).rows).toEqual([{status:'settled',provider_payment_id:payment.payment_id}])
      expect((await pool.query('SELECT next_payment_date FROM giving_schedules')).rows[0].next_payment_date).toEqual(new Date('2026-10-06'))
    } finally { log.mockRestore() }
  })

  it('authoritatively correlates concurrent recurring payment events and creates one immutable schedule gift', async () => {
    const recurring = await seedRecurring()
    const store = createPostgresGivingLifecycleStore(pool)
    const at = new Date('2026-08-15T12:00:00Z')
    const paymentId = '44444444-4444-4444-8444-444444444444'
    const records = await Promise.all(['evt-recurring-1','evt-recurring-2'].map((eventId) => store.recordVerifiedEvent({ environment:'production',eventId,eventType:'payment.changed',referenceType:'payment',referenceId:paymentId,payloadDigest:eventId.padEnd(64,'r'),payload:{},now:at })))
    expect(records.map((record) => record.outcome)).toEqual(['inserted','inserted'])
    const getPayment = vi.fn().mockResolvedValue({ payment_id:paymentId,status:'AcceptedSettlementCompleted',status_updated_timestamp:at.toISOString(),detail:recurringProvider().payment.detail })
    const processor = createGivingLifecycleProcessor({store,provider:()=>({getPayment} as never),now:()=>at})
    expect(await Promise.all(records.map((record) => processor.process(record.eventId)))).toEqual([{status:'processed'},{status:'processed'}])
    expect(getPayment).toHaveBeenCalledTimes(2)
    expect((await pool.query(`SELECT context_key,environment,synthetic,checkout_id,giver_id,consent_id,schedule_id,fund_id,fund_name,fund_code,fund_accounting_key,amount_minor,status FROM giving_gifts WHERE provider_payment_id=$1`,[paymentId])).rows).toEqual([{
      context_key:'production',environment:'production',synthetic:false,checkout_id:recurring.checkoutId,giver_id:recurring.giverId,consent_id:recurring.consentId,schedule_id:recurring.scheduleId,fund_id:1,fund_name:'General',fund_code:'GEN',fund_accounting_key:'general',amount_minor:'4200',status:'settled',
    }])
    expect((await pool.query(`SELECT status,context_key FROM blinkpay_webhook_events WHERE id=ANY($1::int[]) ORDER BY id`,[records.map((record)=>record.eventId)])).rows).toEqual([{status:'processed',context_key:'production'},{status:'processed',context_key:'production'}])
  })

  it('retries a recurring payment received before schedule binding and materializes it after binding', async () => {
    const recurring = await seedRecurring()
    await pool.query('DELETE FROM giving_schedules WHERE id=$1',[recurring.scheduleId])
    const store = createPostgresGivingLifecycleStore(pool)
    let current = new Date('2026-08-15T12:00:00Z')
    const paymentId = '44444444-4444-4444-8444-444444444445'
    const event = await store.recordVerifiedEvent({ environment:'production',eventId:'evt-before-schedule',eventType:'payment.changed',referenceType:'payment',referenceId:paymentId,payloadDigest:'b'.repeat(64),payload:{},now:current })
    const getPayment = vi.fn().mockResolvedValue({ payment_id:paymentId,status:'AcceptedSettlementCompleted',status_updated_timestamp:current.toISOString(),detail:recurringProvider().payment.detail })
    const processor = createGivingLifecycleProcessor({store,provider:()=>({getPayment} as never),now:()=>current})

    expect(await processor.process(event.eventId)).toEqual({status:'retry'})
    expect((await pool.query('SELECT status,attempt_count,last_error,next_attempt_at IS NOT NULL retry_scheduled FROM blinkpay_webhook_events WHERE id=$1',[event.eventId])).rows[0]).toEqual({
      status:'retry',attempt_count:'1',last_error:'payment-correlation-pending',retry_scheduled:true,
    })
    expect((await pool.query('SELECT count(*) count FROM giving_gifts WHERE provider_payment_id=$1',[paymentId])).rows[0].count).toBe('0')

    const schedule = await pool.query<{id:number}>(`INSERT INTO giving_schedules(context_key,environment,synthetic,checkout_id,giver_id,consent_id,provider_schedule_id,status,frequency,amount_minor)
      VALUES('production','production',false,$1,$2,$3,'33333333-3333-4333-8333-333333333334','active','monthly',4200) RETURNING id`, [recurring.checkoutId,recurring.giverId,recurring.consentId])
    current = new Date('2026-08-15T12:00:31Z')
    expect(await processor.process(event.eventId)).toEqual({status:'processed'})
    expect(getPayment).toHaveBeenCalledTimes(2)
    expect((await pool.query(`SELECT checkout_id,giver_id,consent_id,schedule_id,amount_minor,status FROM giving_gifts WHERE provider_payment_id=$1`,[paymentId])).rows).toEqual([{
      checkout_id:recurring.checkoutId,giver_id:recurring.giverId,consent_id:recurring.consentId,schedule_id:schedule.rows[0].id,amount_minor:'4200',status:'settled',
    }])
    expect((await pool.query('SELECT status,attempt_count,last_error FROM blinkpay_webhook_events WHERE id=$1',[event.eventId])).rows[0]).toEqual({status:'processed',attempt_count:'2',last_error:null})
  })

  it('quarantines invalid or cross-environment recurring correlations and retries provider read failures without gifts', async () => {
    await seedRecurring()
    const store = createPostgresGivingLifecycleStore(pool)
    const at = new Date('2026-08-15T12:00:00Z')
    const cases = [
      { eventId:'evt-invalid-consent',environment:'production' as const,paymentId:'55555555-5555-4555-8555-555555555555',detail:{consent_id:'not-a-provider-id'} },
      { eventId:'evt-wrong-environment',environment:'sandbox' as const,paymentId:'66666666-6666-4666-8666-666666666666',detail:recurringProvider().payment.detail },
    ]
    for (const candidate of cases) {
      const event = await store.recordVerifiedEvent({environment:candidate.environment,eventId:candidate.eventId,eventType:'payment.changed',referenceType:'payment',referenceId:candidate.paymentId,payloadDigest:candidate.eventId.padEnd(64,'q'),payload:{},now:at})
      const processor = createGivingLifecycleProcessor({store,provider:()=>({getPayment:vi.fn().mockResolvedValue({payment_id:candidate.paymentId,status:'AcceptedSettlementCompleted',status_updated_timestamp:at.toISOString(),detail:candidate.detail})} as never),now:()=>at})
      expect(await processor.process(event.eventId)).toEqual({status:'processed'})
      expect((await pool.query('SELECT status FROM blinkpay_webhook_events WHERE id=$1',[event.eventId])).rows[0].status).toBe('quarantined')
    }
    const failed = await store.recordVerifiedEvent({environment:'production',eventId:'evt-provider-failed',eventType:'payment.changed',referenceType:'payment',referenceId:'77777777-7777-4777-8777-777777777777',payloadDigest:'f'.repeat(64),payload:{},now:at})
    const processor = createGivingLifecycleProcessor({store,provider:()=>({getPayment:vi.fn().mockRejectedValue(new Error('offline'))} as never),now:()=>at})
    expect(await processor.process(failed.eventId)).toEqual({status:'retry'})
    expect((await pool.query('SELECT status,last_error FROM blinkpay_webhook_events WHERE id=$1',[failed.eventId])).rows[0]).toEqual({status:'retry',last_error:'provider-read-failed'})
    expect((await pool.query(`SELECT count(*) count FROM giving_gifts WHERE provider_payment_id IN ($1,$2,$3)`,cases.map((item)=>item.paymentId).concat('77777777-7777-4777-8777-777777777777'))).rows[0].count).toBe('0')
  })

  it('permits multiple recurring gifts per checkout and enforces lifecycle status and count checks', async () => {
    const seeded = await seed()
    await expect(pool.query(`INSERT INTO giving_gifts(context_key,environment,synthetic,checkout_id,giver_id,fund_id,fund_name,fund_code,fund_accounting_key,amount_minor,provider_payment_id,status) VALUES('production','production',false,$1,$2,1,'General','GEN','general',2500,'pay-2','settled')`, [seeded.checkoutId,seeded.giverId])).resolves.toBeDefined()
    await expect(pool.query("UPDATE giving_gifts SET status='invented' WHERE id=$1", [seeded.giftId])).rejects.toMatchObject({ code: '23514' })
    await expect(pool.query("INSERT INTO blinkpay_webhook_events(context_key,environment,synthetic,provider_event_id,event_type,payload_digest,payload,status,attempt_count) VALUES('production','production',false,'bad-count','x','d','{}','pending',-1)")).rejects.toMatchObject({ code: '23514' })
  })

  it('deduplicates and quarantines digest conflicts while retaining unmatched events without processing them', async () => {
    await seed()
    const store = createPostgresGivingLifecycleStore(pool)
    const input = { environment: 'production' as const, eventId:'evt-1', eventType:'payment.completed', referenceType:'payment' as const, referenceId:'pay-1', payloadDigest:'a'.repeat(64), payload:{ id:'evt-1' }, now:new Date() }
    const results = await Promise.all([store.recordVerifiedEvent(input), store.recordVerifiedEvent(input)])
    expect(results.map((item) => item.outcome).sort()).toEqual(['duplicate','inserted'])
    expect((await store.recordVerifiedEvent({ ...input, payloadDigest:'b'.repeat(64) })).outcome).toBe('conflict')
    expect((await pool.query("SELECT status,duplicate_count,conflict_count,last_conflicting_digest FROM blinkpay_webhook_events WHERE provider_event_id='evt-1'")).rows[0]).toMatchObject({ status:'quarantined', duplicate_count:'1', conflict_count:'1', last_conflicting_digest:'b'.repeat(64) })
    expect((await store.recordVerifiedEvent({ ...input, eventId:'missing-prod', referenceId:'missing' })).outcome).toBe('inserted')
    expect((await pool.query("SELECT context_key,synthetic,status FROM blinkpay_webhook_events WHERE provider_event_id='missing-prod'")).rows[0]).toMatchObject({ context_key:'production:unmatched',synthetic:false,status:'pending' })
    expect((await store.recordVerifiedEvent({ ...input, environment:'sandbox', eventId:'missing-sandbox', referenceId:'missing' })).outcome).toBe('inserted')
  })

  it('leases conditionally, rejects an old lease and atomically finalizes aggregate plus inbox', async () => {
    await seed()
    const store = createPostgresGivingLifecycleStore(pool)
    const inserted = await store.recordVerifiedEvent({ environment:'production',eventId:'evt-lease',eventType:'payment.completed',referenceType:'payment',referenceId:'pay-1',payloadDigest:'c'.repeat(64),payload:{},now:new Date() })
    const claims = await Promise.all([store.claim(inserted.eventId,new Date()),store.claim(inserted.eventId,new Date())])
    const first = claims.find(Boolean)!
    expect(claims.filter(Boolean)).toHaveLength(1)
    await pool.query("UPDATE blinkpay_webhook_events SET lease_expires_at=now()-interval '1 second' WHERE id=$1", [inserted.eventId])
    const reclaimed = await store.claim(inserted.eventId,new Date())
    expect(reclaimed?.leaseToken).not.toBe(first.leaseToken)
    const observation = { ...paymentProvenance('pay-1'),referenceType:'payment' as const,referenceId:'pay-1',providerStatus:'AcceptedSettlementCompleted',statusUpdatedAt:new Date(),verifiedAt:new Date() }
    expect(await store.finalize({ eventId:inserted.eventId,leaseToken:first.leaseToken,observation })).toBe(false)
    expect(await store.finalize({ eventId:inserted.eventId,leaseToken:reclaimed!.leaseToken,observation })).toBe(true)
    expect((await pool.query("SELECT g.status gift_status,e.status event_status FROM giving_gifts g JOIN blinkpay_webhook_events e ON e.id=$1 WHERE g.provider_payment_id='pay-1'",[inserted.eventId])).rows[0]).toMatchObject({ gift_status:'settled',event_status:'processed' })
    const stale = await store.recordVerifiedEvent({ environment:'production',eventId:'evt-stale',eventType:'payment.failed',referenceType:'payment',referenceId:'pay-1',payloadDigest:'e'.repeat(64),payload:{},now:new Date() })
    const staleClaim = await store.claim(stale.eventId,new Date())
    expect(await store.finalize({ eventId:stale.eventId,leaseToken:staleClaim!.leaseToken,observation:{ ...observation,providerStatus:'Failed',statusUpdatedAt:new Date(observation.statusUpdatedAt.getTime()-1000) } })).toBe(true)
    expect((await pool.query("SELECT status FROM giving_gifts WHERE provider_payment_id='pay-1'")).rows[0].status).toBe('settled')
  })

  it('rolls back inbox completion when aggregate finalization fails and retains shared job enums on down', async () => {
    await seed()
    const store = createPostgresGivingLifecycleStore(pool)
    const inserted = await store.recordVerifiedEvent({ environment:'production',eventId:'evt-fail',eventType:'payment.completed',referenceType:'payment',referenceId:'pay-1',payloadDigest:'d'.repeat(64),payload:{},now:new Date() })
    const claim = await store.claim(inserted.eventId,new Date())
    await pool.query("UPDATE blinkpay_webhook_events SET provider_reference_id='missing' WHERE id=$1", [inserted.eventId])
    await expect(store.finalize({ eventId:inserted.eventId,leaseToken:claim!.leaseToken,observation:{ referenceType:'payment',referenceId:'missing',providerStatus:'AcceptedSettlementCompleted',statusUpdatedAt:new Date(),verifiedAt:new Date(),paymentConsentId:null } })).resolves.toBe(true)
    expect((await pool.query('SELECT status,lease_token FROM blinkpay_webhook_events WHERE id=$1',[inserted.eventId])).rows[0]).toMatchObject({ status:'quarantined',lease_token:null })
    await pool.query("UPDATE blinkpay_webhook_events SET provider_reference_id=NULL,status='quarantined',lease_token=NULL,lease_expires_at=NULL WHERE id=$1",[inserted.eventId])
    await pool.query('UPDATE giving_gifts SET consent_id=NULL')
    await pool.query(GIVING_WEBHOOK_JOBS_DOWN_SQL)
    for (const slug of GIVING_WEBHOOK_JOB_SLUGS) expect((await pool.query('SELECT $1::enum_payload_jobs_task_slug value',[slug])).rows[0].value).toBe(slug)
  })

  it('handles equal-time conflicts, legal terminal transitions and payment cancellation', async () => {
    const seeded = await seed()
    const store = createPostgresGivingLifecycleStore(pool)
    const at = new Date('2026-08-15T12:00:00Z')
    const record = (eventId: string, referenceId = 'pay-1') => store.recordVerifiedEvent({ environment:'production',eventId,eventType:'payment.changed',referenceType:'payment',referenceId,payloadDigest:eventId.padEnd(64,'x'),payload:{},now:at })
    const first = await record('evt-terminal-1')
    const firstClaim = await store.claim(first.eventId,at)
    expect(await store.finalize({ eventId:first.eventId,leaseToken:firstClaim!.leaseToken,observation:{ ...paymentProvenance('pay-1'),referenceType:'payment',referenceId:'pay-1',providerStatus:'AcceptedSettlementCompleted',statusUpdatedAt:at,verifiedAt:at } })).toBe(true)
    const equal = await record('evt-terminal-2')
    const equalClaim = await store.claim(equal.eventId,at)
    expect(await store.finalize({ eventId:equal.eventId,leaseToken:equalClaim!.leaseToken,observation:{ ...paymentProvenance('pay-1'),referenceType:'payment',referenceId:'pay-1',providerStatus:'AcceptedSettlementCompleted',statusUpdatedAt:at,verifiedAt:at } })).toBe(true)
    expect((await pool.query('SELECT status FROM blinkpay_webhook_events WHERE id=$1',[equal.eventId])).rows[0].status).toBe('processed')
    const conflict = await record('evt-terminal-3')
    const conflictClaim = await store.claim(conflict.eventId,at)
    expect(await store.finalize({ eventId:conflict.eventId,leaseToken:conflictClaim!.leaseToken,observation:{ ...paymentProvenance('pay-1'),referenceType:'payment',referenceId:'pay-1',providerStatus:'Failed',statusUpdatedAt:at,verifiedAt:at } })).toBe(true)
    expect((await pool.query('SELECT status,last_error FROM blinkpay_webhook_events WHERE id=$1',[conflict.eventId])).rows[0]).toMatchObject({ status:'quarantined',last_error:'provider-observation-conflict' })
    const newer = await record('evt-terminal-4')
    const newerClaim = await store.claim(newer.eventId,new Date(at.getTime()+1000))
    await store.finalize({ eventId:newer.eventId,leaseToken:newerClaim!.leaseToken,observation:{ ...paymentProvenance('pay-1'),referenceType:'payment',referenceId:'pay-1',providerStatus:'Failed',statusUpdatedAt:new Date(at.getTime()+1000),verifiedAt:new Date(at.getTime()+1000) } })
    expect((await pool.query('SELECT status FROM giving_gifts WHERE id=$1',[seeded.giftId])).rows[0].status).toBe('settled')

    await pool.query(`INSERT INTO giving_gifts(context_key,environment,synthetic,checkout_id,giver_id,fund_id,fund_name,fund_code,fund_accounting_key,amount_minor,provider_payment_id,status) VALUES('production','production',false,$1,$2,1,'General','GEN','general',2500,'pay-cancel','pending')`,[seeded.checkoutId,seeded.giverId])
    await pool.query("UPDATE giving_gifts SET consent_id=$1 WHERE provider_payment_id='pay-cancel'",[seeded.consentId])
    const cancelled = await record('evt-cancelled','pay-cancel')
    const cancelledClaim = await store.claim(cancelled.eventId,at)
    await store.finalize({ eventId:cancelled.eventId,leaseToken:cancelledClaim!.leaseToken,observation:{ ...paymentProvenance('pay-cancel'),referenceType:'payment',referenceId:'pay-cancel',providerStatus:'Cancelled',statusUpdatedAt:at,verifiedAt:at } })
    expect((await pool.query("SELECT status FROM giving_gifts WHERE provider_payment_id='pay-cancel'")).rows[0].status).toBe('cancelled')
    const cancelledRegression = await record('evt-cancelled-regression','pay-cancel')
    const cancelledRegressionClaim = await store.claim(cancelledRegression.eventId,new Date(at.getTime()+1000))
    await store.finalize({ eventId:cancelledRegression.eventId,leaseToken:cancelledRegressionClaim!.leaseToken,observation:{ ...paymentProvenance('pay-cancel'),referenceType:'payment',referenceId:'pay-cancel',providerStatus:'AcceptedSettlementCompleted',statusUpdatedAt:new Date(at.getTime()+1000),verifiedAt:new Date(at.getTime()+1000) } })
    expect((await pool.query("SELECT status FROM giving_gifts WHERE provider_payment_id='pay-cancel'")).rows[0].status).toBe('cancelled')

    const consent = await pool.query<{id:number}>("UPDATE giving_consents SET provider_consent_id='consent-terminal',status='failed',provider_status='Failed',provider_status_updated_at=$2 WHERE id=$1 RETURNING id",[seeded.consentId,at])
    await pool.query(`INSERT INTO giving_schedules(context_key,environment,synthetic,checkout_id,giver_id,consent_id,provider_schedule_id,status,frequency,amount_minor,provider_status,provider_status_updated_at) VALUES('production','production',false,$1,$2,$3,'schedule-terminal','cancelled','monthly',2500,'Cancelled',$4)`,[seeded.checkoutId,seeded.giverId,consent.rows[0].id,at])
    for (const candidate of [
      { eventId:'evt-consent-terminal',eventType:'consent.changed',referenceType:'consent' as const,referenceId:'consent-terminal',providerStatus:'Authorised' },
      { eventId:'evt-schedule-terminal',eventType:'schedule.changed',referenceType:'schedule' as const,referenceId:'schedule-terminal',providerStatus:'active' },
    ]) {
      const event = await store.recordVerifiedEvent({ environment:'production',payloadDigest:candidate.eventId.padEnd(64,'z'),payload:{},now:at,...candidate })
      const lease = await store.claim(event.eventId,new Date(at.getTime()+1000))
      await store.finalize({ eventId:event.eventId,leaseToken:lease!.leaseToken,observation:{ referenceType:candidate.referenceType,referenceId:candidate.referenceId,providerStatus:candidate.providerStatus,statusUpdatedAt:new Date(at.getTime()+1000),verifiedAt:new Date(at.getTime()+1000) } })
    }
    expect((await pool.query("SELECT status FROM giving_consents WHERE provider_consent_id='consent-terminal'")).rows[0].status).toBe('failed')
    expect((await pool.query("SELECT status FROM giving_schedules WHERE provider_schedule_id='schedule-terminal'")).rows[0].status).toBe('cancelled')
  })

  it('marks an expired final-attempt lease dead and only selects nonterminal checkouts with provider IDs', async () => {
    const seeded = await seed()
    const store = createPostgresGivingLifecycleStore(pool)
    const exhausted = await store.recordVerifiedEvent({ environment:'production',eventId:'evt-exhausted',eventType:'payment.changed',referenceType:'payment',referenceId:'pay-1',payloadDigest:'f'.repeat(64),payload:{},now:new Date() })
    const claim = await store.claim(exhausted.eventId,new Date())
    await pool.query("UPDATE blinkpay_webhook_events SET attempt_count=8,lease_expires_at=now()-interval '1 second' WHERE id=$1",[exhausted.eventId])
    expect(await store.recoverableEventIds(new Date())).not.toContain(exhausted.eventId)
    expect((await pool.query('SELECT status,lease_token FROM blinkpay_webhook_events WHERE id=$1',[exhausted.eventId])).rows[0]).toMatchObject({ status:'dead',lease_token:null })

    await pool.query(`INSERT INTO giving_provider_operations(context_key,environment,synthetic,checkout_id,provider,action,logical_version,request_digest,correlation_key,request_id,idempotency_key,status,provider_id) VALUES('production','production',false,$1,'blinkpay','blinkpay.create-consent',1,'known','known','request-known-0001','idempotency-known-0001','succeeded','consent-known')`,[seeded.checkoutId])
    expect(await store.nonterminalCheckoutIdsWithProviderIds()).toEqual([seeded.checkoutId])
    await pool.query("UPDATE giving_checkouts SET status='completed' WHERE id=$1",[seeded.checkoutId])
    expect(await store.nonterminalCheckoutIdsWithProviderIds()).toEqual([])
    expect(claim).not.toBeNull()
  })
})
