// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CompletedApprenticeshipHandoff } from './CompletedApprenticeshipHandoff'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => vi.unstubAllGlobals())
describe('direct support instructions', () => {
  it.each([
    ['male', 'his', 'him', 'He has'], ['female', 'her', 'her', 'She has'], ['unspecified', 'their', 'them', 'They have'], [undefined, 'their', 'them', 'They have'],
  ] as const)('uses %s wording, including when bank details are unavailable', async (gender, possessive, objectPronoun, completionOpening) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ instructions: null })))
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<CompletedApprenticeshipHandoff person={{ id: 5, name: 'Fictional person', gender }} />))
      expect(container.textContent).toContain(`during ${possessive} apprenticeship`)
      expect(container.textContent).toContain(`${completionOpening} now completed ${possessive} apprenticeship.`)
      expect(container.textContent).toContain('You can give directly to Fictional person by bank transfer.')
      expect(container.textContent).toContain(`As you are giving directly to ${objectPronoun} this is no longer eligible for a tax credit.`)
      expect(container.textContent).not.toContain('former apprenticeship fund')
      expect(container.textContent).not.toContain('Already giving?')
      expect(container.textContent).not.toContain('outside Ev checkout')
      expect(container.textContent).not.toContain('bank details to share')
      expect(container.querySelector('button,form,input')).toBeNull()
    } finally {
      await act(async () => root.unmount())
    }
  })
  it('shows approved fictional details privately, with no checkout or payment action', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({instructions:{accountName:'Fictional Example Only',accountNumber:'00-0000-0000000-000'}})))
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(<CompletedApprenticeshipHandoff person={{id:5,name:'Fictional former apprentice'}} />))
      expect(container.textContent).toContain('Fictional Example Only')
      expect(container.textContent).toContain('You can give directly to Fictional former apprentice by bank transfer.')
      expect(container.textContent).toContain('No payment is made on this page')
      expect(container.querySelector('button,form,input')).toBeNull()
      expect(container.querySelector('[data-giving-private][data-ph-no-capture]')).not.toBeNull()
      expect(document.activeElement?.textContent).toBe('Support for the next chapter')
      expect(fetch).toHaveBeenCalledWith('/api/giving/apprenticeship-support/5', expect.objectContaining({cache:'no-store'}))
    } finally {
      await act(async () => root.unmount())
      container.remove()
    }
  })
})
