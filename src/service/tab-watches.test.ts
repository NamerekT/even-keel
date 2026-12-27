import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FilesState, FileUpload, PageState, TabFrame, TabInput, TabSink, TabVideo } from '../browser/live.js'
import { PICTURE, type Cast, type MirrorBatch } from '../browser/mirror-shape.js'
import type { PickedPlace, PlaceMark } from '../browser/place.js'
import { notice, type Notice } from '../notice/notice.js'
import { ACK_MS, FRAME_WAIT_MS, KEY_EACH_MS, TabWatches, VIDEO_WAIT_MS, type WatchedTab } from './tab-watches.js'

const frame = (name: string): TabFrame => ({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from(name) })
const down: TabInput = { kind: 'mouse', type: 'down', x: 10, y: 20, button: 'left' }

/** A tab whose channel the test drives: how many times it was opened, what was typed into it, whether it is closed. */
function tab(key = 'one') {
  const seen = {
    opened: 0,
    closed: 0,
    keys: 0,
    typed: [] as TabInput[],
    given: [] as Array<FileUpload & { text: string }>,
    chosen: [] as string[][],
    /** What was asked for of the tab, at its opening and since. */
    casts: [] as Array<Cast | undefined>,
    sink: undefined as TabSink | undefined,
  }
  const watched: WatchedTab = {
    key,
    name: 'main',
    open: async (sink, cast) => {
      seen.opened++
      seen.casts.push(cast)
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
        cast: (next) => void seen.casts.push(next),
        key: () => void seen.keys++,
        asset: async (url) => ({ type: 'image/png', body: Buffer.from(url) }),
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

describe('the mirror of a watched tab (BTN-2369)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const batch = (name: string, { doc = 'd1', full = false, size = 0 } = {}): MirrorBatch => ({ doc, full, width: 800, height: 600, dark: true, body: Buffer.concat([Buffer.from(name), Buffer.alloc(size)]) })
  const whole = (name: string, doc?: string) => batch(name, { full: true, ...(doc !== undefined && { doc }) })
  const boxed = (name: string): TabFrame => ({ ...frame(name), info: { ...frame(name).info, boxes: [{ id: 1, box: { x: 0, y: 0, width: 1, height: 1 }, dx: 0, dy: 0 }] } })

  /** A page that looks at the mirror and says at once that it has drawn, unless it is `slow`. */
  async function mirrored(watches: TabWatches, watched: WatchedTab, { slow = false } = {}) {
    const page = viewer()
    const parts: string[] = []
    const numbers: number[] = []
    let assets = ''
    let id = ''
    const mirror = (n: number, next: MirrorBatch | null) => {
      numbers.push(n)
      parts.push(next === null ? 'none' : Buffer.from(next.body).toString().replace(/\0+$/, ''))
      if (!slow) queueMicrotask(() => watches.take(id, undefined, { drawn: n }))
    }
    const start = (watch: string, key: string) => {
      id = watch
      assets = key
      page.start(watch)
    }
    const leave = await watches.watch(watched, { ...page, start, mirror }, { mirror: true })
    return { ...page, parts, assets: () => assets, leave, drew: () => watches.take(id, undefined, { drawn: numbers.at(-1)! }) }
  }
  const turn = () => vi.advanceTimersByTimeAsync(0)

  it('takes no pictures of the tab, and gives every change in its order, one at a time', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await mirrored(watches, watched, { slow: true })
    expect(seen.casts).toEqual([{ picture: false, mirror: false }, { picture: false, mirror: true, full: true }])
    for (const next of [whole('page'), batch('a'), batch('b')]) await seen.sink!.mirror!(next)
    expect(page.parts).toEqual(['page'])
    page.drew()
    expect(page.parts).toEqual(['page', 'a'])
    page.drew()
    expect(page.parts).toEqual(['page', 'a', 'b'])
  })

  it('tells the page whole for one who joins, and only to them', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const first = await mirrored(watches, watched)
    await seen.sink!.mirror!(whole('page'))
    const second = await mirrored(watches, watched)
    expect(seen.casts.at(-1)).toEqual({ picture: false, mirror: true, full: true })
    // A change on its way before the page was told whole is part of it.
    await seen.sink!.mirror!(batch('a'))
    await seen.sink!.mirror!(whole('page a'))
    await seen.sink!.mirror!(batch('b'))
    await turn()
    expect([first.parts, second.parts]).toEqual([['page', 'a', 'b'], ['page a', 'b']])
    await seen.sink!.mirror!(whole('next', 'd2'))
    await turn()
    expect([first.parts.at(-1), second.parts.at(-1)]).toEqual(['next', 'next'])
  })

  it('takes pictures only while somebody looks at them, and gives the mirror none but of a canvas', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const mirror = await mirrored(watches, watched)
    const pictures = viewer()
    const { leave } = await look(watches, watched, pictures)
    expect(seen.casts.at(-1)).toEqual({ picture: true, mirror: true })
    await seen.sink!.frame(frame('page'))
    expect([mirror.got, pictures.got]).toEqual([[], ['page']])
    leave()
    expect(seen.casts.at(-1)).toEqual({ picture: false, mirror: true })
    await seen.sink!.frame(boxed('canvas'))
    expect(mirror.got).toEqual(['canvas'])
  })

  it('starts the mirror on a tab watched as a picture, and stops it after the last one', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    await look(watches, watched, viewer())
    expect(seen.casts).toEqual([PICTURE])
    const { leave } = await mirrored(watches, watched)
    leave()
    expect(seen.casts.slice(1)).toEqual([{ picture: true, mirror: true, full: true }, PICTURE])
  })

  it('drops what a slow viewer does not take, and tells it the page whole again', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await mirrored(watches, watched, { slow: true })
    const asked = seen.casts.length
    await seen.sink!.mirror!(whole('page'))
    for (const name of ['a', 'b']) await seen.sink!.mirror!(batch(name, { size: 9 * 1024 * 1024 }))
    expect(seen.casts.slice(asked)).toEqual([{ picture: false, mirror: true, full: true }])
    await seen.sink!.mirror!(batch('c'))
    await seen.sink!.mirror!(whole('page a b c'))
    page.drew()
    expect(page.parts).toEqual(['page', 'page a b c'])
  })

  it('says that the page cannot be mirrored, and lets go of a viewer that draws nothing', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await mirrored(watches, watched, { slow: true })
    await seen.sink!.mirror!(null)
    expect(page.parts).toEqual(['none'])
    await seen.sink!.mirror!(whole('page'))
    await vi.advanceTimersByTimeAsync(ACK_MS)
    expect(page.ends).toMatchObject([{ code: 'browser.channelLost' }])
    expect(seen.closed).toBe(1)
  })

  it('gives what the page shows only by the key of a tab watched now', async () => {
    const watches = new TabWatches()
    const { watched } = tab()
    const page = await mirrored(watches, watched)
    expect(page.assets().length).toBeGreaterThan(20)
    expect(await watches.asset(page.assets(), 'a.png')).toEqual({ type: 'image/png', body: Buffer.from('a.png') })
    expect(await watches.asset('', 'a.png')).toBeUndefined()
    page.leave()
    expect(await watches.asset(page.assets(), 'a.png')).toBeUndefined()
  })

  it('asks for the theme of the page that came last or switched its own, and keeps it when one leaves (BTN-2441)', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const [one, two] = [viewer(), viewer()]
    await watches.watch(watched, one, { dark: true })
    const leave = await watches.watch(watched, two, { dark: false })
    expect(seen.casts.map((cast) => cast?.dark)).toEqual([true, false])
    leave()
    expect(seen.casts).toHaveLength(2)
    watches.take(one.ids[0]!, undefined, { dark: true })
    watches.take(one.ids[0]!, undefined, { dark: true })
    expect(seen.casts.slice(2)).toEqual([{ picture: true, mirror: false, dark: true }])
  })

  it('has the theme there before the first batch of the mirror', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    await watches.watch(watched, viewer(), { mirror: true, dark: true })
    expect(seen.casts).toEqual([{ picture: false, mirror: false, dark: true }, { picture: false, mirror: true, full: true, dark: true }])
  })
})

