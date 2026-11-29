import { describe, expect, it } from 'vitest'
import type { LaunchEntry } from '../chain/model.js'
import { backText, LogbookWatch, taskSession, WATCH_MAX, WATCH_MS } from './watch.js'

function setup() {
  const online = new Set<string>()
  const live = new Set(['caller'])
  let now = 0
  const watch = new LogbookWatch({ online: (machine) => online.has(machine), live: (caller) => live.has(caller), now: () => now })
  return { watch, online, live, tick: (ms: number) => (now += ms) }
}

describe('LogbookWatch', () => {
  it('tells the caller once, on its first call after the machine is back', () => {
    const { watch, online } = setup()
    watch.watch('caller', 's1', 'm1', 'laptop')
    expect(watch.take('caller')).toEqual([])
    online.add('m1')
    expect(watch.take('other')).toEqual([])
    expect(watch.take('caller')).toEqual([backText('laptop', 's1')])
    expect(watch.take('caller')).toEqual([])
  })

  it('drops the read of a caller that was stopped, handed over or archived', () => {
    const { watch, online, live } = setup()
    watch.watch('caller', 's1', 'm1', 'laptop')
    live.delete('caller')
    online.add('m1')
    expect(watch.take('caller')).toEqual([])
    live.add('caller')
    expect(watch.take('caller')).toEqual([])
    expect(watch.size).toBe(0)
  })

  it('keeps one read a session, forgets it after a day and keeps the newest when full', () => {
    const { watch, online, tick } = setup()
    watch.watch('caller', 's1', 'm1', 'laptop')
    watch.watch('caller', 's1', 'm1', 'laptop')
    expect(watch.size).toBe(1)
    tick(WATCH_MS)
    online.add('m1')
    expect(watch.take('caller')).toEqual([])
    for (let index = 0; index <= WATCH_MAX; index++) watch.watch('caller', `s${index}`, 'm1', 'laptop')
    expect(watch.size).toBe(WATCH_MAX)
  })
})

describe('taskSession', () => {
  it("is the task's newest launched session", () => {
    const launches: LaunchEntry[] = [
      { at: '2026-11-20T10:00:00.000Z', project: 'p', task: 'ABC-7', sessionId: 's1' },
      { at: '2026-11-20T11:00:00.000Z', project: 'p', task: 'ABC-7', sessionId: 's2', reason: 'relay' },
      { at: '2026-11-20T11:30:00.000Z', project: 'q', task: 'ABC-7', sessionId: 'x' },
    ]
    expect(taskSession(launches, 'p', 'abc-7')).toBe('s2')
    expect(taskSession(launches, 'p', 'ABC-8')).toBeUndefined()
  })
})
