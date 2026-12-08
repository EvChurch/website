import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'

export const POST_APPRENTICE_GIVING_FUNDS_UP_SQL = `
ALTER TABLE giving_funds ADD COLUMN IF NOT EXISTS post_apprentice_related boolean NOT NULL DEFAULT false;
ALTER TABLE giving_funds ADD COLUMN IF NOT EXISTS bank_account_name varchar;
ALTER TABLE giving_funds ADD COLUMN IF NOT EXISTS bank_account_number varchar;
ALTER TABLE giving_funds ADD COLUMN IF NOT EXISTS bank_details_approved boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS giving_funds_post_apprentice_related_idx ON giving_funds(post_apprentice_related);
-- Preserve the known completed apprenticeship. Bank details remain empty/unapproved.
UPDATE giving_funds SET post_apprentice_related=true WHERE code='MANLONG';
`

export const POST_APPRENTICE_GIVING_FUNDS_DOWN_SQL = `
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM giving_funds WHERE post_apprentice_related OR bank_account_name IS NOT NULL OR bank_account_number IS NOT NULL) THEN
    RAISE EXCEPTION 'Retain the post-apprentice guard and stored bank details; review rollback before removing these fields';
  END IF;
END $$;
DROP INDEX IF EXISTS giving_funds_post_apprentice_related_idx;
ALTER TABLE giving_funds DROP COLUMN IF EXISTS bank_details_approved, DROP COLUMN IF EXISTS bank_account_number, DROP COLUMN IF EXISTS bank_account_name, DROP COLUMN IF EXISTS post_apprentice_related;
`

export async function up({ db }: MigrateUpArgs): Promise<void> { await db.execute(sql.raw(POST_APPRENTICE_GIVING_FUNDS_UP_SQL)) }
export async function down({ db }: MigrateDownArgs): Promise<void> { await db.execute(sql.raw(POST_APPRENTICE_GIVING_FUNDS_DOWN_SQL)) }
