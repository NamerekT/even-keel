import { request, type IncomingMessage } from 'node:http'
import { Readable, type Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tabsTo } from '../desktop/src/hub-tabs.js'
import { serverFixture } from '../test/server.fixture.js'
import type { AppUp } from './browser/app-call.js'
import { encodeRecord, type TabInput, type TabSink } from './browser/live.js'
import { openTunnel, TUNNEL_HEADERS } from './browser/tunnel.js'
import { TabDoor } from './link/tab-door.js'
import { fail } from './notice/notice.js'
import type { AppLine } from './service/apps.js'

describe('the end of the desktop app at the hub', () => {
  let fixture: Awaited<ReturnType<typeof serverFixture>>
  let line: AppLine | undefined
  let left: number
  let taken: AppUp[]
  let joined: Array<[app: string, live: boolean]>
  let door: TabDoor

  beforeEach(async () => {
    joined = []
    door = new TabDoor()
    line = undefined
    left = 0
    taken = []
    fixture = await serverFixture({
      apps: {
        join: (app, _device, opened, live) => {
          joined.push([app, live])
          opened.send({ kind: 'hello', fresh: app === 'a1' })
          line = opened
          return () => void left++
        },
        take: (app, _device, up) => {
          taken.push(up)
          return app === 'a1'
        },
        move: async (session, name, app) => {
          if (app !== 'a1') throw fail('browser.notMoved', {})
          return { machine: 'm1', project: 'p1', chat: `${session} ${name}` }
        },
        tunnel: async (app, _device, machine, project) => {
          if (machine === 'broken') throw new Error('the machine is away')
          return app === 'a1' && project === 'p1' ? (tunnel: Duplex) => void tunnel.on('data', (chunk: Buffer) => tunnel.write(`${machine} ${chunk}`)) : undefined
        },
        live: (app) => (app === 'a1' ? { door, machine: 'the app' } : undefined),
      },
    })
  })
  afterEach(() => fixture.close())

  const say = (body: unknown, app = 'a1') =>
    fetch(`${fixture.base}/api/app/say?app=${app}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  it('keeps a line to the app, a JSON a line, until either end closes it', async () => {
    const response = await new Promise<IncomingMessage>((resolve, reject) => request(`${fixture.base}/api/app/line?app=a1`, resolve).on('error', reject).end())
    let heard = ''
    response.setEncoding('utf8').on('data', (chunk: string) => (heard += chunk))
    await vi.waitFor(() => expect(heard).toBe('{"kind":"hello","fresh":true}\n'))
    line!.send({ kind: 'consent', id: 'c1', answer: 'once' })
    await vi.waitFor(() => expect(heard.split('\n').slice(1)).toEqual(['{"kind":"consent","id":"c1","answer":"once"}', '']))
    response.destroy()
    await vi.waitFor(() => expect(left).toBe(1))
  })

  it('takes the words of the app, and tells one the hub does not know to come anew', async () => {
    const presence = { kind: 'presence', locked: false, front: true, idleMs: 5, chats: ['p1/ABC-1'] }
    expect(await (await say(presence)).json()).toEqual({})
    expect(await (await say(presence, 'a2')).json()).toEqual({ gone: true })
    expect(taken).toEqual([presence, presence])
    // The files of a call are far over the usual body.
    expect((await say({ kind: 'answer', id: 'x', reply: {}, tabs: [], files: [{ path: 'a', data: 'A'.repeat(5_000_000) }] })).status).toBe(200)
    expect((await say({ kind: 'answer', id: 'x' })).status).toBe(400)
    expect((await say({ kind: 'made-up' })).status).toBe(400)
    // The tabs the person opened, named anew to a hub that has lost them (BTN-2473).
    expect((await say({ kind: 'tabs', tabs: [{ machine: 'm1', scope: { project: 'p1', task: 'ABC-1' }, names: ['tab'] }] })).status).toBe(200)
    for (const tabs of [undefined, [null], [{ machine: 'm1', names: ['tab'] }], [{ machine: 'm1', scope: { project: 'p1' } }]]) expect((await say({ kind: 'tabs', tabs })).status).toBe(400)
  })

  it('moves a tab into the app that asked, or says why it stays', async () => {
    const move = (app: string) => fetch(`${fixture.base}/api/app/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's1', tab: 'main', app }) })
    expect(await (await move('a1')).json()).toEqual({ machine: 'm1', project: 'p1', chat: 's1 main' })
    expect(await (await move('a2')).json()).toMatchObject({ notice: { code: 'browser.notMoved' } })
  })

  it('knows of an app whether it shows its tabs elsewhere', async () => {
    for (const query of ['app=a1', 'app=a2&live=1']) {
      const gone = new AbortController()
      await fetch(`${fixture.base}/api/app/line?${query}`, { signal: gone.signal })
      gone.abort()
    }
    expect(joined).toEqual([['a1', false], ['a2', true]])
  })

  /** A tab of the app as the hub shows it, over the app's real carrier. */
  const shown = async (app = 'a1') => {
    const seen = { frames: [] as string[], typed: [] as TabInput[], closed: 0, uploaded: '', over: [] as unknown[] }
    let sink: TabSink | undefined
    const channel = await door.open(
      'the app',
      'main',
      { frame: async ({ jpeg }) => void seen.frames.push(Buffer.from(jpeg).toString()), files: () => {}, page: () => {}, place: () => {}, ended: (why) => void seen.over.push(why) },
      (id) =>
        tabsTo(fixture.base, app, '')(id, async (given) => {
          sink = given
          return {
            input: (batch) => void seen.typed.push(...batch),
            upload: async (_file, body) => {
              for await (const chunk of body) seen.uploaded += Buffer.from(chunk).toString()
              return 'f1'
            },
            choose: async () => {},
            close: () => void seen.closed++,
          }
        }),
    )
    return { seen, channel, sink: sink! }
  }

  it("shows a tab of the app elsewhere: its frames come up, a person's input and files go down (BTN-2435)", async () => {
    const { seen, channel, sink } = await shown()
    // Far over the body a page's request may have.
    const large = 'x'.repeat(3_000_000)
    await sink.frame({ info: { width: 1, height: 1, scale: 1 }, jpeg: Buffer.from('one') })
    await sink.frame({ info: { width: 1, height: 1, scale: 1 }, jpeg: Buffer.from(large) })
    expect(seen.frames.map((each) => each.length)).toEqual([3, 3_000_000])
    channel.input([{ kind: 'text', text: 'hello' } as TabInput])
    await vi.waitFor(() => expect(seen.typed).toHaveLength(1))
    expect(await channel.upload({ ask: 'a', name: 'n', size: 5 }, Readable.from([Buffer.from('bytes')]))).toBe('f1')
    expect(seen.uploaded).toBe('bytes')
    channel.close()
    await vi.waitFor(() => expect(seen.closed).toBe(1))
  })

  it('ends a shown tab with the sign-in of its app', async () => {
    const { seen } = await shown()
    fixture.hub.closeAll()
    await vi.waitFor(() => expect([seen.closed, seen.over]).toMatchObject([1, [{ code: 'browser.channelLost' }]]))
  })

  it('takes no tab from an app it does not know, nor a record by a channel nobody waits at', async () => {
    await expect(shown('a2')).rejects.toThrow('409')
    const frame = (app: string, body: Uint8Array, channel: string) =>
      fetch(`${fixture.base}/api/app/tab/frame?app=${app}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-tab-channel': channel }, body: body as Uint8Array<ArrayBuffer> })
    expect((await frame('a1', encodeRecord({}), 'made-up')).status).toBe(409)
    let channel = ''
    const opened = door.open('the app', 'main', { frame: async () => {}, files: () => {}, page: () => {}, place: () => {}, ended: () => {} }, async (id) => {
      channel = id
      await tabsTo(fixture.base, 'a1', '')(id, async () => ({ input: () => {}, upload: async () => '', choose: async () => {}, close: () => {} }))
    })
    const { close } = await opened
    expect((await frame('a2', encodeRecord({ files: { ask: null, saved: [] } }), channel)).status).toBe(409)
    expect((await frame('a1', Buffer.from('no record'), channel)).status).toBe(400)
    expect((await frame('a1', encodeRecord({ files: { ask: null, saved: [] } }), channel)).status).toBe(200)
    close()
  })

  it('turns a request into a tunnel only for an app that has a tab on the machine', async () => {
    const open = (query: string, headers: Record<string, string> = TUNNEL_HEADERS, path = '/api/app/tunnel') => openTunnel(request(`${fixture.base}${path}?${query}`, { headers }), 5_000)
    const tunnel = await open('app=a1&machine=m1&project=p1')
    let heard = ''
    tunnel.on('data', (chunk: Buffer) => (heard += chunk.toString()))
    tunnel.write('hello')
    await vi.waitFor(() => expect(heard).toBe('m1 hello'))
    tunnel.destroy()
    await expect(open('app=a2&machine=m1&project=p1')).rejects.toThrow('403')
    await expect(open('app=a1&machine=broken&project=p1')).rejects.toThrow('502')
    await expect(open('app=a1&machine=m1&project=p1', { ...TUNNEL_HEADERS, Origin: 'https://example.com' })).rejects.toThrow('403')
    await expect(open('app=a1', TUNNEL_HEADERS, '/api/state')).rejects.toThrow('404')
    // Asking for another protocol changes nothing.
    await expect(open('app=a1', { Connection: 'Upgrade', Upgrade: 'websocket' }, '/api/tray')).rejects.toThrow('200')
  })
})
