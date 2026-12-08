import { describe, expect, it, vi } from 'vitest'
import { CompletedApprenticeshipError, completedApprenticeshipForFund, completedApprenticeshipForProfile, parseCompletedApprenticeship, requireOpenGivingFund } from './completed-apprenticeships'
import { approvedApprenticeshipSupport } from './apprenticeship-support'
import { snapshotCart, stripeCartRequest, type CartProduct } from './cart'
import { GET } from '@/app/api/giving/apprenticeship-support/[fundId]/route'

const findByID = vi.hoisted(() => vi.fn())
vi.mock('@/lib/payload', () => ({ getPayloadClient: async () => ({ findByID }) }))
const person = { id: 5, name: 'Fictional former apprentice', postApprenticeRelated: true }
// Fictional destination, never use for a transfer.
const fictional = { ...person, bankDetailsApproved: true, bankAccountName: 'Fictional Example Only', bankAccountNumber: '00-0000-0000000-000' }
const active: CartProduct = { id: 'general', title: 'General', fixedAmountMinor: 1000, fundId: 1, postApprenticeRelated: false, allocation: { reference: 'GEN', glCode: 'example', glName: 'Example', project: '' } }
const retired: CartProduct = { ...active, id: 'retired', fundId: 5, title: 'Completed apprentice', postApprenticeRelated: true }

describe('post-apprentice fund records', () => {
  it('carries the selected gender from funds and profiles through a server handoff', () => {
    const expected = { id: 5, name: person.name, gender: 'female' }
    expect(completedApprenticeshipForFund({ ...person, gender: 'female' })).toEqual(expected)
    expect(completedApprenticeshipForProfile({ fundId: 5, name: person.name, postApprenticeRelated: true, gender: 'female' })).toEqual(expected)
    expect(parseCompletedApprenticeship(expected)).toEqual(expected)
    expect(parseCompletedApprenticeship({ ...expected, gender: 'unrecognised' })).toEqual({ id: 5, name: person.name })
  })
  it('blocks every marked fund independently of code, bank details, or publication approval', () => {
    expect(() => requireOpenGivingFund(person)).toThrow(CompletedApprenticeshipError)
    expect(() => requireOpenGivingFund({ ...person, id: 99, name: 'Another person' })).toThrow(CompletedApprenticeshipError)
    expect(() => requireOpenGivingFund({ id: 1, name: 'General', postApprenticeRelated: false })).not.toThrow()
  })
  it.each([{},{...fictional,postApprenticeRelated:false},{...fictional,bankDetailsApproved:false},{...fictional,bankAccountNumber:''},{...fictional,bankAccountName:''}])('fails closed for unavailable or unapproved record details', fund => {
    expect(approvedApprenticeshipSupport(fund)).toBeNull()
  })
  it('reads only the approved name and number stored on this record', () => {
    expect(approvedApprenticeshipSupport(fictional)).toEqual({ accountName: fictional.bankAccountName, accountNumber: fictional.bankAccountNumber })
  })
  it('rejects a mixed cart intact and preserves the separately selected active gift', () => {
    const input = { lines: [{ productId: active.id, quantity: 2 }, { productId: retired.id, quantity: 1 }] }
    const original = structuredClone(input)
    expect(() => snapshotCart(input, [active, retired])).toThrow(CompletedApprenticeshipError)
    expect(input).toEqual(original)
    expect(snapshotCart({ lines: [input.lines[0]] }, [active, retired])).toMatchObject({ amountMinor: 2000, lines: [{ id: 'general', quantity: 2, amountMinor: 2000 }] })
  })
  it('checks saved cart lifecycle metadata at the provider-request boundary', () => {
    const cart = snapshotCart({ lines: [{ productId: active.id, quantity: 1 }] }, [active])
    cart.lines[0].postApprenticeRelated = true
    expect(() => stripeCartRequest(cart)).toThrow(CompletedApprenticeshipError)
  })
  it('serves approved record instructions privately through the dedicated endpoint', async () => {
    findByID.mockResolvedValue(fictional)
    const result = await GET(new Request('https://www.ev.church'), { params: Promise.resolve({ fundId: '5' }) })
    expect(await result.json()).toEqual({ instructions: { accountName: fictional.bankAccountName, accountNumber: fictional.bankAccountNumber } })
    expect(result.headers.get('cache-control')).toContain('no-store')
    expect(result.headers.get('x-robots-tag')).toContain('noindex')
    findByID.mockResolvedValue({ ...fictional, bankDetailsApproved: false })
    expect(await (await GET(new Request('https://www.ev.church'), { params: Promise.resolve({ fundId: '5' }) })).json()).toEqual({instructions:null})
    findByID.mockResolvedValue({ ...fictional, postApprenticeRelated: false })
    expect((await GET(new Request('https://www.ev.church'), { params: Promise.resolve({ fundId: '5' }) })).status).toBe(404)
    expect((await GET(new Request('https://www.ev.church'), { params: Promise.resolve({ fundId: 'invalid' }) })).status).toBe(404)
  })
})
