import { X509Certificate } from 'node:crypto'
import { request, type IncomingMessage } from 'node:http'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCertificate, type HubCertificate } from './cert.js'
import { frameReader } from './frames.js'
import { HubEnd } from './hub.js'
import { MAX_ASKING_READS, createHubServer, frameText } from './hub-server.js'
import { MemoryHubStore, MemoryMachineStore } from './link.fixture.js'
import { MachineEnd } from './machine.js'
import { JoinRequests } from './join-requests.js'
import { HOOK_TIMEOUT_MS, askToJoin, connectPinned, httpsTransport, joinHub } from './machine-transport.js'
import {
  API_VERSION, CREDENTIALS_PATH, EVENTS_PATH, GIT_PATH, HOOK_PATH, JOIN_PATH, MCP_PATH, REQUEST_ANSWER_PATH, REQUEST_PATH, SNAPSHOT_PATH, STREAM_PATH,
  TALLY_PATH, bearerOf, isRefusal, parseToken,
  type ConnectionToken, type Frame, type MachineAbout, type MachineEvent, type NumberedCommand,
} from './protocol.js'

const ABOUT: MachineAbout = {
  host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: { claude: '2.1.0' }, gitUser: false, root: null,
}

const until = async (holds: () => boolean, what: string) => {
  for (let waited = 0; !holds(); waited += 10) {
    if (waited > 10_000) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** A POST that declares a body of `declared` bytes and sends only its first part: the answer comes only if the door does not wait for the rest. */
const unfinished = async (target: Pick<ConnectionToken, 'hub' | 'fingerprint'>, path: string, declared: number, authorization?: string) => {
  const socket = await connectPinned(target)
  return new Promise<{ status: number; text: string; close: () => void }>((resolve, reject) => {
    const headers = { Host: '127.0.0.1', 'Content-Length': declared, ...(authorization === undefined ? {} : { Authorization: authorization }) }
    const sent = request({ createConnection: () => socket, method: 'POST', path, headers })
    sent.once('error', reject)
    sent.once('response', (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => { text += chunk })
      response.once('end', () => resolve({ status: response.statusCode ?? 0, text, close: () => socket.destroy() }))
    })
    sent.write(`{"filler":"${'x'.repeat(1_000)}`)
  })
}

/**
 * A proxy in front of the hub's door with the hub's own certificate, like nginx with buffering on: while it `holds`, a
 * stream's answer gets its status and headers at once and its body only when the hub ends it; other posts pass whole.
 * With `trickle` a stream passes in pieces of that many bytes, one each 20 ms, as over a slow way.
 */
const holdingProxy = async (hub: ConnectionToken, certificate: HubCertificate) => {
  const sockets = new Set<{ destroy(): void }>()
  const proxy: { holds: boolean; trickle?: number; address: string; close: () => Promise<void> } = { holds: true, address: '', close: async () => {} }
  let closed = false
  const server = createServer({ cert: certificate.cert, key: certificate.key }, (incoming, outgoing) => {
    const holds = proxy.holds && incoming.url === STREAM_PATH
    void connectPinned(hub).then((socket) => {
      // A socket to the hub that comes after the proxy closed, or after its caller left, would keep the hub's server.close waiting.
      if (closed || outgoing.destroyed) return void socket.destroy()
      sockets.add(socket)
      outgoing.once('close', () => socket.destroy())
      const headers = { ...incoming.headers, host: '127.0.0.1' }
      const sent = request({ createConnection: () => socket, method: incoming.method, path: incoming.url, headers }, (answer) => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers)
        outgoing.flushHeaders()
        const { trickle } = proxy
        if (!holds && trickle !== undefined && incoming.url === STREAM_PATH) {
          return void (async () => {
            for await (const chunk of answer as AsyncIterable<Buffer>) {
              for (let at = 0; at < chunk.length && !outgoing.destroyed; at += trickle) {
                outgoing.write(chunk.subarray(at, at + trickle))
                await new Promise((resolve) => setTimeout(resolve, 20))
              }
            }
            outgoing.end()
          })().catch(() => outgoing.destroy())
        }
        if (!holds) return void answer.pipe(outgoing)
        const body: Buffer[] = []
        answer.on('data', (chunk: Buffer) => body.push(chunk))
        answer.once('end', () => outgoing.end(Buffer.concat(body)))
      })
      sent.on('error', () => outgoing.destroy())
      incoming.pipe(sent)
    }, () => outgoing.destroy())
  })
  server.on('connection', (socket) => sockets.add(socket))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  proxy.address = `https://127.0.0.1:${(server.address() as AddressInfo).port}`
  proxy.close = async () => {
    closed = true
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(resolve))
  }
  return proxy
}

