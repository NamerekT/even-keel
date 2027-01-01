import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer, type Server } from 'node:https'
import type { Duplex } from 'node:stream'
import type { HubCertificate } from './cert.js'
import type { HubEnd } from './hub.js'
import { isNonce } from './join-code.js'
import type { JoinRequests } from './join-requests.js'
import {
  CREDENTIALS_PATH, EVENTS_PATH, GIT_PATH, HOOK_PATH, JOIN_PATH, MAX_BODY_BYTES, MCP_PATH, REQUEST_ANSWER_PATH, REQUEST_PATH, SNAPSHOT_PATH, STREAM_PATH, TAB_FILE_PATH, TAB_FRAME_PATH, TAB_PATH, TALLY_PATH, isAbout, isRefusal, megabytes,
  type CredentialsPost, type EventsPost, type GitPost, type Frame, type HookPost, type JoinPost, type MachineHello, type McpPost, type Refusal, type RequestAnswerPost, type RequestPost,
  type SnapshotPost, type TallyPost,
} from './protocol.js'
import type { TabDoor } from './tab-door.js'
import { frameChannel, tabFile, tabFrame, tabStream } from './tab-server.js'
import type { TunnelDoor } from './tunnel.js'

/** An MCP call carries the files a session attaches, each up to the attachment limit, as base64. */
const MAX_MCP_BYTES = 256 * 1024 * 1024

export interface HubServerOptions {
  hub: HubEnd
  certificate: Pick<HubCertificate, 'cert' | 'key'>
  log: (line: string) => void
  maxBodyBytes?: number
  /** The machines asking to join by the address (BTN-1620); none — the door takes only connection strings. */
  requests?: Pick<JoinRequests, 'ask' | 'answer'>
  /** The watched tabs of machines (BTN-2208); none — their paths are not known here. */
  tabs?: TabDoor
  /** The tunnels to the machines' `localhost` (BTN-2365); none — no connection turns into one here. */
  tunnels?: TunnelDoor
  /** The pulse of a watched tab's stream; the link's own by default (tests). */
  heartbeatMs?: number
}

/** The status a refusal travels under: the machine reads the body, a person reading a proxy's log reads this. */
const STATUS: Record<Refusal['refused'], number> = { token: 401, version: 426, connection: 409, expired: 410, used: 410, busy: 429, full: 429, declined: 403 }

/** A request asks with no sign-in: a small body is all it may carry. */
const REQUEST_BODY_BYTES = 64 * 1024

/** Bodies of requests to join read at once: past them a request is refused `full`, so strangers hold at most 2 MiB. */
export const MAX_ASKING_READS = 32

class BadRequest extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function bytesOf(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > limit) throw new BadRequest(413, 'the body is too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function bodyOf(request: IncomingMessage, limit: number): Promise<unknown> {
  const bytes = await bytesOf(request, limit)
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown
  } catch {
    throw new BadRequest(400, 'the body is not JSON')
  }
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function helloOf(body: unknown): MachineHello {
  if (!isObject(body) || !isCount(body.api) || typeof body.host !== 'string' || !isCount(body.lastCommand)) throw new BadRequest(400, 'not a handshake')
  if (body.about !== undefined && !isAbout(body.about)) throw new BadRequest(400, 'not a handshake')
  const about = body.about === undefined ? {} : { about: body.about }
  return { api: body.api, host: body.host, lastCommand: body.lastCommand, ...about, ...(body.held === true && { held: true }) }
}

function joinOf(body: unknown): JoinPost {
  if (!isObject(body) || !isCount(body.api) || !isAbout(body.about)) throw new BadRequest(400, 'not a join of a machine')
  return { api: body.api, about: body.about }
}

function requestOf(body: unknown): RequestPost {
  if (!isObject(body) || !isCount(body.api) || !isAbout(body.about) || !isNonce(body.nonce) || typeof body.public !== 'boolean') throw new BadRequest(400, 'not a request to join')
  return { api: body.api, about: body.about, nonce: body.nonce, public: body.public }
}

function requestAnswerOf(body: unknown): RequestAnswerPost {
  if (!isObject(body) || typeof body.request !== 'string' || !isNonce(body.nonce)) throw new BadRequest(400, 'not a request to join')
  return { request: body.request, nonce: body.nonce }
}

function postOf(body: unknown): { connection: string; lastCommand: number } & Record<string, unknown> {
  if (!isObject(body) || typeof body.connection !== 'string' || !isCount(body.lastCommand)) throw new BadRequest(400, 'not a post of a machine')
  return body as { connection: string; lastCommand: number }
}

function eventsOf(body: unknown): EventsPost {
  const post = postOf(body)
  const { events } = post
  const whole = Array.isArray(events) && events.every((event) => isObject(event) && isCount(event.seq) && typeof event.type === 'string' && typeof event.at === 'number')
  if (!whole) throw new BadRequest(400, 'not a post of events')
  return { connection: post.connection, lastCommand: post.lastCommand, events: events as EventsPost['events'] }
}

