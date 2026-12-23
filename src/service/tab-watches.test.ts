import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FilesState, FileUpload, PageState, TabFrame, TabInput, TabSink } from '../browser/live.js'
import type { PickedPlace, PlaceMark } from '../browser/place.js'
import { notice, type Notice } from '../notice/notice.js'
import { ACK_MS, FRAME_WAIT_MS, TabWatches, type WatchedTab } from './tab-watches.js'

const frame = (name: string): TabFrame => ({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from(name) })
const down: TabInput = { kind: 'mouse', type: 'down', x: 10, y: 20, button: 'left' }

/** A tab whose channel the test drives: how many times it was opened, what was typed into it, whether it is closed. */
function tab(key = 'one') {
  const seen = {
    opened: 0,
    closed: 0,
    typed: [] as TabInput[],
    given: [] as Array<FileUpload & { text: string }>,
    chosen: [] as string[][],
    sink: undefined as TabSink | undefined,
  }
  const watched: WatchedTab = {
    key,
    name: 'main',
    open: async (sink) => {
      seen.opened++
      seen.sink = sink
      return {
        input: (batch) => void seen.typed.push(...batch),
        upload: async (file, body) => {
          let text = ''
          for await (const piece of body) text += Buffer.from(piece).toString()
          seen.given.push({ ...file, text })
          return `file-${seen.given.length}`
        },
        choose: async (ask, ids) => void seen.chosen.push([ask, ...ids]),
        close: () => void seen.closed++,
      }
    },
  }
  return { seen, watched }
}
const body = async function* (...pieces: string[]) {
  for (const piece of pieces) yield Buffer.from(piece)
}
const state = (title: string): PageState => ({ url: 'https://example.com/', title, label: null, back: false, forward: false, loading: false, driver: null, waits: false, cursor: null, selection: '', failed: null, under: null, spots: [] })
const asking = (id: string): FilesState => ({ ask: { id, multiple: false, accept: '' }, saved: [] })

function viewer() {
  const got: string[] = []
  const numbers: number[] = []
  const ends: Notice[] = []
  const ids: string[] = []
  const told: FilesState[] = []
  const pages: PageState[] = []
  const places: string[] = []
  return {
    places,
    got,
    numbers,
    ends,
    ids,
    told,
    pages,
    page: (state: PageState) => {
      expect(ids).toHaveLength(1)
      pages.push(state)
    },
    place: (picked: PickedPlace, jpeg: Uint8Array) => void places.push(`${picked.id}: ${jpeg.length}`),
    files: (state: FilesState) => {
      expect(ids).toHaveLength(1)
      told.push(state)
    },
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

  it('keeps the marks of every page that looks, and takes away those of one that left', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const [first, second] = [viewer(), viewer()]
    const one = await look(watches, watched, first)
    const two = await look(watches, watched, second)
    const [a, b] = ['a', 'b'].map((id): PlaceMark => ({ id, anchor: { url: 'https://example.com/', tight: false, nodes: [{ path: ['p'], tag: 'p', name: '' }], left: [0, 0], top: [0, 0], right: [0, 0], bottom: [0, 0] } }))
    watches.take(one.id, undefined, { input: [{ kind: 'marks', marks: [a!] }, { kind: 'look', at: { x: 1, y: 1 } }] })
    watches.take(two.id, undefined, { input: [{ kind: 'marks', marks: [b!] }] })
    expect(seen.typed.at(-1)).toEqual({ kind: 'marks', marks: [a, b] })
    seen.sink!.place({ id: 'a', place: null }, Buffer.from('shot'))
    expect([first.places, second.places]).toEqual([['a: 4'], ['a: 4']])
    one.leave()
    expect(seen.typed.slice(-2)).toEqual([{ kind: 'look', at: null }, { kind: 'marks', marks: [b] }])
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

  it('tells of the files whatever the frames wait for, and the newest of them to a second viewer', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const early: WatchedTab = { ...watched, open: (sink) => (sink.files(asking('zero')), watched.open(sink)) }
    const [first, second] = [viewer(), viewer()]
    await look(watches, early, first)
    void seen.sink!.frame(frame('a'))
    seen.sink!.files(asking('one'))
    expect(first.told).toEqual([asking('zero'), asking('one')])
    await look(watches, early, second)
    expect(second.told).toEqual([asking('one')])
  })

  it('tells what the tab is in the same way', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const [first, second] = [viewer(), viewer()]
    await look(watches, watched, first)
    for (const title of ['One', 'Two']) seen.sink!.page(state(title))
    await look(watches, watched, second)
    expect([first.pages, second.pages]).toEqual([[state('One'), state('Two')], [state('Two')]])
  })

  it("carries a page's file and its choice to the tab", async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const { id } = await look(watches, watched, viewer(), { device: 'phone' })
    const file = await watches.upload(id, 'phone', { ask: 'one', name: 'a.txt', size: 5 }, body('he', 'llo'))
    await watches.choose(id, 'phone', 'one', [file])
    await watches.choose(id, 'phone', 'two', [])
    expect(seen.given).toEqual([{ ask: 'one', name: 'a.txt', size: 5, text: 'hello' }])
    expect(seen.chosen).toEqual([['one', 'file-1'], ['two']])
  })

  it('takes no file and no choice from another device or for a watch that is over', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const { id, leave } = await look(watches, watched, viewer(), { device: 'phone' })
    const gone = { notice: { code: 'browser.choiceGone' } }
    const file = { ask: 'one', name: 'a.txt', size: 1 }
    await expect(watches.upload(id, 'laptop', file, body('a'))).rejects.toMatchObject(gone)
    await expect(watches.choose(id, undefined, 'one', [])).rejects.toMatchObject(gone)
    leave()
    await expect(watches.upload(id, 'phone', file, body('a'))).rejects.toMatchObject(gone)
    await expect(watches.choose(id, 'phone', 'one', [])).rejects.toMatchObject(gone)
    expect([seen.given, seen.chosen]).toEqual([[], []])
  })
})