describe("the hub's certificate", () => {
  it('is a self-signed certificate Node reads, named by the SHA-256 of its bytes', () => {
    const made = createCertificate(new Date('2026-11-15T00:00:00Z'))
    const read = new X509Certificate(made.cert)
    expect(read.subject).toBe('CN=Even Keel hub')
    expect(read.issuer).toBe(read.subject)
    expect(read.verify(read.publicKey)).toBe(true)
    expect(read.fingerprint256.replaceAll(':', '').toLowerCase()).toBe(made.fingerprint)
    expect(new Date(read.validFrom).toISOString()).toBe('2026-11-14T00:00:00.000Z')
    expect(new Date(read.validTo).toISOString()).toBe('2051-11-15T00:00:00.000Z')
    expect(made.key).toContain('BEGIN PRIVATE KEY')
    expect(createCertificate().fingerprint).not.toBe(made.fingerprint)
  })
})

describe('the stream of frames', () => {
  it('reads frames that come in pieces and several at once, and passes over comments', () => {
    const frames: Frame[] = []
    const read = frameReader((frame) => frames.push(frame))
    read('event: ping\ndata: {"kin')
    read('d":"ping"}\n\n: a comment\n\nevent: command\r\ndata: {"kind":"command","command":{"seq":1,"type":"example.run"}}\r\n\r\nevent: pi')
    expect(frames).toEqual([{ kind: 'ping' }, { kind: 'command', command: { seq: 1, type: 'example.run' } }])
    read('ng\ndata: not json\n\n')
    expect(frames).toHaveLength(2)
  })

  it('reads the same frames wherever the stream is cut, the end of a frame and a line break included (EKR-240)', () => {
    const run = (seq: number): Frame => ({ kind: 'command', command: { seq, type: 'example.run' } })
    const text = [run(1), run(2), run(3)].map(frameText).join('')
    for (const stream of [text, text.replaceAll('\n', '\r\n')]) {
      for (let size = 1; size <= stream.length; size += 1) {
        const frames: Frame[] = []
        const read = frameReader((frame) => frames.push(frame))
        for (let at = 0; at < stream.length; at += size) read(stream.slice(at, at + size))
        expect(frames, `pieces of ${size}`).toEqual([run(1), run(2), run(3)])
      }
    }
  })

  it('reads a frame of 50 MB in small pieces in a time that grows with its size alone (EKR-240)', () => {
    const data = 'x'.repeat(50 * 1024 * 1024)
    const stream = frameText({ kind: 'command', command: { seq: 1, type: 'example.file', payload: { data } } }) + frameText({ kind: 'ping' })
    const frames: Frame[] = []
    const read = frameReader((frame) => frames.push(frame))
    const started = performance.now()
    for (let at = 0; at < stream.length; at += 16 * 1024) read(stream.slice(at, at + 16 * 1024))
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(frames.map((frame) => frame.kind)).toEqual(['command', 'ping'])
    expect((frames[0] as { command: NumberedCommand }).command.payload).toEqual({ data })
  }, 60_000)
})

