import { afterEach, describe, expect, it } from 'vitest'
import type { McpAnswer } from '../link/protocol.js'
import { MACHINE_HEADER } from '../taskmcp/carried.js'
import { McpGateway, type GatewayDeps, type GatewayTarget, type LocalMcp } from './gateway.js'
import { routeOf } from './launch.js'

const TEMP = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }
const EVENTS = 'application/json, text/event-stream'
const PING = ': keep-alive\n\n'
const PATH = routeOf('p-1', 'held', 'i1', 'held')
const BROWSER: GatewayTarget = { entry: { type: 'http', url: 'http://127.0.0.1:4748/browser' }, npm: null, env: {} }
const KEYED: GatewayTarget = { entry: { type: 'http', url: 'http://127.0.0.1:1/mcp' }, npm: null, env: {}, secrets: ['secret'] }

/** A stdio server that answers a `tools/call` once it is told to by a `release` notification, or dies on `die`. */
const STDIO = `
let held
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  const reply = (id) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { text: 'done' } }) + '\\n')
  if (message.method === 'die') process.exit(1)
  else if (message.method === 'release') reply(held)
  else if (message.method === 'tools/call') held = message.id
  else if (message.id !== undefined) reply(message.id)
})
`

const call = (id: number, name = 'wait') => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name } })
const resultOf = (id: unknown) => ({ jsonrpc: '2.0', id, result: { text: 'line one\nline two' } })

/** What the stream carries: its keep-alive comments and the messages of its events. */
function read(text: string): { pings: number; messages: unknown[] } {
  const events = text.split('\n\n').filter((each) => each !== '')
  return {
    pings: events.filter((each) => each.startsWith(':')).length,
    messages: events.filter((each) => !each.startsWith(':')).map((each) => JSON.parse(each.split('\n').filter((line) => line.startsWith('data: ')).map((line) => line.slice('data: '.length)).join('\n'))),
  }
}

