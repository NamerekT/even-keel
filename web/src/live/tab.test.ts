// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeRecord, MAX_TEXT, type FilesState, type PageState, type RecordHead, type TabFrame, type TabInput } from '../../../src/browser/live.js'
import type { PlaceAnchor } from '../../../src/browser/place.js'
import { notice, type Notice } from '../../../src/notice/notice.js'
import { watchTab, type TabWatch, type TabWatchOptions, type TabWatchState } from './tab.js'

const down: TabInput = { kind: 'mouse', type: 'down', x: 1, y: 2, button: 'left' }
const move = (x: number): TabInput => ({ kind: 'mouse', type: 'move', x, y: 0 })
const info = { width: 800, height: 600, scale: 1 }

interface Stream {
  record(head: RecordHead, text?: string): void
  end(): void
  aborted: boolean
}

/** The hub of the test: each watch opened, each post, and how a post is answered. */
function hub() {
  const streams: Stream[] = []
  const posts: Array<{ watch: string; ack?: number; drawn?: number; shown?: number; key?: true; sound?: boolean; input?: TabInput[] }> = []
  const given: string[] = []
  const paths: string[] = []
  const rules = { watch: undefined as (() => Response) | undefined, post: async () => Response.json({}), file: async () => Response.json({ file: `file-${given.length}` }) }
  const send = (async (path: string, init: RequestInit = {}) => {
    if (path.startsWith('/api/tab/file?')) {
      const { watch, ask, name } = Object.fromEntries(new URL(path, 'http://hub').searchParams)
      given.push(`${watch} ${ask} ${name}: ${await (init.body as File).text()}`)
      return rules.file()
    }
    if (init.method === 'POST') {
      posts.push(JSON.parse(init.body as string))
      return rules.post()
    }
    if (rules.watch !== undefined) return rules.watch()
    let out!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({ start: (controller) => void (out = controller) })
    const stream: Stream = { record: (head, text = '') => out.enqueue(encodeRecord(head, new TextEncoder().encode(text))), end: () => out.close(), aborted: false }
    init.signal!.addEventListener('abort', () => {
      stream.aborted = true
      out.error(new DOMException('aborted', 'AbortError'))
    })
    streams.push(stream)
    expect(path).toMatch(/^\/api\/tab\/watch\?session=s1&tab=main(&as=mirror|&as=video&density=[\d.]+)?(&theme=(dark|light))?$/)
    paths.push(path)
    return new Response(body)
  }) as typeof fetch
  return { streams, posts, given, paths, rules, send }
}

