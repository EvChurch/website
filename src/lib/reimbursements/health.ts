import type { Pool } from 'pg'

/** Read-only: safe for an independent uptime monitor, even when the job runner stops. */
export async function reimbursementEmailHealth(pool: Pick<Pool, 'query'>): Promise<boolean> {
  const result = await pool.query<{ unhealthy: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM reimbursement_email_deliveries
      WHERE state = 'failed'
        OR (state IN ('pending', 'sending') AND created_at < now() - interval '15 minutes')
    ) OR EXISTS (
      SELECT 1 FROM payload_jobs
      WHERE task_slug = 'reconcileReimbursementEmails' AND completed_at IS NULL
        AND (has_error = true OR (processing = true AND updated_at < now() - interval '30 minutes'))
    ) AS unhealthy
  `)
  return result.rows[0]?.unhealthy === false
}
