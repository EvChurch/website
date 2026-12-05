'use client'

import { useId, useRef } from 'react'
import { MediaImage } from '@/components/media/MediaImage'
import { getPayloadMediaDerivative } from '@/lib/payload-media'
import type { PublicEvent } from '@/lib/events'

export function EventGallery({ images }: { images: PublicEvent['galleryImages'] }) {
  const track = useRef<HTMLDivElement>(null)
  const headingId = useId()
  const trackId = useId()
  const photos = (images ?? []).flatMap(({ image, id }) =>
    typeof image === 'object' && image && image.width && image.height &&
    (getPayloadMediaDerivative(image, 'large')?.url || image.url)
      ? [{ image, id }]
      : [],
  )

  if (!photos.length) return null

  function move(direction: number) {
    const element = track.current
    if (!element) return
    element.scrollBy({
      left: direction * element.clientWidth * 0.8,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }

  return (
    <section aria-labelledby={headingId} className="bg-white py-16 lg:py-24">
      <div className="mx-auto max-w-[80rem] px-5 lg:px-8">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-5">
          <h2 id={headingId} className="text-3xl text-brand-black">Photo gallery</h2>
          {photos.length > 1 && (
            <div className="flex gap-3">
              <button type="button" aria-label="Previous photos" aria-controls={trackId} onClick={() => move(-1)} className="min-h-11 rounded-full border border-brand-black/25 px-5 font-bold text-brand-black hover:bg-warm-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rich-red">←</button>
              <button type="button" aria-label="Next photos" aria-controls={trackId} onClick={() => move(1)} className="min-h-11 rounded-full border border-brand-black/25 px-5 font-bold text-brand-black hover:bg-warm-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rich-red">→</button>
            </div>
          )}
        </div>
        <div ref={track} id={trackId} role="region" aria-label="Event photos" tabIndex={0} className="overflow-x-auto overscroll-x-contain rounded-lg pb-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rich-red">
          <ul className="m-0 flex w-max list-none gap-4 p-0">
            {photos.map(({ image, id }, index) => (
              <li key={id ?? index} className="shrink-0">
                <MediaImage
                  media={image}
                  mediaSize="large"
                  preferOriginalWhenRequestedSizeMissing
                  width={image.width!}
                  height={image.height!}
                  sizes="(max-width: 1023px) 432px, 576px"
                  className="h-72 w-auto rounded-lg object-contain lg:h-96"
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
