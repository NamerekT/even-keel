import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect, type ClientHttp2Session, type ClientHttp2Stream } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { pipeline, type Duplex } from 'node:stream'
import { join } from './local-door.js'

/** Headers of one leg alone: they end at the proxy. */
const OF_THE_LEG = new Set(['x-even-keel-machine', 'proxy-authorization', 'proxy-connection', 'connection', 'keep-alive', 'te', 'trailer', 'upgrade'])
const USER = 'even-keel'
/** Whose `localhost` a request is for. The app puts it on each request of a tab, and it ends here. */
export const MACHINE_HEADER = 'x-even-keel-machine'
/** A head of a WebSocket's request longer than this goes on as it is. */
const HEAD_BYTES = 64 * 1024

interface Through {
  machine: string
  socket: Duplex
}

/**
 * The proxy of a project's tabs in the desktop app (BTN-2365, `docs/browser/app.md`): the addresses `localhost` of those
 * tabs come here, and each connection goes over a tunnel to the machine of the tab's session. All the tabs have one store
 * of sign-ins and so one proxy, whatever machines they are of (BTN-2473). It listens on this computer, where any program
 * finds it, so it asks for a password only the app knows.
 */
export class LocalProxy {
  readonly user = USER
  readonly password = randomBytes(24).toString('hex')
  private readonly wanted = Buffer.from(`Basic ${Buffer.from(`${USER}:${this.password}`).toString('base64')}`)
  private listening: Promise<Server> | undefined
  private readonly sessions = new Map<string, Promise<ClientHttp2Session>>()
  /** The machine whose tab asked an address last: for what does not say its own, a worker and HTTPS. */
  private readonly last = new Map<string, string>()
  private newest: string | undefined
  /** The encrypted connections by their address: the browser keeps them and gives them to any tab. */
  private readonly encrypted = new Map<string, Set<Through>>()
  private closed = false

  /** `tunnel` — a way to the machine, whose other end is `serveLocal`. */
  constructor(private readonly tunnel: (machine: string) => Promise<Duplex>) {}

  /** A tab of the machine is about to ask the address; before the browser does. */
  asks(url: URL, machine: string): void {
    const at = authorityOf(url)
    this.last.set(at, machine)
    this.newest = machine
    if (url.protocol !== 'https:' && url.protocol !== 'wss:') return
    for (const each of this.encrypted.get(at) ?? []) if (each.machine !== machine) each.socket.destroy()
  }

  async port(): Promise<number> {
    this.listening ??= this.listen()
    return ((await this.listening).address() as AddressInfo).port
  }

  /** The next connections go over new tunnels: the way there is another. */
  anew(): void {
    for (const session of this.sessions.values()) void session.then((each) => each.destroy(), () => {})
    this.sessions.clear()
  }

