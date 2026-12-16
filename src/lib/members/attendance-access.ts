import { getCurrentMemberProfile } from '@/auth/member-session'
import { rockFetchAll } from '@/lib/rock-api'
import {
  authorizeConnectGroupAttendanceLeader,
  getLedConnectGroups,
  type ConnectGroupAttendanceLeaderResult,
  type MemberGroupSummary,
  type MemberPortalHome,
} from './data'

// Explore groups take attendance in Rock, but are intentionally outside the
// public Connect Group/participant sync. Keep their access attendance-only.
const EXPLORE_GROUP_TYPE_ID = 63
const REQUEST = { retries: 0, timeoutMs: 8_000 } as const

interface Leadership {
  Id: number
  PersonId: number
  GroupId: number
  GroupMemberStatus: number
  IsArchived: boolean
  GroupRole?: { IsLeader?: boolean; Name?: string }
}

interface AttendanceGroup {
  Id: number
  Name: string
  GroupTypeId: number
  IsActive: boolean
  IsArchived: boolean
}

const positive = (value: number) => Number.isSafeInteger(value) && value > 0

async function exploreGroupsLedBy(personId: number, groupId?: number): Promise<AttendanceGroup[]> {
  const memberships = await rockFetchAll<Leadership>({
    endpoint: 'GroupMembers', getKey: member => member.Id,
    params: {
      $filter: `PersonId eq ${personId} and GroupMemberStatus eq 'Active' and IsArchived eq false and GroupRole/IsLeader eq true${groupId ? ` and GroupId eq ${groupId}` : ''}`,
      $expand: 'GroupRole',
      $select: 'Id,PersonId,GroupId,GroupMemberStatus,IsArchived,GroupRole/IsLeader',
      $orderby: 'Id',
    }, ...REQUEST,
  })
  if (memberships.some(member =>
    !positive(member.Id) || !positive(member.GroupId) || member.PersonId !== personId ||
    member.GroupMemberStatus !== 1 || member.IsArchived !== false || member.GroupRole?.IsLeader !== true ||
    (groupId !== undefined && member.GroupId !== groupId),
  )) throw new Error('Rock returned an incomplete leadership snapshot')
  const ids = [...new Set(memberships.map(member => member.GroupId))]
  if (ids.length === 0) return []
  const [types, groups] = await Promise.all([
    rockFetchAll<{ Id: number; TakesAttendance: boolean }>({
      endpoint: 'GroupTypes', getKey: type => type.Id,
      params: { $filter: `Id eq ${EXPLORE_GROUP_TYPE_ID}`, $select: 'Id,TakesAttendance' }, ...REQUEST,
    }),
    rockFetchAll<AttendanceGroup>({
      endpoint: 'Groups', getKey: group => group.Id,
      params: {
        $filter: `GroupTypeId eq ${EXPLORE_GROUP_TYPE_ID} and IsActive eq true and IsArchived eq false and (${ids.map(id => `Id eq ${id}`).join(' or ')})`,
        $select: 'Id,Name,GroupTypeId,IsActive,IsArchived', $orderby: 'Id',
      }, ...REQUEST,
    }),
  ])
  if (!types.some(type => type.Id === EXPLORE_GROUP_TYPE_ID && type.TakesAttendance === true)) return []
  return groups.filter(group => ids.includes(group.Id) && group.GroupTypeId === EXPLORE_GROUP_TYPE_ID &&
    group.IsActive === true && group.IsArchived === false && typeof group.Name === 'string' && group.Name.trim().length > 0)
}

function summary(group: AttendanceGroup): MemberGroupSummary {
  return {
    rockGroupId: group.Id, name: group.Name, isLeader: true, isCoach: false, isCoached: false, roleName: 'Leader',
    campusName: null, campusSlug: null, locationName: null, locationAddress: null,
  }
}

export async function getLedAttendanceGroups(): Promise<(MemberPortalHome & { attendanceUnavailable?: true }) | null> {
  const home = await getLedConnectGroups()
  if (!home) return null
  try {
    const explore = await exploreGroupsLedBy(home.profile.personId)
    return {
      ...home,
      groups: [...home.groups, ...explore.map(summary)].sort((a, b) => a.name.localeCompare(b.name)),
    }
  } catch {
    // An incomplete list must never auto-select a different group.
    return { ...home, groups: [], attendanceUnavailable: true }
  }
}

export type AttendanceLeaderResult = ConnectGroupAttendanceLeaderResult & { attendanceOnly?: true }

export async function authorizeAttendanceLeader(groupId: number): Promise<AttendanceLeaderResult | null> {
  if (!positive(groupId)) return { access: 'denied' }
  const connect = await authorizeConnectGroupAttendanceLeader(groupId)
  if (!connect || connect.access === 'granted') return connect
  const profile = await getCurrentMemberProfile({ persistLegacyProfile: true })
  if (!profile) return null
  try {
    const groups = await exploreGroupsLedBy(profile.personId, groupId)
    if (groups.length !== 1) return { access: 'denied' }
    // Fetch only the attendance roster, after the actor's exact leadership is verified.
    const members = await rockFetchAll<Leadership & { Person?: { Id: number; NickName?: string; FirstName?: string; LastName?: string } }>({
      endpoint: 'GroupMembers', getKey: member => member.Id,
      params: {
        $filter: `GroupId eq ${groupId} and GroupMemberStatus eq 'Active' and IsArchived eq false`,
        $expand: 'Person,GroupRole',
        $select: 'Id,PersonId,GroupId,GroupMemberStatus,IsArchived,Person/Id,Person/NickName,Person/FirstName,Person/LastName,GroupRole/IsLeader,GroupRole/Name',
        $orderby: 'Id',
      }, ...REQUEST,
    })
    if (members.some(member => member.GroupId !== groupId || member.GroupMemberStatus !== 1 || member.IsArchived !== false ||
      !positive(member.Id) || !positive(member.PersonId) || member.Person?.Id !== member.PersonId)) return { access: 'denied' }
    if (!members.some(member => member.PersonId === profile.personId && member.GroupRole?.IsLeader === true)) return { access: 'denied' }
    const people = members.map(member => ({
      rockPersonId: member.PersonId,
      name: `${member.Person?.NickName || member.Person?.FirstName || ''} ${member.Person?.LastName || ''}`.trim(),
      email: null, phones: [], avatarUrl: null,
      roleName: member.GroupRole?.Name || 'Member', isLeader: member.GroupRole?.IsLeader === true,
      isCurrentMember: member.PersonId === profile.personId,
    }))
    if (people.some(person => !person.name) || new Set(people.map(person => person.rockPersonId)).size !== people.length) return { access: 'denied' }
    return { access: 'granted', attendanceOnly: true, actorRockPersonId: profile.personId, group: summary(groups[0]), people }
  } catch {
    return { access: 'denied' }
  }
}
