import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { BIG, BIG_LIMIT, bytes, grown, hashOf } from '../browser/files.fixture.js'
import type { FilesState, PageState, TabChannel, TabFrame, TabInput, TabSink, TabVideo } from '../browser/live.js'
import type { Cast, MirrorBatch } from '../browser/mirror-shape.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { createCertificate } from './cert.js'
import { HubEnd } from './hub.js'
import { createHubServer } from './hub-server.js'
import { MemoryHubStore } from './link.fixture.js'
import { httpsTransport, joinHub } from './machine-transport.js'
import { API_VERSION, isRefusal, parseToken, type ConnectionToken, type MachineAbout } from './protocol.js'
import { httpsTabs } from './pinned-tabs.js'
import { TabDoor } from './tab-door.js'

const ABOUT: MachineAbout = {
  host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: {}, gitUser: false, root: null,
}
const HEARTBEAT = 60
const click: TabInput = { kind: 'mouse', type: 'down', x: 5, y: 6, button: 'left' }
const frame = (name: string): TabFrame => ({ info: { width: 800, height: 600, scale: 1 }, jpeg: Buffer.from(name) })

const until = async (holds: () => boolean, what: string) => {
  for (let waited = 0; !holds(); waited += 10) {
    if (waited > 10_000) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const closers: Array<() => unknown> = []
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
})

