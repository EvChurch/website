import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'

export const GIVING_FUND_GENDER_UP_SQL = `
DO $$ BEGIN
  CREATE TYPE "public"."enum_giving_funds_gender" AS ENUM ('male', 'female', 'unspecified');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
ALTER TABLE giving_funds ADD COLUMN IF NOT EXISTS gender "public"."enum_giving_funds_gender" DEFAULT 'unspecified';
-- Man Long's gender was confirmed by Tatai.
UPDATE giving_funds SET gender='male' WHERE code='MANLONG' AND (gender IS NULL OR gender='unspecified');
`

export async function up({ db }: MigrateUpArgs): Promise<void> { await db.execute(sql.raw(GIVING_FUND_GENDER_UP_SQL)) }
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE giving_funds DROP COLUMN IF EXISTS gender; DROP TYPE IF EXISTS "public"."enum_giving_funds_gender";`)
}
