import { getPayloadClient } from '@/lib/payload'
import type { PayloadMediaImage } from '@/lib/payload-media'
import { unstable_cache } from 'next/cache'
import { cache } from 'react'
import { aucklandDate, hasEventEnded } from '@/lib/event-timing'
import { CACHE_TAGS } from '@/lib/cache-tags'

export type RegistrationStatus = 'open' | 'full' | 'closed' | 'coming-soon' | null

export interface PublicEvent {
  id: number | string
  rockEventId?: number
  title: string
  slug: string
  summary: unknown
  websiteSummary?: unknown
  image: unknown
  galleryImages?: Array<{ id?: string | null; image: number | string | PayloadMediaImage }> | null
  startDate: string | null
  endDate: string | null
  scheduledOccurrences?: Array<{ startDate: string; endDate: string | null }> | null
  campus: unknown
  location: { name?: string | null; address?: string | null } | null
  contactPerson: {
    name?: string | null
    email?: string | null
    phone?: string | null
  } | null
  registrationUrl: string | null
  registrationStatus: RegistrationStatus
  featured: boolean | null
  updatedAt: string
}

export interface PublicCampus {
  name: string
  slug: string
  address?: {
    street?: string | null
    city?: string | null
    postalCode?: string | null
  } | null
}

export type PublicMedia = PayloadMediaImage

const AUCKLAND_TIME_ZONE = 'Pacific/Auckland'

export function resolveEventContent(event: PublicEvent): PublicEvent {
  if (event.websiteSummary == null) return event

  return {
    ...event,
    summary: event.websiteSummary,
  }
}

function asPublicEvent(value: unknown): PublicEvent {
  return resolveEventContent(value as PublicEvent)
}

async function fetchAllEvents(): Promise<PublicEvent[]> {
  const payload = await getPayloadClient()
  const result = await payload.find({
    collection: 'events',
    depth: 1,
    limit: 500,
    sort: 'startDate',
  })

  return result.docs.map(asPublicEvent)
}

export const getAllEvents = unstable_cache(
  fetchAllEvents,
  ['public-events'],
  { tags: [CACHE_TAGS.events], revalidate: 300 },
)

export async function getUpcomingEvents(campusSlug?: string): Promise<PublicEvent[]> {
  const events = filterUpcomingEvents(await getAllEvents())
  if (!campusSlug) return events
  return filterEventsByCampus(events, campusSlug)
}

async function fetchEventBySlug(slug: string): Promise<PublicEvent | null> {
  const payload = await getPayloadClient()
  const result = await payload.find({
    collection: 'events',
    depth: 1,
    limit: 1,
    where: { slug: { equals: slug } },
  })

  return result.docs[0] ? asPublicEvent(result.docs[0]) : null
}

const getCachedEventBySlug = unstable_cache(
  fetchEventBySlug,
  ['public-event-by-slug'],
  { tags: [CACHE_TAGS.events], revalidate: 300 },
)

export const getEventBySlug = cache(getCachedEventBySlug)

export function filterUpcomingEvents(
  events: PublicEvent[],
  now = new Date(),
): PublicEvent[] {
  return events
    .filter((event) => Boolean(event.startDate) && !isPastEvent(event, now))
    .sort((a, b) => dateValue(a.startDate) - dateValue(b.startDate))
}

export function filterEventsByCampus(
  events: PublicEvent[],
  campusSlug: string,
): PublicEvent[] {
  return events.filter((event) => {
    const eventCampusSlug = getCampusSlug(event)
    return eventCampusSlug === null || eventCampusSlug === campusSlug
  })
}

export function selectFeaturedEvent(events: PublicEvent[]): PublicEvent | null {
  return (
    events.find((event) => event.featured) ??
    events.find((event) => event.slug === 'explaining-christianity') ??
    null
  )
}

export function prepareEventsListing(
  events: PublicEvent[],
  campusSlug?: string,
): { featured: PublicEvent | null; remaining: PublicEvent[] } {
  const featured = selectFeaturedEvent(events)
  const visibleEvents = campusSlug ? filterEventsByCampus(events, campusSlug) : events

  return {
    featured,
    remaining: featured
      ? visibleEvents.filter((event) => event.id !== featured.id)
      : visibleEvents,
  }
}

