import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import { json } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import { viewOf } from './browser/download-list.js'
import { BIG, BIG_LIMIT, bytes, grown, hashOf } from './browser/files.fixture.js'
import { recordReader, type FilesState, type FileUpload, type RecordHead, type TabFrame, type TabInput, type TabSink } from './browser/live.js'
import type { Cast, MirrorBatch, PageAsset } from './browser/mirror-shape.js'
import { fail, notice } from './notice/notice.js'
import { TabWatches } from './service/tab-watches.js'

const frame = (name: string): TabFrame => ({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from(name) })
const down: TabInput = { kind: 'mouse', type: 'down', x: 10, y: 20, button: 'left' }

describe("the page's end of a watched tab", () => {
  let fixture: Awaited<ReturnType<typeof serverFixture>>
  /** The tab of this test alone: the one before is let go of only after its test is over. `opening` holds a tab's opening. */
  let tab: {
    sink: TabSink | undefined
    typed: TabInput[]
    given: Array<FileUpload & { hash: string }>
    chosen: string[][]
    /** The tabs a person opened, and the sessions whose machine was told to bring the browser. */
    opened: unknown[][]
    closed: number
    opening: Promise<void> | undefined
    casts: Cast[]
    wants: Cast | undefined
    keys: number
    /** What its page shows, by the address. */
    assets: Record<string, PageAsset>
  }

  beforeEach(async () => {
    const own: typeof tab = { sink: undefined, typed: [], given: [], chosen: [], opened: [], closed: 0, opening: undefined, casts: [], wants: undefined, keys: 0, assets: {} }
    tab = own
    fixture = await serverFixture({
      tabs: {
        watches: new TabWatches(),
        place: async (session, name) => {
          if (session !== 's1') throw fail('browser.noSession', {})
          return {
            key: name,
            name,
            open: async (to, cast) => {
              own.wants = cast
              await own.opening
              own.sink = to
              return {
                input: (batch) => void own.typed.push(...batch),
                upload: async (file, body) => {
                  if (file.ask !== 'ask-1') throw fail('browser.choiceGone', {})
                  own.given.push({ ...file, hash: await hashOf(body) })
                  return `file-${own.given.length}`
                },
                choose: async (ask, ids) => void own.chosen.push([ask, ...ids]),
                cast: (next) => void own.casts.push(next),
                key: () => void own.keys++,
                asset: async (url) => own.assets[url],
                close: () => void own.closed++,
              }
            },
          }
        },
        downloads: async (session, _device, ask) => {
          own.opened.push([session, 'downloads', ask])
          return viewOf([], ask)
        },
        download: async (session, _device, id) => {
          if (id !== 'file-1') throw fail('browser.fileGone', {})
          return { type: 'application/octet-stream', size: BIG, name: `${session} отчёт.html`, body: Readable.from(bytes(BIG)) }
        },
        actDownload: async (session, _device, id, act) => void own.opened.push([session, id, act]),
        show: async (session, file) => {
          if (file !== 'report/index.html') throw fail('browser.noEngine', {})
          return `${session}-index`
        },
        open: async (session, name, url, into) => {
          own.opened.push([session, name, url, ...(into === undefined ? [] : [into.app])])
          return name || 'tab'
        },
        close: async (session, name) => {
          if (session !== 's1') throw fail('browser.noSession', {})
          own.opened.push([session, name, 'closed'])
        },
        install: async (session) => {
          if (session !== 's1') throw fail('browser.noSession', {})
          own.opened.push([session])
        },
        warm: async (session) => void own.opened.push([session, 'warm']),
        sites: async (session) => {
          if (session !== 's1') throw fail('browser.noSession', {})
          return { machine: 'laptop', sites: [] }
        },
        signOut: async (session, sites) => void own.opened.push([session, 'sign-out', sites]),
        kept: async () => ['example.com'],
        keep: async (session, site, keep) => void own.opened.push([session, site, keep]),
      },
    })
  })
  afterEach(async () => {
    fixture.server.closeAllConnections()
    await fixture.close()
    rmSync(fixture.publicDir, { recursive: true, force: true })
  })

  async function watch(session = 's1', more = '') {
    const stop = new AbortController()
    const response = await fetch(`${fixture.base}/api/tab/watch?session=${session}&tab=main${more}`, { signal: stop.signal })
    const records: Array<RecordHead & { jpeg: string }> = []
    let over = false
    if (response.ok) {
      const read = recordReader((head, jpeg) => void records.push({ ...head, jpeg: Buffer.from(jpeg).toString() }))
      void (async () => {
        for await (const chunk of response.body!) read(chunk)
      })().catch(() => {}).finally(() => (over = true))
      await vi.waitFor(() => expect(records[0]?.watch).toBeDefined())
    }
    return { response, records, leave: () => stop.abort(), id: () => records[0]!.watch!, over: () => over }
  }
  const send = async (body: object) => {
    const response = await fetch(`${fixture.base}/api/tab/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: (await response.json()) as { gone?: boolean; notice?: { code: string } } }
  }

  it('sends the next frame only after the page confirmed the one before, and that one is the newest', async () => {
    const page = await watch()
    expect(page.response.headers.get('content-encoding')).toBeNull()
    void tab.sink!.frame(frame('a'))
    await vi.waitFor(() => expect(page.records).toHaveLength(2))
    void tab.sink!.frame(frame('b'))
    void tab.sink!.frame(frame('c'))
    expect(page.records[1]).toEqual({ n: 1, info: frame('a').info, jpeg: 'a' })
    expect(await send({ watch: page.id(), ack: 1 })).toEqual({ status: 200, body: {} })
    await vi.waitFor(() => expect(page.records).toHaveLength(3))
    expect(page.records[2]).toMatchObject({ n: 3, jpeg: 'c' })
  })

  it('sends the mirror of the page to one who asked for it, the next part once the last one is drawn (BTN-2369)', async () => {
    const page = await watch('s1', '&as=mirror')
    expect(tab.casts).toEqual([{ picture: false, mirror: true, full: true }])
    const head = { doc: 'd1', full: true, width: 800, height: 600, dark: true }
    const part = (text: string, full = false): MirrorBatch => ({ ...head, full, body: Buffer.from(text) })
    await tab.sink!.mirror!(part('page', true))
    await tab.sink!.mirror!(part('a'))
    await vi.waitFor(() => expect(page.records).toHaveLength(2))
    expect(page.records[1]).toEqual({ n: 1, mirror: head, jpeg: 'page' })
    expect((await send({ watch: page.id(), drawn: 'one' })).status).toBe(400)
    expect((await send({ watch: page.id(), drawn: 1 })).status).toBe(200)
    await vi.waitFor(() => expect(page.records).toHaveLength(3))
    expect(page.records[2]).toMatchObject({ n: 2, jpeg: 'a' })
    await tab.sink!.mirror!(null)
    await vi.waitFor(() => expect(page.records).toHaveLength(4))
    expect(page.records[3]).toMatchObject({ mirror: null })
  })

  it('sends the video to one who asked for it, at a density of 2 at most, and takes its confirmation and its call for a key piece (BTN-2480)', async () => {
    const page = await watch('s1', '&as=video&density=2.6')
    expect(tab.wants).toEqual({ picture: true, mirror: false, video: { density: 2, alone: true } })
    await tab.sink!.video!({ info: frame('').info, key: true, codec: 'avc1.420033', body: Buffer.from('whole') })
    await vi.waitFor(() => expect(page.records).toHaveLength(2))
    expect(page.records[1]).toEqual({ n: 1, info: frame('').info, video: { key: true, codec: 'avc1.420033' }, jpeg: 'whole' })
    expect((await send({ watch: page.id(), shown: 'one' })).status).toBe(400)
    expect((await send({ watch: page.id(), shown: 1, key: true })).status).toBe(200)
    await vi.waitFor(() => expect(tab.keys).toBe(1))
  })

  it('sends the sound of the tab to a page that turned it on (BTN-2481)', async () => {
    const page = await watch()
    expect((await send({ watch: page.id(), sound: 'yes' })).status).toBe(400)
    expect((await send({ watch: page.id(), sound: true })).status).toBe(200)
    await vi.waitFor(() => expect(tab.casts.at(-1)).toMatchObject({ sound: true }))
    tab.sink!.sound!(Buffer.from('noise'))
    await vi.waitFor(() => expect(page.records).toHaveLength(2))
    expect(page.records[1]).toEqual({ sound: true, jpeg: 'noise' })
  })

  it('gives the frame of the mirror a picture and a style of the page by the key, harmless when opened by itself', async () => {
    const page = await watch('s1', '&as=mirror')
    const key = page.records[0]!.assets!
    tab.assets = {
      'https://example.com/a.svg': { type: 'image/svg+xml', body: Buffer.from('<svg/>') },
      'https://example.com/css/a.css': { type: 'text/css', body: Buffer.from('a{background:url(b.png)} @media (prefers-color-scheme: dark){}') },
    }
    const ask = (search: Record<string, string>) => fetch(`${fixture.base}/api/tab/asset?${new URLSearchParams(search)}`, { headers: { origin: 'null' } })
    const picture = await ask({ k: key, d: '1', u: 'https://example.com/a.svg' })
    expect([picture.status, await picture.text()]).toEqual([200, '<svg/>'])
    expect(Object.fromEntries(picture.headers)).toMatchObject({ 'content-type': 'image/svg+xml', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' })
    expect(picture.headers.get('content-security-policy')).toMatch(/^default-src 'none';.* sandbox$/)
    const style = await ask({ k: key, d: '1', u: 'https://example.com/css/a.css' })
    const link = `/api/tab/asset?${new URLSearchParams({ k: key, d: '1', u: 'https://example.com/css/b.png' })}`
    expect(await style.text()).toBe(`a{background:url("${link}")} @media (min-width:0px){}`)
    for (const wrong of [{ k: key, d: '1', u: 'https://example.com/none.png' }, { k: 'guess', d: '1', u: 'https://example.com/a.svg' }, {}]) expect((await ask(wrong)).status).toBe(404)
  })

  it("takes the theme of the page as it watches and as it switches (BTN-2441)", async () => {
    const page = await watch('s1', '&theme=dark')
    expect((await send({ watch: page.id(), theme: 'light' })).status).toBe(200)
    expect(tab.casts.at(-1)).toEqual({ picture: true, mirror: false, dark: false })
    expect((await send({ watch: page.id(), theme: 'blue' })).status).toBe(400)
  })

  it('passes the input on and lets go of what was held when the page leaves', async () => {
    const page = await watch()
    await send({ watch: page.id(), input: [down] })
    expect(tab.typed).toEqual([down])
    page.leave()
    await vi.waitFor(() => expect(tab.closed).toBe(1))
    expect(tab.typed[1]).toMatchObject({ kind: 'mouse', type: 'up', button: 'left', x: 10, y: 20 })
    expect(await send({ watch: page.id(), input: [down] })).toEqual({ status: 200, body: { gone: true } })
    expect(tab.typed).toHaveLength(2)
  })

  it('takes a long pasted text and refuses what is no input', async () => {
    const page = await watch()
    const text = 'я'.repeat(150_000)
    expect((await send({ watch: page.id(), input: [{ kind: 'text', text }] })).status).toBe(200)
    expect(tab.typed).toHaveLength(1)
    expect(tab.typed[0]).toMatchObject({ kind: 'text' })
    expect((tab.typed[0] as { text: string }).text === text).toBe(true)
    expect((await send({ watch: page.id(), input: [{ kind: 'mouse' }] })).status).toBe(400)
    expect((await send({ watch: page.id(), ack: 'one' })).status).toBe(400)
    expect(tab.typed).toHaveLength(1)
  })

  it('says why a tab is not shown before the first frame', async () => {
    const { response } = await watch('stranger')
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ notice: { code: 'browser.noSession' } })
  })

  it('tells the page why the tab is over and ends the stream', async () => {
    const page = await watch()
    tab.sink!.ended(notice('browser.tabClosed', { name: 'main' }))
    await vi.waitFor(() => expect(page.over()).toBe(true))
    expect(page.records.at(-1)).toMatchObject({ end: { code: 'browser.tabClosed' } })
  })

  it('closes with the event streams, and a tab still opening is refused then', async () => {
    const page = await watch()
    fixture.hub.closeAll()
    await vi.waitFor(() => expect(page.over()).toBe(true))
    await vi.waitFor(() => expect(tab.closed).toBe(1))

    let open = () => {}
    tab.opening = new Promise((resolve) => (open = resolve))
    const late = fetch(`${fixture.base}/api/tab/watch?session=s1&tab=other`)
    await vi.waitFor(() => expect(fixture.hub.size).toBe(0))
    await new Promise((resolve) => setTimeout(resolve, 50))
    fixture.hub.closeAll()
    open()
    expect(await (await late).json()).toMatchObject({ notice: { code: 'browser.channelLost' } })
    expect(tab.closed).toBe(2)
  })

  const post = async (path: string, body: object) => {
    const response = await fetch(`${fixture.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: (await response.json()) as { tab?: string; notice?: { code: string } } }
  }
  const fileUrl = (watch: string, ask: string, name: string) => `${fixture.base}/api/tab/file?${new URLSearchParams({ watch, ask, name })}`
  const upload = (watch: string, ask: string, name: string, body: BodyInit) =>
    fetch(fileUrl(watch, ask, name), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body })
  /** Sends a file as it is made. Not by `fetch`: on Node 24 the first streamed body of a process stays in memory whole until it is sent. */
  const stream = async (watch: string, ask: string, name: string, size: number): Promise<[number | undefined, unknown]> => {
    const sent = request(fileUrl(watch, ask, name), { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': size } })
    const answered = once(sent, 'response') as Promise<[IncomingMessage]>
    const [[response]] = await Promise.all([answered, pipeline(Readable.from(bytes(size)), sent)])
    return [response.statusCode, await json(response)]
  }

  it('tells the page what the tab asks for and what it gave', async () => {
    const page = await watch()
    const files: FilesState = { ask: { id: 'ask-1', multiple: true, accept: 'image/*' } }
    tab.sink!.files(files)
    await vi.waitFor(() => expect(page.records[1]).toMatchObject({ files }))
  })

  it("carries a person's large file to the tab as it comes, then the choice", { timeout: BIG_LIMIT }, async () => {
    const page = await watch()
    let answer: unknown
    const more = await grown(async () => void (answer = await stream(page.id(), 'ask-1', 'отчёт 1.bin', BIG)))
    expect(answer).toEqual([200, { file: 'file-1' }])
    expect(tab.given).toEqual([{ ask: 'ask-1', name: 'отчёт 1.bin', size: BIG, hash: await hashOf(bytes(BIG)) }])
    expect(more).toBeLessThan(BIG / 2)
    expect(await post('/api/tab/files', { watch: page.id(), ask: 'ask-1', files: ['file-1'] })).toEqual({ status: 200, body: {} })
    expect(await post('/api/tab/files', { watch: page.id(), ask: 'ask-1', files: [] })).toEqual({ status: 200, body: {} })
    expect(tab.chosen).toEqual([['ask-1', 'file-1'], ['ask-1']])
  })

  it('answers why a file is not taken before its bytes are read, and why a choice is not', async () => {
    const page = await watch()
    const late = await upload(page.id(), 'ask-0', 'a.bin', new Uint8Array(4 * 1024 * 1024))
    expect(late.status).toBe(400)
    expect(await late.json()).toMatchObject({ notice: { code: 'browser.choiceGone' } })
    expect(await post('/api/tab/files', { watch: 'none', ask: 'ask-1', files: [] })).toMatchObject({ status: 400, body: { notice: { code: 'browser.choiceGone' } } })
    expect(await post('/api/tab/files', { watch: page.id(), ask: 'ask-1', files: [1] })).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
    expect([tab.given, tab.chosen]).toEqual([[], []])
  })

  it('gives a file of the tab to be saved, never shown on this address', { timeout: BIG_LIMIT }, async () => {
    const response = await fetch(`${fixture.base}/api/tab/download?session=s1&id=file-1`)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('s1 отчёт.html')}`)
    expect(response.headers.get('content-length')).toBe(String(BIG))
    expect(await hashOf(response.body!)).toBe(await hashOf(bytes(BIG)))
    const gone = await fetch(`${fixture.base}/api/tab/download?session=s1&id=other`)
    expect([gone.status, await gone.json()]).toMatchObject([400, { notice: { code: 'browser.fileGone' } }])
  })

  it("lists the chat's downloads by a search and a page, and stops or takes one again", async () => {
    const response = await fetch(`${fixture.base}/api/tab/downloads?session=s1&q=order&from=16&count=16`)
    expect(await response.json()).toMatchObject({ rows: [], total: 0 })
    expect(await post('/api/tab/download-act', { session: 's1', id: 'file-1', act: 'cancel' })).toEqual({ status: 200, body: {} })
    expect(await post('/api/tab/download-act', { session: 's1', id: 'file-1', act: 'delete' })).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
    expect(tab.opened).toEqual([['s1', 'downloads', { q: 'order', from: 16, count: 16 }], ['s1', 'file-1', 'cancel']])
  })

  it("opens a session's page file in a tab, or says why the browser cannot", async () => {
    expect(await post('/api/tab/open', { session: 's1', file: 'report/index.html' })).toEqual({ status: 200, body: { tab: 's1-index' } })
    expect(await post('/api/tab/open', { session: 's1', file: 'other.html' })).toMatchObject({ status: 400, body: { notice: { code: 'browser.noEngine' } } })
    expect(tab.opened).toEqual([])
  })

  it('opens a tab for the person: a new one, one on an address, one of this name', async () => {
    expect(await post('/api/tab/open', { session: 's1' })).toEqual({ status: 200, body: { tab: 'tab' } })
    expect(await post('/api/tab/open', { session: 's1', tab: 'main', url: 'example.com' })).toEqual({ status: 200, body: { tab: 'main' } })
    expect(tab.opened).toEqual([['s1', '', null], ['s1', 'main', 'example.com']])
    for (const wrong of [{}, { session: 's1', tab: 5 }, { session: 's1', url: 5 }]) expect(await post('/api/tab/open', wrong)).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
  })

  it('opens it in the desktop app that asked for it (BTN-2473)', async () => {
    expect(await post('/api/tab/open', { session: 's1', url: 'example.com', app: 'app-1' })).toEqual({ status: 200, body: { tab: 'tab' } })
    expect(tab.opened).toEqual([['s1', '', 'example.com', 'app-1']])
    expect(await post('/api/tab/open', { session: 's1', app: 5 })).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
  })

  it('closes a tab for the person (BTN-2390)', async () => {
    expect(await post('/api/tab/close', { session: 's1', tab: 'popup-1' })).toEqual({ status: 200, body: {} })
    expect(tab.opened).toEqual([['s1', 'popup-1', 'closed']])
    expect(await post('/api/tab/close', { session: 'other', tab: 'popup-1' })).toMatchObject({ status: 400, body: { notice: { code: 'browser.noSession' } } })
    expect(await post('/api/tab/close', { session: 's1' })).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
  })

  it("tells the session's machine to bring the browser", async () => {
    expect(await post('/api/tab/engine', { session: 's1' })).toEqual({ status: 200, body: {} })
    expect(tab.opened).toEqual([['s1']])
    expect(await post('/api/tab/engine', { session: 'other' })).toMatchObject({ status: 400, body: { notice: { code: 'browser.noSession' } } })
  })

  it('lists the sites of the session’s browser and the ones kept (BTN-2704)', async () => {
    const get = async (path: string) => {
      const response = await fetch(`${fixture.base}${path}`)
      return { status: response.status, body: await response.json() }
    }
    expect(await get('/api/tab/sites?session=s1')).toEqual({ status: 200, body: { machine: 'laptop', sites: [] } })
    expect(await get('/api/tab/sites?session=other')).toMatchObject({ status: 400, body: { notice: { code: 'browser.noSession' } } })
    expect(await get('/api/tab/kept?session=s1')).toEqual({ status: 200, body: { sites: ['example.com'] } })
  })

  it('signs out of the named sites or of all, and marks a site to keep (BTN-2704)', async () => {
    expect(await post('/api/tab/sign-out', { session: 's1', sites: ['example.com'] })).toEqual({ status: 200, body: {} })
    expect(await post('/api/tab/sign-out', { session: 's1' })).toEqual({ status: 200, body: {} })
    expect(await post('/api/tab/keep', { session: 's1', site: 'example.com', keep: true })).toEqual({ status: 200, body: {} })
    expect(tab.opened).toEqual([['s1', 'sign-out', ['example.com']], ['s1', 'sign-out', undefined], ['s1', 'example.com', true]])
    for (const [path, wrong] of [['sign-out', { session: 's1', sites: 'example.com' }], ['keep', { session: 's1', site: 'example.com' }], ['keep', { session: 's1', keep: true }]] as const) {
      expect(await post(`/api/tab/${path}`, wrong)).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
    }
  })

  it("tells the session's machine to start the browser ahead (BTN-2476)", async () => {
    expect(await post('/api/tab/warm', { session: 's1' })).toEqual({ status: 200, body: {} })
    expect(tab.opened).toEqual([['s1', 'warm']])
    expect(await post('/api/tab/warm', {})).toMatchObject({ status: 400, body: { notice: { code: 'request.required' } } })
  })
})
