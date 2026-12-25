import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { checkOwn } from './live-check.js'
import type { LineTrouble } from './live-line.js'
import type { ConnectServer, LiveServer, LiveWay } from './own-line.js'
import { fakeServer, sound, type FakeRealtime, type FakeVllm } from './own-server.fixture.js'

const SERVER: LiveServer = { url: 'https://own.example.com/v1', key: 'fake-key', model: 'live-model' }
const PHRASE = Buffer.concat([1000, 1100, 1200].map(sound))
const listing = (status: number) => (async () => new Response(JSON.stringify({ data: [] }), { status })) as typeof fetch

/** The answer of a check, the clock run on until it comes. */
async function answerOf(check: ReturnType<typeof checkOwn>) {
  let answer: Awaited<typeof check> | undefined
  void check.then((each) => (answer = each))
  await vi.waitFor(() => expect(answer).toBeDefined(), { timeout: 60_000, interval: 100 })
  return answer!
}

describe('the check of an own server for live dictation (BTN-2380)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** A server that lets every line in and writes a phrase down once it has it, or says what `script` tells it to. */
  function serving(way: LiveWay, script: (line: FakeRealtime | FakeVllm) => void = (line) => line.written('Hello world')) {
    const { lines, connect } = fakeServer(way)
    const serve: ConnectServer = (...call) => {
      const line = connect(...call) as FakeRealtime | FakeVllm
      const send = line.send.bind(line)
      line.send = (message) => {
        const before = line.phrases.length
        send(message)
        if (line.phrases.length > before) queueMicrotask(() => script(line))
      }
      queueMicrotask(() => line.open())
      return line
    }
    return { lines, serve }
  }

  it.each([['litellm', 'litellm', 1], ['vllm', 'vllm', 3]] as const)('finds the dialect of %s by itself', async (serves, way, asked) => {
    const { lines, serve } = serving(serves)
    expect(await answerOf(checkOwn(SERVER, PHRASE, { connect: serve }))).toMatchObject({ ok: true, way, ms: expect.any(Number) })
    expect(lines).toHaveLength(asked)
    expect(lines.at(-1)!.phrases).toEqual([[1000, 1100, 1200]])
    expect(lines.every(({ closed }) => closed)).toBe(true)
  })

  it('takes OpenAI\'s own once a model in the address is refused', async () => {
    const { lines, serve } = serving('openai')
    const strict: ConnectServer = (address, headers, on) => {
      const line = serve(address, headers, on) as FakeRealtime
      if (line.address.searchParams.has('model')) queueMicrotask(() => line.say({ type: 'error', error: { type: 'invalid_request_error', message: 'You must not provide a model parameter' } }))
      return line
    }
    expect(await answerOf(checkOwn(SERVER, PHRASE, { connect: strict }))).toMatchObject({ ok: true, way: 'openai' })
    expect(lines).toHaveLength(2)
  })

  it('does not take an empty phrase for an answer, and does not wait for more', async () => {
    const began = performance.now()
    const { serve } = serving('litellm', (line) => line.written(''))
    expect(await answerOf(checkOwn(SERVER, PHRASE, { connect: serve }))).toEqual({ ok: false, why: 'model' })
    expect(performance.now() - began).toBeLessThan(5_000)
  })

  it.each<[number, LineTrouble, number]>([[401, 'key', 1], [403, 'key', 1], [429, 'quota', 1], [500, 'failed', 3], [404, 'address', 3], [200, 'model', 3]])(
    'a refused handshake is explained by the list of models: %i is %s', async (status, why, asked) => {
      const { lines, connect } = fakeServer('openai')
      const refuse: ConnectServer = (...call) => {
        const line = connect(...call)
        queueMicrotask(() => lines.at(-1)!.breakOff())
        return line
      }
      expect(await answerOf(checkOwn(SERVER, PHRASE, { connect: refuse, request: listing(status) }))).toEqual({ ok: false, why })
      expect(lines).toHaveLength(asked)
    })

  it('nobody at the address is told from a refusal, and asked once', async () => {
    const { lines, connect } = fakeServer('openai')
    const refuse: ConnectServer = (...call) => {
      const line = connect(...call)
      queueMicrotask(() => lines.at(-1)!.breakOff())
      return line
    }
    const request = (async () => Promise.reject(new TypeError('fetch failed'))) as typeof fetch
    expect(await answerOf(checkOwn(SERVER, PHRASE, { connect: refuse, request }))).toEqual({ ok: false, why: 'silent' })
    expect(lines).toHaveLength(1)
  })
})

/** A WebSocket server of a few lines: it takes the handshake or refuses it, and sends short text messages. */
async function socketServer(key: string) {
  const asked: IncomingMessage[] = []
  const sockets: Duplex[] = []
  const http = createServer((request, response) => {
    response.statusCode = request.headers.authorization === `Bearer ${key}` ? 200 : 401
    response.end(JSON.stringify({ data: [] }))
  })
  http.on('upgrade', (request, socket: Duplex) => {
    asked.push(request)
    sockets.push(socket)
    socket.on('error', () => {})
    if (request.headers.authorization !== `Bearer ${key}`) return void socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    for (const event of [{ type: 'session.created', session: {} }, { type: 'conversation.item.input_audio_transcription.delta', item_id: 'one', delta: 'Hello' }]) {
      const text = Buffer.from(JSON.stringify(event))
      socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]))
    }
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy()
    http.closeAllConnections()
    http.close()
  })
  return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1`, asked }
}

describe('the check over a real connection', () => {
  it('opens the socket with the key in its header and reads the words', async () => {
    const { url, asked } = await socketServer('right')
    expect(await checkOwn({ url, key: 'right', model: 'live model' }, PHRASE)).toMatchObject({ ok: true, way: 'litellm' })
    expect(asked[0]!.url).toBe('/v1/realtime?model=live+model&intent=transcription')
  })

  it('tells a refused key though the handshake itself shows no status', async () => {
    const { url, asked } = await socketServer('right')
    expect(await checkOwn({ url, key: 'wrong', model: 'live-model' }, PHRASE)).toEqual({ ok: false, why: 'key' })
    // The client repeats a handshake answered with 401 by itself; no other dialect is asked.
    expect(new Set(asked.map((each) => each.url)).size).toBe(1)
  })
})
