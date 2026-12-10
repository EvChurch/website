// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { GivingLiveTracker } from './GivingLiveTracker'
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('refreshes, filters campuses, and keeps Greatest Need separate while keeping the fixed target', async () => {
  vi.useFakeTimers()
  const receipts = { plant: 7_500_000, train: 0, grow: 0, build: 0, 'greatest-need': 1_000_000 }
  const fetchMock = vi.fn(async (url: string) => Response.json({ campus: new URL(url, 'https://www.ev.church').searchParams.get('campus'), receipts, contributorCount: url.includes('campus=north') ? 1 : 42, updatedAt: new Date().toISOString() }))
  vi.stubGlobal('fetch', fetchMock)
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<GivingLiveTracker />))
    expect(container.querySelector('[data-contributor-count]')?.textContent).toContain('42 people have contributed')
    expect(container.textContent).toContain('of $475K')
    expect(container.textContent).toContain('+$25,000 above category targets')
    expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('$60,000 given, 13% of $475,000 target')
    const segments = [...container.querySelectorAll('[data-campaign-segment]')]
    const lengths = segments.map(segment => Number(segment.getAttribute('stroke-dasharray')!.split(' ')[0]))
    expect(lengths[0] / lengths[4]).toBeCloseTo(5)
    expect(lengths.slice(1, 4)).toEqual([0, 0, 0])
    expect(container.querySelector('dl')?.textContent).toContain('Greatest Need$10,000')
    expect(container.textContent).not.toContain('shared across opportunities')
    expect(lengths.reduce((sum, length) => sum + length, 0) / (2 * Math.PI * 106)).toBeCloseTo(60_000 / 475_000)
    expect(container.textContent).toContain('150% of $50,000+$25,000')
    expect(container.textContent).toContain('150%')
    expect(container.querySelector('[aria-label="$25,000 above target"]')?.textContent).toBe('+$25,000')
    const overflow = container.querySelector('[data-campaign-overflow="plant"]')!
    expect(container.querySelectorAll('[data-campaign-overflow]')).toHaveLength(1)
    expect(overflow.getAttribute('stroke')).toBe(segments[0].getAttribute('stroke'))
    expect(overflow.getAttribute('stroke-width')).toBe('3')
    const outerPerimeter = 2 * Math.PI * 118
    const arcFraction = (arc: Element) => Number(arc.getAttribute('stroke-dasharray')!.split(' ')[0]) / outerPerimeter
    expect(arcFraction(overflow)).toBeCloseTo(0.5 * 5_000_000 / 47_500_000)

    expect(container.textContent).not.toContain('Thin outer arcs')
    receipts.plant = 6_500_000
    receipts.grow = 10_000_000

    expect(container.textContent).not.toContain('Included in the total')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[aria-label="$15,000 above target"]')?.textContent).toBe('+$15,000')
    expect(container.querySelector('[aria-label="$50,000 above target"]')?.textContent).toBe('+$50,000')
    expect(container.querySelectorAll('[data-campaign-overflow]')).toHaveLength(2)
    expect(arcFraction(container.querySelector('[data-campaign-overflow="plant"]')!)).toBeCloseTo(0.3 * 5_000_000 / 47_500_000)
    const growArc = container.querySelector('[data-campaign-overflow="grow"]')!
    expect(arcFraction(growArc)).toBeCloseTo(5_000_000 / 47_500_000)
    expect(Number(growArc.getAttribute('stroke-dashoffset')) / outerPerimeter).toBeCloseTo(-5_000_000 / 47_500_000)
    receipts.plant = 7_500_000
    receipts.grow = 0
    const select = container.querySelector('select')!
    await act(async () => { select.value = 'north'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('campus=north')
    expect(container.querySelector('[data-contributor-count]')?.textContent).toContain('1 person has contributed')
    fetchMock.mockRejectedValueOnce(new Error('Offline'))
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(container.textContent).toContain('Update failed')
    expect(container.textContent).toContain('150% of $50,000+$25,000')
    receipts['greatest-need'] = 50_000_000
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('$550,000 given, 116% of $475,000 target')
    expect(container.textContent).not.toContain('Towards our')
    expect(container.textContent).toContain('of $475K')
    expect(container.textContent).toContain('+$25,000 above category targets')
    expect(container.querySelector('dl')?.textContent).toContain('Greatest Need$500,000')
    expect(container.textContent).not.toContain('shared across opportunities')
    expect(container.querySelectorAll('[data-campaign-overflow]')).toHaveLength(1)
    const fullLengths = [...container.querySelectorAll('[data-campaign-segment]')].map(segment =>
      segment.getAttribute('stroke-dasharray')!.split(' ').map(Number))
    expect(fullLengths.every(([length, gap]) => length >= 0 && gap >= 0)).toBe(true)
    expect(fullLengths.reduce((sum, [length]) => sum + length, 0)).toBeCloseTo(2 * Math.PI * 106)
  } finally {
    await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers()
  }
})
