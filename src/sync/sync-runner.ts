import { getPayloadClient } from '@/lib/payload'
import { isEventRunning } from '@/lib/event-timing'
import { rockFetch } from '@/lib/rock-api'
import { convertHTMLToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import { JSDOM } from 'jsdom'
import type {
  RockCampus,
  RockEventCalendar,
  RockEventCalendarItem,
  RockEventItem,
  RockEventItemOccurrence,
  RockEventItemOccurrenceGroupMap,
  RockLocation,
  RockPersonAlias,
  RockRegistrationInstance,
} from '@/lib/rock-api'
import { mapRockCampus } from './mappers/campus'
import { mapRockTeamMember, TEAM_GROUP_IDS } from './mappers/team-member'
import {
  eventCampusUpdate,
  getEventItemIdsWithUpcomingOccurrences,
  getEventItemIdsForCalendar,
  getRegistrationForOccurrence,
  mapRockEvent,
  selectNextEventOccurrences,
} from './mappers/event'
import { syncRockImage } from './rock-media'
import { runSermonSync } from './sermon-sync-runner'
import { fetchActiveGroupMembers } from './rock-group-members'
import { syncServiceGuideItems } from './service-guide-items'
import { syncConnectGroups } from './connect-groups'
import { syncConnectGroupLeaderResources } from './connect-group-leader-resources'
import { syncDailyBibleReadings } from './daily-bible-readings'
import { syncReimbursementDirectory } from './reimbursement-directory'

export { syncConnectGroups } from './connect-groups'

export type SyncResult = {
  entity: string
  created: number
  updated: number
  deleted: number
  errors: string[]
  warnings?: string[]
}

/**
 * Full reconciliation sync for all Rock RMS entity types.
 * Designed to run on a 15-minute cron schedule.
 */
export async function runFullSync(options?: { sermonLimit?: number }): Promise<SyncResult[]> {
  const results: SyncResult[] = []

  results.push(await syncCampuses())
  results.push(await syncTeamMembers())
  results.push(await syncEvents())
  results.push(await syncServiceGuideItems())
  results.push(await syncConnectGroups())
  results.push(await syncConnectGroupLeaderResources())
  results.push(await syncDailyBibleReadings())
  results.push(await syncReimbursementDirectory())

  // Sermon data from resources.ev.church GraphQL API
  const sermonResults = await runSermonSync(options?.sermonLimit)
  results.push(...sermonResults)

  return results
}

export async function syncCampuses(): Promise<SyncResult> {
  const result: SyncResult = { entity: 'campuses', created: 0, updated: 0, deleted: 0, errors: [] }

  try {
    const payload = await getPayloadClient()
    const rockCampuses = await rockFetch<RockCampus[]>({
      endpoint: 'Campuses',
      params: {
        $filter: 'IsActive eq true and CampusTypeValueId eq 768',
        $orderby: 'Order',
      },
    })
    const locationIds = [
      ...new Set(rockCampuses.flatMap(({ LocationId }) => LocationId ? [LocationId] : [])),
    ]
    const locations = new Map(
      await Promise.all(
        locationIds.map(async (locationId) => [
          locationId,
          await rockFetch<RockLocation>({
            endpoint: `Locations/${locationId}`,
            params: { loadAttributes: 'simple' },
          }),
        ] as const),
      ),
    )

    for (const rockCampus of rockCampuses) {
      const location = rockCampus.LocationId
        ? locations.get(rockCampus.LocationId)
        : rockCampus.Location
      const mapped = mapRockCampus({ ...rockCampus, Location: location })
      const existing = await payload.find({
        collection: 'campuses',
        where: { rockId: { equals: mapped.rockId } },
        depth: 0,
        limit: 1,
      })

      if (existing.docs.length > 0) {
        await payload.update({
          collection: 'campuses',
          id: existing.docs[0].id,
          data: mapped,
          // Standalone workers refresh the website cache through its endpoint.
          context: { skipCacheInvalidation: true },
        })
        result.updated++
      } else {
        await payload.create({
          collection: 'campuses',
          data: mapped,
          context: { skipCacheInvalidation: true },
        })
        result.created++
      }
    }

  } catch (error) {
    result.errors.push(String(error))
  }

  return result
}

export async function syncTeamMembers(): Promise<SyncResult> {
  const result: SyncResult = { entity: 'team-members', created: 0, updated: 0, deleted: 0, errors: [] }

  try {
    const payload = await getPayloadClient()

    for (const groupId of TEAM_GROUP_IDS) {
      try {
        const members = await fetchActiveGroupMembers(groupId)

        for (const member of members) {
          const mapped = mapRockTeamMember(member, groupId)
          if (!mapped) continue
          const existing = await payload.find({
            collection: 'team-members',
            where: { rockPersonId: { equals: mapped.rockPersonId } },
            depth: 0,
            limit: 1,
          })

          if (existing.docs.length > 0) {
            await payload.update({
              collection: 'team-members',
              id: existing.docs[0].id,
              data: mapped,
            })
            result.updated++
          } else {
            await payload.create({
              collection: 'team-members',
              data: mapped,
            })
            result.created++
          }
        }
      } catch (error) {
        result.errors.push(`Rock group ${groupId} sync failed: ${String(error)}`)
      }
    }

  } catch (error) {
    result.errors.push(String(error))
  }

  return result
}

export async function syncEvents(): Promise<SyncResult> {
  const result: SyncResult = { entity: 'events', created: 0, updated: 0, deleted: 0, errors: [] }
  const now = new Date()

  try {
    const payload = await getPayloadClient()
    const eventEditorConfig = await editorConfigFactory.default({ config: payload.config })
    const occurrences = await rockFetch<RockEventItemOccurrence[]>({
      endpoint: 'EventItemOccurrences',
      params: {
        $expand: 'Schedule,Campus,ContactPersonAlias/Person',
        $orderby: 'NextStartDateTime',
      },
    })
    const registrationLinkages = await rockFetch<RockEventItemOccurrenceGroupMap[]>({
      endpoint: 'EventItemOccurrenceGroupMaps',
      params: {
        $filter: 'RegistrationInstanceId ne null',
      },
    })
    // Fetch active instances separately so status and capacity can be joined to
    // each occurrence linkage without relying on nested OData expansion.
    const registrationInstances = await rockFetch<RockRegistrationInstance[]>({
      endpoint: 'RegistrationInstances',
      params: {
        $filter: 'IsActive eq true',
      },
    })
    const registrationInstancesById = new Map(
      registrationInstances.map((instance) => [instance.Id, instance]),
    )
    const hydratedRegistrationLinkages = registrationLinkages.map((linkage) => ({
      ...linkage,
      RegistrationInstance: linkage.RegistrationInstanceId === null
        ? null
        : registrationInstancesById.get(linkage.RegistrationInstanceId) ?? null,
    }))
    const eventItems = await rockFetch<RockEventItem[]>({
      endpoint: 'EventItems',
      params: {
        $filter: 'IsActive eq true',
        $expand: 'Photo',
      },
    })
    const eventCalendars = await rockFetch<RockEventCalendar[]>({
      endpoint: 'EventCalendars',
      params: {
        $filter: 'IsActive eq true',
      },
    })
    const eventCalendarItems = await rockFetch<RockEventCalendarItem[]>({
      endpoint: 'EventCalendarItems',
    })
    const publicEventItemIds = getEventItemIdsForCalendar(
      eventCalendars,
      eventCalendarItems,
      'Website (Public)',
    )
    const syncedEventItemIds = getEventItemIdsWithUpcomingOccurrences(
      occurrences,
      eventItems,
      publicEventItemIds,
      now,
    )
    const eventItemsById = new Map(eventItems.map((eventItem) => [eventItem.Id, eventItem]))
    for (const occ of selectNextEventOccurrences(occurrences, now)) {
      const eventItem = eventItemsById.get(occ.EventItemId)
      if (!eventItem || !publicEventItemIds.has(eventItem.Id)) continue

      const resolvedContactPerson = occ.ContactPersonAlias?.Person ?? (
        occ.ContactPersonAliasId
          ? (await rockFetch<RockPersonAlias>({
              endpoint: `PersonAlias/${occ.ContactPersonAliasId}`,
              params: { $expand: 'Person' },
            })).Person
          : null
      )
      const registration = getRegistrationForOccurrence(
        occ.Id,
        hydratedRegistrationLinkages,
        process.env.ROCK_REGISTRATION_ENTRY_URL || '',
      )
      const mapped = mapRockEvent(occ, eventItem, resolvedContactPerson, registration)
      const {
        _campusRockId,
        _descriptionHtml,
        _imageUrl,
        ...eventData
      } = mapped
      const existing = await payload.find({
        collection: 'events',
        where: { rockEventId: { equals: eventData.rockEventId } },
        depth: 0,
        limit: 1,
      })

      const currentEvent = existing.docs[0]
      // Rock's next start can advance while the current occurrence is running.
      // Keep its dates, venue and registration together until it finishes.
      if (
        currentEvent && isEventRunning(currentEvent, now) &&
        new Date(currentEvent.startDate!).getTime() !== new Date(eventData.startDate!).getTime()
      ) continue

      let campus: number | undefined
      if (_campusRockId !== null) {
        const matchingCampus = await payload.find({
          collection: 'campuses',
          where: { rockId: { equals: _campusRockId } },
          depth: 0,
          limit: 1,
        })
        campus = matchingCampus.docs[0]?.id
      }

      const image = _imageUrl
        ? await syncRockImage({ payload, photoUrl: _imageUrl, alt: `${eventData.title} event` })
        : null
      const data = {
        ...eventData,
        summary: _descriptionHtml
          ? convertHTMLToLexical({
              editorConfig: eventEditorConfig,
              html: _descriptionHtml,
              JSDOM,
            })
          : null,
        ...eventCampusUpdate(_campusRockId, campus),
        ...(image !== null ? { image } : {}),
      }

      if (existing.docs.length > 0) {
        await payload.update({
          collection: 'events',
          id: existing.docs[0].id,
          data,
        })
        result.updated++
      } else {
        await payload.create({
          collection: 'events',
          data,
        })
        result.created++
      }
    }

    const syncedEvents = await payload.find({
      collection: 'events',
      depth: 0,
      limit: 500,
      select: {
        rockEventId: true,
        startDate: true,
        endDate: true,
      },
    })
    const sourceEventItemIds = new Set(occurrences.map((occurrence) => occurrence.EventItemId))
    for (const event of syncedEvents.docs) {
      if (syncedEventItemIds.has(event.rockEventId)) continue
      if (
        eventItemsById.has(event.rockEventId) && publicEventItemIds.has(event.rockEventId) &&
        sourceEventItemIds.has(event.rockEventId) && isEventRunning(event, now)
      ) continue

      await payload.delete({
        collection: 'events',
        id: event.id,
      })
      result.deleted++
    }

  } catch (error) {
    result.errors.push(String(error))
  }

  return result
}
