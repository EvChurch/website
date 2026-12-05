import type { Metadata, Viewport } from 'next'
import { Albert_Sans } from 'next/font/google'
import '@/styles/globals.css'

const albert = Albert_Sans({ subsets: ['latin'], variable: '--font-albert-sans', display: 'swap' })
export const metadata: Metadata = { title: 'One-off giving | Ev Church', robots: { index: false, follow: false } }
export const viewport: Viewport = { themeColor: '#0F0004', width: 'device-width', initialScale: 1, viewportFit: 'cover' }
export default function GivingLiveLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en-NZ" className={albert.variable}><body className="bg-brand-black font-sans text-warm-white antialiased">{children}</body></html>
}