export function isPastEvent(event: PublicEvent, now = new Date()): boolean {
  return hasEventEnded(event, now)
}

export function getCampusSlug(event: PublicEvent): string | null {
  if (!event.campus || typeof event.campus !== 'object') return null
  const campus = event.campus as Partial<PublicCampus>
  return typeof campus.slug === 'string' ? campus.slug : null
}

export function getCampusName(event: PublicEvent): string | null {
  if (!event.campus || typeof event.campus !== 'object') return null
  const campus = event.campus as Partial<PublicCampus>
  return typeof campus.name === 'string' ? campus.name : null
}

export function getCampusAddress(event: PublicEvent): string | null {
  if (!event.campus || typeof event.campus !== 'object') return null
  const campus = event.campus as Partial<PublicCampus>
  const address = campus.address
  if (!address) return null

  const parts = [address.street, address.city, address.postalCode]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))

  return parts.length > 0 ? parts.join(', ') : null
}

export function getDisplayLocation(event: PublicEvent): string | null {
  const campus = getCampusName(event)
  const location = event.location?.name?.trim() || null
  if (!location) return campus
  if (!campus) return location

  const normalizedCampus = campus.toLowerCase().replace(/[^a-z0-9]/g, '')
  const normalizedLocation = location.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (
    normalizedLocation === normalizedCampus ||
    normalizedLocation === `evchurch${normalizedCampus}`
  ) {
    return location
  }

  return `${campus} · ${location}`
}

export function getEventImage(event: PublicEvent): PublicMedia | null {
  if (!event.image || typeof event.image !== 'object') return null
  const media = event.image as PublicMedia
  return media.url ? media : null
}

export function getRegistrationHref(event: PublicEvent): string | null {
  if (event.registrationStatus !== 'open' || !event.registrationUrl) return null

  try {
    const url = new URL(event.registrationUrl)
    return url.protocol === 'https:' &&
      (url.hostname === 'rock.ev.church' || url.hostname === 'registration.ev.church')
      ? url.toString()
      : null
  } catch {
    return null
  }
}

export function getEmbeddedRegistrationHref(event: PublicEvent): string | null {
  const href = getRegistrationHref(event)
  if (!href) return null

  return new URL(href).hostname === 'registration.ev.church' ? href : null
}

function scheduledDays(event: PublicEvent): Array<{ startDate: string; endDate: string | null }> {
  if (!Array.isArray(event.scheduledOccurrences)) return []
  const seen = new Set<string>()
  return event.scheduledOccurrences
    .filter((occurrence) => occurrence && typeof occurrence.startDate === 'string' &&
      Number.isFinite(new Date(occurrence.startDate).getTime()))
    .slice().sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
    .filter((occurrence) => {
      const day = aucklandDate(occurrence.startDate)
      if (seen.has(day)) return false
      seen.add(day)
      return true
    })
}

export function formatEventDate(event: PublicEvent): string {
  const days = scheduledDays(event)
  if (days.length > 1) {
    const times = days.map((day) => formatEventTime({ ...event, ...day, scheduledOccurrences: null }))
    if (new Set(times).size === 1 && days.every((day) => !day.endDate ||
      aucklandDate(day.startDate) === aucklandDate(day.endDate))) {
      return `${formatEventDay(event)}, ${times[0]}`
    }
    return days.map((day) => formatEventDate({ ...event, ...day, scheduledOccurrences: null })).join('; ')
  }
  if (!event.startDate) return 'Date to be confirmed'

  const start = new Date(event.startDate)
  const end = event.endDate ? new Date(event.endDate) : null
  const date = new Intl.DateTimeFormat('en-NZ', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: AUCKLAND_TIME_ZONE,
  }).format(start)
  const startTime = new Intl.DateTimeFormat('en-NZ', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: AUCKLAND_TIME_ZONE,
  }).format(start)

  if (!end) return `${date} at ${startTime}`

  const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone: AUCKLAND_TIME_ZONE }).format(start)
    === new Intl.DateTimeFormat('en-CA', { timeZone: AUCKLAND_TIME_ZONE }).format(end)
  if (!sameDay) {
    const endDate = new Intl.DateTimeFormat('en-NZ', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      timeZone: AUCKLAND_TIME_ZONE,
    }).format(end)
    const endTime = new Intl.DateTimeFormat('en-NZ', {
      hour: 'numeric', minute: '2-digit', timeZone: AUCKLAND_TIME_ZONE,
    }).format(end)
    return `${date}, ${startTime} – ${endDate}, ${endTime}`
  }

  const endTime = new Intl.DateTimeFormat('en-NZ', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: AUCKLAND_TIME_ZONE,
  }).format(end)
  return `${date}, ${startTime}–${endTime}`
}

