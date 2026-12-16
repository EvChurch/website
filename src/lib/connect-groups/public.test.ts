import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConnectGroupsBlockComponent } from '@/components/blocks/ConnectGroupsBlockComponent'

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  unstableCache: vi.fn((callback: unknown) => callback),
}))

vi.mock('next/cache', () => ({ unstable_cache: mocks.unstableCache }))
vi.mock('@/lib/payload', () => ({
  getPayloadClient: vi.fn(async () => ({ find: mocks.find })),
}))

import { getPublicConnectGroups } from './public'

describe('public Connect Groups', () => {
  beforeEach(() => mocks.find.mockReset())

  it('returns active populated groups in campus and schedule order', async () => {
    mocks.find.mockResolvedValue({
      docs: [
        {
          id: 2,
          name: 'North evening group',
          publicName: '',
          rockGroupGuid: 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
          campus: { name: 'North', slug: 'north' },
          leaders: [{ name: 'North Leader', email: 'private@example.com', photoId: null }],
          meetingDay: 2,
          meetingTime: '19:00:00',
          scheduleText: 'Tuesday at 7:00 PM',
        },
        {
          id: 1,
          name: 'Central group',
          publicName: 'Epsom',
          rockGroupGuid: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
          campus: { name: 'Central', slug: 'central' },
          leaders: [{ name: 'Central Leader', email: 'private@example.com', photoId: 42 }],
          meetingDay: 3,
          meetingTime: '19:00:00',
          scheduleText: 'Wednesday at 7:00 PM',
        },
      ],
    })

    await expect(getPublicConnectGroups()).resolves.toEqual([
      expect.objectContaining({
        publicName: 'Central Connect Group',
        rockGroupGuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        scheduleText: 'Wednesday at 7:00 PM',
      }),
      expect.objectContaining({
        publicName: 'North Connect Group',
        rockGroupGuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        scheduleText: 'Tuesday at 7:00 PM',
      }),
    ])
    expect(mocks.find).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'connect-groups',
      select: { rockGroupGuid: true, campus: true, meetingDay: true, meetingTime: true },
      populate: { campuses: { name: true, slug: true } },
      where: { and: [{ isActive: { equals: true } }, { isPublic: { equals: true } }] },
    }))
  })

  it('allowlists public props even if the data source returns identifying free text', async () => {
    mocks.find.mockResolvedValue({ docs: [{
      id: 1,
      rockGroupGuid: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      name: 'Private fixture leader group',
      publicName: 'Private fixture leader home',
      leaders: [{ name: 'Private fixture leader', photoId: 42 }],
      scheduleText: 'Meet Private fixture leader',
      meetingDay: 2,
      meetingTime: 'Private fixture leader',
      campus: { name: 'Central', slug: 'central', privateField: 'Private fixture leader' },
    }] })
    const groups = await getPublicConnectGroups()
    expect(groups).toEqual([{
      id: 1,
      rockGroupGuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      publicName: 'Central Connect Group',
      campus: { name: 'Central', slug: 'central' },
      meetingDay: 2, meetingTime: null, scheduleText: 'Tuesday',
    }])
    expect(JSON.stringify(groups)).not.toMatch(/Private fixture|photoId|avatar|leaders/u)
    const block = await ConnectGroupsBlockComponent({})
    // The server-to-client element includes the finder props as well as rendered HTML.
    expect(JSON.stringify(block)).not.toMatch(/Private fixture|photoId|avatar|leaders/u)
    const html = renderToStaticMarkup(block)
    expect(html).not.toMatch(/Private fixture|PhotoId|GetAvatar|<img/u)
    expect(html).toContain('Central Connect Group')
    expect(html).toContain('launcher=connect-group')
    expect(html).toContain('groupGuid=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  })

  it('uses a fresh cache namespace rather than reusing identity-bearing entries', () => {
    expect(mocks.unstableCache).toHaveBeenCalledWith(
      expect.any(Function), ['public-connect-groups-v4-privacy'],
      { tags: ['connect-groups'], revalidate: 300 },
    )
  })
})
