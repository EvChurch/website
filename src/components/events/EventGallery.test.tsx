import { describe, expect, it } from 'vitest'
import { PhotoStripBlockComponent } from '@/components/blocks/PhotoStripBlockComponent'
import { EventGallery } from './EventGallery'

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
    expect(gallery?.props.images).toEqual(images.map(({ image }) => ({ image })))
  })
})
