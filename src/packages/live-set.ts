import { randomUUID } from 'node:crypto'
import { Agent, request, type IncomingMessage, type ServerResponse } from 'node:http'
import { errorReason } from '../error-reason.js'
import { LIVE_PARAM } from './launch.js'

type Message = Record<string, unknown>
export type LiveRoute = { project: string; name: string; install: string; server: string }

/** The MCP session ids this layer gives out: they say so themselves, so a restart of the service loses none. */
const EMPTY_ID = 'ek-empty-'
const DEFAULT_PROTOCOL = '2025-06-18'
const FORWARD = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
const BACK = ['content-type', 'mcp-session-id', 'allow']
const JSON_TYPE = { 'content-type': 'application/json' }
const LIST_CHANGED = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`

export interface LiveSetDeps {
  /** `http://127.0.0.1:<port>` of the gateway this layer stands in front of. */
  origin: () => string
  /** Whether the sessions of the task or chat have the package now. */
  wants: (project: string, holder: string, name: string) => boolean
  /** The server's path now: on the route's install, or on the current one when that is gone; `null` — it is no more. */
  pathOf: (route: LiveRoute) => string | null
  /** A session of the task or chat opened a stream: what changed while it had none may be told now. */
  opened: (holder: string) => void
  pingMs: number
}

interface Inner {
  /** The server's own MCP session id; absent — it keeps none. */
  id?: string
  protocol: string
}

interface Answer {
  status: number
  headers: IncomingMessage['headers']
  body: IncomingMessage
}

/**
 * The servers of Claude `--bg` sessions, whose set cannot change by a flag while they live (BTN-2319). Such a session is
 * started with every installed server, each on an address with `?live=<task or chat>` (`declaredServers`); this layer
 * takes those requests and hands them on to the same gateway without the query, so every kind of server works alike.
 *
 * A server whose package is off is answered here: it starts, has no tools and holds a stream. Turned on, `announce`
 * sends the stream `notifications/tools/list_changed`, and the session's next requests go through to the server, on an
 * MCP session this layer opens itself. A server that was on from the start keeps its own MCP session and the stream it
 * gives: one that answers GET with 405 gets none from here either, since the CLI drops a server whose stream stays
 * broken for ~18 s (BTN-1529), while without a stream it outlives any restart of the service.
 */
export class LiveSet {
  private readonly streams = new Map<string, Set<ServerResponse>>()
  private readonly inner = new Map<string, Promise<Inner>>()
  private readonly own = new Set<ServerResponse>()
  private readonly agent = new Agent({ keepAlive: false })
  private ping: NodeJS.Timeout | undefined

  constructor(private readonly deps: LiveSetDeps) {}

  /** Whether the request is one of a session with a live set. */
  static takes(url: URL): boolean {
    return (url.searchParams.get(LIVE_PARAM) ?? '') !== ''
  }

  /** Tells the holder's sessions that the package's tools came or went; `false` — one of its servers has no stream to tell it by. */
  announce(project: string, holder: string, name: string, servers: readonly string[]): boolean {
    const streams = servers.map((server) => this.streams.get(streamKey(project, holder, name, server)))
    if (streams.some((each) => each === undefined)) return false
    for (const each of streams) for (const res of each!) res.write(LIST_CHANGED)
    return true
  }

