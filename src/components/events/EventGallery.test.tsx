import { describe, expect, it } from 'vitest'
import { PhotoStripBlockComponent } from '@/components/blocks/PhotoStripBlockComponent'
import { EventGallery } from './EventGallery'
import type { PayloadMediaImage } from '@/lib/payload-media'

const images = [
  { id: 'a', image: { url: '/landscape.jpg', alt: 'Campers playing outdoors', width: 1296, height: 864 } },
  { id: 'b', image: { url: '/portrait.jpg', alt: 'A camper catching a ball', width: 864, height: 1296 } },
]

describe('EventGallery', () => {
  it('omits empty galleries and unresolved or deleted uploads', () => {
    expect(EventGallery({ images: null })).toBeNull()
    expect(EventGallery({ images: [{ image: 5 }, { image: {} }] })).toBeNull()
  })

  it('uses the shared horizontal photo strip with the saved photo order and descriptions', () => {
    const gallery = EventGallery({ images })
    expect(gallery?.type).toBe(PhotoStripBlockComponent)
    expect(gallery?.props.layout).toBe('horizontalScroll')
    expect(gallery?.props.images.map(({ image }: { image: PayloadMediaImage }) => image.url)).toEqual(images.map(({ image }) => image.url))
    expect(gallery?.props.images.map(({ image }: { image: PayloadMediaImage }) => image.alt)).toEqual(images.map(({ image }) => image.alt))
  })

  it('keeps the full portrait when only cropped derivatives exist', () => {
    const portrait = { ...images[1].image, sizes: { thumbnail: { url: '/square.jpg', width: 400, height: 400 } } }
    const gallery = EventGallery({ images: [{ image: portrait }] })
    expect(gallery?.props.images[0].image.sizes?.medium).toEqual({ url: '/portrait.jpg', width: 864, height: 1296 })
  })

  it('preserves an existing medium derivative', () => {
    const medium = { url: '/medium.jpg', width: 900, height: 600 }
    const gallery = EventGallery({ images: [{ image: { ...images[0].image, sizes: { medium } } }] })
    expect(gallery?.props.images[0].image.sizes?.medium).toEqual(medium)
  })
})
