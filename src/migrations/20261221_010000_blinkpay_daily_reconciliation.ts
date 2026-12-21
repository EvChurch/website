import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'

export const BLINKPAY_DAILY_RECONCILIATION_UP_SQL = `
ALTER TABLE giving_schedules ADD COLUMN IF NOT EXISTS blinkpay_reconcile_attempted_at timestamptz;
`

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql.raw(BLINKPAY_DAILY_RECONCILIATION_UP_SQL))
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE giving_schedules DROP COLUMN IF EXISTS blinkpay_reconcile_attempted_at;`)
}