  close(): void {
    clearInterval(this.ping)
    this.ping = undefined
    for (const streams of this.streams.values()) for (const res of streams) res.end()
    this.streams.clear()
    this.inner.clear()
    this.agent.destroy()
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL, route: LiveRoute): Promise<void> {
    const holder = url.searchParams.get(LIVE_PARAM)!
    const query = new URLSearchParams(url.searchParams)
    query.delete(LIVE_PARAM)
    const path = this.deps.pathOf(route)
    const to = path === null ? null : `${path}${query.size === 0 ? '' : `?${query.toString()}`}`
    const id = req.headers['mcp-session-id']
    const empty = typeof id === 'string' && id.startsWith(EMPTY_ID) ? id : undefined
    const key = streamKey(route.project, holder, route.name, route.server)
    try {
      if (req.method === 'GET') {
        if (empty !== undefined) this.hold(res, key, holder)
        else if (to === null) res.writeHead(404).end()
        else await this.passStream(req, res, to, key, holder)
      } else if (req.method === 'DELETE') {
        if (empty === undefined) return to === null ? void res.writeHead(404).end() : await this.pass(req, res, to)
        this.forget(empty)
        res.writeHead(200).end()
      } else if (req.method === 'POST') {
        const body = await readAll(req)
        const messages = parsed(body)
        if (messages === undefined) res.writeHead(400).end()
        else if (to === null || !this.deps.wants(route.project, holder, route.name)) answerEmpty(res, messages, route)
        else if (empty !== undefined) await this.throughInner(req, res, to, empty, body)
        else await this.pass(req, res, to, body, messages.list.some((each) => each.method === 'initialize'))
      } else res.writeHead(405, { allow: 'GET, POST, DELETE' }).end()
    } catch (error) {
      if (res.destroyed || res.writableEnded) return
      if (!res.headersSent) res.writeHead(502, JSON_TYPE)
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: errorReason(error) } }))
    }
  }

  /** A stream of this layer's own, for a server that was off when the session opened it. */
  private hold(res: ServerResponse, key: string, holder: string): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    res.flushHeaders()
    this.own.add(res)
    this.ping ??= setInterval(() => {
      for (const each of this.own) each.write(': keep-alive\n\n')
    }, this.deps.pingMs).unref()
    res.on('close', () => {
      this.own.delete(res)
      if (this.own.size > 0) return
      clearInterval(this.ping)
      this.ping = undefined
    })
    this.register(res, key, holder)
  }

  private register(res: ServerResponse, key: string, holder: string): void {
    const streams = this.streams.get(key) ?? new Set()
    this.streams.set(key, streams.add(res))
    res.on('close', () => {
      streams.delete(res)
      if (streams.size === 0 && this.streams.get(key) === streams) this.streams.delete(key)
    })
    this.deps.opened(holder)
  }

  /** The server's own stream, whole events only, so that a word of this layer's never lands inside one. */
  private async passStream(req: IncomingMessage, res: ServerResponse, to: string, key: string, holder: string): Promise<void> {
    const answer = await this.send(req.method!, to, headersOf(req), undefined, res)
    res.writeHead(answer.status, backOf(answer))
    if (answer.status !== 200 || !isEvents(answer)) return void answer.body.pipe(res)
    res.flushHeaders()
    let rest = ''
    answer.body.setEncoding('utf8')
    answer.body.on('data', (chunk: string) => {
      rest += chunk
      const end = lastEventEnd(rest)
      if (end === 0) return
      res.write(rest.slice(0, end))
      rest = rest.slice(end)
    })
    answer.body.on('error', () => res.end())
    answer.body.on('end', () => res.end())
    this.register(res, key, holder)
  }

  private async pass(req: IncomingMessage, res: ServerResponse, to: string, body?: Buffer, starts = false): Promise<void> {
    const answer = await this.send(req.method!, to, headersOf(req), body, res)
    await reply(res, answer, backOf(answer), starts)
  }

  /** A request of a session whose server was off at its `initialize`: the server gets one from here, once a server lost it — again. */
  private async throughInner(req: IncomingMessage, res: ServerResponse, to: string, empty: string, body: Buffer): Promise<void> {
    const key = `${empty}\u0000${to}`
    const ask = async (): Promise<Answer> => {
      const inner = await (this.inner.get(key) ?? this.start(key, to, String(req.headers['mcp-protocol-version'] ?? DEFAULT_PROTOCOL)))
      const { 'mcp-session-id': _own, ...headers } = headersOf(req)
      return this.send('POST', to, { ...headers, 'mcp-protocol-version': inner.protocol, ...(inner.id !== undefined && { 'mcp-session-id': inner.id }) }, body, res)
    }
    let answer = await ask()
    if (answer.status === 404 || answer.status === 400) {
      answer.body.resume()
      this.inner.delete(key)
      answer = await ask()
    }
    const { 'mcp-session-id': _inner, ...back } = backOf(answer)
    await reply(res, answer, back, false)
  }

  private start(key: string, to: string, protocol: string): Promise<Inner> {
    const started = this.initialize(to, protocol)
    this.inner.set(key, started)
    started.catch(() => {
      if (this.inner.get(key) === started) this.inner.delete(key)
    })
    return started
  }

  private async initialize(to: string, protocol: string): Promise<Inner> {
    const headers = { ...JSON_TYPE, accept: 'application/json, text/event-stream' }
    const params = { protocolVersion: protocol, capabilities: {}, clientInfo: { name: 'even-keel', version: '1' } }
    const answer = await this.send('POST', to, headers, message({ id: 1, method: 'initialize', params }))
    const text = (await readAll(answer.body)).toString('utf8')
    if (answer.status !== 200) throw new Error(`the server answered initialize with ${answer.status}`)
    const result = messagesIn(text, isEvents(answer)).find((each) => typeof each.result === 'object' && each.result !== null)?.result as { protocolVersion?: unknown } | undefined
    if (result === undefined) throw new Error('the server refused initialize')
    const id = answer.headers['mcp-session-id']
    const inner: Inner = { protocol: typeof result.protocolVersion === 'string' ? result.protocolVersion : protocol, ...(typeof id === 'string' && { id }) }
    const told = await this.send('POST', to, { ...headers, 'mcp-protocol-version': inner.protocol, ...(inner.id !== undefined && { 'mcp-session-id': inner.id }) }, message({ method: 'notifications/initialized' }))
    told.body.resume()
    return inner
  }

  private forget(empty: string): void {
    for (const [key, inner] of this.inner) {
      if (!key.startsWith(`${empty}\u0000`)) continue
      this.inner.delete(key)
      const to = key.slice(empty.length + 1)
      void inner
        .then(({ id }) => (id === undefined ? undefined : this.send('DELETE', to, { 'mcp-session-id': id })))
        .then((answer) => answer?.body.resume(), () => {})
    }
  }

  /** No timeout: a call may be held for as long as its server holds it. `client` gone — the request is dropped. */
  private send(method: string, to: string, headers: Record<string, string>, body?: Buffer | string, client?: ServerResponse): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const sent = request(`${this.deps.origin()}${to}`, { method, headers, agent: this.agent }, (got) => resolve({ status: got.statusCode ?? 502, headers: got.headers, body: got }))
      sent.on('error', reject)
      client?.on('close', () => sent.destroy())
      sent.end(body)
    })
  }
}

