import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { access } from 'node:fs/promises'
import path from 'node:path'
import Markdown from 'react-markdown'
import { reimbursementViewPaths } from '@/lib/reimbursements/paths'
import { helpArticles } from '../../../content/help/articles'
import { listHelpArticles, searchHelpArticles } from './content'

const auth = vi.hoisted(() => ({ member: vi.fn() }))
vi.mock('@/auth/member-session', () => ({ getCurrentMemberProfile: auth.member }))
vi.mock('@/components/help/HelpSupport', () => ({ HelpSupport: () => null }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND') },
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) },
}))
import { canReadMemberHelp } from './access'
import HelpArticlePage, { generateMetadata } from '@/app/(frontend)/help/[slug]/page'
import { metadata } from '@/app/(frontend)/help/layout'

const originalLength = helpArticles.length
afterEach(() => { helpArticles.splice(originalLength); auth.member.mockReset() })

describe('help content and access', () => {
  it('loads the registered guides with unique URLs and valid help links and images', async () => {
    const articles = await listHelpArticles(true)
    expect(new Set(articles.map(article => article.slug)).size).toBe(helpArticles.length)
    expect(articles.map(article => article.audience)).toEqual(expect.arrayContaining(['Claimants', 'Purpose approvers', 'Finance', 'Givers']))
    for (const article of articles) {
      expect(article.body).toContain('## ')
      const links = [...article.body.matchAll(/(?<!!)\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1])
      for (const link of links) expect(['/connect-groups', '/contact?topic=connect-groups', '/contact', '/members/my-service', '/members/courses', '/members/courses/faithful-with-money', '/generosity/calculator', '/give', '/one-off-giving', '/members/giving', '/members/connect-groups/attendance', '/admin', '/api/admin/giving/export', '/api/v1/docs', '/api/v1/openapi.json', ...Object.values(reimbursementViewPaths), ...helpArticles.map(item => `/help/${item.slug}`)]).toContain(link)
      const images = [...article.body.matchAll(/!\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1])
      if (article.topic==='Reimbursements') expect(images.length).toBeGreaterThan(0)
      for (const image of images) {
        expect(image).toMatch(/^\/images\/help\/[a-z-]+\.png$/)
        await expect(access(path.join(process.cwd(), 'public', image))).resolves.toBeUndefined()
      }
    }
  })
  it.each(helpArticles.filter(article => article.topic === 'Reimbursements'))('links directly to reimbursements throughout $slug', async ({ slug }) => {
    auth.member.mockResolvedValue({ personId: 1 })
    const page = await HelpArticlePage({ params: Promise.resolve({ slug }) })
    const markup = renderToStaticMarkup(page)
    expect(markup).toContain('href="/members/reimbursements"')
    expect(markup).not.toContain('href="/reimbursement"')
    for (const article of helpArticles.filter(article => article.topic === 'Reimbursements')) expect(markup).toContain(`href="/help/${article.slug}"`)
  })
  it('searches full article text and combines topic and audience filters', async () => {
    const articles = await listHelpArticles(true)
    expect(searchHelpArticles(articles, 'CAMERA').map(article => article.slug)).toEqual(['claim-an-expense'])
    expect(searchHelpArticles(articles, 'confirm payment', 'Reimbursements', 'Finance').map(article => article.slug)).toEqual(['finance-reimbursements'])
    expect(searchHelpArticles(articles, 'camera', '', 'Finance')).toEqual([])
    expect(searchHelpArticles(articles, 'no-such-answer')).toEqual([])
  })
  it('finds the serving guide in member search and links to My Service', async () => {
    expect(searchHelpArticles(await listHelpArticles(true), 'Select all', 'Serving').map(article => article.slug)).toEqual(['schedule-unavailability'])
    auth.member.mockResolvedValue({ personId: 1 })
    const markup = renderToStaticMarkup(await HelpArticlePage({ params: Promise.resolve({ slug: 'schedule-unavailability' }) }))
    expect(markup).toContain('href="/members/my-service"')
    expect(markup).toContain('Open My Service')
    expect(markup).toContain('Serving teams')
  })
  it('does not read or expose restricted content in public search or metadata', async () => {
    helpArticles.push({ slug: 'internal-only', title: 'Private operational detail', description: 'Private description', audience: 'Finance', topic: 'Internal', access: 'members' })
    const publicArticles = await listHelpArticles(false)
    expect(searchHelpArticles(publicArticles, 'private operational detail')).toEqual([])
    expect(publicArticles.some(article => article.slug === 'internal-only')).toBe(false)
    expect(await generateMetadata({ params: Promise.resolve({ slug: 'internal-only' }) })).toEqual({ title: 'Help' })
    auth.member.mockResolvedValue(null)
    await expect(HelpArticlePage({ params: Promise.resolve({ slug: 'internal-only' }) })).rejects.toThrow('REDIRECT:/auth/login?returnTo=%2Fhelp%2Finternal-only')
    auth.member.mockResolvedValue({ personId: 1 })
    expect(await canReadMemberHelp()).toBe(true)
  })
  it.each(helpArticles.filter(article => article.access === 'members'))('keeps internal $slug out of public search and behind member sign-in', async ({ slug }) => {
    expect((await listHelpArticles(false)).some(article => article.slug === slug)).toBe(false)
    expect(await generateMetadata({ params: Promise.resolve({ slug }) })).toEqual({ title: 'Help' })
    auth.member.mockResolvedValue(null)
    await expect(HelpArticlePage({ params: Promise.resolve({ slug }) })).rejects.toThrow(`REDIRECT:/auth/login?returnTo=%2Fhelp%2F${slug}`)
  })
  it('does not make authentication a dependency of public-only help', async () => {
    await HelpArticlePage({params:Promise.resolve({slug:'giving-and-payment-methods'})})
    expect(auth.member).not.toHaveBeenCalled()
  })
  it('finds and renders the public Connect Group registration guide without sign-in', async () => {
    expect(searchHelpArticles(await listHelpArticles(false), 'leader names').map(article => article.slug))
      .toEqual(['join-a-connect-group'])
    const markup = renderToStaticMarkup(await HelpArticlePage({ params: Promise.resolve({ slug: 'join-a-connect-group' }) }))
    expect(markup).toContain('href="/connect-groups"')
    expect(markup).toContain('I’ve completed Newish')
    expect(auth.member).not.toHaveBeenCalled()
  })
  it('returns not found for uncatalogued paths before reading any file', async () => {
    await expect(HelpArticlePage({ params: Promise.resolve({ slug: '../../AGENTS' }) })).rejects.toThrow('NOT_FOUND')
  })
  it('disables indexing and renders Markdown without executable HTML or URLs', () => {
    expect(metadata?.robots).toMatchObject({ index: false, follow: false, googleBot: { index: false, follow: false } })
    const html = renderToStaticMarkup(<Markdown skipHtml>{'<script>alert(1)</script>\n\n[bad](javascript:alert)\n\n**Safe instructions**'}</Markdown>)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('<strong>Safe instructions</strong>')
  })
})
