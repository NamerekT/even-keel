import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { namedFilesOf, type UnshownPages } from '../browser/unshown.js'
import { hookRouteOf, mailRouteOf } from '../link/hooks.js'
import type { HookAnswer, HookRequest } from '../link/protocol.js'
import type { ApprovalDecision } from '../sessions/approvals.js'
import type { TestRunGuard } from '../sessions/test-run-guard.js'
import { CONTROL_HEADER, FOLDERS_ROUTE } from './control.js'
import { MailReceipts } from './mail-receipts.js'
import type { RootAdded } from './roots.js'

/** A hook's body is a tool call's input at most; the hub's page takes 64 KiB of it. */
const MAX_BODY_BYTES = 1024 * 1024
const LOOPBACK = '127.0.0.1'

export interface HookReceiverOptions {
  /** The hub's answer over the link; `undefined` — the hub is not reachable now. */
  forward(request: HookRequest): Promise<HookAnswer | undefined>
  /** The machine's accounts panel: the settings guard of its account folders asks `/api/state` for it. */
  account(): unknown
  /**
   * The inbox socket a session's hook reports at its start (BTN-1322), kept on this machine, where the socket is: the
   * token never goes over the link. `false` — refused, or the machine is not up yet.
   */
  inbox?(sessionId: string, socket: string, token: string): boolean
  /**
   * This machine knows no inbox for the session (BTN-1506): the hub's answer to its mail hook asks for it, or stops
   * asking, by this and not by the hub's own inboxes.
   */
  inboxWanted?(sessionId: string): boolean
  /**
   * The permission hook's poll (BTN-1769), answered on this machine by its own `Approvals`, which its monitor puts to
   * the user: the hub's would hold the call where no view of the session reads it. `undefined` — no session the
   * machine serves, or a call closed since the hook began (404); absent — the poll goes to the hub as any route.
   */
  permission?(sessionId: string, tool: string, input: Record<string, unknown>, since: number): ApprovalDecision | null | undefined
  /**
   * The shell hook's question on a second full test run (BTN-2423), answered here, where the session's processes and
   * transcript are; absent — 404, and the command runs.
   */
  testRun?: TestRunGuard
  /**
   * The `browser` package's question on the HTML files a message names (BTN-2574), answered here, where the session's
   * folder and tabs are; absent — 404, and the session is told nothing.
   */
  unshownPages?: UnshownPages
  /**
   * The machine's update process ahead of its stop (BTN-1888, `/api/updates/warm` {ms}, as the hub's page has it):
   * resolves once keep-warm pinged the caches that would go cold within `ms` and their records went to the hub.
   */
  warmAhead?(ms: number): Promise<void>
  /**
   * `even-keel folders add` on this machine (BTN-2126): a folder of projects widens what the hub may touch, so it is
   * taken only with the key of this run, which the service keeps in its state folder (`control.ts`).
   */
  folders?: { key: string; add(folder: string): Promise<RootAdded> }
  log(line: string): void
  /** The first pause before the hub is told again what became of its mail; a test's. */
  receiptRetryMs?: number
}

const INBOX_ROUTE = /^\/api\/sessions\/([^/]+)\/inbox$/
const PERMISSION_ROUTE = /^\/api\/sessions\/([^/]+)\/permission$/
const TESTS_ROUTE = /^\/api\/sessions\/([^/]+)\/tests$/
const PAGES_ROUTE = /^\/api\/sessions\/([^/]+)\/pages$/
const WARM_ROUTE = '/api/updates/warm'

/**
 * Where the hooks of a machine's sessions ask Even Keel on a machine with no page (BTN-1260,
 * `docs/machines/link-hooks.md`): on loopback, at the page's port when it is free, it carries a route of the hooks to the
 * hub's page over the link and answers 503 at once while the hub is away. `/api/state` is answered here with the
 * machine's own accounts only.
 */
export class HookReceiver {
  private server: Server | undefined
  private bound: { host: string; port: number } | undefined

  private readonly mails: MailReceipts

  constructor(private readonly options: HookReceiverOptions) {
    this.mails = new MailReceipts((request) => options.forward(request), options.receiptRetryMs)
  }

  /** The address the sessions are given as `EVEN_KEEL_URL`. */
  get address(): { host: string; port: number } {
    if (this.bound === undefined) throw new Error('the hooks receiver does not listen yet')
    return this.bound
  }