/** The hub's door over real HTTPS with one machine connected to it. */
async function bench(openMs?: number) {
  const store = new MemoryHubStore()
  const certificate = await createCertificate()
  const tabs = new TabDoor(openMs)
  const hub = new HubEnd({ store, log: () => {}, handlers: { event: () => {}, snapshot: () => {}, offline: (machine) => tabs.drop(machine) } })
  const server: Server = createHubServer({ hub, certificate, log: () => {}, tabs, heartbeatMs: HEARTBEAT })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(async () => {
    hub.stop()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}`
  const invite = await hub.invite('example-laptop', url, certificate.fingerprint)
  const token = (await joinHub(parseToken(invite.line)!, ABOUT)) as ConnectionToken
  if (isRefusal(token)) throw new Error('refused')
  let online = false
  const link = httpsTransport(token, { log: () => {} }).open(
    { api: API_VERSION, host: 'example-laptop', lastCommand: 0 },
    { opened: () => {}, bytes: () => {}, frame: () => void (online = true), closed: () => {} },
  )
  closers.push(() => link.close())
  await until(() => online, 'the machine online')
  return { hub, tabs, token, server, machine: invite.machine, link }
}

/** The machine's tab: what was typed, whether it is closed, and the sink of its frames; `upload` — how it takes a file. */
function machineTab(upload: TabChannel['upload'] = async () => 'f1') {
  const seen = { typed: [] as TabInput[], keys: 0, casts: [] as Cast[], closed: 0, sink: undefined as TabSink | undefined, chosen: [] as unknown[] }
  return {
    seen,
    watch: async (sink: TabSink): Promise<TabChannel> => {
      seen.sink = sink
      return {
        input: (batch) => void seen.typed.push(...batch),
        cast: (next) => void seen.casts.push(next),
        key: () => void seen.keys++,
        asset: async (url) => {
          if (url === 'broken') throw new Error('no answer')
          return url === 'none' ? undefined : { type: 'image/png', body: Buffer.from(url) }
        },
        upload,
        choose: async (ask, files) => {
          if (ask !== 'a1') throw fail('browser.choiceGone', {})
          seen.chosen.push(files)
        },
        close: () => void seen.closed++,
      }
    },
  }
}

function hubSink() {
  const got: string[] = []
  const ends: Notice[] = []
  const files: FilesState[] = []
  const pages: PageState[] = []
  const places: string[] = []
  const sink: TabSink = {
    frame: async (shown) => void got.push(Buffer.from(shown.jpeg).toString()),
    files: (state) => void files.push(state),
    page: (state) => void pages.push(state),
    place: ({ id }, jpeg) => void places.push(`${id}: ${Buffer.from(jpeg).toString()}`),
    ended: (why) => void ends.push(why),
  }
  return { got, ends, files, pages, places, sink }
}

describe('a watched tab over HTTPS', () => {
  it('carries frames up and input down in their order, and ends the tab when the hub closes', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    const channel = await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token, { heartbeatMs: HEARTBEAT })(id, tab.watch))
    for (const name of ['a', 'b', 'c']) await tab.seen.sink!.frame(frame(name))
    expect(page.got).toEqual(['a', 'b', 'c'])
    channel.input([click])
    channel.input([{ ...click, type: 'up' } as TabInput, { kind: 'text', text: 'привет' }])
    await until(() => tab.seen.typed.length === 3, 'the input')
    expect(tab.seen.typed).toEqual([click, { ...click, type: 'up' }, { kind: 'text', text: 'привет' }])
    // Past two pulses the stream is still open: the hub's pings hold it.
    await new Promise((resolve) => setTimeout(resolve, HEARTBEAT * 4))
    expect(tab.seen.closed).toBe(0)
    channel.close()
    await until(() => tab.seen.closed === 1, 'the tab let go')
    expect(page.ends).toEqual([])
  })

  it('goes on after the hub closed the idle connection of the frames', async () => {
    const { tabs, token, machine, server } = await bench()
    server.keepAliveTimeout = 30
    const [tab, page] = [machineTab(), hubSink()]
    await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token, { heartbeatMs: 1_000 })(id, tab.watch))
    await tab.seen.sink!.frame(frame('a'))
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await tab.seen.sink!.frame(frame('b'))
    expect(page.got).toEqual(['a', 'b'])
  })

  it('holds the next frame back until the hub took the one before', async () => {
    const { tabs, token, machine } = await bench()
    const tab = machineTab()
    let take!: () => void
    const sink: TabSink = { frame: () => new Promise((resolve) => (take = resolve)), files: () => {}, page: () => {}, place: () => {}, ended: () => {} }
    await tabs.open(machine, 'main', sink, (id) => httpsTabs(token)(id, tab.watch))
    let gone = false
    void tab.seen.sink!.frame(frame('a')).then(() => (gone = true))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(gone).toBe(false)
    take()
    await until(() => gone, 'the frame taken')
  })

  it('carries the mirror of the page in its order, what is wanted of the tab, and what the page shows (BTN-2369)', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    const mirrored: Array<MirrorBatch | null> = []
    const channel = await tabs.open(machine, 'main', { ...page.sink, mirror: async (batch) => void mirrored.push(batch) }, (id) => httpsTabs(token)(id, tab.watch))
    channel.cast!({ picture: false, mirror: true, full: true })
    await until(() => tab.seen.casts.length === 1, 'the wish')
    expect(tab.seen.casts).toEqual([{ picture: false, mirror: true, full: true }])
    const head = { doc: 'd1', full: true, width: 800, height: 600, dark: true }
    await tab.seen.sink!.mirror!({ ...head, body: Buffer.from('страница') })
    await tab.seen.sink!.mirror!(null)
    expect(mirrored.map((batch) => (batch === null ? null : { ...batch, body: Buffer.from(batch.body).toString() }))).toEqual([{ ...head, body: 'страница' }, null])
    const given = await Promise.all(['a.png', 'none', 'broken', 'b.png'].map((url) => channel.asset!(url)))
    expect(given.map((asset) => asset && [asset.type, Buffer.from(asset.body).toString()])).toEqual([['image/png', 'a.png'], undefined, undefined, ['image/png', 'b.png']])
    channel.close()
    expect(await channel.asset!('a.png')).toBeUndefined()
  })

  it('carries the pieces of the video in their order, several on their way at once, and asks for a key one (BTN-2480)', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    const pieces: string[] = []
    const taken: Array<() => void> = []
    const video = (piece: TabVideo | null) => {
      pieces.push(piece === null ? 'over' : `${Buffer.from(piece.body).toString()} ${piece.key} ${piece.codec} ${piece.info.width}`)
      return new Promise<void>((resolve) => void taken.push(resolve))
    }
    const channel = await tabs.open(machine, 'main', { ...page.sink, video }, (id) => httpsTabs(token)(id, tab.watch))
    const piece = (body: string): TabVideo => ({ info: { width: 800, height: 600, scale: 1 }, key: body === 'a', codec: 'avc1.42001f', body: Buffer.from(body) })
    let done = 0
    // The first is the longest on its way.
    const long = 'a'.repeat(3_000_000)
    for (const body of [long, 'b', 'c']) void tab.seen.sink!.video!({ ...piece(body), key: body === long }).then(() => done++)
    void tab.seen.sink!.video!(null).then(() => done++)
    await until(() => pieces.length === 4, 'the pieces')
    expect(pieces.map((each) => each.replace(/^a+/, 'a'))).toEqual(['a true avc1.42001f 800', 'b false avc1.42001f 800', 'c false avc1.42001f 800', 'over'])
    expect(done).toBe(0)
    for (const take of taken) take()
    await until(() => done === 4, 'the pieces taken')
    channel.key!()
    await until(() => tab.seen.keys === 1, 'the key asked for')
    channel.close()
  })

  it('carries the sound of the tab in its order (BTN-2481)', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    const heard: string[] = []
    const channel = await tabs.open(machine, 'main', { ...page.sink, sound: (packets) => void heard.push(Buffer.from(packets).toString()) }, (id) => httpsTabs(token)(id, tab.watch))
    for (const body of ['a', 'b', 'c']) tab.seen.sink!.sound!(Buffer.from(body))
    await until(() => heard.length === 3, 'the sound')
    expect(heard).toEqual(['a', 'b', 'c'])
    channel.close()
  })

  it('tells the hub why the tab is over', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token)(id, tab.watch))
    const why = notice('browser.tabClosed', { name: 'main' })
    tab.seen.sink!.ended(why)
    await until(() => page.ends.length > 0, 'the end')
    expect(page.ends).toEqual([why])
  })

  it('ends on both sides when the machine loses its link', async () => {
    const { tabs, token, machine, link } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token)(id, tab.watch))
    link.close()
    tabs.drop(machine)
    await until(() => tab.seen.closed === 1, 'the tab let go')
    expect(page.ends).toMatchObject([{ code: 'browser.channelLost' }])
  })

  it('lets the tab go when the hub is silent for two pulses', async () => {
    const { tabs, token, machine } = await bench()
    const tab = machineTab()
    await tabs.open(machine, 'main', hubSink().sink, (id) => httpsTabs(token, { heartbeatMs: 10 })(id, tab.watch))
    await until(() => tab.seen.closed === 1, 'the tab let go')
  })

  it('gives the machine’s own refusal, and says the picture did not come when it stays silent', async () => {
    const { tabs, machine } = await bench(50)
    await expect(tabs.open(machine, 'main', hubSink().sink, () => Promise.reject(new Error('no tab')))).rejects.toThrow('no tab')
    await expect(tabs.open(machine, 'main', hubSink().sink, () => new Promise(() => {}))).rejects.toMatchObject({ notice: { code: 'browser.noPicture' } })
  })

  it('gives the reason the machine does not show the tab, though its stream closes before its answer comes', async () => {
    const { tabs, machine, token } = await bench()
    const page = hubSink()
    const opening = tabs.open(machine, 'main', page.sink, async (id) => {
      const refusal = await httpsTabs(token)(id, () => Promise.reject(fail('browser.noTab', { name: 'main' }))).catch((error: unknown) => error)
      await new Promise((resolve) => setTimeout(resolve, 200))
      throw refusal
    })
    await expect(opening).rejects.toMatchObject({ notice: { code: 'browser.noTab', params: { name: 'main' } } })
  })

  it('refuses a channel nobody waits for, before the tab is looked at', async () => {
    const { token } = await bench()
    const tab = machineTab()
    await expect(httpsTabs(token)('00000000-0000-4000-8000-000000000000', tab.watch)).rejects.toThrow('409')
    expect(tab.seen.sink).toBeUndefined()
  })

  it("tells the tab's files, and the newest of them last", async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token)(id, tab.watch))
    const states = ['a1', 'a2', 'a3'].map((id): FilesState => ({ ask: { id, multiple: true, accept: '' }, saved: [] }))
    for (const state of states) tab.seen.sink!.files(state)
    await until(() => page.files.at(-1)?.ask?.id === 'a3', 'the last state')
    expect(page.files).toEqual([states[0], states[2]])
  })

  it('tells what the tab is and who drives it, the newest last', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token)(id, tab.watch))
    const states = ['One', 'Two', 'Three'].map((title): PageState => ({ url: 'https://example.com/', title, label: null, back: false, forward: false, loading: false, driver: 'person', waits: true, cursor: null, selection: 'текст', failed: null, picker: null, under: null, spots: [] }))
    for (const state of states) tab.seen.sink!.page(state)
    await until(() => page.pages.at(-1)?.title === 'Three', 'the last state')
    expect(page.pages).toEqual([states[0], states[2]])
  })

  it('carries every picked place with its picture, none in place of another', async () => {
    const { tabs, token, machine } = await bench()
    const [tab, page] = [machineTab(), hubSink()]
    await tabs.open(machine, 'main', page.sink, (id) => httpsTabs(token)(id, tab.watch))
    for (const id of ['a', 'b', 'c']) tab.seen.sink!.place({ id, place: null }, Buffer.from(`shot ${id}`))
    await until(() => page.places.length === 3, 'the places')
    expect(page.places).toEqual(['a: shot a', 'b: shot b', 'c: shot c'])
  })

  it('carries a file of 30 MB whole and holds little of it, then the choice', { timeout: BIG_LIMIT }, async () => {
    const { tabs, token, machine } = await bench()
    let hash = ''
    const tab = machineTab(async ({ ask, name, size }, body) => {
      hash = `${ask} ${name} ${size} ${await hashOf(body)}`
      return 'f7'
    })
    const channel = await tabs.open(machine, 'main', hubSink().sink, (id) => httpsTabs(token)(id, tab.watch))
    const expected = await hashOf(bytes(BIG))
    async function* body() {
      yield* bytes(BIG)
    }
    const growth = await grown(async () => expect(await channel.upload({ ask: 'a1', name: 'фото.jpg', size: BIG }, body())).toBe('f7'))
    expect(hash).toBe(`a1 фото.jpg ${BIG} ${expected}`)
    expect(growth).toBeLessThan(BIG / 2)
    await channel.choose('a1', ['f7'])
    expect(tab.seen.chosen).toEqual([['f7']])
    await expect(channel.choose('a2', [])).rejects.toMatchObject({ notice: { code: 'browser.choiceGone' } })
  })

  it("gives the machine's own refusal of a file, read or not, and goes on", async () => {
    const { tabs, token, machine } = await bench()
    const tab = machineTab(async ({ name }, body) => {
      if (name === 'half') for await (const _ of body) break
      if (name !== 'good') throw fail('browser.filesTooLarge', { limit: 1 })
      return hashOf(body)
    })
    const channel = await tabs.open(machine, 'main', hubSink().sink, (id) => httpsTabs(token)(id, tab.watch))
    const send = (name: string) => channel.upload({ ask: 'a1', name, size: 1024 * 1024 }, Readable.from(bytes(1024 * 1024)))
    for (const name of ['unread', 'half']) await expect(send(name)).rejects.toMatchObject({ notice: { code: 'browser.filesTooLarge' } })
    expect(await send('good')).toBe(await hashOf(bytes(1024 * 1024)))
  })

  it('gives the machine no file whose bytes broke off on the way', async () => {
    const { tabs, token, machine } = await bench()
    const tab = machineTab(async ({ name }, body) => {
      await hashOf(body).catch(() => {
        throw fail('browser.uploadBroken', { name })
      })
      return 'f1'
    })
    const channel = await tabs.open(machine, 'main', hubSink().sink, (id) => httpsTabs(token)(id, tab.watch))
    async function* broken() {
      yield Buffer.alloc(1000)
      throw new Error('the page is gone')
    }
    await expect(channel.upload({ ask: 'a1', name: 'x', size: 5000 }, broken())).rejects.toMatchObject({ notice: { code: 'browser.uploadBroken' } })
  })

  it('refuses an upload on its way when the machine loses its link, on both sides', async () => {
    const { tabs, token, machine } = await bench()
    let ended = ''
    let begun = false
    const tab = machineTab(async (_, body) => {
      begun = true
      ended = await hashOf(body).then(() => 'whole', () => 'broken')
      return 'f1'
    })
    const channel = await tabs.open(machine, 'main', hubSink().sink, (id) => httpsTabs(token)(id, tab.watch))
    async function* slow() {
      yield Buffer.alloc(1000)
      await new Promise(() => {})
    }
    const upload = channel.upload({ ask: 'a1', name: 'x', size: 5000 }, slow())
    await until(() => begun, 'the file on its way')
    tabs.drop(machine)
    await expect(upload).rejects.toMatchObject({ notice: { code: 'browser.channelLost' } })
    await until(() => ended === 'broken', 'the machine to see the break')
    await expect(channel.choose('a1', [])).rejects.toMatchObject({ notice: { code: 'browser.channelLost' } })
  })

  it('refuses a channel of another machine', async () => {
    const { tabs, token } = await bench()
    const tab = machineTab()
    await expect(tabs.open('another', 'main', hubSink().sink, (id) => httpsTabs(token)(id, tab.watch))).rejects.toThrow('409')
    expect(tab.seen.sink).toBeUndefined()
  })
})
