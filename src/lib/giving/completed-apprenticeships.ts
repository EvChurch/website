import type { GivingFundGender } from './contracts'

export interface CompletedApprenticeship {
  id: number
  name: string
  gender?: GivingFundGender | null
}

interface GivingFundLifecycle extends CompletedApprenticeship {
  postApprenticeRelated?: boolean | null
}

export function completedApprenticeshipForFund(fund: GivingFundLifecycle | null | undefined): CompletedApprenticeship | undefined {
  return fund?.postApprenticeRelated ? { id: fund.id, name: fund.name, ...(fund.gender ? { gender: fund.gender } : {}) } : undefined
}

export function completedApprenticeshipForProfile(profile: { fundId: number | null; name: string; postApprenticeRelated?: boolean; gender?: GivingFundGender | null }): CompletedApprenticeship | undefined {
  return profile.fundId !== null && profile.postApprenticeRelated ? { id: profile.fundId, name: profile.name, ...(profile.gender ? { gender: profile.gender } : {}) } : undefined
}

export function parseCompletedApprenticeship(value: unknown): CompletedApprenticeship | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  return Number.isSafeInteger(candidate.id) && Number(candidate.id) > 0 && typeof candidate.name === 'string' && candidate.name.length > 0 && candidate.name.length <= 120
    ? { id: Number(candidate.id), name: candidate.name, ...(['male', 'female', 'unspecified'].includes(String(candidate.gender)) ? { gender: candidate.gender as GivingFundGender } : {}) } : null
}

export function apprenticeshipSupportHref(person: CompletedApprenticeship) {
  return `/about?launcher=give&fundId=${person.id}`
}

export class CompletedApprenticeshipError extends Error {
  constructor(public readonly person: CompletedApprenticeship) {
    super('Apprenticeship giving has finished')
    this.name = 'CompletedApprenticeshipError'
  }
}

export function requireOpenGivingFund(fund: GivingFundLifecycle) {
  const person = completedApprenticeshipForFund(fund)
  if (person) throw new CompletedApprenticeshipError(person)
}
