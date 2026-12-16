import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  unstableCache: vi.fn((callback: unknown) => callback),
}))

vi.mock('next/cache', () => ({ unstable_cache: mocks.unstableCache }))

vi.mock('@/lib/payload', () => ({
  getPayloadClient: vi.fn(async () => ({ find: mocks.find })),
}))

import sitemap from './sitemap'
import { getSitemapSections } from '@/lib/sitemap'
import SitemapPage from './(frontend)/sitemap/page'
import { renderToStaticMarkup } from 'react-dom/server'

describe('sitemap', () => {
  beforeEach(() => {
    mocks.find.mockReset()
    mocks.find.mockImplementation(async ({ collection }: { collection: string }) => ({
      docs:
        collection === 'pages'
          ? [
              { title: 'Help', slug: 'help' },
              { title: 'Connect Groups', slug: 'connect-groups' },
              { title: 'Help article', slug: 'help/claim-an-expense' },
              { title: 'Home', slug: 'home', updatedAt: '2026-08-01T00:00:00.000Z' },
              { title: 'Next Steps', slug: 'next-steps', updatedAt: '2026-08-02T00:00:00.000Z' },
              { title: 'About', slug: 'about', updatedAt: '2026-08-03T00:00:00.000Z' },
              { title: 'Give', slug: 'give', updatedAt: '2026-08-04T00:00:00.000Z' },
              { title: 'Privacy Policy', slug: 'privacy', updatedAt: '2026-08-05T00:00:00.000Z' },
              { title: 'Terms of Service', slug: 'terms', updatedAt: '2026-08-06T00:00:00.000Z' },
            ]
          : [],
    }))
  })

  it('omits retired pages while retaining published home and child page URLs', async () => {
    const routes = await sitemap()
    const urls = routes.map(({ url }) => url)

    expect(urls).toContain('https://www.ev.church')
    expect(urls).toContain('https://www.ev.church/about')
    expect(urls).toContain('https://www.ev.church/sitemap')
    expect(urls).toContain('https://www.ev.church/privacy')
    expect(urls).toContain('https://www.ev.church/terms')
    expect(urls).not.toContain('https://www.ev.church/connect-groups')
    expect(urls).not.toContain('https://www.ev.church/next-steps')
    expect(urls.some(url => url.startsWith('https://www.ev.church/help'))).toBe(false)
    expect(urls).toContain('https://www.ev.church/give')
  })

  it('omits Connect Groups from the shared source and rendered HTML sitemap', async () => {
    const sections = await getSitemapSections()
    expect(sections.flatMap(section => section.links).map(link => link.url))
      .not.toContain('https://www.ev.church/connect-groups')
    expect(renderToStaticMarkup(await SitemapPage())).not.toContain('/connect-groups')
  })

  it('uses all source tags and a short fallback for mixed sitemap content', () => {
    expect(mocks.unstableCache).toHaveBeenCalledWith(
      expect.any(Function),
      ['public-sitemap-sections-v2-privacy'],
      {
        tags: [
          'pages',
          'campuses',
          'events',
          'blog-posts',
          'sermons',
          'sermon-series',
          'speakers',
          'topics',
          'scriptures',
        ],
        revalidate: 300,
      },
    )

    const source = readFileSync(join(process.cwd(), 'src/app/sitemap.ts'), 'utf8')
    expect(source).toContain('export const revalidate = 300')
    expect(source).not.toContain("export const dynamic = 'force-dynamic'")
  })

  it('uses real modification dates and omits dates for entries without one', async () => {
    const routes = await sitemap()
    expect(routes.find(({ url }) => url === 'https://www.ev.church/about')?.lastModified).toEqual(new Date('2026-08-03T00:00:00.000Z'))
    expect(routes.find(({ url }) => url === 'https://www.ev.church/events')?.lastModified).toBeUndefined()
    expect(routes.find(({ url }) => url === 'https://www.ev.church/sitemap')?.lastModified).toBeUndefined()
  })
})
