'use client'

import { useEffect, useRef, useState } from 'react'
import { CAMPAIGN_FUND_GOALS } from '@/lib/giving/campaign-progress'
import { LIVE_CAMPUSES, LIVE_FUNDS, LIVE_GOAL, liveContribution, liveOverage, liveTotal, parseLiveProgress, type LiveCampus, type LiveProgress } from '@/lib/giving/live-progress'

const circumference = 2 * Math.PI * 106
const money = (value: number) => new Intl.NumberFormat('en-NZ', { style: 'currency', currency: 'NZD', maximumFractionDigits: 2 }).format(value / 100).replace(/\.00$/, '')
const time = (value: string) => new Date(value).toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'Pacific/Auckland' })

export function GivingLiveTracker() {
  const [campus, setCampus] = useState<LiveCampus>('all')
  const [data, setData] = useState<LiveProgress | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [loading, setLoading] = useState(false)
  const refresh = useRef<() => void>(() => {})

  useEffect(() => {
    let active = true, inFlight = false
    let controller: AbortController | undefined
    const load = async () => {
      if (inFlight) return
      inFlight = true
      setLoading(true)
      controller = new AbortController()
      const timeout = window.setTimeout(() => controller?.abort(), 30_000)
      try {
        const response = await fetch(`/api/giving/campaign-progress/live?campus=${campus}`, { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('Totals unavailable')
        const next = parseLiveProgress(await response.json(), campus)
        if (active) { setData(next); setUnavailable(false) }
      } catch { if (active) setUnavailable(true) }
      finally { window.clearTimeout(timeout); inFlight = false; if (active) setLoading(false) }
    }
    refresh.current = () => { void load() }
    setUnavailable(false)
    void load()
    const resume = () => { if (!document.hidden) void load() }
    const timer = window.setInterval(resume, 5_000)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    return () => {
      active = false; controller?.abort(); window.clearInterval(timer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume); window.removeEventListener('online', resume)
    }
  }, [campus])

  const current = data?.campus === campus ? data : null
  const total = current ? liveTotal(current.receipts) : null
  const overage = current ? liveOverage(current.receipts) : 0
  const displayed = current?.receipts ?? null
  const goal = LIVE_GOAL
  const circleScale = Math.max(goal, total ?? 0)
  const percent = total === null ? null : Math.round(total / goal * 100)
  let offset = 0
  const segments = LIVE_FUNDS.map(fund => {
    const length = (displayed ? liveContribution(displayed, fund.key) : 0) / circleScale * circumference
    const start = offset; offset += length
    return { ...fund, length, start }
  })
  const overflows = segments.flatMap(segment => {
    if (segment.key === 'greatest-need') return []
    const excess = (displayed?.[segment.key] ?? 0) / CAMPAIGN_FUND_GOALS[segment.key] - 1
    return excess > 0 ? [{ ...segment, excess }] : []
  })
  return <main className="mx-auto max-w-[460px] px-6 pt-[max(22px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))]">
    <header className="mb-6 flex items-center justify-between gap-4">
      <h1 className="text-[26px] font-bold tracking-tight">One-off giving</h1>
      <img src="/images/global/ev-church-logo.png" alt="Ev Church" width={60} height={60} />
    </header>
    <label className="flex items-center justify-between gap-4 text-sm text-white/65">
      Campus
      <select aria-label="Campus" value={campus} onChange={event => {
        const choice = LIVE_CAMPUSES.find(item => item.key === event.target.value)
        if (choice) setCampus(choice.key)
      }} className="min-h-11 rounded-lg border border-white/15 bg-[#2d2025] px-3 text-warm-white">
        {LIVE_CAMPUSES.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select>
    </label>
    <div className="relative mx-auto my-6 size-[248px] max-[375px]:size-[220px]" role="img"
      aria-label={total === null ? 'Giving progress loading' : `${money(total)} given, ${percent}% of ${money(goal)} target`}>
      <svg viewBox="-8 -8 256 256" aria-hidden="true" className="size-full -rotate-90 fill-none stroke-[16]">
        <circle cx="120" cy="120" r="106" stroke="#2d2025" />
        {segments.map(({ key, color, length, start }) => {
          return <circle key={key} data-campaign-segment={key} cx="120" cy="120" r="106" stroke={color} strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-start}
            className="motion-safe:transition-[stroke-dasharray,stroke-dashoffset] motion-safe:duration-500" />
        })}
        {overflows.map(({ key, color, excess, start, length: segmentLength }) => {
          const radius = 118
          const perimeter = 2 * Math.PI * radius
          const length = Math.min(1, excess) * segmentLength / circumference * perimeter
          return <circle key={key} data-campaign-overflow={key} cx="120" cy="120" r={radius} stroke={color} strokeWidth={3}
            strokeDasharray={`${length} ${perimeter - length}`} strokeDashoffset={-start / circumference * perimeter}
            className="motion-safe:transition-[stroke-dasharray,stroke-dashoffset] motion-safe:duration-500" />
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[62px] leading-tight font-bold tracking-[-.06em] tabular-nums">{percent === null ? '—' : `${percent}%`}</span>
        <span className="mt-1 text-[13px] text-white/65">of ${goal / 100_000}K</span>
      </div>
    </div>
    <h2 className="text-center text-[15px] font-medium text-white/65">Given so far</h2>
    <p className="text-center text-[44px] font-bold tracking-[-.045em] tabular-nums">{total === null ? '—' : money(total)}</p>
    {overage > 0 && <p className="text-center text-sm tabular-nums text-white/65">+{money(overage)} above category targets</p>}
    <p className="mt-2 text-center text-sm text-white/65" data-contributor-count>
      <span className="font-semibold tabular-nums text-warm-white">{current ? current.contributorCount.toLocaleString('en-NZ') : '—'}</span>{' '}
      {current?.contributorCount === 1 ? 'person has' : 'people have'} contributed
    </p>
    <dl className="mt-6" aria-label="Giving by fund">
      {LIVE_FUNDS.map(({ key, label, color }) => {
        const amount = displayed?.[key] ?? null
        const goal = key === 'greatest-need' ? null : CAMPAIGN_FUND_GOALS[key]
        const excess = amount !== null && goal !== null ? Math.max(0, amount - goal) : 0
        return <div key={key} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 border-t border-white/15 py-[13px]">
          <dt className="flex items-center gap-2.5 text-[15px]"><span aria-hidden="true" className="size-2 rounded-full" style={{ background: color }} />{label}</dt>
          <dd className="text-right text-lg font-semibold tabular-nums">
            {amount === null ? '—' : money(amount - excess)}
          </dd>
          {goal !== null && <div className="col-span-2 pl-[18px] text-[11px] text-white/65">
            <div className="flex items-baseline justify-between gap-3 tabular-nums">
              <span>{amount === null ? '—' : `${Math.round(amount / goal * 100)}%`} of {money(goal)}</span>
              {excess > 0 && <span className="text-sm leading-none" aria-label={`${money(excess)} above target`}>+{money(excess)}</span>}
            </div>
            <div className="mt-1 h-[3px] overflow-hidden rounded bg-[#2d2025]"><span className="block h-full motion-safe:transition-[width]" style={{ background: color, width: `${Math.min(100, (amount ?? 0) / goal * 100)}%` }} /></div>
          </div>}
        </div>
      })}
    </dl>
    <footer className="flex items-center justify-between gap-3 border-t border-white/15 pt-4">
      <span role="status" className="text-[11px] leading-relaxed text-white/65">{unavailable
        ? current ? `Update failed · Last success ${time(current.updatedAt)}` : 'Totals unavailable · Retrying automatically'
        : current ? `Updated ${time(current.updatedAt)}` : 'Loading totals…'}</span>
      <button type="button" disabled={loading} onClick={() => refresh.current()} className="min-h-11 rounded-full bg-[#2d2025] px-4 py-3 text-xs font-medium disabled:opacity-60">Refresh</button>
    </footer>
  </main>
}