function mcpOf(body: unknown): McpPost {
  if (!isObject(body) || typeof body.connection !== 'string' || !isObject(body.request)) throw new BadRequest(400, 'not an MCP request of a machine')
  const { path, method, headers, body: text } = body.request
  const strings = isObject(headers) && Object.values(headers).every((value) => typeof value === 'string')
  if (typeof path !== 'string' || !path.startsWith('/') || typeof method !== 'string' || !strings || (text !== undefined && typeof text !== 'string')) {
    throw new BadRequest(400, 'not an MCP request of a machine')
  }
  return { connection: body.connection, request: { path, method, headers: headers as Record<string, string>, ...(text === undefined ? {} : { body: text }) } }
}

function hookOf(body: unknown): HookPost {
  if (!isObject(body) || typeof body.connection !== 'string' || !isObject(body.request)) throw new BadRequest(400, 'not a hook’s request of a machine')
  const { path, method, body: text } = body.request
  if (typeof path !== 'string' || !path.startsWith('/') || typeof method !== 'string' || (text !== undefined && typeof text !== 'string')) {
    throw new BadRequest(400, 'not a hook’s request of a machine')
  }
  return { connection: body.connection, request: { path, method, ...(text === undefined ? {} : { body: text }) } }
}

function credentialsPostOf(body: unknown): CredentialsPost {
  if (!isObject(body) || typeof body.connection !== 'string' || typeof body.project !== 'string' || !Array.isArray(body.urls) || !body.urls.every((url) => typeof url === 'string')) {
    throw new BadRequest(400, 'not a credentials request of a machine')
  }
  return { connection: body.connection, project: body.project, urls: body.urls as string[] }
}

function gitPostOf(body: unknown): GitPost {
  if (!isObject(body) || typeof body.connection !== 'string' || typeof body.project !== 'string' || !isObject(body.request)) throw new BadRequest(400, 'not a git request of a machine')
  const { method, path, query } = body.request
  const optional = ['contentType', 'contentEncoding', 'gitProtocol', 'body'].every((key) => body.request === undefined || (body.request as Record<string, unknown>)[key] === undefined || typeof (body.request as Record<string, unknown>)[key] === 'string')
  if (typeof method !== 'string' || typeof path !== 'string' || typeof query !== 'string' || !optional) throw new BadRequest(400, 'not a git request of a machine')
  return { connection: body.connection, project: body.project, request: body.request as unknown as GitPost['request'] }
}

function tallyOf(body: unknown): TallyPost {
  if (!isObject(body) || typeof body.connection !== 'string' || !isObject(body.rows)) throw new BadRequest(400, 'not Tally rows of a machine')
  return { connection: body.connection, rows: body.rows }
}

function answer(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' })
  response.end(text)
}

const answerOf = (response: ServerResponse, result: object): void => answer(response, isRefusal(result) ? STATUS[result.refused] : 200, result)

/** A refusal before the body is read: the connection closes, so the rest of the body is never taken in. */
function refuse(response: ServerResponse, refusal: Refusal): void {
  response.setHeader('Connection', 'close')
  answerOf(response, refusal)
}

/** One frame as a server-sent event, written whole and at once. */
export const frameText = (frame: Frame): string => `event: ${frame.kind}\ndata: ${JSON.stringify(frame)}\n\n`

async function stream(options: HubServerOptions, request: IncomingMessage, response: ServerResponse, limit: number): Promise<void> {
  const hello = helloOf(await bodyOf(request, limit))
  // The hub sends the handshake before it answers the open: it waits here for the headers.
  let waiting: Frame[] | undefined = []
  const opened = await options.hub.open(request.headers.authorization, hello, {
    send: (frame) => {
      if (waiting !== undefined) waiting.push(frame)
      else if (!response.writableEnded) response.write(frameText(frame))
    },
    close: () => void response.end(),
  })
  if (isRefusal(opened)) return answerOf(response, opened)
  response.on('close', () => opened.closed())
  if (response.destroyed) return opened.closed()
  // A proxy must neither keep the stream to itself nor cache it: nginx reads `X-Accel-Buffering` by itself.
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  })
  response.flushHeaders()
  response.socket?.setNoDelay(true)
  for (const frame of waiting) response.write(frameText(frame))
  waiting = undefined
}

/**
 * The hub's HTTPS server for machines, on a port of its own: the stream of a machine's commands and the posts of its
 * events and snapshot. Not listening yet: the caller picks the address.
 */