describe('the link over HTTPS', { timeout: 30_000 }, () => {
  let server: Server | undefined
  let hub: HubEnd | undefined
  const machines: MachineEnd[] = []

  afterEach(async () => {
    for (const machine of machines.splice(0)) machine.stop()
    hub?.stop()
    server?.closeAllConnections()
    await new Promise((resolve) => (server === undefined ? resolve(undefined) : server.close(resolve)))
    server = undefined
  })

  const started = async (heartbeatMs = 20_000, hookMs = 0) => {
    const certificate: HubCertificate = createCertificate()
    const log: string[] = []
    const taken: MachineEvent[] = []
    const snapshots: unknown[] = []
    const requests: string[] = []
    const store = new MemoryHubStore()
    hub = new HubEnd({
      store,
      heartbeatMs,
      log: (line) => log.push(line),
      handlers: {
        event: (_machine, event) => void taken.push(event),
        snapshot: (_machine, snapshot) => void snapshots.push(snapshot),
        hook: async (_machine, request) => {
          if (hookMs > 0) await new Promise((resolve) => setTimeout(resolve, hookMs))
          return { status: 200, body: JSON.stringify(request) }
        },
      },
    })
    server = createHubServer({ hub, certificate, log: (line) => log.push(line), maxBodyBytes: 4_096 })
    server.on('request', (incoming: IncomingMessage) => requests.push(incoming.url ?? ''))
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const address = `https://127.0.0.1:${(server.address() as AddressInfo).port}`
    const token = parseToken(await hub.issue('Example server', address, certificate.fingerprint))!
    const ran: NumberedCommand[] = []
    const machine = (with_: ConnectionToken = token, api?: number, heartbeatMs?: number) => {
      const end = new MachineEnd({
        transport: httpsTransport(with_, { log: (line) => log.push(line), timeoutMs: 5_000 }),
        store: new MemoryMachineStore(),
        host: 'example-host',
        snapshot: () => ({ sessions: ['example'] }),
        command: (command) => void ran.push(command),
        log: (line) => log.push(line),
        ...(api === undefined ? {} : { api }),
        ...(heartbeatMs === undefined ? {} : { heartbeatMs }),
      })
      machines.push(end)
      return end
    }
    /** A raw POST over a pinned connection: the answer's status, headers and what came of the body so far. */
    const raw = async (path: string, body: string, method = 'POST', authorization = bearerOf(token)) => {
      const socket = await connectPinned(token)
      return new Promise<{ status: number; headers: IncomingMessage['headers']; text: () => string; close: () => void }>((resolve, reject) => {
        const sent = request({ createConnection: () => socket, method, path, headers: { Host: '127.0.0.1', Authorization: authorization, 'Content-Length': Buffer.byteLength(body) } })
        sent.once('error', reject)
        sent.once('response', (response) => {
          let text = ''
          response.setEncoding('utf8')
          response.on('data', (chunk: string) => { text += chunk })
          resolve({ status: response.statusCode ?? 0, headers: response.headers, text: () => text, close: () => socket.destroy() })
        })
        sent.end(body)
      })
    }
    return { hub, store, token, certificate, log, taken, snapshots, ran, requests, machine, raw }
  }

  /** A machine's open connection, its row's reads counted from here. */
  const connectedAndCounted = async () => {
    const made = await started()
    const stream = await made.raw(STREAM_PATH, JSON.stringify({ api: API_VERSION, host: 'example-host', lastCommand: 0 }))
    await until(() => made.hub.connected(made.token.machine) && stream.text().includes('\n\n'), 'the connection')
    const connection = /"connection":"([^"]+)"/.exec(stream.text())![1]!
    const reads = vi.spyOn(made.store, 'machine')
    const post = async (path: string, body: object) => {
      const answer = await made.raw(path, JSON.stringify({ connection, ...body }))
      await until(() => answer.text().endsWith('}'), `the answer to ${path}`)
      answer.close()
      return { status: answer.status, body: JSON.parse(answer.text()) as unknown }
    }
    return { ...made, connection, reads, post }
  }

  // In its turn the row is read anew for `lastEvent`; a request that takes no turn reads it at the door only.
  it.each([
    [EVENTS_PATH, { events: [{ seq: 1, type: 'example.done', at: 1 }], lastCommand: 0 }, 2],
    [SNAPSHOT_PATH, { snapshot: {}, lastCommand: 0 }, 2],
    [MCP_PATH, { request: { path: '/example', method: 'POST', headers: {} } }, 1],
    [HOOK_PATH, { request: { path: '/example', method: 'GET' } }, 1],
    [TALLY_PATH, { rows: {} }, 1],
    [CREDENTIALS_PATH, { project: 'example', urls: [] }, 1],
    [GIT_PATH, { project: 'example', request: { method: 'GET', path: '/info/refs', query: '' } }, 1],
  ])('reads the machine’s row for a post to %s no more than it must (BTN-2809)', async (path, body, expected) => {
    const made = await connectedAndCounted()
    expect((await made.post(path, body)).status).toBe(200)
    expect(made.reads).toHaveBeenCalledTimes(expected)
  })

  it('refuses the next post of a machine revoked after the last one', async () => {
    const made = await connectedAndCounted()
    const hook = { request: { path: '/example', method: 'GET' } }
    expect((await made.post(HOOK_PATH, hook)).status).toBe(200)
    await made.hub.revoke(made.token.machine)
    expect(await made.post(HOOK_PATH, hook)).toEqual({ status: 401, body: { refused: 'token' } })
    expect(await made.post(EVENTS_PATH, { events: [], lastCommand: 0 })).toEqual({ status: 401, body: { refused: 'token' } })
  })

  it('does not serve a request whose machine is revoked while its body still comes (BTN-2809)', async () => {
    const made = await connectedAndCounted()
    const text = JSON.stringify({ connection: made.connection, request: { path: '/example', method: 'GET' } })
    const socket = await connectPinned(made.token)
    const sent = request({ createConnection: () => socket, method: 'POST', path: HOOK_PATH, headers: { Host: '127.0.0.1', Authorization: bearerOf(made.token), 'Content-Length': Buffer.byteLength(text) } })
    const answered = new Promise<string>((resolve, reject) => {
      sent.once('error', reject)
      sent.once('response', (response) => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => { body += chunk })
        response.once('end', () => resolve(body))
      })
    })
    sent.write(text.slice(0, 10))
    await until(() => made.reads.mock.calls.length === 1, 'the door')
    await made.hub.revoke(made.token.machine)
    sent.end(text.slice(10))
    expect(JSON.parse(await answered)).toEqual({ refused: 'connection' })
    socket.destroy()
  })

  it('carries the handshake, a command down and an event up', async () => {
    const made = await started(100)
    const machine = made.machine()
    await machine.start()
    await until(() => machine.status().state === 'online', 'the machine online')
    expect(made.snapshots).toEqual([{ sessions: ['example'] }])
    await made.hub.send(made.token.machine, { type: 'example.run', payload: { text: 'привет' } })
    await until(() => made.ran.length === 1, 'the command')
    expect(made.ran).toEqual([{ seq: 1, type: 'example.run', payload: { text: 'привет' } }])
    await machine.emit('example.done', { task: 'ABC-1' })
    await until(() => made.taken.length === 1, 'the event')
    expect(made.taken[0]).toMatchObject({ seq: 1, type: 'example.done', payload: { task: 'ABC-1' } })
    // Several pulses both ways leave the one connection in place.
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(made.requests.filter((path) => path === STREAM_PATH)).toHaveLength(1)
    expect(machine.status()).toEqual({ state: 'online' })
  })

  it('carries a hook’s request and the page’s answer over HTTPS (BTN-1260)', async () => {
    const made = await started()
    const machine = made.machine()
    await machine.start()
    await until(() => machine.status().state === 'online', 'the machine online')
    const request = { path: '/api/sessions/s-1/checkpoint', method: 'GET' }
    expect(await machine.hook(request)).toEqual({ status: 200, body: JSON.stringify(request) })
  })

  it('waits for the chat’s mail past the other hooks’ limit (EKR-216)', async () => {
    const made = await started(20_000, HOOK_TIMEOUT_MS + 700)
    const machine = made.machine()
    await machine.start()
    await until(() => machine.status().state === 'online', 'the machine online')
    const request = { path: '/api/sessions/s-1/mail', method: 'POST', body: '{"event":"PreToolUse"}' }
    expect(await machine.hook(request)).toEqual({ status: 200, body: JSON.stringify(request) })
  })

  it('gives up on a hook the hub answers too late and says so, not "socket hang up" (BTN-1634)', async () => {
    const made = await started(20_000, HOOK_TIMEOUT_MS + 700)
    const machine = made.machine()
    await machine.start()
    await until(() => machine.status().state === 'online', 'the machine online')
    expect(await machine.hook({ path: '/api/sessions/s-1/checkpoint', method: 'GET' })).toBeUndefined()
    expect(made.log).toEqual([`link: a hook's request GET /api/sessions/s-1/checkpoint did not get through: no answer from the hub in ${HOOK_TIMEOUT_MS} ms`])
    expect(machine.status()).toEqual({ state: 'online' })
  })

  it('answers the stream with the headers that keep a proxy from holding it, each frame at once', async () => {
    const made = await started()
    const answer = await made.raw(STREAM_PATH, JSON.stringify({ api: API_VERSION, host: 'example-host', lastCommand: 0 }))
    expect(answer.status).toBe(200)
    expect(answer.headers['content-type']).toBe('text/event-stream; charset=utf-8')
    expect(answer.headers['cache-control']).toBe('no-cache, no-transform')
    expect(answer.headers['x-accel-buffering']).toBe('no')
    await until(() => answer.text().includes('\n\n'), 'the handshake frame')
    expect(answer.text().startsWith(`event: hello\ndata: {"kind":"hello","hello":{"api":${API_VERSION},`)).toBe(true)
    await made.hub.send(made.token.machine, { type: 'example.run' })
    await until(() => answer.text().includes('event: command'), 'the command frame')
    answer.close()
    await until(() => !made.hub.connected(made.token.machine), 'the hub to see the stream closed')
  })

  it('passes the handshake’s held to the hub: set by one, cleared by the next without it (BTN-1882)', async () => {
    const made = await started()
    const { machine } = made.token
    const held = await made.raw(STREAM_PATH, JSON.stringify({ api: API_VERSION, host: 'example-host', lastCommand: 0, held: true }))
    expect(held.status).toBe(200)
    await until(() => made.hub.held(machine) !== undefined, 'the held mark')
    expect(made.log).toContainEqual(expect.stringContaining(`machine ${machine} hears nothing over its stream: a proxy on the way holds it back`))
    held.close()
    const flowing = await made.raw(STREAM_PATH, JSON.stringify({ api: API_VERSION, host: 'example-host', lastCommand: 0 }))
    expect(flowing.status).toBe(200)
    await until(() => made.hub.held(machine) === undefined, 'the held mark cleared')
    expect(made.log).toContainEqual(`link: machine ${machine} opens its stream without a proxy holding it back`)
    flowing.close()
    // Only a boolean true is a held stream.
    const odd = await made.raw(STREAM_PATH, JSON.stringify({ api: API_VERSION, host: 'example-host', lastCommand: 0, held: 'yes' }))
    expect(odd.status).toBe(200)
    await until(() => made.hub.connected(machine), 'the stream open')
    expect(made.hub.held(machine)).toBeUndefined()
    odd.close()
  })

  it('hears a machine behind a proxy that holds its stream, and hears it flow once the proxy lets it through (BTN-1882)', async () => {
    const made = await started(100)
    const proxy = await holdingProxy(made.token, made.certificate)
    try {
      const machine = made.machine({ ...made.token, hub: proxy.address }, undefined, 150)
      await machine.start()
      await until(() => made.hub.held(made.token.machine) !== undefined, 'the hub to mark the stream held')
      expect(machine.status().notice).toBe('link.buffered')
      expect(made.hub.connected(made.token.machine)).toBe(false)
      expect(made.log).toContainEqual(expect.stringContaining('a proxy on the way holds it back'))
      proxy.holds = false
      await until(() => made.hub.held(made.token.machine) === undefined, 'the hub to hear the stream flow')
      // On a slow machine the hub misses two of these short pulses first, and the next handshake brings the news.
      const heard = ['hears the hub over its stream again', 'opens its stream without a proxy holding it back']
      expect(heard.map((each) => `link: machine ${made.token.machine} ${each}`).filter((line) => made.log.includes(line))).not.toEqual([])
      await until(() => made.hub.connected(made.token.machine), 'the machine online on the hub')
      machine.stop()
    } finally {
      await proxy.close()
    }
  })

  it('takes a large command that comes for longer than two pulses over one connection (EKR-240)', async () => {
    const made = await started(300)
    const proxy = await holdingProxy(made.token, made.certificate)
    proxy.holds = false
    proxy.trickle = 4 * 1024
    try {
      const machine = made.machine({ ...made.token, hub: proxy.address })
      await machine.start()
      await until(() => machine.status().state === 'online', 'the machine online')
      const data = 'x'.repeat(400 * 1024)
      const sentAt = performance.now()
      await made.hub.send(made.token.machine, { type: 'example.file', payload: { data } })
      await until(() => made.ran.length === 1, 'the command')
      expect(performance.now() - sentAt).toBeGreaterThan(1_200)
      expect(made.ran[0]?.payload).toEqual({ data })
      expect(made.requests.filter((path) => path === STREAM_PATH)).toHaveLength(1)
      machine.stop()
    } finally {
      await proxy.close()
    }
  })

  it('sends nothing to a server with another certificate', async () => {
    const made = await started()
    const other = { ...made.token, fingerprint: 'ab'.repeat(32) }
    await expect(connectPinned(other)).rejects.toThrow('is not the one of this machine')
    const machine = made.machine(other)
    await machine.start()
    await until(() => made.log.some((line) => line.includes('is not the one of this machine')), 'the refusal in the log')
    expect(machine.status().state).not.toBe('online')
    expect(made.requests).toEqual([])
  })

  it('does not take a self-signed certificate when the token names no fingerprint', async () => {
    const made = await started()
    await expect(connectPinned({ ...made.token, fingerprint: '' })).rejects.toThrow()
    expect(made.requests).toEqual([])
  })

  it('turns away a wrong secret and another API version with their notices', async () => {
    const made = await started()
    const stranger = made.machine({ ...made.token, secret: 'wrong' })
    await stranger.start()
    await until(() => stranger.status().notice === 'link.token', 'the token notice')
    const newer = made.machine(made.token, API_VERSION + 1)
    await newer.start()
    await until(() => newer.status().notice === 'link.version', 'the version notice')
    const hello = JSON.stringify({ api: API_VERSION, host: 'example-host', lastCommand: 0 })
    expect((await made.raw(STREAM_PATH, hello, 'POST', 'Bearer none.none')).status).toBe(401)
    expect((await made.raw(STREAM_PATH, JSON.stringify({ api: API_VERSION + 1, host: 'example-host', lastCommand: 0 }))).status).toBe(426)
    expect((await made.raw(EVENTS_PATH, JSON.stringify({ connection: 'gone', events: [], lastCommand: 0 }))).status).toBe(409)
  })

  it('refuses what is not a request of a machine', async () => {
    const made = await started()
    expect((await made.raw(STREAM_PATH, 'not json')).status).toBe(400)
    expect((await made.raw(STREAM_PATH, '{"api":"1"}')).status).toBe(400)
    expect((await made.raw(EVENTS_PATH, '{"connection":"c","lastCommand":0,"events":[{"seq":"1"}]}')).status).toBe(400)
    expect((await made.raw(STREAM_PATH, '', 'GET')).status).toBe(405)
    expect((await made.raw('/api/state', '{}')).status).toBe(404)
    expect((await made.raw(EVENTS_PATH, JSON.stringify({ connection: 'c', lastCommand: 0, events: [], filler: 'x'.repeat(5_000) }))).status).toBe(413)
    const invite = parseToken((await made.hub.invite('Example laptop', made.token.hub, made.certificate.fingerprint)).line)!
    expect((await made.raw(JOIN_PATH, JSON.stringify({ api: API_VERSION }), 'POST', bearerOf(invite))).status).toBe(400)
    // Only the body over the limit is a line in the hub's log (BTN-1559): the machine names its parts in its own.
    expect(made.log).toEqual([expect.stringMatching(/^link: a machine's post to \/link\/events of 0\.0 MB was refused: over the limit of 0\.0 MB; /)])
  })

  it('turns away a request without a known token before it reads the body (BTN-1873)', async () => {
    const made = await started()
    const huge = 200 * 1024 * 1024
    for (const [path, authorization] of [
      [MCP_PATH, undefined], [EVENTS_PATH, 'Bearer none.none'], [STREAM_PATH, bearerOf({ ...made.token, secret: 'wrong' })], [JOIN_PATH, bearerOf(made.token)],
    ] as const) {
      const answer = await unfinished(made.token, path, huge, authorization)
      answer.close()
      expect([path, answer.status, JSON.parse(answer.text)]).toEqual([path, 401, { refused: 'token' }])
    }
    expect(made.log).toEqual([])
    // A known machine's body is still read and held to the limit.
    expect((await made.raw(MCP_PATH, JSON.stringify({ connection: 'gone', request: { method: 'GET', path: '/', headers: {}, body: '' } }))).status).toBe(409)
  })

  it('exchanges a connection string for the machine its own secret, and the string works no more', async () => {
    const made = await started()
    const invite = await made.hub.invite('Example laptop', made.token.hub, made.certificate.fingerprint)
    const string = parseToken(invite.line)!
    const joined = await joinHub(string, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    expect(joined).toMatchObject({ hub: string.hub, fingerprint: string.fingerprint, machine: string.machine })
    expect(joined.secret).not.toBe(string.secret)
    expect(await joinHub(string, ABOUT, 5_000)).toEqual({ refused: 'used' })
    expect((await made.raw(JOIN_PATH, JSON.stringify({ api: API_VERSION, about: ABOUT }), 'POST', bearerOf(string))).status).toBe(410)
    const machine = made.machine(joined)
    await machine.start()
    await until(() => machine.status().state === 'online', 'the joined machine online')
  })

  describe('a request to join by the address (BTN-1620)', () => {
    const asking = async () => {
      const certificate = createCertificate()
      const log: string[] = []
      hub = new HubEnd({ store: new MemoryHubStore(), log: (line) => log.push(line), handlers: { event: () => {}, snapshot: () => {} } })
      const requests = new JoinRequests({
        fingerprint: async () => certificate.fingerprint,
        admit: () => hub!.admit(),
        versionRefusal: (api) => hub!.versionRefusal(api),
        changed: () => {},
        log: (line) => log.push(line),
      })
      server = createHubServer({ hub, certificate, log: (line) => log.push(line), requests })
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
      const address = `https://127.0.0.1:${(server.address() as AddressInfo).port}`
      return { requests, address, certificate }
    }
    const shown: string[] = []
    const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, 20))

    it('shows the machine the code the page shows, and the machine let in joins as with a string', async () => {
      const { requests, address, certificate } = await asking()
      const asked = askToJoin(address, ABOUT, { shown: (code) => void shown.push(code), sleep })
      await until(() => requests.waiting().length === 1, 'the request on the page')
      await until(() => shown.length === 1, 'the code on the terminal')
      const [request] = requests.waiting()
      expect(request!.code).toBe(shown[0])
      expect(request!.from).toBe('127.0.0.1')
      await requests.admit(request!.id)
      const string = await asked
      if (isRefusal(string)) throw new Error(`refused: ${string.refused}`)
      expect(string).toMatchObject({ hub: address, fingerprint: certificate.fingerprint })
      const joined = await joinHub(string, ABOUT, 5_000)
      if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
      expect(joined.machine).toBe(string.machine)
    })

    it('tells a declined machine so', async () => {
      const { requests, address } = await asking()
      const asked = askToJoin(address, ABOUT, { shown: () => {}, sleep })
      await until(() => requests.waiting().length === 1, 'the request on the page')
      requests.decline(requests.waiting()[0]!.id)
      expect(await asked).toEqual({ refused: 'declined' })
    })

    it('reads only so many bodies of strangers at once (BTN-1873)', async () => {
      const { address, certificate } = await asking()
      const target = { hub: address, fingerprint: certificate.fingerprint }
      let seen = 0
      server!.on('request', () => void (seen += 1))
      // One at a time: Node 24.24.0 on Linux loses the request of one of several sockets whose TLS handshakes end together.
      const sockets: Awaited<ReturnType<typeof connectPinned>>[] = []
      for (let opened = 0; opened < MAX_ASKING_READS; opened += 1) {
        const socket = await connectPinned(target)
        sockets.push(socket)
        request({ createConnection: () => socket, method: 'POST', path: REQUEST_PATH, headers: { Host: '127.0.0.1', 'Content-Length': 60_000 } }).on('error', () => {}).write('{')
      }
      await until(() => seen === MAX_ASKING_READS, 'the held requests at the door')
      const full = await unfinished(target, REQUEST_PATH, 60_000)
      expect([full.status, JSON.parse(full.text)]).toEqual([429, { refused: 'full' }])
      expect((await unfinished(target, REQUEST_ANSWER_PATH, 60_000)).status).toBe(503)
      for (const socket of sockets) socket.destroy()
      const certificateOnly = await connectPinned(target)
      const answered = await new Promise<number>((resolve) => {
        const sent = request({ createConnection: () => certificateOnly, method: 'POST', path: REQUEST_PATH, headers: { Host: '127.0.0.1', 'Content-Length': 2 } })
        sent.once('response', (response) => resolve(response.statusCode ?? 0))
        sent.end('{}')
      })
      certificateOnly.destroy()
      // Read and judged again once the held ones are gone.
      expect(answered).toBe(400)
    })

    it('has no door for requests when the hub takes none', async () => {
      const made = await started()
      expect((await made.raw(REQUEST_PATH, '{}')).status).toBe(404)
    })
  })
})
