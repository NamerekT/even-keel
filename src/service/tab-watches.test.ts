import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TabFrame, TabInput, TabSink } from '../browser/live.js'
import { notice, type Notice } from '../notice/notice.js'
import { ACK_MS, FRAME_WAIT_MS, TabWatches, type WatchedTab } from './tab-watches.js'

const frame = (name: string): TabFrame => ({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from(name) })
const down: TabInput = { kind: 'mouse', type: 'down', x: 10, y: 20, button: 'left' }

/** A tab whose channel the test drives: how many times it was opened, what was typed into it, whether it is closed. */
function tab(key = 'one') {
  const seen = { opened: 0, closed: 0, typed: [] as TabInput[], sink: undefined as TabSink | undefined }
  const watched: WatchedTab = {
    key,
    name: 'main',
    open: async (sink) => {
      seen.opened++
      seen.sink = sink
      return { input: (batch) => void seen.typed.push(...batch), close: () => void seen.closed++ }
    },
  }
  return { seen, watched }
}

function viewer() {
  const got: string[] = []
  const numbers: number[] = []
  const ends: Notice[] = []
  const ids: string[] = []
  return {
    got,
    numbers,
    ends,
    ids,
    start: (id: string) => {
      expect(got).toEqual([])
      ids.push(id)
    },
    frame: (n: number, shown: TabFrame) => {
      numbers.push(n)
      got.push(Buffer.from(shown.jpeg).toString())
    },
    end: (why: Notice) => void ends.push(why),
  }
}

async function look(watches: TabWatches, watched: WatchedTab, page: ReturnType<typeof viewer>, who?: { device?: string }) {
  const leave = await watches.watch(watched, page, who)
  return { id: page.ids[0]!, leave }
}

describe('TabWatches', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('gives a slow viewer the newest frame once it confirms the one before, not the ones between', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const slow = viewer()
    const watch = await look(watches, watched, slow)
    await seen.sink!.frame(frame('a'))
    for (const name of ['b', 'c', 'd']) {
      const taken = seen.sink!.frame(frame(name))
      await vi.advanceTimersByTimeAsync(FRAME_WAIT_MS)
      await taken
    }
    expect(slow.got).toEqual(['a'])
    watches.take(watch.id, undefined, { ack: slow.numbers.at(-1)! })
    expect(slow.got).toEqual(['a', 'd'])
  })

  it('holds the source until a viewer takes the frame, and no longer than the wait', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const one = viewer()
    const watch = await look(watches, watched, one)
    await seen.sink!.frame(frame('a'))
    let taken = false
    void seen.sink!.frame(frame('b')).then(() => (taken = true))
    await vi.advanceTimersByTimeAsync(FRAME_WAIT_MS / 2)
    expect(taken).toBe(false)
    watches.take(watch.id, undefined, { ack: one.numbers[0]! })
    await vi.advanceTimersByTimeAsync(0)
    expect(taken).toBe(true)
  })

  it('shares one source between two viewers and shows the second the last frame at once', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const [first, second] = [viewer(), viewer()]
    const one = await look(watches, watched, first)
    await seen.sink!.frame(frame('a'))
    const two = await look(watches, watched, second)
    expect(seen.opened).toBe(1)
    expect(second.got).toEqual(['a'])
    one.leave()
    expect(seen.closed).toBe(0)
    two.leave()
    expect(seen.closed).toBe(1)
  })

  it('opens the source once for two viewers who come together', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    await Promise.all([watches.watch(watched, viewer()), watches.watch(watched, viewer())])
    expect(seen.opened).toBe(1)
  })

  it('opens anew after the last viewer left', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    ;(await look(watches, watched, viewer())).leave()
    await look(watches, watched, viewer())
    expect([seen.opened, seen.closed]).toEqual([2, 1])
  })

  it('closes a source nobody waits for any more by the time it opens', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const gone = new AbortController()
    let open!: () => void
    const slow: WatchedTab = { ...watched, open: async (sink) => (await new Promise<void>((resolve) => (open = resolve)), watched.open(sink)) }
    const watching = watches.watch(slow, viewer(), { gone: gone.signal })
    await vi.advanceTimersByTimeAsync(0)
    gone.abort()
    open()
    await expect(watching).rejects.toThrow()
    expect([seen.opened, seen.closed]).toEqual([1, 1])
  })

  it('tells everyone waiting why a source did not open and tries again for the next', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const failing: WatchedTab = { ...watched, open: () => Promise.reject(new Error('no tab')) }
    await expect(watches.watch(failing, viewer())).rejects.toThrow('no tab')
    await look(watches, watched, viewer())
    expect(seen.opened).toBe(1)
  })

  it('lets go of what a viewer held when it leaves', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const watch = await look(watches, watched, viewer())
    await look(watches, watched, viewer())
    watches.take(watch.id, undefined, { input: [down, { kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, text: 'a' }] })
    seen.typed.length = 0
    watch.leave()
    expect(seen.typed).toMatchObject([{ kind: 'key', type: 'up', code: 'KeyA' }, { kind: 'mouse', type: 'up', x: 10, y: 20, button: 'left' }])
  })

  it('ends every viewer with the reason of the source and forgets them', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const [first, second] = [viewer(), viewer()]
    const watch = await look(watches, watched, first)
    await look(watches, watched, second)
    const why = notice('browser.channelLost', { name: 'main' })
    seen.sink!.ended(why)
    expect([first.ends, second.ends]).toEqual([[why], [why]])
    expect(watches.take(watch.id, undefined, { input: [down] })).toBe(false)
    expect(seen.typed).toEqual([])
  })

  it('drops a viewer that never confirms its frame', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const dead = viewer()
    await look(watches, watched, dead)
    await seen.sink!.frame(frame('a'))
    await vi.advanceTimersByTimeAsync(ACK_MS)
    expect(dead.ends).toMatchObject([{ code: 'browser.channelLost' }])
    expect(seen.closed).toBe(1)
  })

  it('takes nothing from another device', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const watch = await look(watches, watched, viewer(), { device: 'phone' })
    expect(watches.take(watch.id, 'laptop', { input: [down] })).toBe(false)
    expect(seen.typed).toEqual([])
    expect(watches.take(watch.id, 'phone', { input: [down] })).toBe(true)
    expect(seen.typed).toEqual([down])
  })
})
