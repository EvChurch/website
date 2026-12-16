// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { PublicConnectGroup } from '@/lib/connect-groups/public'
import { ConnectGroupsFinder } from './ConnectGroupsFinder'

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

const groups: PublicConnectGroup[] = [
  {
    id: 1,
    publicName: 'North Connect Group',
    rockGroupGuid: '9756a8fd-a865-4070-add3-03b3396c4b9a',
    campus: { name: 'North', slug: 'north' },
    meetingDay: 0,
    meetingTime: '12:30:00',
    scheduleText: 'Sunday at 12:30 PM',
  },
  {
    id: 2,
    publicName: 'Central Connect Group',
    rockGroupGuid: '30f8c58b-c132-404d-a0b2-e0f96cc54c51',
    campus: { name: 'Central', slug: 'central' },
    meetingDay: 2,
    meetingTime: '19:00:00',
    scheduleText: 'Tuesday at 7:00 PM',
  },
]

function click(container: HTMLElement, label: string) {
  const control = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === label,
  )
  control?.click()
}

describe('ConnectGroupsFinder', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('shows every group and passes the selected Rock GroupGuid to the launcher', async () => {
    await act(async () => root.render(<ConnectGroupsFinder groups={groups} />))

    expect(container.textContent).toContain('North Connect Group')
    expect(container.textContent).toContain('Central Connect Group')
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('Sunday at 12:30 PM')
    expect(container.textContent).not.toContain('Leaders')
    expect(
      Array.from(container.querySelectorAll('a')).some(
        (link) =>
          link.getAttribute('href') ===
          '?launcher=connect-group&groupGuid=9756a8fd-a865-4070-add3-03b3396c4b9a',
      ),
    ).toBe(true)
  })

  it('filters by campus and meeting day without dropping the all-groups option', async () => {
    await act(async () => root.render(<ConnectGroupsFinder groups={groups} />))

    await act(async () => click(container, 'North'))
    expect(container.textContent).toContain('North Connect Group')
    expect(container.textContent).not.toContain('Central Connect Group')

    await act(async () => click(container, 'Tuesday'))
    expect(container.textContent).toContain('No Connect Groups match those filters')

    await act(async () => click(container, 'All campuses'))
    expect(container.textContent).toContain('Central Connect Group')
    expect(container.textContent).not.toContain('North Connect Group')
  })
})
