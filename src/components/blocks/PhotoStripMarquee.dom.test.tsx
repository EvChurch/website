// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhotoStripMarquee } from './PhotoStripMarquee'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let container: HTMLDivElement
let root: Root
let reduced = false
let callback: FrameRequestCallback
let resize: () => void
let viewport: HTMLDivElement
let track: HTMLDivElement
const capture = vi.fn()

beforeEach(async () => {
  reduced = false
  capture.mockClear()
  vi.stubGlobal('matchMedia', (query: string) => ({ get matches() { return query.includes('reduce') && reduced } }))
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { callback = fn; return 1 })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) { resize = fn }
    observe() {}
    disconnect() {}
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(<PhotoStripMarquee><img src="/photo.jpg" alt="Church gathering" /></PhotoStripMarquee>))
  viewport = container.querySelector<HTMLDivElement>('.cursor-grab')!
  track = viewport.firstElementChild as HTMLDivElement
  vi.spyOn(track.firstElementChild!, 'getBoundingClientRect').mockReturnValue({ width: 1000 } as DOMRect)
  viewport.setPointerCapture = capture
  viewport.hasPointerCapture = () => false
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function pointer(type: string, x: number, y = 0, pointerType = 'touch') {
  await act(async () => {
    const event = new Event(type, { bubbles: true })
    Object.assign(event, { pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, pointerType })
    viewport.dispatchEvent(event)
  })
}
function position() { return track.style.transform }
function tick(time: number) { callback(time) }

describe('PhotoStripMarquee', () => {
  it('swipes both ways across repeated loop boundaries and resumes from the release position', async () => {
    tick(0)
    await pointer('pointerdown', 500)
    await pointer('pointermove', -800)
    expect(position()).toBe('translateX(-300px)')
    tick(50)
    expect(position()).toBe('translateX(-300px)')
    await pointer('pointerup', -800)
    tick(100)
    expect(position()).toBe('translateX(-301px)')
    await pointer('pointerdown', 0)
    await pointer('pointermove', 2500)
    expect(position()).toBe('translateX(-801px)')
    await pointer('pointercancel', 2500)
    tick(150)
    expect(position()).toBe('translateX(-802px)')
  })

  it('keeps dragging when implicit touch capture transfers from an image to the viewport', async () => {
    await pointer('pointerdown', 300)
    await pointer('pointermove', 270)
    await act(async () => {
      const event = new Event('lostpointercapture', { bubbles: true })
      Object.assign(event, { pointerId: 1 })
      track.querySelector('img')!.dispatchEvent(event)
    })
    await pointer('pointermove', 70)
    expect(position()).toBe('translateX(-230px)')
    await pointer('lostpointercapture', 70)
    tick(0); tick(50)
    expect(position()).toBe('translateX(-231px)')
  })

  it('leaves vertical gestures uncaptured and clears cancelled or abandoned gestures', async () => {
    await pointer('pointerdown', 0)
    await pointer('pointermove', 2, 30)
    await pointer('pointermove', 90, 100)
    expect(capture).not.toHaveBeenCalled()
    expect(position()).toBe('')
    await pointer('pointercancel', 90, 100)
    await pointer('pointerdown', 0)
    await pointer('pointerout', 0)
    tick(0); tick(50)
    expect(position()).toBe('translateX(-1px)')
  })

  it('preserves desktop hover pause after dragging until the pointer leaves', async () => {
    tick(0)
    await pointer('pointerover', 0, 0, 'mouse')
    await pointer('pointerdown', 500, 0, 'mouse')
    await pointer('pointermove', 400, 0, 'mouse')
    await pointer('pointerup', 400, 0, 'mouse')
    tick(50)
    expect(position()).toBe('translateX(-100px)')
    await pointer('pointerout', 400, 0, 'mouse')
    tick(100)
    expect(position()).toBe('translateX(-101px)')
  })

  it('disables automatic motion dynamically while keeping manual controls and touch browsing', async () => {
    reduced = true
    tick(0); tick(50)
    expect(position()).toBe('')
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Next photos"]')!.click())
    expect(position()).toBe('translateX(-300px)')
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Previous photos"]')!.click())
    expect(position()).toBe('translateX(0px)')
    await pointer('pointerdown', 100)
    await pointer('pointermove', 0)
    await pointer('pointerup', 0)
    tick(100)
    expect(position()).toBe('translateX(-100px)')
    expect(track.children[1].getAttribute('aria-hidden')).toBe('true')
    expect(track.children[1].hasAttribute('inert')).toBe(true)
  })

  it('fills wide viewports and normalizes the offset after resizing', async () => {
    await pointer('pointerdown', 1000)
    await pointer('pointermove', 100)
    await pointer('pointerup', 100)
    Object.defineProperty(viewport, 'clientWidth', { value: 2400 })
    vi.mocked(track.firstElementChild!.getBoundingClientRect).mockReturnValue({ width: 600 } as DOMRect)
    await act(async () => resize())
    expect(track.children).toHaveLength(5)
    expect(position()).toBe('translateX(-300px)')
    expect(track.children[0].innerHTML).toBe(track.children[4].innerHTML)
  })

  it('pauses for keyboard focus and the explicit pause control', async () => {
    tick(0)
    const next = container.querySelector<HTMLButtonElement>('[aria-label="Next photos"]')!
    await act(async () => next.focus())
    tick(50)
    expect(position()).toBe('translateX(0px)')
    await act(async () => next.blur())
    const pause = container.querySelector<HTMLButtonElement>('[aria-pressed]')!
    await act(async () => pause.click())
    tick(100); tick(150)
    expect(position()).toBe('translateX(0px)')
    await act(async () => pause.click())
    tick(200); tick(250)
    expect(position()).toBe('translateX(-1px)')
  })
})
