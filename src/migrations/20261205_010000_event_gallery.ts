import { sql, type MigrateDownArgs, type MigrateUpArgs } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "events_gallery_images" (
      "_order" integer NOT NULL,
      "_parent_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
      "id" varchar PRIMARY KEY NOT NULL,
      "image_id" integer REFERENCES "media"("id") ON DELETE set null
    );
    CREATE INDEX IF NOT EXISTS "events_gallery_images_order_idx" ON "events_gallery_images" ("_order");
    CREATE INDEX IF NOT EXISTS "events_gallery_images_parent_id_idx" ON "events_gallery_images" ("_parent_id");
    CREATE INDEX IF NOT EXISTS "events_gallery_images_image_idx" ON "events_gallery_images" ("image_id");
  `)
}

// Preserve editor-owned galleries if the application is rolled back.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`SELECT 1`)
}
