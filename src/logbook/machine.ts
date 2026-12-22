import type { McpAnswer, McpRequest } from '../link/protocol.js'
import type { Feed } from '../sessions/transcript.js'
import { refusalText, type TasksScope } from '../taskmcp/calls.js'
import { ownLines, type LogbookQuery } from './feed.js'
import { LOGBOOK_TOOLS, LogbookMcp, logbookInit, sessionOf, type LogbookSource } from './server.js'

type Message = Record<string, unknown>

export interface MachineLogbookDeps {
  /** The session's transcript in the machine's account folders; `undefined` — none has it. */
  record: (sessionId: string) => Promise<{ workdir?: string | null } | undefined>
  feed: (sessionId: string) => Promise<Feed | undefined>
  /** A query with extras answered here (`TranscriptReads.logbook`); `undefined` — no account folder has the session. */
  logbook: (sessionId: string, query: LogbookQuery) => Promise<string | undefined>
  /** Is the session the project's: the folder it ran in (its record's, or its view's) is in the project's folder here. */
  inProject: (project: string, sessionId: string, workdir: string | null) => boolean
  /** The hub's answer to a request of its logbook; `undefined` — the hub is unreachable now. */
  forward: (request: McpRequest) => Promise<McpAnswer | undefined>
  version: string
}

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }

export const NOT_HERE_TEXT = (sessionId: string) =>
  `Session ${sessionId} is not on this machine, and Even Keel's hub, which finds it elsewhere, is unreachable right now: try again later.`

class NotHere extends Error {}

/**
 * The logbook as a machine's gateway answers it (BTN-1781): a session in the machine's own folders is read here, so it
 * works while the hub is away; any other, and `sessions_list`, goes to the hub's logbook by the same route.
 */
export class MachineLogbook {
  private readonly here: LogbookMcp

  constructor(private readonly deps: MachineLogbookDeps) {
    const checked = async (project: string, sessionId: string) => {
      const record = await deps.record(sessionId)
      if (record === undefined || !deps.inProject(project, sessionId, typeof record.workdir === 'string' ? record.workdir : null)) throw new NotHere()
    }
    const local: LogbookSource = {
      feed: async (project, sessionId) => {
        await checked(project, sessionId)
        const feed = await deps.feed(sessionId)
        if (feed === undefined) throw new NotHere()
        return { lines: ownLines(feed.lines), machine: 'this machine' }
      },
      query: async (project, sessionId, _scope, query) => {
        await checked(project, sessionId)
        const text = await deps.logbook(sessionId, query)
        if (text === undefined) throw new NotHere()
        return { text, machine: 'this machine' }
      },
      sessions: () => Promise.reject(new NotHere()),
    }
    this.here = new LogbookMcp(local, deps.version)
  }

  /** The reply to one JSON-RPC message; `path` — the route the session called, the hub answers the same. */
  async handle(message: Message, scope: TasksScope, path: string): Promise<Message | null> {
    const { id, method } = message
    if (id === undefined || id === null || typeof method !== 'string') return null
    const params = typeof message.params === 'object' && message.params !== null ? (message.params as Message) : {}
    if (method === 'initialize') return { jsonrpc: '2.0', id, result: logbookInit(params, this.deps.version) }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: LOGBOOK_TOOLS } }
    if (method !== 'tools/call') return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
    const name = typeof params.name === 'string' ? params.name : ''
    const args = typeof params.arguments === 'object' && params.arguments !== null ? (params.arguments as Message) : {}
    if (scope.project !== null && (name === 'session_find' || name === 'session_read')) {
      try {
        sessionOf(args)
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: await this.here.call(name, args, scope) }] } }
      } catch (error) {
        if (!(error instanceof NotHere)) return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: refusalText(error) }], isError: true } }
      }
    }
    return this.forwarded(message, path, name, args)
  }

  private async forwarded(message: Message, path: string, name: string, args: Message): Promise<Message | null> {
    const { id } = message
    const answer = await this.deps.forward({ path, method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(message) })
    if (answer === undefined) {
      const sessionId = typeof args.session === 'string' ? args.session.trim() : ''
      const text = name === 'sessions_list' || sessionId === '' ? "Even Keel's hub is unreachable right now, and sessions_list works through it: try again later." : NOT_HERE_TEXT(sessionId)
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } }
    }
    if (answer.status === 202 || answer.body === '') return null
    try {
      const reply: unknown = JSON.parse(answer.body)
      if (answer.status === 200 && typeof reply === 'object' && reply !== null && !Array.isArray(reply)) return reply as Message
    } catch {
      // the hub's answer is not JSON: an error below
    }
    return { jsonrpc: '2.0', id, error: { code: -32603, message: `Even Keel's hub answered ${answer.status}` } }
  }
}
