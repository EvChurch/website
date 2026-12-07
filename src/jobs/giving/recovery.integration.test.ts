import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { recoverStalledGivingReconciliation, withGivingReconciliationLock } from './recovery'
import { beforeGivingReconciliationSchedule } from './index'

const url = process.env.GIVING_JOB_TEST_DATABASE_URL || process.env.GIVING_STRIPE_TEST_DATABASE_URL
const schema = `giving_job_test_${randomUUID().replaceAll('-', '')}`

describe.skipIf(!url)('interrupted giving reconciliation recovery', () => {
  let pool: Pool
  let admin: Pool
  beforeAll(async () => {
    const target = new URL(url!)
    const localHost = ['localhost', '127.0.0.1'].includes(target.hostname) || (!target.hostname && target.searchParams.get('host') === '/var/run/postgresql')
    const testDatabase = target.pathname.startsWith('/evchurch_dev_wt_') || target.pathname === '/giving_stripe_test'
    if (!localHost || !testDatabase) throw new Error('Use a local test database')
    admin = new Pool({ connectionString: url })
    await admin.query(`CREATE SCHEMA ${schema}`)
    pool = new Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 3 })
    await pool.query(`CREATE TABLE payload_jobs(id serial PRIMARY KEY, task_slug text, queue text DEFAULT 'giving-lifecycle', processing boolean DEFAULT true,
      completed_at timestamptz, has_error boolean DEFAULT false, error jsonb, wait_until timestamptz, updated_at timestamptz)`)
  })
  beforeEach(async () => { await pool.query('TRUNCATE payload_jobs') })
  afterAll(async () => {
    await pool?.end()
    if (admin) { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() }
  })

  it('unblocks scheduling after an interrupted worker, without changing live or unrelated jobs', async () => {
    await pool.query(`INSERT INTO payload_jobs(task_slug,updated_at) VALUES
      ('reconcileGivingLifecycle',now()-interval '36 days'),
      ('reconcileGivingLifecycle',now()-interval '29 minutes'),
      ('other',now()-interval '36 days');
      INSERT INTO payload_jobs(task_slug,updated_at,completed_at) VALUES ('reconcileGivingLifecycle',now()-interval '36 days',now())`)
    const result = await withGivingReconciliationLock(pool, recoverStalledGivingReconciliation)
    expect(result).toEqual({ acquired: true, value: 1 })
    const jobs = (await pool.query('SELECT processing,has_error,error FROM payload_jobs ORDER BY id')).rows
    expect(jobs[0]).toMatchObject({ processing: false, has_error: true, error: { cancelled: true } })
    expect(jobs.slice(1).every(job => job.processing && !job.has_error)).toBe(true)
    expect(await withGivingReconciliationLock(pool, recoverStalledGivingReconciliation)).toEqual({ acquired: true, value: 0 })
  })

  it('does not recover a slow live worker and releases its lock after failure', async () => {
    await pool.query("INSERT INTO payload_jobs(task_slug,updated_at) VALUES ('reconcileGivingLifecycle',now()-interval '36 days')")
    await expect(withGivingReconciliationLock(pool, async () => {
      expect(await withGivingReconciliationLock(pool, recoverStalledGivingReconciliation)).toEqual({ acquired: false })
      expect((await pool.query('SELECT processing FROM payload_jobs')).rows[0].processing).toBe(true)
      throw new Error('worker failed')
    })).rejects.toThrow('worker failed')
    expect(await withGivingReconciliationLock(pool, recoverStalledGivingReconciliation)).toEqual({ acquired: true, value: 1 })
  })

  it('recovers before the scheduler checks for active jobs and skips scheduling during a live run', async () => {
    await pool.query("INSERT INTO payload_jobs(task_slug,updated_at) VALUES ('reconcileGivingLifecycle',now()-interval '36 days')")
    const warn = vi.fn()
    const defaultBeforeSchedule = vi.fn(async () => {
      const active = await pool.query("SELECT count(*)::int count FROM payload_jobs WHERE task_slug='reconcileGivingLifecycle' AND completed_at IS NULL AND error IS NULL")
      return { shouldSchedule: active.rows[0].count === 0 }
    })
    const args = { defaultBeforeSchedule, req: { payload: { db: { pool }, logger: { warn } } } } as unknown as Parameters<typeof beforeGivingReconciliationSchedule>[0]
    await withGivingReconciliationLock(pool, async () => {
      expect(await beforeGivingReconciliationSchedule(args)).toEqual({ shouldSchedule: false })
      expect(defaultBeforeSchedule).not.toHaveBeenCalled()
    })
    expect(await beforeGivingReconciliationSchedule(args)).toEqual({ shouldSchedule: true })
    expect(defaultBeforeSchedule).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith({ category: 'giving-reconciliation-recovered', jobs: 1 })
  })
})
