import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { McpGateway } from './gateway.js'
import { declaredServers, routeOf } from './launch.js'
import { changing } from './live-set.js'

const TEMP = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }

/** A stdio server with one tool `pid`, which also writes a notification of its own at every call. */
const STDIO = `
const lines = require('node:readline').createInterface({ input: process.stdin })
const say = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
let ready = false
lines.on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (method === 'initialize') { ready = true; return say({ id, result: { protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'one', version: '1' } } }) }
  if (id === undefined) return
  if (!ready) return say({ id, error: { code: -32002, message: 'not initialized' } })
  if (method === 'tools/list') return say({ id, result: { tools: [{ name: 'pid' }] } })
  if (method === 'tools/call') { say({ method: 'notifications/own' }); return say({ id, result: { content: [{ type: 'text', text: String(process.pid) }] } }) }
})
`

const path = routeOf('ABC', 'one', 'i1', 'one')
const json = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }

const closing: (() => unknown)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

/** A gateway whose package `one` is a stdio server, or the HTTP server at `url`. */
async function started({ on, url }: { on: boolean; url?: string }) {
  const state = { on, installs: ['i1'], opened: [] as string[] }
  const gateway = new McpGateway({
    resolve: ({ install }) => state.installs.includes(install)
      ? { entry: url === undefined ? { command: 'node', args: ['-e', STDIO] } : { url }, npm: null, env: {} }
      : null,
    baseEnv: () => ({ PATH: process.env.PATH, ...TEMP }),
    log: () => {},
    live: {
      wants: () => state.on,
      pathOf: ({ project, name, server }) => (state.installs.length === 0 ? null : routeOf(project, name, state.installs.at(-1)!, server)),
      opened: (holder) => state.opened.push(holder),
    },
  })
  await gateway.listen(0)
  closing.push(() => gateway.close())
  const address = `${gateway.origin}${path}?live=ABC-1`
  const post = async (body: unknown, session?: string | null) => {
    const answer = await fetch(address, { method: 'POST', headers: { ...json, ...(session != null && { 'mcp-session-id': session }) }, body: JSON.stringify(body) })
    const text = await answer.text()
    return { status: answer.status, session: answer.headers.get('mcp-session-id'), body: text === '' ? null : (JSON.parse(text) as Record<string, any>) }
  }
  const ask = (method: string, session?: string | null, params?: unknown) => post({ jsonrpc: '2.0', id: 7, method, ...(params !== undefined && { params }) }, session)
  const initialize = () => ask('initialize', null, { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cli', version: '1' } })
  const listen = async (session: string | null) => {
    const abort = new AbortController()
    closing.push(() => abort.abort())
    const answer = await fetch(address, { headers: { accept: 'text/event-stream', ...(session !== null && { 'mcp-session-id': session }) }, signal: abort.signal })
    const reader = answer.body?.getReader()
    let seen = ''
    const until = async (words: string) => {
      while (!seen.includes(words)) {
        const { done, value } = await reader!.read()
        if (done) throw new Error(`the stream ended without ${words}: ${seen}`)
        seen += new TextDecoder().decode(value)
      }
    }
    return { status: answer.status, until }
  }
  const announce = () => gateway.live!.announce('ABC', 'ABC-1', 'one', ['one'])
  return { state, gateway, post, ask, initialize, listen, announce }
}

describe('LiveSet', () => {
  it('starts the server of a package that is off with no tools, and brings them once it is turned on', async () => {
    const { state, ask, post, initialize, listen, announce } = await started({ on: false })
    const hello = await initialize()
    expect(hello.body!.result.capabilities).toEqual({ tools: { listChanged: true } })
    expect((await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, hello.session)).status).toBe(202)
    expect((await ask('tools/list', hello.session)).body!.result.tools).toEqual([])
    const stream = await listen(hello.session)
    expect(state.opened).toEqual(['ABC-1'])

    state.on = true
    expect(announce()).toBe(true)
    await stream.until('notifications/tools/list_changed')
    expect((await ask('tools/list', hello.session)).body!.result.tools).toEqual([{ name: 'pid' }])
    const first = await ask('tools/call', hello.session, { name: 'pid' })
    expect(first.session).toBeNull()
    expect((await ask('tools/call', hello.session, { name: 'pid' })).body!.result).toEqual(first.body!.result)
  })

  it('takes the tools of a package turned off away and refuses a call to them', async () => {
    const { state, ask, initialize, listen, announce } = await started({ on: true })
    const hello = await initialize()
    expect(hello.body!.result.capabilities.tools).toEqual({ listChanged: true })
    const stream = await listen(hello.session)
    state.on = false
    expect(announce()).toBe(true)
    await stream.until('notifications/tools/list_changed')
    expect((await ask('tools/list', hello.session)).body!.result.tools).toEqual([])
    const call = await ask('tools/call', hello.session, { name: 'pid' })
    expect(call.body!.result.isError).toBe(true)
    expect(call.body!.result.content[0].text).toContain('turned off')
    state.on = true
    expect((await ask('tools/list', hello.session)).body!.result.tools).toEqual([{ name: 'pid' }])
  })

  it('passes the words of the server itself on in the same stream', async () => {
    const { ask, initialize, listen } = await started({ on: true })
    const { session } = await initialize()
    const stream = await listen(session)
    await ask('tools/call', session, { name: 'pid' })
    await stream.until('notifications/own')
  })

  it('goes on with a session a restart of the service forgot', async () => {
    const { ask } = await started({ on: true })
    expect((await ask('tools/list', 'ek-empty-of-another-process')).body!.result.tools).toEqual([{ name: 'pid' }])
  })

  it('goes to the current install once the one in the address is gone, and to nothing once the server is', async () => {
    const { state, ask, initialize } = await started({ on: true })
    state.installs = ['i2']
    const { session } = await initialize()
    expect((await ask('tools/list', session)).body!.result.tools).toEqual([{ name: 'pid' }])
    state.installs = []
    expect((await ask('tools/list', session)).body!.result.tools).toEqual([])
  })

  it('opens the server anew when it lost the session, and gives a server with no stream none', async () => {
    let sessions = 0
    let known = ''
    const server: Server = createServer((req, res) => {
      if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end()
      let text = ''
      req.on('data', (chunk) => (text += chunk))
      req.on('end', () => {
        const { id, method } = JSON.parse(text)
        if (method === 'initialize') {
          known = `s${++sessions}`
          const result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'http', version: '1' } }
          return void res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': known }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`)
        }
        if (req.headers['mcp-session-id'] !== known) return void res.writeHead(404).end()
        if (id === undefined) return void res.writeHead(202).end()
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: { tools: [{ name: known }] } }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    closing.push(() => new Promise((resolve) => server.close(resolve)))
    const { port } = server.address() as { port: number }
    const { ask, listen, announce } = await started({ on: true, url: `http://127.0.0.1:${port}/mcp` })
    expect((await ask('tools/list', 'ek-empty-1')).body!.result.tools).toEqual([{ name: 's1' }])
    known = 'lost'
    expect((await ask('tools/list', 'ek-empty-1')).body!.result.tools).toEqual([{ name: 's2' }])
    expect((await listen('s2')).status).toBe(405)
    expect(announce()).toBe(false)
  })

  it('says the list may change in an initialize result that has tools, in an event too', async () => {
    expect(JSON.parse(changing('{"id":1,"result":{"capabilities":{"tools":{"listChanged":false}}}}')).result.capabilities).toEqual({ tools: { listChanged: true } })
    expect(changing('{"id":1,"result":{"capabilities":{}}}')).toBe('{"id":1,"result":{"capabilities":{}}}')
    expect(changing('not json')).toBe('not json')
  })
})

describe('declaredServers', () => {
  const server = (name: string, url: string, plugin: string | null = null) => ({ name, plugin, url })

  it('names every server in one order whatever is on, each on its live address', () => {
    const a = server('a', 'http://x/a')
    const b = server('b', 'http://x/b?task=T-1', 'plug')
    const on = declaredServers('T 1', [b], [a])
    expect(on).toEqual(declaredServers('T 1', [a, b], []))
    expect(on.map((each) => each.url)).toEqual(['http://x/a?live=T%201', 'http://x/b?task=T-1&live=T%201'])
  })

  it('leaves out a spare server under a name the set has', () => {
    expect(declaredServers('T', [server('a', 'http://x/mine')], [server('a', 'http://x/other')]).map((each) => each.url)).toEqual(['http://x/mine?live=T'])
  })
})
