import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeSource, thenParams } from './fake.js'
import { EVENT_MS } from './fakeEvents.js'

afterEach(() => void vi.useRealTimers())

describe('?then= of the fake source', () => {
  it('lays its keys over the address and takes away an emptied one', () => {
    const next = thenParams(new URLSearchParams('ci=failure&huly=down&then=ci%3Dfixed%26huly%3D'), 'ci=fixed&huly=')
    expect(next.toString()).toBe('ci=fixed')
  })

  it('turns the page into the other state in place, its machines too', async () => {
    vi.useFakeTimers()
    const source = createFakeSource(`?machines=signIn&link=stale&then=${encodeURIComponent('machines=offline&link=live')}`)
    const online = async () => (await source.query<{ id: string; online: boolean }[]>('machines/list', {})).find((each) => each.id === 'machine-1')?.online
    let heard = 0
    source.onMachines(() => heard++)
    const before = online()
    await vi.advanceTimersByTimeAsync(EVENT_MS - 1)
    expect(await before).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    const after = online()
    await vi.advanceTimersByTimeAsync(EVENT_MS)
    expect(await after).toBe(false)
    expect(heard).toBeGreaterThan(0)
    expect(source.snapshot().link).toBe('live')
  })
})
