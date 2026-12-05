// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { GivingLiveTracker } from './GivingLiveTracker'
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('refreshes, filters campuses, and includes Greatest Need and overfunding in the total, target and circle', async () => {
  vi.useFakeTimers()
  const receipts = { plant: 7_500_000, train: 0, grow: 0, build: 0, 'greatest-need': 1_000_000 }
  const fetchMock = vi.fn(async (url: string) => Response.json({ campus: new URL(url, 'https://www.ev.church').searchParams.get('campus'), receipts, updatedAt: new Date().toISOString() }))
  vi.stubGlobal('fetch', fetchMock)
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<GivingLiveTracker />))
    expect(container.textContent).toContain('$475,000 + $35,000 = $510,000 target')
    expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('$85,000 given, 17% of $510,000 target')
    const segments = [...container.querySelectorAll('svg circle')].slice(1)
    const lengths = segments.map(segment => Number(segment.getAttribute('stroke-dasharray')!.split(' ')[0]))
    expect(lengths[0] / lengths[4]).toBeCloseTo(7.5)
    expect(lengths.reduce((sum, length) => sum + length, 0) / (2 * Math.PI * 106)).toBeCloseTo(85_000 / 510_000)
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