export function createHubServer(options: HubServerOptions): Server {
  const limit = options.maxBodyBytes ?? MAX_BODY_BYTES
  const mcpLimit = Math.max(limit, MAX_MCP_BYTES)
  let askingReads = 0
  const askedOf = async (request: IncomingMessage): Promise<unknown> => {
    askingReads += 1
    try {
      return await bodyOf(request, REQUEST_BODY_BYTES)
    } finally {
      askingReads -= 1
    }
  }
  const server = createServer({ cert: options.certificate.cert, key: options.certificate.key }, (request, response) => {
    const path = new URL(request.url ?? '/', 'https://hub').pathname
    const handled = (async () => {
      const asking = path === REQUEST_PATH || path === REQUEST_ANSWER_PATH
      const known = [STREAM_PATH, EVENTS_PATH, SNAPSHOT_PATH, MCP_PATH, HOOK_PATH, TALLY_PATH, CREDENTIALS_PATH, GIT_PATH, JOIN_PATH].includes(path)
      const { tabs } = options
      const ofTab = tabs !== undefined && (path === TAB_PATH || path === TAB_FRAME_PATH || path === TAB_FILE_PATH)
      if (!known && !ofTab && !(asking && options.requests !== undefined)) throw new BadRequest(404, 'no such path')
      if (request.method !== 'POST') throw new BadRequest(405, 'POST only')
      if (ofTab && path !== TAB_PATH) {
        const channel = frameChannel(tabs, request)
        if (channel === undefined) return refuse(response, { refused: 'connection' })
        if (path === TAB_FILE_PATH) {
          if (!(await tabFile(tabs, channel, request, response))) refuse(response, { refused: 'connection' })
          return
        }
        const taken = await tabFrame(tabs, channel, await bytesOf(request, limit))
        if (taken === undefined) throw new BadRequest(400, 'not a frame of a tab')
        return answerOf(response, taken ? {} : { refused: 'connection' })
      }
      // Nobody's body is read before the door knows them (BTN-1873): the socket closes on the rest unread.
      const admitted = asking ? undefined : await options.hub.admitted(request.headers.authorization, path === JOIN_PATH)
      if (!asking && admitted === undefined) return refuse(response, { refused: 'token' })
      if (asking && askingReads >= MAX_ASKING_READS) {
        // A new request is told the door is full; a machine waiting for its answer takes the error and polls again.
        if (path === REQUEST_PATH) return refuse(response, { refused: 'full' })
        response.setHeader('Connection', 'close')
        throw new BadRequest(503, 'too many requests at once')
      }
      if (path === STREAM_PATH) return stream(options, request, response, limit)
      if (ofTab) {
        const asked = await bodyOf(request, REQUEST_BODY_BYTES)
        if (!isObject(asked) || typeof asked.channel !== 'string') throw new BadRequest(400, 'not a channel of a tab')
        const { heartbeatMs } = options
        if (!(await tabStream({ hub: options.hub, tabs, ...(heartbeatMs !== undefined && { heartbeatMs }) }, asked.channel, request, response))) answerOf(response, { refused: 'connection' })
        return
      }
      if (asking) {
        const asked = await askedOf(request)
        if (path === REQUEST_ANSWER_PATH) return answerOf(response, options.requests!.answer(requestAnswerOf(asked)))
        return answerOf(response, await options.requests!.ask(request.socket.remoteAddress ?? '', requestOf(asked)))
      }
      const body = await bodyOf(request, path === MCP_PATH ? mcpLimit : limit)
      const { authorization } = request.headers
      if (path === EVENTS_PATH) return answerOf(response, await options.hub.events(authorization, eventsOf(body)))
      if (path === MCP_PATH) return answerOf(response, await options.hub.mcp(authorization, mcpOf(body), admitted))
      if (path === HOOK_PATH) return answerOf(response, await options.hub.hook(authorization, hookOf(body), admitted))
      if (path === TALLY_PATH) return answerOf(response, await options.hub.tally(authorization, tallyOf(body), admitted))
      if (path === CREDENTIALS_PATH) return answerOf(response, await options.hub.credentials(authorization, credentialsPostOf(body), admitted))
      if (path === GIT_PATH) return answerOf(response, await options.hub.git(authorization, gitPostOf(body), admitted))
      if (path === JOIN_PATH) return answerOf(response, await options.hub.join(authorization, joinOf(body)))
      const post = postOf(body)
      const snapshot: SnapshotPost = { connection: post.connection, lastCommand: post.lastCommand, snapshot: post.snapshot }
      return answerOf(response, await options.hub.snapshot(authorization, snapshot))
    })()
    handled.catch((error: unknown) => {
      const status = error instanceof BadRequest ? error.status : 500
      if (status === 500) options.log(`link: a machine's request to ${path} failed: ${error instanceof Error ? error.message : String(error)}`)
      if (status === 413) {
        const declared = Number(request.headers['content-length'])
        const size = Number.isFinite(declared) ? megabytes(declared) : 'an unknown size'
        const sizeLimit = megabytes(path === MCP_PATH ? mcpLimit : limit)
        options.log(`link: a machine's post to ${path} of ${size} was refused: over the limit of ${sizeLimit}; the machine's log names its largest parts`)
      }
      if (response.headersSent) response.destroy()
      else answer(response, status, { error: error instanceof BadRequest ? error.message : 'the hub failed' })
    })
  })
  const { tunnels } = options
  if (tunnels !== undefined) {
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      tunnels.take(options.hub, request, socket, head).catch((error: unknown) => {
        options.log(`link: a machine's tunnel failed: ${error instanceof Error ? error.message : String(error)}`)
        socket.destroy()
      })
    })
  }
  return server
}
