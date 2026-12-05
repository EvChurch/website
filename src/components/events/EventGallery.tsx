import { PhotoStripBlockComponent } from '@/components/blocks/PhotoStripBlockComponent'
import type { PublicEvent } from '@/lib/events'

export function EventGallery({ images }: { images: PublicEvent['galleryImages'] }) {
  const photos = (images ?? []).flatMap(({ image }) =>
    typeof image === 'object' && image?.url
      ? [{ image: { ...image, url: image.url, alt: image.alt ?? '' } }]
      : [],
  )

  if (!photos.length) return null

  return <PhotoStripBlockComponent layout="horizontalScroll" images={photos} />
}
