import type { Pool, PoolClient } from 'pg'

const RECONCILIATION_LOCK = '6773458043034061101'

export async function withGivingReconciliationLock<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  let discard = false
  try {
    const lock = await client.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock($1) AS acquired', [RECONCILIATION_LOCK])
    if (!lock.rows[0]?.acquired) return { acquired: false } as const
    try {
      return { acquired: true, value: await work(client) } as const
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [RECONCILIATION_LOCK])
    }
  } catch (error) {
    discard = true
    throw error
  } finally {
    client.release(discard)
  }
}

export async function recoverStalledGivingReconciliation(client: PoolClient) {
  // Payload's default scheduler treats abandoned processing jobs as active forever.
  // The caller holds the same session lock as the worker, so even a slow live
  // reconciliation cannot be cancelled by this age check.
  const result = await client.query(`
    UPDATE payload_jobs
    SET processing=false,has_error=true,
        error='{"cancelled":true,"reason":"stale-giving-reconciliation"}'::jsonb,
        wait_until=NULL,updated_at=now()
    WHERE task_slug='reconcileGivingLifecycle' AND queue='giving-lifecycle'
      AND processing=true AND completed_at IS NULL
      AND updated_at < now() - interval '30 minutes'
    RETURNING id
  `)
  return result.rowCount ?? 0
}
