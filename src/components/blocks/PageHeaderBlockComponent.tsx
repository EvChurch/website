import type { ReactNode } from 'react'
import { ScrollReveal } from '@/components/ui/ScrollReveal'

interface PageHeaderBlockProps {
  children?: ReactNode
  className?: string
  eyebrow?: string | null
  heading: string
  description?: string | null
  keyColor?: string | null
  theme?: 'dark' | 'light' | null
}

export function PageHeaderBlockComponent({
  children,
  className = '',
  eyebrow,
  heading,
  description,
  keyColor,
  theme = 'light',
}: PageHeaderBlockProps) {
  const isDark = theme === 'dark'
  const eyebrowColorClass = keyColor ? '' : isDark ? 'text-light-red-2' : 'text-rich-red'
  const eyebrowColorStyle = keyColor ? { color: keyColor } : undefined

  return (
    <section
      data-header-tone={isDark ? 'light' : 'dark'}
      className={`px-5 pb-8 pt-32 lg:px-8 lg:pt-40 ${
        isDark ? 'bg-brand-black lg:pb-20' : 'bg-warm-white'
      } ${className}`}
    >
      <div className="mx-auto max-w-[80rem]">
        <ScrollReveal>
          {eyebrow && (
            <p
              className={`text-xs font-semibold uppercase tracking-[0.2em] ${eyebrowColorClass}`}
              style={eyebrowColorStyle}
            >
              {eyebrow}
            </p>
          )}

          <h1
            className={`mt-3 text-display leading-display ${
              isDark ? 'text-white' : 'text-brand-black'
            }`}
          >
            {heading}
          </h1>

          {description && (
            <p
              className={`mt-6 max-w-xl text-lg leading-body-lg ${
                isDark ? 'text-warm-grey/70' : 'text-dark-grey'
              }`}
            >
              {description}
            </p>
          )}
          {children}
        </ScrollReveal>
      </div>
    </section>
  )
}
