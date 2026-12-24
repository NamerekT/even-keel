import { request, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import type { AppUp } from './browser/app-call.js'
import { openTunnel, TUNNEL_HEADERS } from './browser/tunnel.js'
import { fail } from './notice/notice.js'
import type { AppLine } from './service/apps.js'

describe('the end of the desktop app at the hub', () => {
  let fixture: Awaited<ReturnType<typeof serverFixture>>
  let line: AppLine | undefined
  let left: number
  let taken: AppUp[]

  beforeEach(async () => {
    line = undefined
    left = 0
    taken = []
    fixture = await serverFixture({
      apps: {
        join: (app, _device, joined) => {
          joined.send({ kind: 'hello', fresh: app === 'a1' })
          line = joined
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
  })

  it('moves a tab into the app that asked, or says why it stays', async () => {
    const move = (app: string) => fetch(`${fixture.base}/api/app/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's1', tab: 'main', app }) })
    expect(await (await move('a1')).json()).toEqual({ machine: 'm1', project: 'p1', chat: 's1 main' })
    expect(await (await move('a2')).json()).toMatchObject({ notice: { code: 'browser.notMoved' } })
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
