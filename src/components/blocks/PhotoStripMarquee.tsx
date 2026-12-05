'use client'

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'

export function PhotoStripMarquee({ children }: { children: ReactNode }) {
  const track = useRef<HTMLDivElement>(null)
  const offset = useRef(0)
  const hovered = useRef(false)
  const focused = useRef(false)
  const gesture = useRef<{
    id: number
    x: number
    y: number
    lastX: number
    axis: 'x' | 'y' | null
  } | null>(null)
  const [paused, setPaused] = useState(false)
  const [copies, setCopies] = useState(3)

  function move(distance: number) {
    const element = track.current
    const width = element?.firstElementChild?.getBoundingClientRect().width ?? 0
    if (!element || !width) return
    // Each copy includes its trailing gap, so wrapping preserves exact spacing.
    offset.current = ((offset.current + distance) % width + width) % width
    element.style.transform = `translateX(${-offset.current}px)`
  }

  useEffect(() => {
    const element = track.current
    const group = element?.firstElementChild
    if (!element || !group || !element.parentElement) return
    function resize() {
      const current = track.current
      const width = current?.firstElementChild?.getBoundingClientRect().width ?? 0
      if (!width || !current?.parentElement) return
      // Keep enough copies to fill even a viewport wider than one photo sequence.
      setCopies(Math.max(2, Math.ceil(current.parentElement.clientWidth / width) + 1))
      move(0)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(group)
    observer.observe(element.parentElement)
    resize()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const desktop = window.matchMedia('(min-width: 1024px)')
    let frame: number
    let previous: number | undefined
    function animate(time: number) {
      const elapsed = previous === undefined ? 0 : Math.min(time - previous, 64)
      previous = time
      if (!reducedMotion.matches && !paused && !hovered.current && !focused.current && !gesture.current) {
        const width = track.current?.firstElementChild?.getBoundingClientRect().width ?? 0
        move(width * elapsed / (desktop.matches ? 70000 : 50000))
      }
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frame)
  }, [paused])

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, axis: null }
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current
    if (!current || current.id !== event.pointerId) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (!current.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 6) {
      current.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      if (current.axis === 'x') event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (current.axis === 'x') {
      move(current.lastX - event.clientX)
      current.lastX = event.clientX
    }
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.id !== event.pointerId) return
    gesture.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <section
      aria-label="Photo gallery"
      className="overflow-hidden bg-white py-16 lg:py-24"
      onFocusCapture={() => { focused.current = true }}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) focused.current = false
      }}
    >
      <div
        className="cursor-grab touch-pan-y touch-pinch-zoom select-none active:cursor-grabbing"
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onLostPointerCapture={event => {
          // Touch starts with implicit capture on the image. Transferring that
          // capture to the viewport must not end the active horizontal gesture.
          if (event.target === event.currentTarget) pointerEnd(event)
        }}
        onPointerEnter={event => { if (event.pointerType === 'mouse') hovered.current = true }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse') hovered.current = false
          if (gesture.current?.axis !== 'x') pointerEnd(event)
        }}
        onDragStart={event => event.preventDefault()}
      >
        <div ref={track} className="flex w-max will-change-transform">
          <div className="flex shrink-0 items-start gap-3 pr-3 lg:gap-4 lg:pr-4">{children}</div>
          {Array.from({ length: copies - 1 }, (_, i) => (
            <div key={i} aria-hidden="true" inert className="flex shrink-0 items-start gap-3 pr-3 lg:gap-4 lg:pr-4">{children}</div>
          ))}
        </div>
      </div>
      <div className="mt-6 flex justify-center gap-3">
        <button type="button" className="rounded border px-4 py-2" onClick={() => move(-300)} aria-label="Previous photos">←</button>
        <button type="button" className="rounded border px-4 py-2 motion-reduce:hidden" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? 'Resume photos' : 'Pause photos'}
        </button>
        <button type="button" className="rounded border px-4 py-2" onClick={() => move(300)} aria-label="Next photos">→</button>
      </div>
    </section>
  )
}
