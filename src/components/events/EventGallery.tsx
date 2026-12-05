import { PhotoStripBlockComponent } from '@/components/blocks/PhotoStripBlockComponent'
import type { PublicEvent } from '@/lib/events'

export function EventGallery({ images }: { images: PublicEvent['galleryImages'] }) {
  const photos = (images ?? []).flatMap(({ image }) =>
    typeof image === 'object' && image?.url
      ? [{ image: {
          ...image,
          url: image.url,
          alt: image.alt ?? '',
          sizes: {
            ...image.sizes,
            // Small originals may have no medium derivative. Preserve their
            // full composition instead of falling back to a square thumbnail.
            medium: image.sizes?.medium?.url ? image.sizes.medium : {
              url: image.url, width: image.width, height: image.height,
            },
          },
        } }]
      : [],
  )

  if (!photos.length) return null

  return <PhotoStripBlockComponent layout="horizontalScroll" images={photos} />
}