  /** Listens on `port` of loopback, or on a free one when another process holds it. */
  async start(port: number): Promise<{ host: string; port: number }> {
    try {
      this.bound = await this.listen(port)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      this.bound = await this.listen(0)
      this.options.log(`machine: port ${port} is taken; the sessions' hooks ask Even Keel on port ${this.bound.port}`)
    }
    return this.bound
  }

  async close(): Promise<void> {
    this.mails.close()
    const server = this.server
    this.server = undefined
    if (server !== undefined) await new Promise((resolve) => server.close(resolve))
  }

  private listen(port: number): Promise<{ host: string; port: number }> {
    const server = createServer((request, response) => {
      this.answer(request, response).catch((error: unknown) => {
        this.options.log(`machine: a hook's request failed: ${error instanceof Error ? error.message : String(error)}`)
        if (!response.headersSent) response.writeHead(500).end()
        else response.destroy()
      })
    })
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, LOOPBACK, () => {
        server.off('error', reject)
        this.server = server
        resolve({ host: LOOPBACK, port: (server.address() as AddressInfo).port })
      })
    })
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? 'GET'
    const path = request.url ?? '/'
    // A hook is no browser: a page of another site that reaches loopback is turned away.
    if (request.headers.origin !== undefined || !isLoopbackHost(request.headers.host)) return void response.writeHead(403).end()
    if (method === 'GET' && path.split('?')[0] === '/api/state') return json(response, 200, JSON.stringify({ account: this.options.account() }))
    const inbox = method === 'POST' ? INBOX_ROUTE.exec(path.split('?')[0]!) : null
    if (inbox !== null) return this.inbox(request, response, inbox[1]!)
    const permission = method === 'POST' && this.options.permission !== undefined ? PERMISSION_ROUTE.exec(path.split('?')[0]!) : null
    if (permission !== null) return this.permission(request, response, permission[1]!)
    const tests = method === 'POST' && this.options.testRun !== undefined ? TESTS_ROUTE.exec(path.split('?')[0]!) : null
    if (tests !== null) return this.tests(request, response, tests[1]!)
    const pages = method === 'POST' && this.options.unshownPages !== undefined ? PAGES_ROUTE.exec(path.split('?')[0]!) : null
    if (pages !== null) return this.pages(request, response, pages[1]!)
    if (method === 'POST' && path.split('?')[0] === WARM_ROUTE) return this.warm(request, response)
    if (method === 'POST' && path.split('?')[0] === FOLDERS_ROUTE) return this.addFolder(request, response)
    const route = hookRouteOf(method, path)
    if (route === undefined) return void response.writeHead(404).end()
    const body = await bodyOf(request)
    if (body === null) return void response.writeHead(413).end()
    if (mailRouteOf(route.path) !== undefined) return this.mail(response, route.path, body)
    carried(response, await this.options.forward({ method, path: route.path, ...(method === 'POST' ? { body } : {}) }))
  }

  /** The hub's answer to a mail hook, and its word back on whether the hook got it (EKR-216). */
  private async mail(response: ServerResponse, path: string, body: string): Promise<void> {
    const { answer, finish } = await this.mails.ask(path, body)
    const over = (delivered: boolean) => {
      response.off('finish', sent)
      response.off('close', cut)
      finish(delivered)
    }
    const sent = () => over(true)
    const cut = () => over(false)
    response.once('finish', sent)
    response.once('close', cut)
    if (response.destroyed) return cut()
    carried(response, answer === undefined ? undefined : { ...answer, body: this.withInbox(path, answer) })
  }

  private withInbox(path: string, answer: HookAnswer): string {
    const session = answer.status === 200 ? mailRouteOf(path) : undefined
    if (session === undefined) return answer.body
    let body: Record<string, unknown>
    try {
      body = JSON.parse(answer.body) as Record<string, unknown>
    } catch {
      return answer.body
    }
    const { inbox: _hub, ...rest } = body
    return JSON.stringify(this.options.inboxWanted?.(decodeURIComponent(session)) === true ? { ...rest, inbox: true } : rest)
  }

  private async inbox(request: IncomingMessage, response: ServerResponse, encoded: string): Promise<void> {
    if (this.options.inbox === undefined) return void response.writeHead(404).end()
    const body = await bodyOf(request)
    let fields: { socket?: unknown; token?: unknown }
    let sessionId: string
    try {
      fields = JSON.parse(body ?? '') as { socket?: unknown; token?: unknown }
      sessionId = decodeURIComponent(encoded)
    } catch {
      return void response.writeHead(400).end()
    }
    const { socket, token } = fields ?? {}
    const known = typeof socket === 'string' && typeof token === 'string' && this.options.inbox(sessionId, socket, token)
    response.writeHead(known ? 204 : 400).end()
  }

  private async warm(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.options.warmAhead === undefined) return void response.writeHead(404).end()
    const body = await bodyOf(request)
    let ms: unknown
    try {
      ms = (JSON.parse(body ?? '') as { ms?: unknown } | null)?.ms
    } catch {
      return void response.writeHead(400).end()
    }
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return void response.writeHead(400).end()
    await this.options.warmAhead(ms)
    response.writeHead(204).end()
  }

  private async addFolder(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { folders } = this.options
    if (folders === undefined) return void response.writeHead(404).end()
    if (request.headers[CONTROL_HEADER] !== folders.key) return void response.writeHead(403).end()
    const body = await bodyOf(request)
    let folder: unknown
    try {
      folder = (JSON.parse(body ?? '') as { folder?: unknown } | null)?.folder
    } catch {
      return void response.writeHead(400).end()
    }
    if (typeof folder !== 'string' || folder === '') return void response.writeHead(400).end()
    json(response, 200, JSON.stringify(await folders.add(folder)))
  }

  private async tests(request: IncomingMessage, response: ServerResponse, encoded: string): Promise<void> {
    const body = await bodyOf(request)
    if (body === null) return void response.writeHead(413).end()
    let fields: { command?: unknown; cwd?: unknown }
    let sessionId: string
    try {
      fields = (JSON.parse(body) as typeof fields) ?? {}
      sessionId = decodeURIComponent(encoded)
    } catch {
      return void response.writeHead(400).end()
    }
    const { command, cwd } = fields
    if (typeof command !== 'string' || typeof cwd !== 'string') return void response.writeHead(400).end()
    json(response, 200, JSON.stringify({ running: await this.options.testRun!(sessionId, command, cwd) }))
  }

  private async pages(request: IncomingMessage, response: ServerResponse, encoded: string): Promise<void> {
    const body = await bodyOf(request)
    if (body === null) return void response.writeHead(413).end()
    let files: string[] | undefined
    let sessionId: string
    try {
      files = namedFilesOf(JSON.parse(body))
      sessionId = decodeURIComponent(encoded)
    } catch {
      return void response.writeHead(400).end()
    }
    if (files === undefined) return void response.writeHead(400).end()
    json(response, 200, JSON.stringify({ pages: await this.options.unshownPages!(sessionId, files) }))
  }

  private async permission(request: IncomingMessage, response: ServerResponse, encoded: string): Promise<void> {
    const body = await bodyOf(request)
    if (body === null) return void response.writeHead(413).end()
    let fields: { tool?: unknown; input?: unknown; since?: unknown }
    let sessionId: string
    try {
      fields = (JSON.parse(body) as typeof fields) ?? {}
      sessionId = decodeURIComponent(encoded)
    } catch {
      return void response.writeHead(400).end()
    }
    const { tool, input, since } = fields
    if (typeof tool !== 'string' || typeof since !== 'number' || typeof input !== 'object' || input === null || Array.isArray(input)) return void response.writeHead(400).end()
    const decision = this.options.permission!(sessionId, tool, input as Record<string, unknown>, since)
    if (decision === undefined) response.writeHead(404).end()
    else json(response, 200, JSON.stringify({ decision }))
  }
}

/** The hub's answer as the hook gets it; `undefined` — the hub is not reachable now. */
function carried(response: ServerResponse, answer: HookAnswer | undefined): void {
  if (answer === undefined) return json(response, 503, JSON.stringify({ error: 'the hub is not reachable' }))
  if (answer.body === '') return void response.writeHead(answer.status).end()
  json(response, answer.status, answer.body)
}

function json(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(text)
}

function isLoopbackHost(host: string | undefined): boolean {
  const name = (host ?? '').replace(/:\d+$/, '')
  return name === LOOPBACK || name === 'localhost' || name === '[::1]'
}

/** `null` — over `MAX_BODY_BYTES`. */
async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