describe('watchTab', () => {
  let shown: boolean
  let watch: TabWatch | undefined
  let states: TabWatchState[]
  let drawn: string[]
  let told: FilesState[]
  let pages: PageState[]
  let places: string[]
  let draw: (frame: TabFrame) => void | Promise<void>

  beforeEach(() => {
    vi.useFakeTimers()
    shown = true
    states = []
    drawn = []
    told = []
    pages = []
    places = []
    draw = () => {}
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (shown ? 'visible' : 'hidden'))
  })
  afterEach(() => {
    watch?.close()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const look = (next: boolean) => {
    shown = next
    document.dispatchEvent(new Event('visibilitychange'))
  }
  async function open(at: ReturnType<typeof hub>, more: Pick<TabWatchOptions, 'onMirror' | 'onVideo' | 'onSound' | 'films' | 'dark'> = {}) {
    watch = watchTab({
      session: 's1',
      tab: 'main',
      send: at.send,
      onState: (state) => void states.push(state),
      onFiles: (files) => void told.push(files),
      onPage: (page) => void pages.push(page),
      onPlace: ({ id }, jpeg) => void places.push(`${id}: ${jpeg.length}`),
      onFrame: (frame) => {
        drawn.push(new TextDecoder().decode(frame.jpeg))
        return draw(frame)
      },
      ...more,
    })
    await settle()
    at.streams[0]?.record({ watch: 'w1', assets: 'key' })
    await settle()
    return watch
  }
  const names = () => states.map(({ at }) => at)

  describe('as video (BTN-2480)', () => {
    const video = (n: number, key = n === 1): RecordHead => ({ n, info, video: { key, codec: 'avc1.42001f' } })
    const films = async () => true

    it('asks for it at the density of this screen, and confirms with one post all that was shown while the last was on its way', async () => {
      vi.stubGlobal('devicePixelRatio', 3)
      const at = hub()
      const got: string[] = []
      await open(at, { films, onVideo: ({ key, body }) => void got.push(`${key} ${new TextDecoder().decode(body)}`) })
      vi.unstubAllGlobals()
      expect(at.paths[0]).toContain('&as=video&density=2')
      let answer = () => {}
      at.rules.post = () => new Promise((resolve) => (answer = () => resolve(Response.json({}))))
      for (const [n, body] of [[1, 'a'], [2, 'b'], [3, 'c']] as const) at.streams[0]!.record(video(n), body)
      await settle()
      expect(got).toEqual(['true a', 'false b', 'false c'])
      expect(at.posts).toEqual([{ watch: 'w1', shown: 1 }])
      answer()
      await settle()
      expect(at.posts.slice(1)).toEqual([{ watch: 'w1', shown: 3 }])
    })

    it('gets pictures where the browser shows no video, and what comes in the stead of the video', async () => {
      const at = hub()
      const onVideo = vi.fn()
      await open(at, { films: async () => false, onVideo })
      expect(at.paths[0]).not.toContain('as=')
      at.streams[0]!.record({ n: 1, info }, 'a')
      await settle()
      expect(drawn).toEqual(['a'])
      expect(onVideo).not.toHaveBeenCalled()
    })

    it('asks for a key piece when the video is lost, and gives it up after three losses in a row', async () => {
      const at = hub()
      await open(at, { films, onVideo: () => Promise.reject(new Error('broken')) })
      at.streams[0]!.record(video(1), 'a')
      await settle()
      expect(at.posts).toEqual(expect.arrayContaining([{ watch: 'w1', key: true }, { watch: 'w1', shown: 1 }]))
      at.streams[0]!.record(video(2), 'b')
      await settle()
      expect(at.paths).toHaveLength(1)
      at.streams[0]!.record(video(3), 'c')
      await settle()
      expect(at.streams[0]!.aborted).toBe(true)
      expect(at.paths).toHaveLength(2)
      expect(at.paths[1]).not.toContain('as=')
    })
  })

  it('asks for the sound once it is turned on, anew after a reconnect, and gives what comes to be played (BTN-2481)', async () => {
    const at = hub()
    const heard: string[] = []
    const watch = await open(at, { onSound: (packets) => void heard.push(new TextDecoder().decode(packets)) })
    expect(at.posts).toEqual([])
    watch.sound!(true)
    await settle()
    expect(at.posts).toEqual([{ watch: 'w1', sound: true }])
    at.streams[0]!.record({ sound: true }, 'noise')
    await settle()
    expect(heard).toEqual(['noise'])

    at.streams[0]!.end()
    await vi.advanceTimersByTimeAsync(1_000)
    at.streams[1]!.record({ watch: 'w2', assets: 'key' })
    await settle()
    expect(at.posts.at(-1)).toEqual({ watch: 'w2', sound: true })
    watch.sound!(false)
    await settle()
    expect(at.posts.at(-1)).toEqual({ watch: 'w2', sound: false })
  })

  it('confirms a frame once it is drawn', async () => {
    const at = hub()
    await open(at)
    let done = () => {}
    draw = () => new Promise<void>((resolve) => (done = resolve))
    at.streams[0]!.record({ n: 4, info }, 'a')
    await settle()
    expect(drawn).toEqual(['a'])
    expect(at.posts).toEqual([])
    done()
    await settle()
    expect(at.posts).toEqual([{ watch: 'w1', ack: 4 }])
    expect(names()).toEqual(['opening', 'live'])
  })

  it('asks for the mirror only where it is drawn, and confirms each part once it is (BTN-2369)', async () => {
    const plain = hub()
    await open(plain)
    expect(plain.paths).toEqual(['/api/tab/watch?session=s1&tab=main'])
    watch!.close()

    const at = hub()
    const parts: string[] = []
    let done = () => {}
    await open(at, {
      onMirror: (part) => {
        parts.push(part === null ? 'none' : `${part.assets} ${part.head.doc} ${new TextDecoder().decode(part.body)}`)
        return new Promise((resolve) => (done = resolve))
      },
    })
    expect(at.paths).toEqual(['/api/tab/watch?session=s1&tab=main&as=mirror'])
    at.streams[0]!.record({ n: 1, mirror: { doc: 'd1', full: true, width: 800, height: 600, dark: true } }, 'page')
    await settle()
    expect(parts).toEqual(['key d1 page'])
    expect(at.posts).toEqual([])
    done()
    await settle()
    expect(at.posts).toEqual([{ watch: 'w1', drawn: 1 }])
    // A canvas of the page comes as a picture of it, with numbers of its own.
    at.streams[0]!.record({ n: 1, info }, 'canvas')
    await settle()
    expect(drawn).toEqual(['canvas'])
    expect(at.posts[1]).toEqual({ watch: 'w1', ack: 1 })
    at.streams[0]!.record({ mirror: null })
    await settle()
    expect(parts.at(-1)).toBe('none')
    expect(at.posts).toHaveLength(2)
  })

  it("says the page's theme as it connects, and each switch of it (BTN-2441)", async () => {
    const at = hub()
    const tab = await open(at, { dark: true })
    expect(at.paths).toEqual(['/api/tab/watch?session=s1&tab=main&theme=dark'])
    tab.theme!(true)
    tab.theme!(false)
    await settle()
    expect(at.posts).toEqual([{ watch: 'w1', theme: 'light' }])
    at.streams[0]!.end()
    await vi.advanceTimersByTimeAsync(500)
    expect(at.paths.at(-1)).toBe('/api/tab/watch?session=s1&tab=main&theme=light')
    // Switched while connecting: told once the watch has its id.
    at.posts.length = 0
    tab.theme!(true)
    at.streams[1]!.record({ watch: 'w2' })
    await settle()
    expect(at.posts).toEqual([{ watch: 'w2', theme: 'dark' }])
  })

  it('sends the input in order, one post at a time, the moves in between merged', async () => {
    const at = hub()
    const tab = await open(at)
    let answer = () => {}
    at.rules.post = () => new Promise((resolve) => (answer = () => resolve(Response.json({}))))
    tab.input(down)
    tab.input(move(1))
    tab.input(move(2))
    tab.input({ kind: 'text', text: 'x' })
    tab.input(move(3))
    await settle()
    expect(at.posts).toEqual([{ watch: 'w1', input: [down] }])
    answer()
    await settle()
    expect(at.posts[1]).toEqual({ watch: 'w1', input: [move(2), { kind: 'text', text: 'x' }] })
    answer()
    await settle()
    expect(at.posts[2]).toEqual({ watch: 'w1', input: [move(3)] })
  })

  it('drops the input that was waiting when the way broke, connects again and sends the size and the marks anew', async () => {
    const at = hub()
    const tab = await open(at)
    const size: TabInput = { kind: 'size', width: 900, height: 700 }
    const anchor: PlaceAnchor = { url: 'https://example.com/', tight: false, nodes: [{ path: ['p'], tag: 'p', name: '' }], left: [0, 0], top: [0, 0], right: [0, 0], bottom: [0, 0] }
    const marks: TabInput = { kind: 'marks', marks: [{ id: 'a', anchor }] }
    tab.input(size)
    tab.input(marks)
    await settle()
    at.rules.post = async () => {
      throw new TypeError('fetch failed')
    }
    tab.input(down)
    tab.input(move(5))
    await settle()
    expect(at.streams[0]!.aborted).toBe(true)
    expect(names()).toEqual(['opening', 'live', 'lost'])
    tab.input({ ...down, type: 'up' })
    at.rules.post = async () => Response.json({})
    at.posts.length = 0
    await vi.advanceTimersByTimeAsync(500)
    at.streams[1]!.record({ watch: 'w2' })
    await settle()
    expect(at.posts).toEqual([{ watch: 'w2', input: [size, marks] }])
    expect(names().at(-1)).toBe('live')
  })

  it('connects again when the hub does not know the watch, the stream ends, breaks off or is silent', async () => {
    const at = hub()
    const tab = await open(at)
    at.rules.post = async () => Response.json({ gone: true })
    tab.input(down)
    await vi.advanceTimersByTimeAsync(500)
    expect(at.streams).toHaveLength(2)
    at.streams[1]!.record({ watch: 'w2' })
    at.streams[1]!.end()
    await vi.advanceTimersByTimeAsync(500)
    expect(at.streams).toHaveLength(3)
    at.streams[2]!.record({ watch: 'w3' })
    at.streams[2]!.record({ end: notice('browser.channelLost', { name: 'main' }) })
    await vi.advanceTimersByTimeAsync(500)
    expect(at.streams).toHaveLength(4)
    at.streams[3]!.record({ watch: 'w4' })
    await vi.advanceTimersByTimeAsync(40_000)
    at.streams[3]!.record({})
    await vi.advanceTimersByTimeAsync(40_000)
    expect(at.streams).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(at.streams).toHaveLength(5)
  })

  it('stops at an end only a person can mend and goes on by retry', async () => {
    const at = hub()
    const tab = await open(at)
    const closed = notice('browser.tabClosed', { name: 'main' })
    at.streams[0]!.record({ end: closed })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(states.at(-1)).toEqual({ at: 'over', notice: closed })
    expect(at.streams).toHaveLength(1)
    tab.retry()
    await settle()
    expect(at.streams).toHaveLength(2)
  })

  it('tells why a tab was refused, and tries again when nobody answered', async () => {
    const at = hub()
    const why = notice('browser.machineOld', { name: 'laptop' })
    at.rules.watch = () => Response.json({ error: 'x', notice: why }, { status: 400 })
    const tab = await open(at)
    expect(states).toEqual([{ at: 'opening' }, { at: 'over', notice: why }])
    at.rules.watch = () => new Response('', { status: 502 })
    tab.retry()
    await settle()
    expect(names().at(-1)).toBe('lost')
    at.rules.watch = undefined
    await vi.advanceTimersByTimeAsync(500)
    expect(at.streams).toHaveLength(1)
  })

  describe('over a restart of the machine (BTN-2592)', () => {
    const noSession = notice('browser.noSession', {})
    const restarting = notice('browser.restarting', { name: 'main' })
    const offline = notice('browser.machineOffline', { name: 'laptop' })
    const refuse = (at: ReturnType<typeof hub>, why: Notice) => (at.rules.watch = () => Response.json({ error: 'x', notice: why }, { status: 400 }))

    it('waits while the machine says it is restarting, and is live once it is back', async () => {
      const at = hub()
      await open(at)
      at.streams[0]!.record({ end: restarting })
      await settle()
      expect(names()).toEqual(['opening', 'live', 'restarting'])
      for (const why of [restarting, notice('browser.channelLost', { name: 'main' }), offline, notice('browser.machineOld', { name: 'laptop' }), noSession]) {
        refuse(at, why)
        await vi.advanceTimersByTimeAsync(3_000)
      }
      at.rules.watch = undefined
      await vi.advanceTimersByTimeAsync(3_000)
      expect(at.streams).toHaveLength(2)
      at.streams[1]!.record({ watch: 'w2' })
      await settle()
      expect(names()).toEqual(['opening', 'live', 'restarting', 'live'])
    })

    it.each([offline, noSession])('takes $code after a broken stream for a restart, where the stop told nothing', async (why) => {
      const at = hub()
      await open(at)
      refuse(at, why)
      at.streams[0]!.end()
      await vi.advanceTimersByTimeAsync(500)
      expect(names()).toEqual(['opening', 'live', 'lost', 'restarting'])
    })

    it('gives up after three minutes with the last reason, and counts them anew once it was live', async () => {
      const at = hub()
      await open(at)
      at.streams[0]!.record({ end: restarting })
      refuse(at, offline)
      await vi.advanceTimersByTimeAsync(170_000)
      expect(names().at(-1)).toBe('restarting')
      at.rules.watch = undefined
      await vi.advanceTimersByTimeAsync(3_000)
      at.streams[1]!.record({ watch: 'w2' })
      await settle()
      at.streams[1]!.record({ end: restarting })
      refuse(at, offline)
      await vi.advanceTimersByTimeAsync(170_000)
      expect(names().at(-1)).toBe('restarting')
      await vi.advanceTimersByTimeAsync(20_000)
      expect(states.at(-1)).toEqual({ at: 'over', notice: offline })
    })

    it('still says it is restarting when the page is looked at again', async () => {
      const at = hub()
      await open(at)
      at.streams[0]!.record({ end: restarting })
      await settle()
      look(false)
      refuse(at, offline)
      look(true)
      await settle()
      expect(names()).toEqual(['opening', 'live', 'restarting', 'hidden', 'restarting'])
    })

    it('ends on a reason a restart does not explain', async () => {
      const at = hub()
      await open(at)
      at.streams[0]!.record({ end: restarting })
      const gone = notice('browser.noTab', { name: 'main' })
      refuse(at, gone)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(states.at(-1)).toEqual({ at: 'over', notice: gone })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(names().at(-1)).toBe('over')
    })
  })

  it('has no stream while the page is hidden, from the start too', async () => {
    const at = hub()
    shown = false
    await open(at)
    expect(at.streams).toHaveLength(0)
    look(true)
    await settle()
    at.streams[0]!.record({ watch: 'w1' })
    await settle()
    look(false)
    expect(at.streams[0]!.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(at.streams).toHaveLength(1)
    look(true)
    await settle()
    expect(at.streams).toHaveLength(2)
    expect(names()).toEqual(['hidden', 'opening', 'live', 'hidden', 'opening'])
  })

  it('cuts a long text without splitting a character and is silent after close', async () => {
    const at = hub()
    const tab = await open(at)
    const text = 'a'.repeat(MAX_TEXT - 1) + '😀' + 'b'
    tab.input({ kind: 'text', text })
    await settle()
    const pieces = at.posts.flatMap(({ input }) => input!).map((input) => (input as { text: string }).text)
    expect(pieces.map((piece) => piece.length)).toEqual([MAX_TEXT - 1, 3])
    expect(pieces.join('') === text).toBe(true)
    tab.close()
    tab.input(down)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(names()).toEqual(['opening', 'live'])
    expect(at.streams).toHaveLength(1)
  })

  const file = (name: string, text: string) => new File([text], name)

  it("tells what the tab asks for and gives it the person's files, then the choice", async () => {
    const at = hub()
    const tab = await open(at)
    const files: FilesState = { ask: { id: 'a1', multiple: true, accept: '' } }
    at.streams[0]!.record({ files })
    await settle()
    expect(told).toEqual([files])
    const page: PageState = { url: 'https://example.com/', title: 'One', label: null, back: false, forward: false, loading: true, driver: 'agent', waits: false, cursor: null, selection: '', failed: null, picker: null, under: null, spots: [], tabs: [] }
    at.streams[0]!.record({ page })
    at.streams[0]!.record({ place: { id: 'a', place: null } })
    await settle()
    expect(pages).toEqual([page])
    expect(places).toEqual(['a: 0'])
    await tab.give('a1', [file('one & two.txt', 'x'), file('b.txt', 'y')])
    expect(at.given).toEqual(['w1 a1 one & two.txt: x', 'w1 a1 b.txt: y'])
    expect(at.posts).toEqual([{ watch: 'w1', ask: 'a1', files: ['file-1', 'file-2'] }])
    await tab.give('a2', [])
    expect(at.posts[1]).toEqual({ watch: 'w1', ask: 'a2', files: [] })
  })

  it('takes dropped files under an id of their own and says where they were dropped (BTN-2814)', async () => {
    const at = hub()
    const tab = await open(at)
    await tab.drop!([file('a.txt', 'x')], { x: 3, y: 4 })
    await tab.drop!([file('b.txt', 'y')], { x: 5, y: 6 })
    const asks = at.posts.map((each) => (each as unknown as { ask: string }).ask)
    expect(asks[0]).toMatch(/^drop:./)
    expect(asks[1]).not.toBe(asks[0])
    expect(at.given).toEqual([`w1 ${asks[0]} a.txt: x`, `w1 ${asks[1]} b.txt: y`])
    expect(at.posts[0]).toEqual({ watch: 'w1', ask: asks[0], files: ['file-1'], at: { x: 3, y: 4 } })
  })

  it("waits for the tab to be live again: the phone's picker of files hides the page", async () => {
    const at = hub()
    const tab = await open(at)
    look(false)
    const given = tab.give('a1', [file('a.txt', 'x')])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(at.given).toEqual([])
    look(true)
    await settle()
    at.streams[1]!.record({ watch: 'w2' })
    await vi.advanceTimersByTimeAsync(100)
    await given
    expect(at.given).toEqual(['w2 a1 a.txt: x'])
    expect(at.posts).toEqual([{ watch: 'w2', ask: 'a1', files: ['file-1'] }])
  })

  it('throws why the files were not taken: the refusal, the end of the tab, a tab that never came back', async () => {
    const at = hub()
    const tab = await open(at)
    const gone = notice('browser.choiceGone', {})
    at.rules.file = async () => Response.json({ error: 'x', notice: gone }, { status: 400 })
    await expect(tab.give('a1', [file('a.txt', 'x')])).rejects.toMatchObject({ notice: gone })
    expect(at.posts).toEqual([])

    look(false)
    const waiting = expect(tab.give('a1', [])).rejects.toMatchObject({ notice: { code: 'request.noAnswer' } })
    await vi.advanceTimersByTimeAsync(20_000)
    await waiting

    look(true)
    await settle()
    const closed = notice('browser.tabClosed', { name: 'main' })
    at.streams[1]!.record({ end: closed })
    await settle()
    await expect(tab.give('a1', [])).rejects.toMatchObject({ notice: closed })
  })
})