  async close(): Promise<void> {
    this.closed = true
    this.anew()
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

  /** HTTPS and every WebSocket: bytes as they are, but for our own header. */
  private async through(asked: IncomingMessage, socket: Duplex): Promise<void> {
    socket.on('error', () => {})
    if (!this.knows(asked)) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Even Keel"\r\nContent-Length: 0\r\n\r\n')
    const at = (asked.url ?? '').toLowerCase()
    let machine = this.machineFor(at)
    let way: ClientHttp2Stream
    try {
      way = await this.to(machine, at)
    } catch {
      return void socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
    }
    const early = () => void way.destroy()
    socket.once('close', early)
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    const head = await headOf(socket)
    if (head === undefined) return early()
    // Two machines' tabs may have asked the same address at once.
    if (head.machine !== undefined && head.machine !== machine) {
      way.destroy()
      machine = head.machine
      try {
        way = await this.to(machine, at)
      } catch {
        return void socket.destroy()
      }
    }
    if (socket.destroyed) return early()
    socket.off('close', early)
    if (head.encrypted) this.keep(at, { machine: machine!, socket })
    way.write(head.bytes)
    join(socket, way)
  }

  private keep(at: string, through: Through): void {
    const all = this.encrypted.get(at) ?? new Set()
    this.encrypted.set(at, all.add(through))
    through.socket.once('close', () => all.delete(through))
  }

  private machineFor(at: string): string | undefined {
    return this.last.get(at) ?? this.newest
  }

  private async plain(asked: IncomingMessage, answer: ServerResponse): Promise<void> {
    answer.on('error', () => {})
    if (!this.knows(asked)) return void answer.writeHead(407, { 'proxy-authenticate': 'Basic realm="Even Keel"' }).end()
    const url = URL.canParse(asked.url ?? '') ? new URL(asked.url!) : undefined
    if (url?.protocol !== 'http:') return void answer.writeHead(400).end()
    const bad = () => void (answer.headersSent ? answer.destroy() : answer.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(`${url.host} does not answer on the machine of the session`))
    let way: ClientHttp2Stream
    try {
      const at = authorityOf(url)
      way = await this.to(machineOf(asked.headers[MACHINE_HEADER]) ?? this.machineFor(at), at)
    } catch {
      return bad()
    }
    const headers = pairsOf(asked.rawHeaders)
    const sent = request({ createConnection: () => way as never, method: asked.method, path: `${url.pathname}${url.search}`, headers: [...headers, 'connection', 'close'], setHost: false })
    sent.on('error', bad)
    sent.on('response', (response) => {
      // Kept by the browser, one machine's answer is not another's.
      answer.writeHead(response.statusCode ?? 502, response.statusMessage, [...pairsOf(response.rawHeaders), 'vary', MACHINE_HEADER])
      pipeline(response, answer, () => way.destroy())
    })
    answer.on('close', () => way.destroy())
    pipeline(asked, sent, () => {})
  }

  /** One connection of the machine to `host:port` of its own. */
  private async to(machine: string | undefined, authority: string): Promise<ClientHttp2Stream> {
    if (machine === undefined) throw new Error('no tab has asked yet')
    const session = await this.way(machine)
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

  private way(machine: string): Promise<ClientHttp2Session> {
    if (this.closed) return Promise.reject(new Error('the proxy is closed'))
    const known = this.sessions.get(machine)
    if (known !== undefined) return known
    const drop = () => this.sessions.get(machine) === made && this.sessions.delete(machine)
    const made = this.tunnel(machine).then((tunnel) => {
      const session = connect('http://machine', { createConnection: () => tunnel as never })
      const over = () => {
        drop()
        tunnel.destroy()
      }
      session.on('error', over).on('close', over).on('goaway', over)
      tunnel.on('error', () => session.destroy()).on('close', () => session.destroy())
      return session
    })
    made.catch(drop)
    this.sessions.set(machine, made)
    return made
  }
}

/** The machine as `MACHINE_HEADER` carries it: its name may have any letters. */
export const machineHeader = (machine: string): string => encodeURIComponent(machine)

function machineOf(header: string | string[] | undefined): string | undefined {
  try {
    return typeof header === 'string' && header !== '' ? decodeURIComponent(header) : undefined
  } catch {
    return undefined
  }
}

const PORTS: Record<string, number> = { 'http:': 80, 'ws:': 80, 'https:': 443, 'wss:': 443 }
/** As `CONNECT` names it, the usual port too. */
const authorityOf = ({ hostname, port, protocol }: URL): string => `${hostname}:${port === '' ? PORTS[protocol] : port}`

interface Head {
  /** What goes on to the site. */
  bytes: Buffer
  machine: string | undefined
  encrypted: boolean
}

/** What a connection begins with: the request of a WebSocket without our header, or the first bytes of an encrypted one; `undefined` — it ended before. */
function headOf(socket: Duplex): Promise<Head | undefined> {
  return new Promise((resolve) => {
    let bytes = Buffer.alloc(0)
    const over = () => done(undefined)
    const done = (head: Head | undefined) => {
      socket.pause()
      socket.off('data', heard).off('close', over).off('end', over)
      resolve(head)
    }
    const heard = (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk])
      if (!/^[A-Z]/.test(bytes.toString('latin1', 0, 1))) return done({ bytes, machine: undefined, encrypted: true })
      const end = bytes.indexOf('\r\n\r\n')
      if (end < 0) return bytes.length > HEAD_BYTES ? done({ bytes, machine: undefined, encrypted: false }) : undefined
      const lines = bytes.toString('latin1', 0, end).split('\r\n')
      const ours = lines.find((line) => line.toLowerCase().startsWith(`${MACHINE_HEADER}:`))
      const rest = lines.filter((line) => line !== ours).join('\r\n')
      done({ bytes: Buffer.concat([Buffer.from(rest, 'latin1'), bytes.subarray(end)]), machine: machineOf(ours?.slice(MACHINE_HEADER.length + 1).trim()), encrypted: false })
    }
    socket.on('data', heard).once('close', over).once('end', over)
  })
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
