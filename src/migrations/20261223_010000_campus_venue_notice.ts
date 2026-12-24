import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE campuses
      ADD COLUMN IF NOT EXISTS venue_notice_heading varchar,
      ADD COLUMN IF NOT EXISTS venue_notice_message varchar,
      ADD COLUMN IF NOT EXISTS venue_notice_directions_url varchar,
      ADD COLUMN IF NOT EXISTS venue_notice_visibility_from timestamp(3) with time zone,
      ADD COLUMN IF NOT EXISTS venue_notice_visibility_until timestamp(3) with time zone,
      ADD COLUMN IF NOT EXISTS venue_notice_visibility_from_tz block_visibility_timezone DEFAULT 'Pacific/Auckland',
      ADD COLUMN IF NOT EXISTS venue_notice_visibility_until_tz block_visibility_timezone DEFAULT 'Pacific/Auckland';

    UPDATE campuses SET
      venue_notice_heading = 'Sunday 27 December, 5:15 pm:',
      venue_notice_message = 'Unichurch meets at Maclaurin Chapel, 18 Princes Street.',
      venue_notice_directions_url = 'https://www.google.com/maps/dir/?api=1&destination=Maclaurin+Chapel,+18+Princes+Street,+Auckland',
      venue_notice_visibility_until = '2026-12-28T00:00:00+13:00'
    WHERE slug = 'unichurch' AND venue_notice_message IS NULL AND venue_notice_heading IS NULL
      AND now() < '2026-12-28T00:00:00+13:00'::timestamptz;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE campuses
      DROP COLUMN IF EXISTS venue_notice_heading,
      DROP COLUMN IF EXISTS venue_notice_message,
      DROP COLUMN IF EXISTS venue_notice_directions_url,
      DROP COLUMN IF EXISTS venue_notice_visibility_from,
      DROP COLUMN IF EXISTS venue_notice_visibility_until,
      DROP COLUMN IF EXISTS venue_notice_visibility_from_tz,
      DROP COLUMN IF EXISTS venue_notice_visibility_until_tz;
  `)
}
