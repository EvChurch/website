import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ profile: vi.fn(), connect: vi.fn(), home: vi.fn(), rock: vi.fn() }))
vi.mock('@/auth/member-session', () => ({ getCurrentMemberProfile: mocks.profile }))
vi.mock('@/lib/members/data', () => ({ authorizeConnectGroupAttendanceLeader: mocks.connect, getLedConnectGroups: mocks.home }))
vi.mock('@/lib/rock-api', () => ({ rockFetchAll: mocks.rock }))

import { authorizeAttendanceLeader, getLedAttendanceGroups } from './attendance-access'

const profile = { personId: 42, name: 'Sample Leader', email: 'leader@example.com', photoUrl: null }
const connectGroup = { rockGroupId: 10, name: 'Wednesday Connect', isLeader: true }
const explore = { Id: 20, Name: 'Tuesday Explore', GroupTypeId: 63, IsActive: true, IsArchived: false }
const leader = { Id: 100, GroupId: 20, PersonId: 42, GroupMemberStatus: 1, IsArchived: false, GroupRole: { IsLeader: true } }
const roster = [{ ...leader, Person: { Id: 42, NickName: 'Sample', LastName: 'Leader' } }]

describe('attendance-only Explore access', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.profile.mockResolvedValue(profile)
    mocks.connect.mockResolvedValue({ access: 'denied' })
    mocks.home.mockResolvedValue({ profile, groups: [connectGroup], canAccessLeaderResources: true })
    mocks.rock.mockImplementation(async ({ endpoint, params }) => {
      if (endpoint === 'GroupTypes') return [{ Id: 63, TakesAttendance: true }]
      if (endpoint === 'Groups') return [explore]
      return params.$expand.includes('Person') ? roster : [leader]
    })
  })

  it('includes both led group types without changing Connect Group sync or resources', async () => {
    expect(await getLedAttendanceGroups()).toMatchObject({ groups: [{ rockGroupId: 20 }, { rockGroupId: 10 }] })
    expect(mocks.rock.mock.calls[0][0].params.$filter).toContain('PersonId eq 42')
  })

  it('keeps existing Connect authorization unchanged', async () => {
    const authorized = { access: 'granted', group: connectGroup, people: [] }
    mocks.connect.mockResolvedValue(authorized)
    expect(await authorizeAttendanceLeader(10)).toBe(authorized)
    expect(mocks.rock).not.toHaveBeenCalled()
  })

  it('grants only attendance for the exact actively led Explore group', async () => {
    expect(await authorizeAttendanceLeader(20)).toMatchObject({
      access: 'granted', attendanceOnly: true, group: { rockGroupId: 20 },
      people: [{ rockPersonId: 42, name: 'Sample Leader', avatarUrl: null, email: null, phones: [] }],
    })
    expect(mocks.rock.mock.calls[0][0].params.$filter).toContain('GroupId eq 20')
    expect(mocks.rock.mock.calls.at(-1)?.[0].params.$select).not.toMatch(/Email|Phone|Photo/u)
  })

  it.each([
    { ...leader, GroupRole: { IsLeader: false } },
    { ...leader, GroupMemberStatus: 0 },
    { ...leader, IsArchived: true },
    { ...leader, PersonId: 84 },
    { ...leader, GroupId: 30 },
  ])('denies ineligible leadership before fetching the roster', async membership => {
    mocks.rock.mockResolvedValue([membership])
    expect(await authorizeAttendanceLeader(20)).toEqual({ access: 'denied' })
    expect(mocks.rock).toHaveBeenCalledTimes(1)
  })

  it.each([
    { ...explore, IsActive: false },
    { ...explore, IsArchived: true },
    { ...explore, GroupTypeId: 99 },
    { ...explore, Id: 30 },
  ])('denies inactive, archived, unsupported and unrelated groups', async group => {
    mocks.rock.mockImplementation(async ({ endpoint }) => endpoint === 'GroupMembers' ? [leader] : endpoint === 'Groups' ? [group] : [{ Id: 63, TakesAttendance: true }])
    expect(await authorizeAttendanceLeader(20)).toEqual({ access: 'denied' })
    expect(mocks.rock.mock.calls.some(([args]) => args.params.$expand?.includes('Person'))).toBe(false)
  })

  it('denies a group type that no longer takes attendance', async () => {
    mocks.rock.mockImplementation(async ({ endpoint }) => endpoint === 'GroupMembers' ? [leader] : endpoint === 'Groups' ? [explore] : [{ Id: 63, TakesAttendance: false }])
    expect(await authorizeAttendanceLeader(20)).toEqual({ access: 'denied' })
  })

  it('fails closed if leadership is removed before the roster read', async () => {
    mocks.rock.mockImplementation(async ({ endpoint, params }) => endpoint === 'GroupTypes' ? [{ Id: 63, TakesAttendance: true }] : endpoint === 'Groups' ? [explore] : params.$expand.includes('Person') ? [{ ...roster[0], GroupRole: { IsLeader: false } }] : [leader])
    expect(await authorizeAttendanceLeader(20)).toEqual({ access: 'denied' })
  })

  it('never auto-selects the remaining Connect Group after an incomplete Rock read', async () => {
    mocks.rock.mockRejectedValue(new Error('unavailable'))
    expect(await getLedAttendanceGroups()).toMatchObject({ groups: [], attendanceUnavailable: true })
    expect(await authorizeAttendanceLeader(20)).toEqual({ access: 'denied' })
  })

  it('does not treat malformed leadership data as proof of only one eligible group', async () => {
    mocks.rock.mockResolvedValue([{ ...leader, GroupRole: undefined }])
    expect(await getLedAttendanceGroups()).toMatchObject({ groups: [], attendanceUnavailable: true })
  })

  it('requires website sign-in and rejects malformed IDs without Rock reads', async () => {
    mocks.connect.mockResolvedValue(null)
    expect(await authorizeAttendanceLeader(20)).toBeNull()
    expect(await authorizeAttendanceLeader(NaN)).toEqual({ access: 'denied' })
    expect(mocks.rock).not.toHaveBeenCalled()
  })
})
