import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventHub, formatEvent, readyBroadcast } from './events.js'
import { OWN_KEYS } from './patch.js'

describe('formatEvent', () => {
  it('writes an SSE frame with the event name and JSON data', () => {
    expect(formatEvent('state', { a: 1 })).toBe('event: state\ndata: {"a":1}\n\n')
  })
})

describe('EventHub', () => {
  it('sends a broadcast to every subscriber until it unsubscribes', () => {
    const hub = new EventHub()
    const first: string[] = []
    const second: string[] = []
    const dropFirst = hub.subscribe((frame) => first.push(frame))
    hub.subscribe((frame) => second.push(frame))

    hub.broadcast('ping', 1)
    dropFirst()
    hub.broadcast('ping', 2)

    expect(first).toEqual([formatEvent('ping', 1)])
    expect(second).toEqual([formatEvent('ping', 1), formatEvent('ping', 2)])
    expect(hub.size).toBe(1)
  })

  it('closes only the streams of the tags signed out', () => {
    const hub = new EventHub()
    const ended: string[] = []
    hub.subscribe(() => {}, () => ended.push('phone'), 'token-phone')
    hub.subscribe(() => {}, () => ended.push('laptop'), 'token-laptop')
    hub.subscribe(() => {}, () => ended.push('local'))

    hub.closeTagged(['token-phone', 'token-gone'])

    expect(ended).toEqual(['phone'])
    expect(hub.size).toBe(2)
  })

  it('closes a stream alongside with the others and sends it no events', () => {
    const hub = new EventHub()
    const ended: string[] = []
    hub.alongside(() => ended.push('phone'), 'token-phone')
    hub.alongside(() => ended.push('laptop'), 'token-laptop')
    const left = hub.alongside(() => ended.push('left'))
    left()

    expect(hub.size).toBe(0)
    hub.closeTagged(['token-phone'])
    expect(ended).toEqual(['phone'])
    hub.closeAll()
    expect(ended).toEqual(['phone', 'laptop'])
  })

  it('does not repeat an event whose data has not changed since its last broadcast', () => {
    const hub = new EventHub()
    const frames: string[] = []
    hub.subscribe((frame) => frames.push(frame))

    hub.broadcast('state', { a: 1 })
    hub.broadcast('state', { a: 1 })
    hub.broadcast('ping', 1)
    hub.broadcast('state', { a: 2 })
    hub.broadcast('state', { a: 1 })

    expect(frames).toEqual([
      formatEvent('state', { a: 1 }),
      formatEvent('ping', 1),
      formatEvent('state', { a: 2 }),
      formatEvent('state', { a: 1 }),
    ])
  })

  describe('broadcastSoon', () => {
    afterEach(() => { vi.useRealTimers() })

    it('builds the data at once when nothing was built within the window, then folds a burst into one trailing build of the latest', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))
      let n = 0
      const produce = vi.fn(() => ({ n: ++n }))

      hub.broadcastSoon('state', produce)
      expect(frames).toEqual([formatEvent('state', { n: 1 })])
      hub.broadcastSoon('state', produce)
      hub.broadcastSoon('state', produce)
      hub.broadcastSoon('state', produce)
      expect(produce).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(199)
      expect(produce).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(1)
      expect(produce).toHaveBeenCalledTimes(2)
      expect(frames).toEqual([formatEvent('state', { n: 1 }), formatEvent('state', { n: 2 })])

      vi.advanceTimersByTime(1000)
      expect(produce).toHaveBeenCalledTimes(2)
    })

    it('takes the last producer asked for in a burst', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))

      hub.broadcastSoon('state', () => 'a')
      hub.broadcastSoon('state', () => 'b')
      hub.broadcastSoon('state', () => 'c')
      vi.advanceTimersByTime(200)

      expect(frames).toEqual([formatEvent('state', 'a'), formatEvent('state', 'c')])
    })

    it('builds at once again after a quiet window', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))

      hub.broadcastSoon('state', () => 1)
      vi.advanceTimersByTime(250)
      hub.broadcastSoon('state', () => 2)

      expect(frames).toEqual([formatEvent('state', 1), formatEvent('state', 2)])
    })

    it('builds nothing while no page listens, and a page that comes later is not held back by the old data', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const produce = vi.fn(() => ({ a: 1 }))
      hub.broadcast('state', { a: 1 })
      hub.broadcastSoon('state', produce)
      vi.advanceTimersByTime(1000)
      expect(produce).not.toHaveBeenCalled()

      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))
      hub.broadcastSoon('state', produce)
      expect(frames).toEqual([formatEvent('state', { a: 1 })])
    })
  })

  describe('broadcastNow', () => {
    afterEach(() => { vi.useRealTimers() })

    it("builds at once inside the window, and its build serves the window's pending call (BTN-2068)", () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))

      hub.broadcastSoon('state', () => 1)
      hub.broadcastSoon('state', () => 2)
      vi.advanceTimersByTime(50)
      hub.broadcastNow('state', () => 3)
      expect(frames).toEqual([formatEvent('state', 1), formatEvent('state', 3)])

      vi.advanceTimersByTime(1000)
      expect(frames).toEqual([formatEvent('state', 1), formatEvent('state', 3)])
    })

    it('opens a window for the background calls after it', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))

      hub.broadcastNow('state', () => 1)
      hub.broadcastSoon('state', () => 2)
      expect(frames).toEqual([formatEvent('state', 1)])
      vi.advanceTimersByTime(200)
      expect(frames).toEqual([formatEvent('state', 1), formatEvent('state', 2)])
    })

    it('hands its build to a watcher asked before it', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      hub.subscribe(() => {})
      const seen: unknown[] = []
      hub.watch('state', (data) => seen.push(data), 2000)
      const produce = vi.fn(() => 'a')
      hub.broadcastNow('state', produce)
      vi.advanceTimersByTime(0)
      expect(seen).toEqual(['a'])
      expect(produce).toHaveBeenCalledTimes(1)
    })
  })

  describe('settleNow', () => {
    afterEach(() => { vi.useRealTimers() })

    it('builds after the caller answered, inside the window too, and marks the call it serves, the data unchanged too', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))
      hub.broadcastSoon('state', () => ({ a: 1 }))
      frames.length = 0

      const call = hub.settleNow('state', () => ({ a: 1 }))
      expect(frames).toEqual([])
      vi.advanceTimersByTime(0)

      expect(call).toBe(2)
      expect(frames).toEqual([formatEvent('stateBuilt', { call: 2 })])
    })

    it("serves the window's pending call with the same build and marks it once", () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))
      hub.broadcastSoon('state', () => 1)
      hub.broadcastSoon('state', () => 2)

      const call = hub.settleNow('state', () => 3)
      vi.advanceTimersByTime(1000)

      expect(call).toBe(3)
      expect(frames).toEqual([formatEvent('state', 1), formatEvent('state', 3), formatEvent('stateBuilt', { call: 3 })])
    })

    it('sends the mark once for several calls in one turn', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))

      hub.settleNow('state', () => 1)
      const last = hub.settleNow('state', () => 1)
      vi.advanceTimersByTime(1000)

      expect(frames).toEqual([formatEvent('state', 1), formatEvent('stateBuilt', { call: last })])
    })
  })

  describe('watch', () => {
    afterEach(() => { vi.useRealTimers() })

    it('hands the watcher the data once per its window while no page listens, the last producer of a burst', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const seen: unknown[] = []
      hub.watch('state', (data) => seen.push(data), 2000)
      hub.broadcastSoon('state', () => 'a')
      hub.broadcastSoon('state', () => 'b')
      vi.advanceTimersByTime(0)
      expect(seen).toEqual(['b'])
      hub.broadcastSoon('state', () => 'c')
      hub.broadcastSoon('state', () => 'd')
      vi.advanceTimersByTime(1999)
      expect(seen).toEqual(['b'])
      vi.advanceTimersByTime(1)
      expect(seen).toEqual(['b', 'd'])
      vi.advanceTimersByTime(10_000)
      expect(seen).toEqual(['b', 'd'])
    })

    it('takes the data a page build made since it was asked instead of building it again', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      hub.subscribe(() => {})
      const seen: unknown[] = []
      hub.watch('state', (data) => seen.push(data), 2000)
      const produce = vi.fn(() => ({ n: produce.mock.calls.length }))
      hub.broadcastSoon('state', produce)
      vi.advanceTimersByTime(0)
      expect(produce).toHaveBeenCalledTimes(1)
      expect(seen).toEqual([{ n: 1 }])
    })

    it('hands the data to every watcher of the event, each on its own window (BTN-842)', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const log: unknown[] = []
      const demo: unknown[] = []
      hub.watch('state', (data) => log.push(data), 2000)
      hub.watch('state', (data) => demo.push(data), 500)
      const produce = vi.fn(() => 'a')
      hub.broadcastSoon('state', produce)
      vi.advanceTimersByTime(0)
      expect(log).toEqual(['a'])
      expect(demo).toEqual(['a'])
      expect(produce).toHaveBeenCalledTimes(1)
      hub.broadcastSoon('state', () => 'b')
      vi.advanceTimersByTime(500)
      expect(demo).toEqual(['a', 'b'])
      expect(log).toEqual(['a'])
      vi.advanceTimersByTime(1500)
      expect(log).toEqual(['a', 'b'])
    })

    it('takes no build of another watcher that came before a newer call', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const first: unknown[] = []
      const second: unknown[] = []
      hub.watch('state', (data) => first.push(data), 100)
      hub.broadcastSoon('state', () => 'a')
      vi.advanceTimersByTime(0)
      hub.watch('state', (data) => second.push(data), 100)
      vi.advanceTimersByTime(50)
      hub.broadcastSoon('state', () => 'b')
      vi.advanceTimersByTime(0)
      expect(second).toEqual(['b'])
      vi.advanceTimersByTime(10)
      hub.broadcastSoon('state', () => 'c')
      vi.advanceTimersByTime(40)
      expect(first).toEqual(['a', 'c'])
    })

    it('keeps watching after a watcher throws', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      let calls = 0
      hub.watch('state', () => { calls++; throw new Error('boom') }, 100)
      hub.broadcastSoon('state', () => 1)
      vi.advanceTimersByTime(0)
      hub.broadcastSoon('state', () => 2)
      vi.advanceTimersByTime(100)
      expect(calls).toBe(2)
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })
  })

  describe('readyBroadcast', () => {
    afterEach(() => { vi.useRealTimers() })

    it('builds nothing for a change reported before the producer is ready, then sends it once (BTN-1285)', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))
      const seen: unknown[] = []
      hub.watch('state', (data) => seen.push(data), 2000)
      const state = readyBroadcast(hub, 'state')
      state.changed()
      state.changed()
      vi.advanceTimersByTime(10_000)
      expect(seen).toEqual([])
      expect(frames).toEqual([])
      const produce = vi.fn(() => 'a')
      state.ready(produce)
      vi.advanceTimersByTime(0)
      expect(produce).toHaveBeenCalledTimes(1)
      expect(frames).toEqual([formatEvent('state', 'a')])
      expect(seen).toEqual(['a'])
      expect(error).not.toHaveBeenCalled()
      error.mockRestore()
    })

    it('holds what others report of the event themselves, until the producer is ready (BTN-2161)', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const seen: unknown[] = []
      hub.watch('state', (data) => seen.push(data), 2000)
      const state = readyBroadcast(hub, 'state')
      const early = vi.fn(() => { throw new ReferenceError('not declared yet') })
      hub.broadcastSoon('state', early)
      hub.broadcastNow('state', early)
      vi.advanceTimersByTime(10_000)
      expect(early).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
      state.ready(() => 'a')
      vi.advanceTimersByTime(0)
      expect(seen).toEqual(['a'])
      error.mockRestore()
    })

    it('sends nothing on ready without a change before it, and each change after it', () => {
      vi.useFakeTimers()
      const hub = new EventHub()
      const frames: string[] = []
      hub.subscribe((frame) => frames.push(frame))
      const state = readyBroadcast(hub, 'state')
      let n = 0
      state.ready(() => ++n)
      vi.advanceTimersByTime(1000)
      expect(frames).toEqual([])
      state.changed()
      vi.advanceTimersByTime(1000)
      expect(frames).toEqual([formatEvent('state', 1)])
    })
  })

  describe('an event sent in parts', () => {
    const session = (sessionId: string, lamp: string) => ({ sessionId, lamp })
    const parted = () => {
      const hub = new EventHub({ state: { sessions: 'sessionId' } })
      const frames: string[] = []
      hub.join('state', { a: 1, b: 1, sessions: [session('s-1', 'working'), session('s-2', 'finished')] }, (frame) => frames.push(frame))
      return { hub, frames }
    }
    const patchOf = (frame: string | undefined) => {
      expect(frame).toMatch(/^event: statePatch\ndata: .*\n\n$/)
      return JSON.parse(frame!.slice(frame!.indexOf('data: ') + 6)) as unknown
    }

    it('sends a joining page the data whole, then only the parts that changed', () => {
      const { hub, frames } = parted()
      expect(frames).toEqual([formatEvent('state', { a: 1, b: 1, sessions: [session('s-1', 'working'), session('s-2', 'finished')] })])

      hub.broadcast('state', { a: 1, b: 2, sessions: [session('s-1', 'working'), session('s-2', 'finished')] })
      expect(patchOf(frames[1])).toEqual({ parts: { b: 2 } })
    })

    it('sends a keyed part by its changed entries, with the order only when it changed', () => {
      const { hub, frames } = parted()
      hub.broadcast('state', { a: 1, b: 1, sessions: [session('s-1', 'finished'), session('s-2', 'finished')] })
      hub.broadcast('state', { a: 1, b: 1, sessions: [session('s-3', 'working'), session('s-1', 'finished')] })

      expect(patchOf(frames[1])).toEqual({ keyed: { sessions: { by: 'sessionId', changed: [session('s-1', 'finished')] } } })
      expect(patchOf(frames[2])).toEqual({ keyed: { sessions: { by: 'sessionId', order: ['s-3', 's-1'], changed: [session('s-3', 'working')] } } })
    })

    it('names the parts gone, and sends nothing when no part changed', () => {
      const { hub, frames } = parted()
      hub.broadcast('state', { a: 1, b: 1, sessions: [session('s-1', 'working'), session('s-2', 'finished')] })
      hub.broadcast('state', { a: 1, b: undefined, sessions: [session('s-1', 'working'), session('s-2', 'finished')] })

      expect(frames).toHaveLength(2)
      expect(patchOf(frames[1])).toEqual({ gone: ['b'] })
    })

    it('sends a keyed part whole when its entries do not name themselves apart', () => {
      const { hub, frames } = parted()
      const twins = [session('s-1', 'working'), session('s-1', 'finished')]
      hub.broadcast('state', { a: 1, b: 1, sessions: twins })
      hub.broadcast('state', { a: 1, b: 1, sessions: [session('s-1', 'working')] })

      expect(patchOf(frames[1])).toEqual({ parts: { sessions: twins } })
      expect(patchOf(frames[2])).toEqual({ keyed: { sessions: { by: 'sessionId', order: ['s-1'], changed: [session('s-1', 'working')] } } })
    })

    describe('a part keyed by its own keys (BTN-1326)', () => {
      const ci = (checkedAt: string) => ({ remote: 'origin', checkedAt })
      const byProject = () => {
        const hub = new EventHub({ state: { ci: OWN_KEYS } })
        const frames: string[] = []
        hub.join('state', { ci: { p1: [ci('t1')], p2: [ci('t1')] } }, (frame) => frames.push(frame))
        return { hub, frames }
      }

      it('sends only the keys that changed, with the order only when it changed', () => {
        const { hub, frames } = byProject()
        hub.broadcast('state', { ci: { p1: [ci('t1')], p2: [ci('t2')] } })
        hub.broadcast('state', { ci: { p3: [], p2: [ci('t2')] } })

        expect(patchOf(frames[1])).toEqual({ byKey: { ci: { changed: { p2: [ci('t2')] } } } })
        expect(patchOf(frames[2])).toEqual({ byKey: { ci: { order: ['p3', 'p2'], changed: { p3: [] } } } })
      })

      it('sends nothing when no key changed, and the part whole when it is no dictionary', () => {
        const { hub, frames } = byProject()
        hub.broadcast('state', { ci: { p1: [ci('t1')], p2: [ci('t1')] } })
        hub.broadcast('state', { ci: null })
        hub.broadcast('state', { ci: { p1: [] } })

        expect(frames).toHaveLength(3)
        expect(patchOf(frames[1])).toEqual({ parts: { ci: null } })
        expect(patchOf(frames[2])).toEqual({ byKey: { ci: { order: ['p1'], changed: { p1: [] } } } })
      })
    })

    it('moves the pages already there to the data a new page joins with, so all share one base', () => {
      const { hub, frames } = parted()
      const late: string[] = []
      hub.join('state', { a: 2, b: 1, sessions: [session('s-1', 'working'), session('s-2', 'finished')] }, (frame) => late.push(frame))
      hub.broadcast('state', { a: 1, b: 1, sessions: [session('s-1', 'working'), session('s-2', 'finished')] })

      expect(patchOf(frames[1])).toEqual({ parts: { a: 2 } })
      expect(patchOf(frames[2])).toEqual({ parts: { a: 1 } })
      expect(late).toEqual([formatEvent('state', { a: 2, b: 1, sessions: [session('s-1', 'working'), session('s-2', 'finished')] }), frames[2]])
    })

    it('sends the data whole again once the pages that had a base are gone', () => {
      vi.useFakeTimers()
      const hub = new EventHub({ state: {} })
      const frames: string[] = []
      const leave = hub.join('state', { a: 1 }, (frame) => frames.push(frame))
      leave()
      hub.broadcastSoon('state', () => ({ a: 2 }))
      hub.subscribe((frame) => frames.push(frame))
      hub.broadcast('state', { a: 3 })

      expect(frames).toEqual([formatEvent('state', { a: 1 }), formatEvent('state', { a: 3 })])
      vi.useRealTimers()
    })
  })

  it('sends a signal every time, even with the same data', () => {
    const hub = new EventHub()
    const frames: string[] = []
    hub.subscribe((frame) => frames.push(frame))

    hub.signal('transcript', { sessionId: 's-1' })
    hub.signal('transcript', { sessionId: 's-1' })

    expect(frames).toEqual([formatEvent('transcript', { sessionId: 's-1' }), formatEvent('transcript', { sessionId: 's-1' })])
  })
})
