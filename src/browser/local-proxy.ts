import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect, type ClientHttp2Session, type ClientHttp2Stream } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { pipeline, type Duplex } from 'node:stream'
import { join } from './local-door.js'

/** Headers of one leg alone: they end at the proxy. */
const OF_THE_LEG = new Set(['proxy-authorization', 'proxy-connection', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade'])
const USER = 'even-keel'

/**
 * The proxy of the tabs of one session's machine in the desktop app (BTN-2365, `docs/browser/app.md`): the addresses
 * `localhost` of those tabs come here, and each connection goes over the tunnel to that machine. It listens on this
 * computer, where any program finds it, so it asks for a password only the app knows.
 */
export class LocalProxy {
  readonly user = USER
  readonly password = randomBytes(24).toString('hex')
  private readonly wanted = Buffer.from(`Basic ${Buffer.from(`${USER}:${this.password}`).toString('base64')}`)
  private listening: Promise<Server> | undefined
  private session: Promise<ClientHttp2Session> | undefined
  private closed = false

  /** `tunnel` — a way to the machine, whose other end is `serveLocal`. */
  constructor(private readonly tunnel: () => Promise<Duplex>) {}

  async port(): Promise<number> {
    this.listening ??= this.listen()
    return ((await this.listening).address() as AddressInfo).port
  }

  /** The next connection goes over a new tunnel: the way there is another. */
  anew(): void {
    void this.session?.then((session) => session.destroy(), () => {})
    this.session = undefined
  }

  async close(): Promise<void> {
    this.closed = true
    void this.session?.then((session) => session.destroy(), () => {})
    const server = await this.listening?.catch(() => undefined)
    if (server === undefined) return
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private listen(): Promise<Server> {
    const server = createServer((asked, answer) => void this.plain(asked, answer))
    server.on('connect', (asked: IncomingMessage, socket: Duplex) => void this.through(asked, socket))
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve(server.unref()))
    })
  }

  private knows(asked: IncomingMessage): boolean {
    const given = Buffer.from(asked.headers['proxy-authorization'] ?? '')
    return given.length === this.wanted.length && timingSafeEqual(given, this.wanted)
  }

  /** HTTPS and every WebSocket: bytes as they are. */
  private async through(asked: IncomingMessage, socket: Duplex): Promise<void> {
    socket.on('error', () => {})
    if (!this.knows(asked)) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Even Keel"\r\nContent-Length: 0\r\n\r\n')
    try {
      const way = await this.to(asked.url ?? '')
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      join(socket, way)
    } catch {
      socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
    }
  }

  private async plain(asked: IncomingMessage, answer: ServerResponse): Promise<void> {
    answer.on('error', () => {})
    if (!this.knows(asked)) return void answer.writeHead(407, { 'proxy-authenticate': 'Basic realm="Even Keel"' }).end()
    const url = URL.canParse(asked.url ?? '') ? new URL(asked.url!) : undefined
    if (url?.protocol !== 'http:') return void answer.writeHead(400).end()
    const bad = () => void (answer.headersSent ? answer.destroy() : answer.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(`${url.host} does not answer on the machine of the session`))
    let way: ClientHttp2Stream
    try {
      way = await this.to(`${url.hostname}:${url.port === '' ? 80 : url.port}`)
    } catch {
      return bad()
    }
    const headers = pairsOf(asked.rawHeaders)
    const sent = request({ createConnection: () => way as never, method: asked.method, path: `${url.pathname}${url.search}`, headers: [...headers, 'connection', 'close'], setHost: false })
    sent.on('error', bad)
    sent.on('response', (response) => {
      answer.writeHead(response.statusCode ?? 502, response.statusMessage, pairsOf(response.rawHeaders))
      pipeline(response, answer, () => way.destroy())
    })
    answer.on('close', () => way.destroy())
    pipeline(asked, sent, () => {})
  }

  /** One connection of the machine to `host:port` of its own. */
  private async to(authority: string): Promise<ClientHttp2Stream> {
    const session = await this.way()
    const stream = withoutEmptyPieces(session.request({ ':method': 'CONNECT', ':authority': authority }, { endStream: false }))
    return new Promise((resolve, reject) => {
      stream.once('error', reject)
      stream.once('close', () => reject(new Error('the tunnel broke')))
      stream.once('response', ({ ':status': status }) => {
        stream.on('error', () => {})
        if (status === 200) return resolve(stream)
        stream.destroy()
        reject(new Error(`the machine answered ${status}`))
      })
    })
  }

  private way(): Promise<ClientHttp2Session> {
    if (this.closed) return Promise.reject(new Error('the proxy is closed'))
    if (this.session !== undefined) return this.session
    const made = this.tunnel().then((tunnel) => {
      const session = connect('http://machine', { createConnection: () => tunnel as never })
      const over = () => {
        if (this.session === made) this.session = undefined
        tunnel.destroy()
      }
      session.on('error', over).on('close', over).on('goaway', over)
      tunnel.on('error', () => session.destroy()).on('close', () => session.destroy())
      return session
    })
    made.catch(() => {
      if (this.session === made) this.session = undefined
    })
    return (this.session = made)
  }
}

/**
 * Node takes an empty last piece of a batch for the end of the whole write and frees the text pieces before they are sent
 * (24.22 and 26.13): `http.request` ends a body with such a piece, and the site got garbage for the request line (BTN-2443).
 */
function withoutEmptyPieces(stream: ClientHttp2Stream): ClientHttp2Stream {
  const writev = stream._writev!.bind(stream)
  stream._writev = (pieces, done) => {
    const full = pieces.filter(({ chunk }) => chunk.length > 0)
    if (full.length === 0) done()
    else writev(full, done)
  }
  return stream
}

/** The headers as they came, repeated ones too, without those of the leg. */
function pairsOf(raw: readonly string[]): string[] {
  const kept: string[] = []
  for (let at = 0; at < raw.length; at += 2) if (!OF_THE_LEG.has(raw[at]!.toLowerCase())) kept.push(raw[at]!, raw[at + 1]!)
  return kept
}