describe('the video of a tab (BTN-2480)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const piece = (name: string): TabVideo => ({ info: { width: 800, height: 600, scale: 1 }, key: name.startsWith('K'), codec: 'avc1.42001f', body: Buffer.from(name) })
  /** A page that looks at the video; `confirm` — it has shown all that came. */
  async function film(watches: TabWatches, watched: WatchedTab, density = 2) {
    const page = viewer()
    const films: string[] = []
    let last = 0
    const leave = await watches.watch(watched, { ...page, video: (n, { body }) => ((last = n), void films.push(Buffer.from(body).toString())) }, { density })
    const id = page.ids[0]!
    return { ...page, films, leave, id, confirm: () => watches.take(id, undefined, { shown: last }) }
  }
  const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

  it('is wanted at the largest density, alone while nobody looks at pictures', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    await film(watches, watched, 1)
    const second = await film(watches, watched, 2)
    const leave = await watches.watch(watched, viewer())
    leave()
    second.leave()
    expect(seen.casts.map((cast) => cast?.video)).toEqual([{ density: 1, alone: true }, { density: 2, alone: true }, { density: 2, alone: false }, { density: 2, alone: true }, { density: 1, alone: true }])
    expect(seen.casts.every((cast) => cast?.picture)).toBe(true)
  })

  it('gives a second viewer the video from a key piece', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const first = await film(watches, watched)
    await seen.sink!.video!(piece('K1'))
    first.confirm()
    const second = await film(watches, watched)
    await wait()
    expect(seen.keys).toBe(1)
    for (const name of ['d2', 'K3', 'd4']) await seen.sink!.video!(piece(name))
    expect(first.films).toEqual(['K1', 'd2', 'K3', 'd4'])
    expect(second.films).toEqual(['K3', 'd4'])
  })

  it('gathers no delay for a slow viewer: it leaves pieces out and goes on from a key one, and the fast one has them all', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const [fast, slow] = [await film(watches, watched), await film(watches, watched)]
    const names = Array.from({ length: 40 }, (_, at) => (at === 0 ? 'K0' : `d${at}`))
    for (const name of names) {
      await seen.sink!.video!(piece(name))
      fast.confirm()
      await wait(30)
    }
    expect(fast.films).toEqual(names)
    expect(slow.films).toEqual(names.slice(0, 3))
    expect(seen.keys).toBe(0)
    slow.confirm()
    await wait(KEY_EACH_MS)
    expect(seen.keys).toBe(1)
    await seen.sink!.video!(piece('d40'))
    await seen.sink!.video!(piece('K41'))
    expect(slow.films.slice(3)).toEqual(['K41'])
  })

  it('takes the next piece from the source once a viewer has the one before, and in a while without it', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await film(watches, watched)
    let taken = 0
    for (const name of ['K1', 'd2', 'd3', 'd4', 'd5']) void seen.sink!.video!(piece(name)).then(() => taken++)
    await wait()
    expect([page.films.length, taken]).toEqual([3, 3])
    page.confirm()
    await wait()
    expect([page.films.length, taken]).toEqual([5, 5])
    void seen.sink!.video!(piece('d6')).then(() => taken++)
    for (const name of ['d7', 'd8', 'd9']) void seen.sink!.video!(piece(name)).then(() => taken++)
    const before = taken
    await wait(VIDEO_WAIT_MS)
    expect(before).toBeLessThan(9)
    expect(taken).toBe(9)
  })

  it('asks for a key piece at most once a second for a page that lost the video', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await film(watches, watched)
    await seen.sink!.video!(piece('K1'))
    for (let each = 0; each < 5; each++) {
      watches.take(page.id, undefined, { key: true })
      await wait(100)
    }
    expect(seen.keys).toBe(1)
    await wait(KEY_EACH_MS)
    expect(seen.keys).toBe(2)
    await seen.sink!.video!(piece('d2'))
    await seen.sink!.video!(piece('K3'))
    expect(page.films).toEqual(['K1', 'K3'])
  })

  it('sends pictures to a viewer of the video only while there is none', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await film(watches, watched)
    await seen.sink!.frame(frame('a'))
    watches.take(page.id, undefined, { ack: page.numbers[0]! })
    await seen.sink!.video!(piece('K1'))
    void seen.sink!.frame(frame('b'))
    await wait()
    expect(page.got).toEqual(['a'])
    await seen.sink!.video!(null)
    await seen.sink!.frame(frame('c'))
    expect(page.got).toEqual(['a', 'c'])
    page.leave()
    expect(seen.closed).toBe(1)
  })

  it('ends for a page that confirms nothing', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const page = await film(watches, watched)
    await seen.sink!.video!(piece('K1'))
    page.confirm()
    await wait(ACK_MS)
    expect(page.ends).toEqual([])
    await seen.sink!.video!(piece('d2'))
    await wait(ACK_MS)
    expect(page.ends).toMatchObject([{ code: 'browser.channelLost' }])
  })
})

