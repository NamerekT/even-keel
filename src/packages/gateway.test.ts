import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createServer, type Server } from 'node:http'
import { connect } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpRequest } from '../link/protocol.js'
import { SecretsMcp } from '../secret-requests/mcp.js'
import { awayReplies, hubOwned, McpGateway, refusal, shellQuoted, type GatewayTarget } from './gateway.js'
import { routeOf } from './launch.js'
import { stopProcess, type BridgeTiming } from './stdio-bridge.js'

/** A server's process gets only the base environment: the run's temp folder keeps its files out of the OS one (docs/storage.md, "Tests"). */
const TEMP = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }

const ECHO = `
const lines = require('node:readline').createInterface({ input: process.stdin })
lines.on('line', (line) => {
  const message = JSON.parse(line)
  if (message.id === undefined) return
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { method: message.method, key: process.env.KEY ?? null, pid: process.pid } }) + '\\n')
})
`

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('shellQuoted', () => {
  it('keeps a plain argument and quotes one with a space or a shell character', () => {
    expect(shellQuoted('src/server.py')).toBe('src/server.py')
    expect(shellQuoted('C:\\Users\\John\\Claude Extensions\\paperless')).toBe('"C:\\Users\\John\\Claude Extensions\\paperless"')
    expect(shellQuoted('a&b')).toBe('"a&b"')
    expect(shellQuoted('')).toBe('""')
  })

  it('escapes quotes and the backslashes before them and at the end', () => {
    expect(shellQuoted('say "hi"')).toBe('"say \\"hi\\""')
    expect(shellQuoted('C:\\dir with space\\')).toBe('"C:\\dir with space\\\\"')
  })
})

describe('stopProcess', () => {
  const fake = () => {
    const child = Object.assign(new EventEmitter(), { exitCode: null as number | null, signalCode: null as string | null, pid: 1, kill: vi.fn(() => true) })
    const exit = (signal: string) => {
      child.signalCode = signal
      child.emit('exit', null, signal)
    }
    return { child, exit, process: child as unknown as ChildProcess }
  }

  afterEach(() => void vi.useRealTimers())

  it('sends SIGTERM and resolves only once the process exits', async () => {
    const { child, exit, process } = fake()
    let done = false
    const stopped = stopProcess(process, 5000).then(() => (done = true))
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(done).toBe(false)
    exit('SIGTERM')
    await stopped
    expect(child.kill).toHaveBeenCalledTimes(1)
  })

  it('kills a process that ignores SIGTERM once the grace runs out', async () => {
    vi.useFakeTimers()
    const { child, exit, process } = fake()
    const stopped = stopProcess(process, 5000)
    await vi.advanceTimersByTimeAsync(4999)
    expect(child.kill).not.toHaveBeenCalledWith('SIGKILL')
    await vi.advanceTimersByTimeAsync(1)
    expect(child.kill).toHaveBeenLastCalledWith('SIGKILL')
    exit('SIGKILL')
    await stopped
  })

  it('does not hang on a process that outlives SIGKILL', async () => {
    vi.useFakeTimers()
    const { process } = fake()
    const stopped = stopProcess(process, 5000).then(() => 'stopped')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await stopped).toBe('stopped')
  })

  it('resolves at once for a process already gone', async () => {
    const { child, process } = fake()
    child.exitCode = 0
    await stopProcess(process, 5000)
    expect(child.kill).not.toHaveBeenCalled()
  })
})

describe('refusal', () => {
  const json = { host: '127.0.0.1:4748', 'content-type': 'application/json' }

  it('lets a local JSON request through', () => {
    expect(refusal('POST', json)).toBeNull()
    expect(refusal('GET', { host: 'localhost:4748' })).toBeNull()
  })

  it('refuses another host: a DNS rebinding page names its own', () => {
    expect(refusal('POST', { ...json, host: 'evil.example.com:4748' })).toBe(403)
    expect(refusal('POST', { 'content-type': 'application/json' })).toBe(403)
  })

  it('refuses any request a browser page sends', () => {
    expect(refusal('POST', { ...json, origin: 'http://127.0.0.1:4747' })).toBe(403)
  })

  it('refuses a POST that is not JSON: a form posts without a preflight', () => {
    expect(refusal('POST', { host: '127.0.0.1', 'content-type': 'text/plain' })).toBe(415)
    expect(refusal('POST', { host: '127.0.0.1' })).toBe(415)
  })
})

