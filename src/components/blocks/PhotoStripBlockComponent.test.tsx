import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { PhotoStripBlockComponent } from './PhotoStripBlockComponent'

describe('PhotoStripBlockComponent', () => {
  it('serves generated medium derivatives instead of original uploads', () => {
    const original = '/api/media/file/youthleaders-junior1.jpg'
    const derivative = '/api/media/file/youthleaders-junior1-900x1350.webp'
    const markup = renderToStaticMarkup(
      <PhotoStripBlockComponent
        images={[
          {
            image: {
              url: original,
              alt: 'Youth leaders',
              sizes: { mediumWebp: { url: derivative, width: 900, height: 1350 } },
            },
          },
        ]}
      />,
    )

    expect(markup).toContain('youthleaders-junior1-900x1350.webp')
    expect(markup).not.toContain(encodeURIComponent(original))
    expect(markup).not.toContain('youthleaders-junior1.jpg')
  })

  it.each(['grid4', 'grid2', 'masonry', 'horizontalScroll'] as const)(
    'keeps the %s small-image layout without marquee controls', layout => {
      const markup = renderToStaticMarkup(<PhotoStripBlockComponent layout={layout} images={[
        { image: '/one.jpg' }, { image: '/two.jpg' },
      ]} />)
      expect(markup).not.toContain('Photo gallery')
      expect(markup).not.toContain('Next photos')
    },
  )

  it('repeats an identical sequence including stagger patterns for odd image counts', () => {
    const markup = renderToStaticMarkup(<PhotoStripBlockComponent images={
      Array.from({ length: 5 }, (_, i) => ({ image: `/photo-${i}.jpg` }))
    } />)
    expect(markup).toContain('Photo gallery')
    expect(markup).not.toContain('<button')
    expect(markup).toContain('aria-hidden="true"')
    expect(markup.match(/h-72 lg:h-96  w-auto/g)).toHaveLength(3)
    expect(markup).not.toContain('@keyframes')
  })
})
