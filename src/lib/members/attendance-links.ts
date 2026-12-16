export const ATTENDANCE_RESOLVER_PATH = '/members/connect-groups/attendance'

export function attendanceGroupId(value: string | null | undefined): number | null {
  if (!value || !/^[1-9]\d*$/u.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) ? id : null
}

export function attendanceOccurrence(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/u.test(value)) return null
  const date = new Date(`${value}Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value ? value : null
}

export function groupAttendanceHref(groupId: number, occurrence?: string | null): string {
  const path = `/members/connect-groups/${groupId}/attendance`
  return occurrence ? `${path}?${new URLSearchParams({ Occurrence: occurrence })}` : path
}

/** The legacy Rock token is deliberately discarded; website sign-in authorizes access. */
export function reminderAttendanceHref(query: URLSearchParams): string | null {
  if (!query.has('GroupId')) return query.has('Occurrence') ? null : ATTENDANCE_RESOLVER_PATH
  const groupId = query.getAll('GroupId').length === 1 ? attendanceGroupId(query.get('GroupId')) : null
  if (!groupId) return null
  const occurrence = query.has('Occurrence') ? attendanceOccurrence(query.get('Occurrence')) : null
  if (query.has('Occurrence') && (!occurrence || query.getAll('Occurrence').length !== 1)) return null
  return groupAttendanceHref(groupId, occurrence)
}