describe('a call the gateway holds (BTN-2455)', { timeout: 30_000 }, () => {
  let gateway: McpGateway | undefined
  afterEach(async () => {
    await gateway?.close()
    gateway = undefined
  })

  const start = async (target: GatewayTarget, deps: Partial<GatewayDeps> = {}, pingMs = 20) => {
    gateway = new McpGateway({ resolve: () => target, baseEnv: () => ({ PATH: process.env.PATH, ...TEMP }), log: () => {}, bridgeTiming: { pingMs, idleMs: 60_000 }, ...deps })
    await gateway.listen(0)
    return `${gateway.origin}${PATH}`
  }

  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: EVENTS, ...headers }, body: JSON.stringify(body) })

  /** A server whose calls wait for `release`; anything else is answered at once. */
  const holder = () => {
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    const server: LocalMcp = {
      handle: async (message) => {
        await released
        if ((message.params as { name?: string } | undefined)?.name === 'fail') throw new Error('broken')
        return message.id === undefined ? null : resultOf(message.id)
      },
    }
    return { server, release }
  }

  /** The answer's headers came before the server answered: the stream began on a comment. */
  const streamed = async (asked: Promise<Response>, release: () => void) => {
    const response = await asked
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    release()
    return read(await response.text())
  }

  /** Several keep-alive periods with no word from the gateway, then the answer. */
  const whole = async (asked: Promise<Response>, release: () => void) => {
    const silent = Symbol('silent')
    expect(await Promise.race([asked, new Promise((resolve) => setTimeout(() => resolve(silent), 120))])).toBe(silent)
    release()
    const response = await asked
    expect(response.headers.get('content-type')).toBe('application/json')
    return response.json()
  }

  it('answers it as an event stream: comments while it waits, then the reply', async () => {
    const { server, release } = holder()
    const url = await start(BROWSER, { browser: server })
    const { pings, messages } = await streamed(post(url, call(1)), release)
    expect(pings).toBeGreaterThan(0)
    expect(messages).toEqual([resultOf(1)])
  })

  it('answers a short one as plain JSON', async () => {
    const { server, release } = holder()
    release()
    const url = await start(BROWSER, { browser: server }, 60_000)
    const response = await post(url, call(1))
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(await response.json()).toEqual(resultOf(1))
  })

  it('gives each reply of a batch an event of its own, as a client reads them', async () => {
    const { server, release } = holder()
    const url = await start(BROWSER, { browser: server })
    const { messages } = await streamed(post(url, [call(1), call(2)]), release)
    expect(messages).toEqual([resultOf(1), resultOf(2)])
  })

  it.each([
    ['a client that takes no event stream', call(1), { accept: 'application/json' }],
    ['a client that names no kind of answer', call(1), { accept: '*/*' }],
    ["the hub's relay, which reads the answer whole", call(1), { [MACHINE_HEADER]: 'm-1' }],
    ['a request that is not a call', { jsonrpc: '2.0', id: 1, method: 'initialize' }, {}],
  ])('keeps one JSON answer for %s', async (_who, body, headers: Record<string, string>) => {
    const { server, release } = holder()
    const url = await start(BROWSER, { browser: server })
    expect(await whole(post(url, body, headers), release)).toEqual(resultOf(1))
  })

  it('ends a stream whose server failed with an error to the call, not with silence', async () => {
    const { server, release } = holder()
    const url = await start(BROWSER, { browser: server })
    const { messages } = await streamed(post(url, call(7, 'fail')), release)
    expect(messages).toEqual([{ jsonrpc: '2.0', id: 7, error: { code: -32000, message: expect.stringContaining('500') } }])
  })

  it('goes on after a client that left while its call was held', async () => {
    const { server, release } = holder()
    const url = await start(BROWSER, { browser: server })
    const left = new AbortController()
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: EVENTS }, body: JSON.stringify(call(1)), signal: left.signal })
    left.abort()
    await expect(response.text()).rejects.toThrow()
    release()
    expect(await (await post(url, { jsonrpc: '2.0', id: 2, method: 'ping' })).json()).toEqual(resultOf(2))
  })

  describe('of a bridged stdio server', () => {
    const opened = async () => {
      const url = await start({ entry: { command: 'node', args: ['-e', STDIO] }, npm: null, env: {} })
      const session = (await post(url, { jsonrpc: '2.0', id: 0, method: 'initialize' })).headers.get('mcp-session-id')!
      const send = (body: unknown) => post(url, body, { 'mcp-session-id': session })
      return { send, tell: (method: string) => void send({ jsonrpc: '2.0', method }) }
    }

    it('comes as a stream too', async () => {
      const { send, tell } = await opened()
      const { messages } = await streamed(send(call(3)), () => tell('release'))
      expect(messages).toEqual([{ jsonrpc: '2.0', id: 3, result: { text: 'done' } }])
    })

    it('ends with a tool error that says why once the server dies (BTN-2717)', async () => {
      const { send, tell } = await opened()
      const { messages } = await streamed(send(call(3)), () => tell('die'))
      expect(messages).toMatchObject([{ id: 3, result: { isError: true, content: [{ text: expect.stringContaining('the server exited') }] } }])
    })
  })

  describe('through the hub', () => {
    const through = async (answer: McpAnswer | undefined | Error) => {
      let release = () => {}
      const released = new Promise<void>((resolve) => (release = resolve))
      const url = await start(KEYED)
      const relay = async () => {
        await released
        if (answer instanceof Error) throw answer
        return answer
      }
      gateway!.throughHub({ servers: () => [PATH], relay, tasks: { handle: async () => null } })
      return streamed(post(url, call(1)), release)
    }
    const json = { 'content-type': 'application/json' }

    it("streams the hub's JSON answer, one written over several lines too", async () => {
      expect((await through({ status: 200, headers: json, body: JSON.stringify(resultOf(1), null, 2) })).messages).toEqual([resultOf(1)])
    })

    it("passes on an event stream of the server's own", async () => {
      const body = `${PING}event: message\ndata: ${JSON.stringify(resultOf(1))}\n\n`
      expect((await through({ status: 200, headers: { 'content-type': 'text/event-stream' }, body })).messages).toEqual([resultOf(1)])
    })

    it.each<[string, McpAnswer | Error, string]>([
      ['a refusal', { status: 403, headers: {}, body: '' }, '403'],
      ['an answer that is not JSON', { status: 200, headers: json, body: '<html>' }, '502'],
    ])('turns %s into an error to the call', async (_what, answer, status) => {
      expect((await through(answer)).messages).toEqual([{ jsonrpc: '2.0', id: 1, error: { code: -32000, message: expect.stringContaining(status) } }])
    })

    it('turns a broken link into a tool error that says why (BTN-2717)', async () => {
      expect((await through(new Error('gone'))).messages).toMatchObject([{ id: 1, result: { isError: true, content: [{ text: expect.stringContaining('gone') }] } }])
    })

    it('tells a call the hub went away under so', async () => {
      expect((await through(undefined)).messages).toMatchObject([{ id: 1, result: { isError: true } }])
    })
  })
})