export function formatEventDay(event: PublicEvent): string {
  const days = scheduledDays(event)
  if (days.length > 1) {
    const groups: Array<{ month: string; days: string[] }> = []
    for (const day of days) {
      const month = new Intl.DateTimeFormat('en-NZ', {
        month: 'long', year: 'numeric', timeZone: AUCKLAND_TIME_ZONE,
      }).format(new Date(day.startDate))
      const number = new Intl.DateTimeFormat('en-NZ', {
        day: 'numeric', timeZone: AUCKLAND_TIME_ZONE,
      }).format(new Date(day.startDate))
      if (groups.at(-1)?.month === month) groups.at(-1)!.days.push(number)
      else groups.push({ month, days: [number] })
    }
    // Compare Auckland calendar dates as UTC midnights so DST cannot create
    // apparent gaps or turn a discontinuous attendance schedule into a range.
    const calendarDays = days.map((day) => Date.parse(`${aucklandDate(day.startDate)}T00:00:00Z`))
    const continuous = calendarDays.every((day, index) => index === 0 || day - calendarDays[index - 1] === 86_400_000)
    if (continuous) {
      if (groups.length === 1) return `${groups[0].days[0]}–${groups[0].days.at(-1)} ${groups[0].month}`
      const first = days[0].startDate
      const last = days.at(-1)!.startDate
      const sameYear = aucklandDate(first).slice(0, 4) === aucklandDate(last).slice(0, 4)
      const start = new Intl.DateTimeFormat('en-NZ', {
        day: 'numeric', month: 'long', year: sameYear ? undefined : 'numeric',
        timeZone: AUCKLAND_TIME_ZONE,
      }).format(new Date(first))
      const end = new Intl.DateTimeFormat('en-NZ', {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: AUCKLAND_TIME_ZONE,
      }).format(new Date(last))
      return `${start}–${end}`
    }
    return groups.map((group) => `${group.days.join(', ')} ${group.month}`).join('; ')
  }
  if (!event.startDate) return 'Date to be confirmed'
  return new Intl.DateTimeFormat('en-NZ', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: AUCKLAND_TIME_ZONE,
  }).format(new Date(event.startDate))
}

export function formatEventTime(event: PublicEvent): string {
  const times = scheduledDays(event).map((day) => formatEventTime({ ...event, ...day, scheduledOccurrences: null }))
  if (new Set(times).size > 1) return 'Times vary — see event details'
  if (!event.startDate) return 'Time to be confirmed'

  const formatter = new Intl.DateTimeFormat('en-NZ', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: AUCKLAND_TIME_ZONE,
  })
  const start = new Date(event.startDate)
  if (!event.endDate) return formatter.format(start)

  const end = new Date(event.endDate)
  const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone: AUCKLAND_TIME_ZONE }).format(start)
    === new Intl.DateTimeFormat('en-CA', { timeZone: AUCKLAND_TIME_ZONE }).format(end)
  return sameDay ? `${formatter.format(start)}–${formatter.format(end)}` : formatter.format(start)
}

export function toPlainText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''

  const texts: string[] = []
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return
    const record = node as { text?: unknown; children?: unknown; root?: unknown }
    if (typeof record.text === 'string') texts.push(record.text)
    if (record.root) visit(record.root)
    if (Array.isArray(record.children)) record.children.forEach(visit)
  }
  visit(value)
  return texts.join(' ').replace(/\s+/g, ' ').trim()
}

function dateValue(value: string | null): number {
  if (!value) return Number.MAX_SAFE_INTEGER
  const parsed = new Date(value).getTime()
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed
}