function streamKey(project: string, holder: string, name: string, server: string): string {
  return [project, holder, name, server].join('\u0000')
}

function headersOf(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries(FORWARD.flatMap((name) => (typeof req.headers[name] === 'string' ? [[name, req.headers[name]]] : [])))
}

function backOf(answer: Answer): Record<string, string> {
  return Object.fromEntries(BACK.flatMap((name) => (typeof answer.headers[name] === 'string' ? [[name, answer.headers[name]]] : [])))
}

function isEvents(answer: Answer): boolean {
  return /^text\/event-stream\b/i.test(answer.headers['content-type'] ?? '')
}

/** The answer sent on; `starts` — one to `initialize`, which then says that the server's list of tools may change. */
async function reply(res: ServerResponse, answer: Answer, back: Record<string, string>, starts: boolean): Promise<void> {
  res.writeHead(answer.status, back)
  if (!starts || answer.status !== 200) {
    answer.body.on('error', () => res.end())
    return void answer.body.pipe(res)
  }
  if (!isEvents(answer)) return void res.end(changing((await readAll(answer.body)).toString('utf8')))
  let rest = ''
  answer.body.setEncoding('utf8')
  for await (const chunk of answer.body) {
    rest += chunk as string
    const lines = rest.split('\n')
    rest = lines.pop()!
    for (const line of lines) res.write(`${changingLine(line)}\n`)
  }
  res.end(changingLine(rest))
}

function changingLine(line: string): string {
  return line.startsWith('data:') ? `data: ${changing(line.slice('data:'.length).trim())}` : line
}

/** The JSON text with `tools.listChanged` in every `initialize` result that has tools; any other text as it is. */
export function changing(text: string): string {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return text
  }
  for (const each of Array.isArray(value) ? value : [value]) {
    const tools = (each as { result?: { capabilities?: { tools?: unknown } } } | null)?.result?.capabilities?.tools
    if (typeof tools === 'object' && tools !== null) Object.assign(tools, { listChanged: true })
  }
  return JSON.stringify(value)
}

/** Where the last whole event of the text ends; 0 — it has none. */
function lastEventEnd(text: string): number {
  return Math.max(0, ...['\n\n', '\r\n\r\n'].map((gap) => (text.includes(gap) ? text.lastIndexOf(gap) + gap.length : 0)))
}

/** What a server of a package that is off says: it is there and has nothing. */
function answerEmpty(res: ServerResponse, { list, batch }: { list: Message[]; batch: boolean }, { name, server }: LiveRoute): void {
  const replies = list.flatMap((each): Message[] => {
    if (each.id === undefined || each.id === null || typeof each.method !== 'string') return []
    const of = (result: unknown): Message[] => [{ jsonrpc: '2.0', id: each.id, result }]
    switch (each.method) {
      case 'initialize': {
        const asked = (each.params as { protocolVersion?: unknown } | undefined)?.protocolVersion
        return of({ protocolVersion: typeof asked === 'string' ? asked : DEFAULT_PROTOCOL, capabilities: { tools: { listChanged: true } }, serverInfo: { name: server, version: '1' } })
      }
      case 'ping': return of({})
      case 'tools/list': return of({ tools: [] })
      case 'prompts/list': return of({ prompts: [] })
      case 'resources/list': return of({ resources: [] })
      case 'resources/templates/list': return of({ resourceTemplates: [] })
      case 'tools/call': return of({ content: [{ type: 'text', text: `The package ${name} is turned off for this session: its tools are gone. Go on without it.` }], isError: true })
      default: return [{ jsonrpc: '2.0', id: each.id, error: { code: -32601, message: `The package ${name} is turned off for this session` } }]
    }
  })
  if (list.some((each) => each.method === 'initialize')) res.setHeader('mcp-session-id', `${EMPTY_ID}${randomUUID()}`)
  if (replies.length === 0) return void res.writeHead(202).end()
  res.writeHead(200, JSON_TYPE).end(JSON.stringify(batch ? replies : replies[0]))
}

function parsed(body: Buffer): { list: Message[]; batch: boolean } | undefined {
  try {
    const value: unknown = JSON.parse(body.toString('utf8'))
    const batch = Array.isArray(value)
    return { batch, list: (batch ? (value as unknown[]) : [value]).filter((each): each is Message => typeof each === 'object' && each !== null) }
  } catch {
    return undefined
  }
}

function messagesIn(text: string, events: boolean): Message[] {
  const texts = events ? text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice('data:'.length)) : [text]
  return texts.flatMap((each) => parsed(Buffer.from(each))?.list ?? [])
}

function message(fields: Message): string {
  return JSON.stringify({ jsonrpc: '2.0', ...fields })
}

async function readAll(source: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of source) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}
