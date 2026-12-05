import { Client } from 'pg'
import { PgDialect } from '@payloadcms/db-postgres/drizzle/pg-core'
import type { SQL } from '@payloadcms/db-postgres/drizzle'
import { describe, expect, it } from 'vitest'
import { up, down } from '@/migrations/20261205_010000_event_gallery'

const url = process.env.EVENT_GALLERY_TEST_DATABASE_URL || process.env.GIVING_STRIPE_TEST_DATABASE_URL
const databaseTest = url ? describe : describe.skip

databaseTest('event gallery migration', () => {
  it('preserves ordered media, tolerates reapplication and rollback, and cascades only the deleted event', async () => {
    const target = new URL(url!)
    expect(target.pathname).toMatch(/test|_wt_/)
    expect(['localhost', '127.0.0.1', '']).toContain(target.hostname)
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
      await client.query('BEGIN')
      await client.query('CREATE SCHEMA event_gallery_migration_test; SET LOCAL search_path TO event_gallery_migration_test')
      await client.query('CREATE TABLE events (id integer PRIMARY KEY); CREATE TABLE media (id integer PRIMARY KEY); INSERT INTO events VALUES (1), (2); INSERT INTO media VALUES (10), (11)')
      const dialect = new PgDialect()
      const args = { db: { execute: (statement: SQL) => {
        const query = dialect.sqlToQuery(statement)
        return client.query(query.sql, query.params)
      } } } as unknown as Parameters<typeof up>[0]
      await up(args)
      await up(args)
      await client.query("INSERT INTO events_gallery_images VALUES (2,1,'second',11), (1,1,'first',10), (1,2,'other',10)")
      await down(args)
      expect((await client.query('SELECT image_id FROM events_gallery_images WHERE _parent_id=1 ORDER BY _order')).rows).toEqual([{ image_id: 10 }, { image_id: 11 }])
      await client.query('DELETE FROM events WHERE id=1')
      expect((await client.query('SELECT id FROM events_gallery_images')).rows).toEqual([{ id: 'other' }])
      await client.query('DELETE FROM media WHERE id=10')
      expect((await client.query('SELECT image_id FROM events_gallery_images')).rows).toEqual([{ image_id: null }])
    } finally {
      await client.query('ROLLBACK')
      await client.end()
    }
  })
})
