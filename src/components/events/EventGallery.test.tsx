// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventGallery } from './EventGallery'

vi.mock('@/components/media/MediaImage', () => ({
  MediaImage: ({ media, width, height }: { media: { url: string; alt: string }; width: number; height: number }) => <img src={media.url} alt={media.alt} width={width} height={height} />,
}))

const images = [
  { id: 'a', image: { url: '/landscape.jpg', alt: 'Campers playing outdoors', width: 1296, height: 864 } },
  { id: 'b', image: { url: '/portrait.jpg', alt: 'A camper catching a ball', width: 864, height: 1296 } },
]

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

describe('EventGallery', () => {
  it('omits empty galleries and unresolved or deleted uploads', () => {
    expect(renderToStaticMarkup(<EventGallery images={null} />)).toBe('')
    expect(renderToStaticMarkup(<EventGallery images={[{ image: 5 }]} />)).toBe('')
  })

  it('preserves photo order, accessible descriptions and each original aspect ratio', () => {
    const html = renderToStaticMarkup(<EventGallery images={images} />)
    expect(html.indexOf('/landscape.jpg')).toBeLessThan(html.indexOf('/portrait.jpg'))
    expect(html).toContain('width="1296" height="864"')
    expect(html).toContain('width="864" height="1296"')
    expect(html).toContain('alt="A camper catching a ball"')
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('aria-label="Next photos"')
  })

  it('moves the native scroll region in either direction and respects reduced motion', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const matchMedia = vi.fn().mockReturnValue({ matches: false })
    vi.stubGlobal('matchMedia', matchMedia)
    await act(async () => root.render(<EventGallery images={images} />))
    const region = container.querySelector<HTMLElement>('[aria-label="Event photos"]')!
    Object.defineProperty(region, 'clientWidth', { value: 500 })
    region.scrollBy = vi.fn()
    const next = container.querySelector<HTMLButtonElement>('[aria-label="Next photos"]')!
    const previous = container.querySelector<HTMLButtonElement>('[aria-label="Previous photos"]')!
    await act(async () => next.click())
    expect(region.scrollBy).toHaveBeenLastCalledWith({ left: 400, behavior: 'smooth' })
    matchMedia.mockReturnValue({ matches: true })
    await act(async () => previous.click())
    expect(region.scrollBy).toHaveBeenLastCalledWith({ left: -400, behavior: 'instant' })
    await act(async () => root.unmount())
  })
})