describe('the sound of a tab (BTN-2481)', () => {
  /** A page that looks at the tab, with what it heard. */
  async function listen(watches: TabWatches, watched: WatchedTab, who: { mirror?: boolean; density?: number } = {}) {
    const page = viewer()
    const heard: string[] = []
    const leave = await watches.watch(watched, { ...page, sound: (packets) => void heard.push(Buffer.from(packets).toString()) }, who)
    const id = page.ids[0]!
    return { heard, leave, turn: (on: boolean) => watches.take(id, undefined, { sound: on }) }
  }

  it('is asked of the tab while somebody wants it, and goes to those alone', async () => {
    const watches = new TabWatches()
    const { seen, watched } = tab()
    const one = await listen(watches, watched)
    const two = await listen(watches, watched, { mirror: true })
    seen.sink!.sound!(Buffer.from('before'))
    expect(seen.casts.some((cast) => cast?.sound === true)).toBe(false)

    two.turn(true)
    expect(seen.casts.at(-1)).toMatchObject({ mirror: true, sound: true })
    seen.sink!.sound!(Buffer.from('a'))
    expect([one.heard, two.heard]).toEqual([[], ['a']])

    one.turn(true)
    two.turn(false)
    expect(seen.casts.at(-1)).toMatchObject({ sound: true })
    seen.sink!.sound!(Buffer.from('b'))
    expect([one.heard, two.heard]).toEqual([['b'], ['a']])

    one.leave()
    expect(seen.casts.at(-1)?.sound).toBeUndefined()
    two.leave()
  })
})
