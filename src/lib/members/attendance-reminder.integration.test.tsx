import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ connect: vi.fn(), home: vi.fn(), rock: vi.fn(), entry: vi.fn(), live: vi.fn(), load: vi.fn(), save: vi.fn(), ordered: vi.fn() }))
vi.mock('@/auth/member-session', () => ({ getCurrentMemberProfile: async () => ({ personId: 42 }) }))
vi.mock('@/lib/members/data', () => ({
  authorizeConnectGroupAttendanceLeader: mocks.connect,
  getLedConnectGroups: mocks.home,
  getMemberPortalHome: mocks.home,
}))
vi.mock('@/lib/rock-api', () => ({ rockFetchAll: mocks.rock }))
vi.mock('@/lib/members/attendance-entry', () => ({ getConnectGroupAttendanceEntry: mocks.entry, getLiveAttendanceWriteContext: mocks.live, loadConnectGroupAttendanceMeeting: mocks.load, saveConnectGroupAttendanceMeeting: mocks.save }))
vi.mock('@/lib/members/attendance-save-order', () => ({ orderedAttendanceSave: mocks.ordered }))
vi.mock('@/lib/missing-paths', () => ({ findMissingPathRedirect: vi.fn() }))
vi.mock('@/components/members/MemberPortalChrome', () => ({
  MemberPortalChrome: ({ children }: { children: React.ReactNode }) => children,
  memberConnectGroupHref: () => '/members/connect-groups/10',
}))
vi.mock('@/components/members/ConnectGroupAttendanceEditor', () => ({
  ConnectGroupAttendanceEditor: ({ rockGroupId, returnHref }: { rockGroupId: number; returnHref?: string }) => <div data-group={rockGroupId} data-return={returnHref}>Editor</div>,
}))
vi.mock('next/navigation', () => ({
  redirect: (href: string) => { throw new Error(`REDIRECT:${href}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
}))
import { proxy } from '@/proxy'
import Resolver from '@/app/(frontend)/members/connect-groups/attendance/page'
import AttendancePage from '@/app/(frontend)/members/connect-groups/[rockGroupId]/attendance/page'
import { saveAttendanceAction } from '@/app/(frontend)/members/connect-groups/[rockGroupId]/attendance/actions'

const connect = { rockGroupId: 10, name: 'Wednesday Connect', isLeader: true }
const leader = { Id: 100, GroupId: 20, PersonId: 42, GroupMemberStatus: 1, IsArchived: false, GroupRole: { IsLeader: true } }
const occurrence = '2026-12-15T19:15:00'
const meeting = { date: '2026-12-15', startDateTime: occurrence, scheduleId: 5, locationId: null, occurrenceId: null }
const saveInput = { meeting, requestId: '00000000-0000-4000-8000-000000000001', rosterIds: [42], edits: { marks: { 42: 'present' }, notes: 'Synthetic meeting' } }

describe('the leader reminder entry point, using synthetic groups and no production writes', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.home.mockResolvedValue({ profile: { personId: 42 }, groups: [connect], canAccessLeaderResources: true })
    mocks.connect.mockImplementation(async id => id === 10 ? { access: 'granted', group: connect, people: [], actorRockPersonId: 42 } : { access: 'denied' })
    mocks.rock.mockImplementation(async ({ endpoint, params }) => {
      if (endpoint === 'GroupTypes') return [{ Id: 63, TakesAttendance: true }]
      if (endpoint === 'Groups') return [{ Id: 20, Name: 'Tuesday Explore', GroupTypeId: 63, IsActive: true, IsArchived: false }]
      if (params.$expand.includes('Person')) return [{ ...leader, Person: { Id: 42, NickName: 'Sample', LastName: 'Leader' } }]
      return [leader]
    })
    mocks.entry.mockResolvedValue({ meetings: [meeting], selectedMeeting: { identity: meeting, notes: '', marks: {}, didNotMeet: false } })
    mocks.live.mockResolvedValue({ rosterRockPersonIds: [42] })
    mocks.load.mockResolvedValue({ identity: meeting, notes: '', marks: { 42: 'unrecorded' }, didNotMeet: false })
    mocks.save.mockResolvedValue({ status: 'saved' })
    mocks.ordered.mockImplementation(async ({ load, write, edits }) => write(await load(), edits))
  })

  it('takes an Explore reminder past the legacy redirect to its exact authorized editor', async () => {
    const response = await proxy(new NextRequest(`https://www.ev.church/page/368?GroupId=20&Occurrence=${occurrence}&rckipid=synthetic`))
    const destination = new URL(response.headers.get('location')!)
    expect(destination.pathname).toBe('/members/connect-groups/20/attendance')
    expect(destination.searchParams.has('rckipid')).toBe(false)
    const html = renderToStaticMarkup(await AttendancePage({ params: Promise.resolve({ rockGroupId: '20' }), searchParams: Promise.resolve({ Occurrence: destination.searchParams.get('Occurrence')! }) }))
    expect(html).toContain('Tuesday Explore')
    expect(html).toContain('data-group="20"')
    expect(html).not.toContain('data-group="10"')
    expect(html).toContain('data-return="/members/connect-groups/attendance"')
    expect(mocks.entry).toHaveBeenCalledWith(20, [42], undefined, occurrence)
  })

  it('keeps the existing chooser for a leader of Connect and Explore groups', async () => {
    const html = renderToStaticMarkup(await Resolver())
    expect(html).toContain('Choose a group')
    expect(html).toContain('href="/members/connect-groups/10/attendance"')
    expect(html).toContain('href="/members/connect-groups/20/attendance"')
  })

  it('retains the single-Connect-group redirect and editor', async () => {
    mocks.rock.mockResolvedValue([])
    await expect(Resolver()).rejects.toThrow('REDIRECT:/members/connect-groups/10/attendance')
    const html = renderToStaticMarkup(await AttendancePage({ params: Promise.resolve({ rockGroupId: '10' }) }))
    expect(html).toContain('data-group="10"')
    expect(html).not.toContain('data-return=')
  })

  it('never substitutes another group for a validly shaped but unauthorized reminder', async () => {
    const response = await proxy(new NextRequest('https://www.ev.church/page/368?GroupId=30'))
    expect(response.headers.get('location')).toContain('/30/attendance')
    await expect(AttendancePage({ params: Promise.resolve({ rockGroupId: '30' }) })).rejects.toThrow('NOT_FOUND')
    expect(mocks.entry).not.toHaveBeenCalled()
    expect(await saveAttendanceAction(30, saveInput)).toMatchObject({ status: 'rejected' })
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('uses the exact authorized Explore group for saves and rechecks its live leadership', async () => {
    expect(await saveAttendanceAction(20, saveInput)).toMatchObject({ status: 'saved' })
    expect(mocks.live).toHaveBeenCalledTimes(2)
    expect(mocks.live).toHaveBeenCalledWith(20, 42)
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ groupId: 20, roster: [{ rockPersonId: 42, state: 'present' }] }))
    expect(mocks.connect).toHaveBeenCalledTimes(2)
    expect(mocks.connect).toHaveBeenCalledWith(20)
  })

  it('rejects a foreign person edit even for an authorized Explore leader', async () => {
    expect(await saveAttendanceAction(20, { ...saveInput, edits: { marks: { 84: 'present' } } })).toMatchObject({ status: 'rejected' })
    expect(mocks.save).not.toHaveBeenCalled()
  })
})
