// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { GivingLiveTracker } from './GivingLiveTracker'
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('refreshes every five seconds, filters campuses, and retains actual fund amounts above their cap', async () => {
  vi.useFakeTimers()
  const receipts = { plant: 7_500_000, train: 0, grow: 0, build: 0, 'greatest-need': 1_000_000 }
  const fetchMock = vi.fn(async (url: string) => Response.json({ campus: new URL(url, 'https://www.ev.church').searchParams.get('campus'), receipts, updatedAt: new Date().toISOString() }))
  vi.stubGlobal('fetch', fetchMock)
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<GivingLiveTracker />))
    expect(container.textContent).toContain('$50,000')
    expect(container.textContent).toContain('$75,000')
    expect(container.textContent).toContain('150%')
    expect(container.textContent).not.toContain('Included in the total')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const select = container.querySelector('select')!
    await act(async () => { select.value = 'north'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('campus=north')
    fetchMock.mockRejectedValueOnce(new Error('Offline'))
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(container.textContent).toContain('Update failed')
    expect(container.textContent).toContain('$75,000')
  } finally {
    await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers()
  }
})
