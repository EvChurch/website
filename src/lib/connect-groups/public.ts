import { unstable_cache } from 'next/cache'

import { CACHE_TAGS } from '@/lib/cache-tags'
import { getPayloadClient } from '@/lib/payload'

export interface PublicConnectGroup {
  id: number | string
  publicName: string
  rockGroupGuid: string
  campus: {
    name: string
    slug: string
  }
  meetingDay: number | null
  meetingTime: string | null
  scheduleText: string | null
}

function asPublicConnectGroup(value: unknown): PublicConnectGroup | null {
  if (!value || typeof value !== 'object') return null
  const group = value as Record<string, unknown>
  const campus = group.campus
  if (!campus || typeof campus !== 'object') return null

  const campusRecord = campus as Record<string, unknown>
  if (
    typeof group.id !== 'number' &&
    typeof group.id !== 'string'
  ) return null
  if (
    typeof group.rockGroupGuid !== 'string' ||
    typeof campusRecord.name !== 'string' ||
    typeof campusRecord.slug !== 'string'
  ) return null

  const meetingDay =
    typeof group.meetingDay === 'number' &&
    Number.isInteger(group.meetingDay) &&
    group.meetingDay >= 0 && group.meetingDay <= 6
      ? group.meetingDay
      : null
  const meetingTime = typeof group.meetingTime === 'string' &&
    /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u.test(group.meetingTime)
    ? group.meetingTime.slice(0, 5)
    : null
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const hour = meetingTime ? Number(meetingTime.slice(0, 2)) : null
  const timeLabel = meetingTime && hour !== null
    ? `${hour % 12 || 12}:${meetingTime.slice(3)} ${hour < 12 ? 'AM' : 'PM'}`
    : null

  return {
    id: group.id,
    // Rock names, descriptions and friendly schedule text can identify leaders.
    // Use only campus and validated structured schedule fields while policy is reviewed.
    publicName: `${campusRecord.name} Connect Group`,
    rockGroupGuid: group.rockGroupGuid.toLowerCase(),
    campus: {
      name: campusRecord.name,
      slug: campusRecord.slug,
    },
    meetingDay,
    meetingTime,
    scheduleText: meetingDay === null ? null : `${days[meetingDay]}${timeLabel ? ` at ${timeLabel}` : ''}`,
  }
}

async function fetchPublicConnectGroups(): Promise<PublicConnectGroup[]> {
  const payload = await getPayloadClient()
  const result = await payload.find({
    collection: 'connect-groups',
    depth: 1,
    limit: 500,
    pagination: false,
    select: {
      rockGroupGuid: true,
      campus: true,
      meetingDay: true,
      meetingTime: true,
    },
    populate: { campuses: { name: true, slug: true } },
    overrideAccess: true,
    where: { and: [{ isActive: { equals: true } }, { isPublic: { equals: true } }] },
  })

  return result.docs
    .map(asPublicConnectGroup)
    .filter((group): group is PublicConnectGroup => group !== null)
    .sort((a, b) =>
      a.campus.name.localeCompare(b.campus.name) ||
      (a.meetingDay ?? 7) - (b.meetingDay ?? 7) ||
      (a.meetingTime ?? '').localeCompare(b.meetingTime ?? '') ||
      a.publicName.localeCompare(b.publicName),
    )
}

export const getPublicConnectGroups = unstable_cache(
  fetchPublicConnectGroups,
  ['public-connect-groups-v4-privacy'],
  { tags: [CACHE_TAGS.connectGroups], revalidate: 300 },
)