describe('McpGateway', () => {
  let gateway: McpGateway | undefined
  let upstream: Server | undefined

  afterEach(async () => {
    await gateway?.close()
    await new Promise((resolve) => (upstream === undefined ? resolve(undefined) : upstream.close(resolve)))
    gateway = upstream = undefined
  })

  const start = async (target: GatewayTarget | null, bridgeTiming?: BridgeTiming) => {
    gateway = new McpGateway({ resolve: () => target, baseEnv: () => ({ PATH: process.env.PATH, ...TEMP }), log: () => {}, bridgeTiming })
    await gateway.listen(0)
    return `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
  }

  const post = (url: string, body: unknown, session?: string) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(session === undefined ? {} : { 'mcp-session-id': session }) }, body: JSON.stringify(body) })

  it('redacts stderr credentials, including split chunks, before logging a failed server', async () => {
    const lines: string[] = []
    const script = `process.stderr.write('discarded\\nfailed ' + process.env.KEY.slice(0, 4)); setTimeout(() => { process.stderr.write(process.env.KEY.slice(4) + ' ' + process.env.LITERAL + ' Bearer unknown-token\\n'); process.exitCode = 1 }, 20)`
    gateway = new McpGateway({ resolve: () => ({ entry: { command: 'node', args: ['-e', script], env: { LITERAL: 'literal-secret' } }, npm: null, env: { KEY: 'pool-secret' } }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    expect(lines).toContain('mcp gateway: echo/echo exited with 1: failed [redacted] [redacted] Bearer [redacted]')
  })

  it.each(['header-secret', 'Bearer header-secret', 'Basic header-secret'])('redacts literal headers (%s) and generic credentials in request errors, preserving deduplication', async (header) => {
    const lines: string[] = []
    const token = async () => { throw new Error('failed header-secret Bearer unknown-token access_token=unknown-access') }
    gateway = new McpGateway({ resolve: () => ({ entry: { url: 'https://example.com/mcp', headers: { 'X-Api-Key': header } }, npm: null, env: {}, oauth: { token, refused: vi.fn() } }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    for (let attempt = 0; attempt < 2; attempt++) expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    expect(lines).toEqual(['mcp gateway: echo/echo: failed [redacted] Bearer [redacted] access_token=[redacted]'])
  })

  it.each([
    ['', ''],
    ['x'.repeat(2100) + 'secret-tail', ': [stderr line truncated]'],
    ['x'.repeat(2100) + '\nfailed arg-secret', ': failed [redacted]'],
    ['failed arg-secret', ': failed [redacted]'],
    ['line-secret\ncredential-tail', ': [redacted]'],
  ])('handles empty, oversized and unterminated stderr safely (%#)', async (stderr, suffix) => {
    const lines: string[] = []
    const target = { entry: { command: 'node', args: ['-e', `process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = 1`] }, npm: null, env: { PRIVATE_KEY: 'line-secret\ncredential-tail' }, secrets: ['arg-secret', 'x'.repeat(2100) + 'secret-tail'] }
    gateway = new McpGateway({ resolve: () => target, baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    }
    expect(lines.filter((line) => line.includes('exited with'))).toEqual(Array(2).fill(`mcp gateway: echo/echo exited with 1${suffix}`))
  })

  it('redacts the generated HTTP-mode token when a shared server fails', async () => {
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { command: 'node', args: ['-e', "process.stderr.write('failed ' + process.env.MCP_AUTH_TOKEN); process.exitCode = 1"] }, npm: '@firfi/huly-mcp', env: {} }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    expect(lines).toContain('mcp gateway: echo/echo exited with 1: failed [redacted]')
  })

  it('redacts credentials in process spawn errors', async () => {
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { command: 'missing-fake-secret.exe' }, npm: null, env: {}, secrets: ['fake-secret'] }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    expect(lines).toContain('mcp gateway: echo/echo: spawn missing-[redacted].exe ENOENT')
    expect(lines.join('\n')).not.toContain('fake-secret')
  })

  it('logs a stdio server that cannot start once, and works again only when it answers (EKR-198)', async () => {
    const lines: string[] = []
    let target: GatewayTarget = { entry: { command: 'missing-fake-command.exe' }, npm: null, env: {} }
    gateway = new McpGateway({ resolve: () => target, baseEnv: () => ({ PATH: process.env.PATH, ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    for (let attempt = 0; attempt < 3; attempt++) {
      const failed = await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })
      expect(failed.status).toBe(502)
      const session = failed.headers.get('mcp-session-id')
      await fetch(url, { method: 'DELETE', headers: session === null ? {} : { 'mcp-session-id': session } })
      await fetch(url, session === null ? {} : { headers: { 'mcp-session-id': session } })
    }
    expect(lines).toEqual(['mcp gateway: echo/echo: spawn missing-fake-command.exe ENOENT'])
    target = { entry: { command: 'node', args: ['-e', ECHO] }, npm: null, env: {} }
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(200)
    expect(lines).toEqual(['mcp gateway: echo/echo: spawn missing-fake-command.exe ENOENT', 'mcp gateway: echo/echo works again'])
  })

  it('logs a shared HTTP-mode server that cannot start once, with the spawn error (EKR-198)', async () => {
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { command: 'missing-fake-command.exe' }, npm: '@firfi/huly-mcp', env: {} }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    for (let attempt = 0; attempt < 2; attempt++) expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    expect(lines).toEqual(['mcp gateway: echo/echo: spawn missing-fake-command.exe ENOENT'])
  })

  it('logs a safe fallback when a request throws a non-error value', async () => {
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { url: 'https://example.com/mcp' }, npm: null, env: {}, oauth: { token: async () => { throw null }, refused: vi.fn() } }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(502)
    expect(lines).toEqual(['mcp gateway: echo/echo: Unknown error'])
  })

  it('answers its own tasks server itself, by the hand path and by a package route with the task (BTN-768)', async () => {
    const scopes: unknown[] = []
    const tasks = {
      handle: async (message: Record<string, unknown>, scope: unknown) => {
        scopes.push(scope)
        return message.id === undefined ? null : { jsonrpc: '2.0', id: message.id, result: { method: message.method } }
      },
    }
    gateway = new McpGateway({ resolve: () => ({ entry: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, npm: null, env: {} }), baseEnv: () => ({ ...TEMP }), log: () => {}, tasks })
    await gateway.listen(0)
    const routed = `${gateway.origin}${routeOf('p-1', 'tasks', 'i1', 'tasks')}?task=ABC-1`
    expect(await (await post(routed, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json()).toEqual({ jsonrpc: '2.0', id: 1, result: { method: 'initialize' } })
    const batch = await post(`${gateway.origin}/tasks`, [{ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', method: 'notifications/initialized' }])
    expect(await batch.json()).toEqual([{ jsonrpc: '2.0', id: 2, result: { method: 'tools/list' } }])
    expect((await post(`${gateway.origin}/tasks/p-2`, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    expect(scopes).toEqual([{ project: 'p-1', task: 'ABC-1' }, { project: null, task: null }, { project: null, task: null }, { project: 'p-2', task: null }])
    expect((await fetch(`${gateway.origin}/tasks`)).status).toBe(405)
    expect((await fetch(`${gateway.origin}/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status).toBe(400)
  })

  it("tells the tasks server by the address that the session's agent asks through it (BTN-2138)", async () => {
    const scopes: unknown[] = []
    const tasks = { handle: async (message: Record<string, unknown>, scope: unknown) => void scopes.push(scope) ?? { jsonrpc: '2.0', id: message.id, result: {} } }
    gateway = new McpGateway({ resolve: () => ({ entry: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, npm: null, env: {} }), baseEnv: () => ({ ...TEMP }), log: () => {}, tasks })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'tasks', 'i1', 'tasks')}`
    for (const query of ['?task=ABC-1&ask=1', '?ask=1', '?task=ABC-1']) await post(`${url}${query}`, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(scopes).toEqual([{ project: 'p-1', task: 'ABC-1', asks: true }, { project: 'p-1', task: null, asks: true }, { project: 'p-1', task: 'ABC-1' }])
  })

  it('bridges a stdio server: a process per MCP session, replies matched by id', async () => {
    const url = await start({ entry: { command: 'node', args: ['-e', ECHO] }, npm: null, env: { KEY: 'secret' } })
    const first = await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })
    expect(first.status).toBe(200)
    const session = first.headers.get('mcp-session-id')!
    expect(await first.json()).toMatchObject({ id: 1, result: { method: 'initialize', key: 'secret' } })
    expect((await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' }, session)).status).toBe(202)
    expect(await (await post(url, [{ jsonrpc: '2.0', id: 'a', method: 'tools/list' }], session)).json()).toMatchObject([{ id: 'a', result: { method: 'tools/list' } }])
    expect((await fetch(url, { method: 'DELETE', headers: { 'mcp-session-id': session } })).status).toBe(200)
    expect((await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, session)).status).toBe(404)
  })

  const openSession = async (url: string) => (await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).headers.get('mcp-session-id')!
  const openStream = async (url: string, session: string) => {
    const abort = new AbortController()
    const response = await fetch(url, { headers: { accept: 'text/event-stream', 'mcp-session-id': session }, signal: abort.signal })
    expect(response.status).toBe(200)
    return { reader: response.body!.getReader(), abort }
  }
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it('keeps a bridged session’s GET stream alive with an SSE comment, or the client cuts it idle (BTN-1543)', async () => {
    const url = await start({ entry: { command: 'node', args: ['-e', ECHO] }, npm: null, env: {} }, { pingMs: 50, idleMs: 60_000 })
    const { reader, abort } = await openStream(url, await openSession(url))
    const chunk = await Promise.race([reader.read(), wait(2000).then(() => undefined)])
    expect(new TextDecoder().decode(chunk?.value)).toBe(': keep-alive\n\n')
    abort.abort()
  })

  it('does not close a bridge idle while its session holds a GET stream open, and does once the stream is gone (BTN-1543)', async () => {
    // The idle is held in the test's hand: a real one raced a loaded machine twice (BTN-1592, BTN-1938).
    const armed = new Set<() => void>()
    const armIdle = (fire: () => void) => {
      armed.add(fire)
      return () => void armed.delete(fire)
    }
    const url = await start({ entry: { command: 'node', args: ['-e', ECHO] }, npm: null, env: {} }, { pingMs: 60_000, idleMs: 1, armIdle })
    const first = await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })
    const { result } = (await first.json()) as { result: { pid: number } }
    const session = first.headers.get('mcp-session-id')!
    expect(armed.size).toBe(1)
    const { abort } = await openStream(url, session)
    expect(armed.size).toBe(0)
    expect((await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, session)).status).toBe(200)
    expect(armed.size).toBe(0)
    abort.abort()
    await vi.waitFor(() => expect(armed.size).toBe(1), { timeout: 10_000, interval: 10 })
    expect(alive(result.pid)).toBe(true)
    for (const fire of armed) fire()
    await vi.waitFor(() => expect(alive(result.pid)).toBe(false), { timeout: 10_000, interval: 50 })
    expect((await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, session)).status).toBe(404)
  })

  it('wants an initialize to open a bridged session', async () => {
    const url = await start({ entry: { command: 'node', args: ['-e', ECHO] }, npm: null, env: {} })
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(400)
  })

  it('kills a shared server on close and does not wait for a connection still open (BTN-720)', async () => {
    const shared = `
