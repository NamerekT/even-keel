import { afterEach, describe, expect, it, vi } from 'vitest'
import { knownTasks, MISSING_MS } from './knownTasks.js'

afterEach(() => {
  vi.useRealTimers()
})

describe('the keys a chat looks up (BTN-2027)', () => {
  it('sends every key wanted before the next tick as one request, and never asks for one again while it is asked', async () => {
    vi.useFakeTimers()
    const ask = vi.fn(async (tasks: string[]) => tasks.filter((task) => task !== 'ABC-404'))
    const known = knownTasks(ask)
    const changed = vi.fn()
    known.subscribe(changed)
    known.want(['ABC-1', 'ABC-2'])
    known.want(['ABC-2', 'ABC-404', 'ABC-3'])
    await vi.runAllTimersAsync()
    expect(ask).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledWith(['ABC-1', 'ABC-2', 'ABC-404', 'ABC-3'])
    expect(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-404'].map((task) => known.has(task))).toEqual([true, true, true, false])
    expect(changed).toHaveBeenCalledOnce()
    known.want(['ABC-1', 'ABC-404'])
    await vi.runAllTimersAsync()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('asks for a missing key again only after a while, and takes a failed request as no answer', async () => {
    vi.useFakeTimers()
    let now = 0
    const ask = vi.fn(async (): Promise<string[]> => {
      throw new Error('offline')
    })
    const known = knownTasks(ask, () => now)
    known.want(['ABC-1'])
    await vi.runAllTimersAsync()
    expect(known.has('ABC-1')).toBe(false)
    now = MISSING_MS - 1
    known.want(['ABC-1'])
    await vi.runAllTimersAsync()
    expect(ask).toHaveBeenCalledOnce()
    now = MISSING_MS
    known.want(['ABC-1'])
    await vi.runAllTimersAsync()
    expect(ask).toHaveBeenCalledTimes(2)
  })
})