require('node:http').createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: 0, result: { pid: process.pid } })))
  .listen(Number(process.env.MCP_HTTP_PORT), '127.0.0.1')
`
    gateway = new McpGateway({ resolve: () => ({ entry: { command: 'node', args: ['-e', shared] }, npm: '@firfi/huly-mcp', env: {} }), baseEnv: () => ({ PATH: process.env.PATH, ...TEMP }), log: () => {} })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'huly', 'i1', 'huly')}`
    const reply = (await (await post(url, { jsonrpc: '2.0', id: 0, method: 'initialize' })).json()) as { result: { pid: number } }
    const socket = connect(Number(new URL(gateway.origin).port), '127.0.0.1')
    await new Promise((resolve) => socket.once('connect', resolve))
    socket.write('POST /half HTTP/1.1\r\nHost: 127.0.0.1\r\n')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const closed = gateway.close().then(() => 'closed')
    expect(await Promise.race([closed, new Promise((resolve) => setTimeout(() => resolve('hangs'), 2000))])).toBe('closed')
    socket.destroy()
    gateway = undefined
    // The close waits for the exit: systemd must not find the server alive once node is gone (BTN-723).
    expect(alive(reply.result.pid)).toBe(false)
  })

  it('waits on close for a bridged server to exit', async () => {
    const pid = `
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(line).id, result: { pid: process.pid } }) + '\\n')
})
`
    const url = await start({ entry: { command: 'node', args: ['-e', pid] }, npm: null, env: {} })
    const reply = (await (await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json()) as { result: { pid: number } }
    await gateway!.close()
    gateway = undefined
    expect(alive(reply.result.pid)).toBe(false)
  })

  it('holds the first request of a shared server until it answers HTTP, not only until its port accepts', async () => {
    // huly-mcp listens before it attaches its handler: a request in between is never answered.
    const late = `
const server = require('node:http').createServer()
server.listen(Number(process.env.MCP_HTTP_PORT), '127.0.0.1', () => setTimeout(() => server.on('request', (req, res) => {
  const ok = req.headers.authorization === 'Bearer ' + process.env.MCP_AUTH_TOKEN
  res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":0,"result":{}}')
}), 300))
`
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { command: 'node', args: ['-e', late] }, npm: '@firfi/huly-mcp', env: {} }), baseEnv: () => ({ PATH: process.env.PATH, ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'huly', 'i1', 'huly')}`
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":0,"method":"initialize"}', signal: AbortSignal.timeout(3000) })
    expect(response.status).toBe(200)
    expect(lines).toEqual([expect.stringMatching(/^mcp gateway: huly\/huly started in \d+ s$/)])
  })

  it('uses profile OAuth, retries a 401 once and never forwards the old Basic header', async () => {
    const seen: string[] = []
    upstream = createServer((req, res) => {
      seen.push(req.headers.authorization ?? '')
      res.writeHead(seen.length === 1 ? 401 : 200, { 'content-type': 'application/json' }).end('{}')
    })
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
    const port = (upstream.address() as { port: number }).port
    const token = vi.fn(async (rejected?: string) => rejected === undefined ? 'old' : 'new')
    const url = await start({ entry: { url: `http://127.0.0.1:${port}`, headers: { Authorization: 'Basic private' } }, npm: null, env: {}, oauth: { token, refused: vi.fn() } })
    expect((await post(url, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(200)
    expect(seen).toEqual(['Bearer old', 'Bearer new'])
    expect(token).toHaveBeenLastCalledWith('old')
  })

  it('logs a server error when it starts or changes and when the server works again, not on every request (BTN-589)', async () => {
    upstream = createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{}'))
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
    const port = (upstream.address() as { port: number }).port
    let failure: Error | null = new Error('MCP access was revoked')
    const token = vi.fn(async () => {
      if (failure !== null) throw failure
      return 'access'
    })
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { url: `http://127.0.0.1:${port}` }, npm: null, env: {}, oauth: { token, refused: vi.fn() } }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'jira', 'i1', 'jira')}`
    const ask = async () => (await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status
    expect([await ask(), await ask()]).toEqual([502, 502])
    failure = new Error('MCP OAuth did not complete')
    expect([await ask(), await ask()]).toEqual([502, 502])
    failure = null
    expect([await ask(), await ask()]).toEqual([200, 200])
    expect(lines).toEqual([
      'mcp gateway: jira/jira: MCP access was revoked',
      'mcp gateway: jira/jira: MCP OAuth did not complete',
      'mcp gateway: jira/jira works again',
    ])
  })

  it('proxies a remote server with the headers of its entry', async () => {
    let seen: Record<string, unknown> = {}
    upstream = createServer((req, res) => {
      seen = req.headers
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'up-1' }).end('{"ok":true}')
    })
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
    const address = upstream.address() as { port: number }
    const url = await start({ entry: { type: 'http', url: `http://127.0.0.1:${address.port}/mcp`, headers: { Authorization: 'Bearer t' } }, npm: null, env: {} })
    const response = await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })
    expect(response.headers.get('mcp-session-id')).toBe('up-1')
    expect(await response.json()).toEqual({ ok: true })
    expect(seen.authorization).toBe('Bearer t')
  })

  it('says in the log which request a server left unanswered when the client gave up on it', async () => {
    upstream = createServer(() => {})
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
    const address = upstream.address() as { port: number }
    const lines: string[] = []
    gateway = new McpGateway({ resolve: () => ({ entry: { type: 'http', url: `http://127.0.0.1:${address.port}/mcp` }, npm: null, env: {} }), baseEnv: () => ({ ...TEMP }), log: (line) => lines.push(line) })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'echo', 'i1', 'echo')}`
    const body = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize' })
    await expect(fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(100) })).rejects.toThrow()
    await vi.waitFor(() => expect(lines).toEqual(['mcp gateway: echo/echo did not answer initialize in 0 s']))
    upstream.closeAllConnections()
  })

  it('answers a deleting call of a protected tracker itself and lets the other calls through', async () => {
    const seen: string[] = []
    upstream = createServer((req, res) => {
      let text = ''
      req.on('data', (chunk) => (text += chunk))
      req.on('end', () => {
        seen.push(text)
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":2,"result":{}}')
      })
    })
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
    const port = (upstream.address() as { port: number }).port
    const url = await start({ entry: { type: 'http', url: `http://127.0.0.1:${port}/mcp` }, npm: null, env: {}, refuseDeletes: 'GitLab' })
    const refused = await post(url, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_issue', arguments: { issue_iid: 3 } } })
    expect(await refused.json()).toMatchObject({ id: 1, result: { isError: true, content: [{ type: 'text', text: expect.stringContaining('deleting GitLab records') }] } })
    const batch = await post(url, [{ jsonrpc: '2.0', id: 'a', method: 'tools/list' }, { jsonrpc: '2.0', id: 'b', method: 'tools/call', params: { name: 'label_write', arguments: { method: 'delete' } } }])
    expect(await batch.json()).toMatchObject([{ id: 'a', error: { code: -32600 } }, { id: 'b', result: { isError: true } }])
    const nested = await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'invoke_tool', arguments: { toolName: 'delete_comment', arguments: { commentId: 'c1' } } } })
    expect(await nested.json()).toMatchObject({ id: 3, result: { isError: true } })
    const nestedMethod = await post(url, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'invoke_tool', arguments: { toolName: 'label_write', arguments: { method: 'delete' } } } })
    expect(await nestedMethod.json()).toMatchObject({ id: 4, result: { isError: true } })
    expect(seen).toEqual([])
    expect((await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'update_issue', arguments: {} } })).status).toBe(200)
    expect(seen).toHaveLength(1)
  })

  it('lets a deleting call through when Protection is off for the server', async () => {
    const url = await start({ entry: { command: 'node', args: ['-e', ECHO] }, npm: null, env: {} })
    const session = (await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).headers.get('mcp-session-id')!
    expect(await (await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'delete_issue' } }, session)).json()).toMatchObject({ result: { method: 'tools/call' } })
  })

  it('answers the logbook route with its own logbook server, 404 without one (BTN-1781)', async () => {
    const target: GatewayTarget = { entry: { type: 'http', url: 'http://127.0.0.1:4748/logbook' }, npm: null, env: {} }
    const scopes: unknown[] = []
    gateway = new McpGateway({
      resolve: () => target,
      baseEnv: () => ({ ...TEMP }),
      log: () => {},
      logbook: { handle: async (message, scope) => (scopes.push(scope), { jsonrpc: '2.0', id: message.id, result: { ok: true } }) },
    })
    await gateway.listen(0)
    const url = `${gateway.origin}${routeOf('p-1', 'logbook', 'i1', 'logbook')}?task=ABC-2`
    expect(await (await post(url, { jsonrpc: '2.0', id: 1, method: 'ping' })).json()).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } })
    expect(scopes).toEqual([{ project: 'p-1', task: 'ABC-2' }])
    // A project chat's session is known by its chat (BTN-1890).
    await post(`${gateway.origin}${routeOf('p-1', 'logbook', 'i1', 'logbook')}?chat=c1`, { jsonrpc: '2.0', id: 1, method: 'ping' })
    expect(scopes[1]).toEqual({ project: 'p-1', task: null, chat: 'c1' })
    await gateway.close()
    const bare = await start(target)
    expect((await post(bare, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(404)
  })

  it('answers the browser route itself, on a machine never through the hub, 404 without a browser (BTN-2207)', async () => {
    const target: GatewayTarget = { entry: { type: 'http', url: 'http://127.0.0.1:4748/browser' }, npm: null, env: {} }
    const scopes: unknown[] = []
    gateway = new McpGateway({
      resolve: () => target,
      baseEnv: () => ({ ...TEMP }),
      log: () => {},
      browser: { handle: async (message, scope) => (scopes.push(scope), { jsonrpc: '2.0', id: message.id, result: { ok: true } }) },
    })
    await gateway.listen(0)
    const route = `${gateway.origin}${routeOf('p-1', 'browser', 'i1', 'browser')}`
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
    expect(await (await post(`${route}?task=ABC-2`, ping)).json()).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } })
    const relay = vi.fn(async () => undefined)
    gateway.throughHub({ servers: () => [], relay, tasks: { handle: async () => null } })
    expect(await (await post(`${route}?chat=c1`, ping)).json()).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } })
    expect(scopes).toEqual([{ project: 'p-1', task: 'ABC-2' }, { project: 'p-1', task: null, chat: 'c1' }])
    expect(relay).not.toHaveBeenCalled()
    await gateway.close()
    const bare = await start(target)
    expect((await post(bare, ping)).status).toBe(404)
  })

  it('answers 404 to a route it does not know', async () => {
    const url = await start(null)
    expect((await post(url, {})).status).toBe(404)
    expect((await post(`${gateway!.origin}/other`, {})).status).toBe(404)
  })

  describe('a call it cannot make (BTN-2717)', () => {
    const call = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'search' } }
    const revoked: GatewayTarget = {
      entry: { url: 'https://example.com/mcp', headers: { 'X-Api-Key': 'header-secret' } },
      npm: null,
      env: {},
      oauth: { token: async () => { throw new Error('MCP access was revoked for header-secret Bearer unknown-token') }, refused: vi.fn() },
    }
    const toolError = (text: string) => ({ id: 7, result: { isError: true, content: [{ type: 'text', text: expect.stringContaining(text) }] } })
    /** A stdio server that opens a session and dies on the first call. */
    const dying: GatewayTarget = {
      entry: { command: 'node', args: ['-e', "require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => { const { id, method } = JSON.parse(line); if (method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id, result: {} })); else process.exit(1) })"] },
      npm: null,
      env: {},
    }

    it('answers a tool call with a tool error that says why, without the credentials', async () => {
      const response = await post(await start(revoked), call)
      expect(response.status).toBe(200)
      const answer = await response.text()
      expect(JSON.parse(answer)).toMatchObject(toolError('echo/echo: MCP access was revoked for [redacted] Bearer [redacted]'))
      expect(answer).not.toContain('header-secret')
      expect(answer).not.toContain('unknown-token')
    })

    it('keeps the 502 of any other request, with a JSON-RPC error that says why on its id', async () => {
      const url = await start(revoked)
      const listed = await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/list' })
      expect(listed.status).toBe(502)
      expect(await listed.json()).toMatchObject({ id: 3, error: { code: -32000, message: expect.stringContaining('MCP access was revoked') } })
      const notified = await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' })
      expect(notified.status).toBe(502)
      expect(await notified.json()).toMatchObject({ id: null, error: { message: expect.stringContaining('MCP access was revoked') } })
    })

    it('names the cause of a server it cannot connect to', async () => {
      const free = createServer()
      await new Promise<void>((resolve) => free.listen(0, '127.0.0.1', resolve))
      const { port } = free.address() as { port: number }
      await new Promise((resolve) => free.close(resolve))
      const url = await start({ entry: { url: `http://127.0.0.1:${port}/mcp` }, npm: null, env: {} })
      expect(await (await post(url, call)).json()).toMatchObject(toolError('ECONNREFUSED'))
    })

    it('says to sign in again when a fresh token is refused too, not the 401 of the server', async () => {
      upstream = createServer((_req, res) => res.writeHead(401).end())
      await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
      const { port } = upstream.address() as { port: number }
      const refused = vi.fn(async () => {})
      const url = await start({ entry: { url: `http://127.0.0.1:${port}` }, npm: null, env: {}, oauth: { token: async (rejected) => (rejected === undefined ? 'old' : 'new'), refused } })
      const response = await post(url, call)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject(toolError('connect MCP through OAuth again'))
      expect(refused).toHaveBeenCalledWith('new')
    })

    it('answers a call of a bridged server that died with the reason', async () => {
      const url = await start(dying)
      const session = (await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).headers.get('mcp-session-id')!
      const response = await post(url, call, session)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject(toolError('the server exited'))
    })

    it('says why when the hub’s link fails a call', async () => {
      const url = await start(revoked)
      gateway!.throughHub({ servers: () => [routeOf('p-1', 'echo', 'i1', 'echo')], relay: async () => { throw new Error('the link dropped the call') }, tasks: { handle: async () => null } })
      expect(await (await post(url, call)).json()).toMatchObject(toolError('the link dropped the call'))
    })
  })

  describe('through the hub (BTN-990)', () => {
    const keyed: GatewayTarget = { entry: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer secret' } }, npm: null, env: {}, secrets: ['secret'] }

    it('routes a hub server before resolving a target on the machine', async () => {
      const resolve = vi.fn(() => null)
      gateway = new McpGateway({ resolve, baseEnv: () => ({ ...TEMP }), log: () => {} })
      await gateway.listen(0)
      const path = routeOf('p-1', 'echo', 'i1', 'echo')
      gateway.throughHub({ servers: () => [path], relay: async () => ({ status: 200, headers: {}, body: '{"from":"hub"}' }), tasks: { handle: async () => null } })
      expect(await (await post(`${gateway.origin}${path}`, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json()).toEqual({ from: 'hub' })
      expect(resolve).not.toHaveBeenCalled()
    })

    it('carries a server holding a key to the hub whole and gives back its answer; a server without one stays here', async () => {
      const relayed: McpRequest[] = []
      const url = await start(keyed)
      gateway!.throughHub({ servers: () => [routeOf('p-1', 'echo', 'i1', 'echo')], relay: async (request) => (relayed.push(request), { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 'h-1', 'set-cookie': 'x' }, body: '{"from":"hub"}' }), tasks: { handle: async () => null } })
      const response = await post(`${url}?task=ABC-1`, { jsonrpc: '2.0', id: 1, method: 'initialize' }, 's-1')
      expect(await response.json()).toEqual({ from: 'hub' })
      expect(response.headers.get('mcp-session-id')).toBe('h-1')
      expect(response.headers.get('set-cookie')).toBeNull()
      expect(relayed).toEqual([{ path: `${routeOf('p-1', 'echo', 'i1', 'echo')}?task=ABC-1`, method: 'POST', headers: { accept: '*/*', 'content-type': 'application/json', 'mcp-session-id': 's-1' }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}' }])
      // No stream is opened through the hub.
      expect((await fetch(url)).status).toBe(405)
      expect(hubOwned({ entry: { command: 'node' }, npm: null, env: {} })).toBe(false)
      expect(hubOwned({ entry: { command: 'node' }, npm: null, env: { KEY: 'v' } })).toBe(true)
      expect(hubOwned({ entry: { command: 'node' }, npm: null, env: {}, refuseDeletes: 'Huly' })).toBe(true)
    })

    it('while the hub is away answers a call with a tool error and the rest with a JSON-RPC one', async () => {
      const url = await start(keyed)
      gateway!.throughHub({ servers: () => [routeOf('p-1', 'echo', 'i1', 'echo')], relay: async () => undefined, tasks: { handle: async () => null } })
      const call = await (await post(url, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_issues' } })).json()
      expect(call).toMatchObject({ id: 1, result: { isError: true, content: [{ text: expect.stringContaining('unreachable') }] } })
      expect(await (await post(url, [{ jsonrpc: '2.0', id: 2, method: 'tools/list' }])).json()).toMatchObject([{ id: 2, error: { code: -32000 } }])
      expect((await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
      expect((await fetch(url, { method: 'DELETE' })).status).toBe(503)
      expect(awayReplies('{')).toBeUndefined()
    })

    it('carries the memory server to the hub before the brief lists its route: a project just added (BTN-1733)', async () => {
      const relayed: McpRequest[] = []
      const url = await start({ entry: { type: 'http', url: 'http://127.0.0.1:4747/memory' }, npm: null, env: {} })
      gateway!.throughHub({ servers: () => [], relay: async (request) => (relayed.push(request), { status: 200, headers: {}, body: '{"from":"hub"}' }), tasks: { handle: async () => null } })
      expect(await (await post(url, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json()).toEqual({ from: 'hub' })
      expect(relayed.map((each) => each.path)).toEqual([routeOf('p-1', 'echo', 'i1', 'echo')])
    })

    it('carries the CI server to the hub with the task of its address (BTN-2043)', async () => {
      const relayed: McpRequest[] = []
      const url = await start({ entry: { type: 'http', url: 'http://127.0.0.1:4748/ci' }, npm: null, env: {} })
      gateway!.throughHub({ servers: () => [], relay: async (request) => (relayed.push(request), { status: 200, headers: {}, body: '{"from":"hub"}' }), tasks: { handle: async () => null } })
      expect(await (await post(`${url}?task=ABC-FIX`, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json()).toEqual({ from: 'hub' })
      expect(relayed.map((each) => each.path)).toEqual([`${routeOf('p-1', 'echo', 'i1', 'echo')}?task=ABC-FIX`])
    })

    it('gives a machine’s session the list of kept secrets the hub’s secrets server opens with (BTN-2190)', async () => {
      const url = await start({ entry: { type: 'http', url: 'http://127.0.0.1:4748/secrets' }, npm: null, env: {} })
      const kept = [{ name: 'photos-api-key', scope: 'project' as const, owner: null, createdAt: '2026-12-10T08:00:00.000Z' }]
      const secrets = new SecretsMcp({ ask: async () => [], kept: ({ chat }) => (chat === 'c1' ? kept : []) }, '1.0.0')
      const hub = new McpGateway({ resolve: () => ({ entry: { type: 'http', url: 'http://127.0.0.1:4748/secrets' }, npm: null, env: {} }), baseEnv: () => ({ ...TEMP }), log: () => {}, secrets })
      await hub.listen(0)
      try {
        const relay = async ({ path, method, headers, body }: McpRequest) => {
          const answer = await fetch(`${hub.origin}${path}`, { method, headers, body })
          return { status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.text() }
        }
        gateway!.throughHub({ servers: () => [], relay, tasks: { handle: async () => null } })
        const answer = (await (await post(`${url}?chat=c1`, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json()) as { result: { instructions?: string } }
        expect(answer.result.instructions).toContain('- photos-api-key: kept for the project')
      } finally {
        await hub.close()
      }
    })

    it('answers the logbook with the machine’s own, which gets the route to send a call on by (BTN-1781)', async () => {
      const seen: unknown[] = []
      const url = await start({ entry: { type: 'http', url: 'http://127.0.0.1:4748/logbook' }, npm: null, env: {} })
      const logbook = { handle: async (message: Record<string, unknown>, scope: unknown, path: string) => (seen.push([scope, path]), { jsonrpc: '2.0', id: message.id, result: {} }) }
      gateway!.throughHub({ servers: () => [], relay: async () => undefined, tasks: { handle: async () => null }, logbook })
      expect(await (await post(`${url}?task=ABC-1`, { jsonrpc: '2.0', id: 1, method: 'ping' })).json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
      expect(seen).toEqual([[{ project: 'p-1', task: 'ABC-1' }, `${routeOf('p-1', 'echo', 'i1', 'echo')}?task=ABC-1`]])
    })

    it('answers the tasks server with the machine’s stand-in, the task of the address in its scope', async () => {
      const scopes: unknown[] = []
      await start(keyed)
      gateway!.throughHub({ servers: () => [], relay: async () => undefined, tasks: { handle: async (message, scope) => (scopes.push(scope), { jsonrpc: '2.0', id: message.id, result: {} }) } })
      await post(`${gateway!.origin}/tasks/p-1?task=ABC-1`, { jsonrpc: '2.0', id: 1, method: 'ping' })
      expect(scopes).toEqual([{ project: 'p-1', task: 'ABC-1' }])
    })
  })
})
