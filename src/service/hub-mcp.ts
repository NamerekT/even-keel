import { Agent, request, type IncomingMessage } from 'node:http'
import { idPrefixOf, ownerOf } from '../config.js'
import { errorReason } from '../error-reason.js'
import type { McpAnswer, McpRequest } from '../link/protocol.js'
import type { MachineEnd } from '../link/machine.js'
import { root } from '../locations.js'
import { placedIn } from '../machine/assignments.js'
import { parseRoute } from '../packages/launch.js'
import type { TasksScope } from '../taskmcp/calls.js'
import { MACHINE_HEADER, type NoteWriter } from '../taskmcp/carried.js'
import { KEPT_WRITE_EVENT, MachineTasks, type KeptWrite } from '../taskmcp/machine.js'
import { tasksProjectOf } from '../taskmcp/server.js'
import { ATTACH_REFUSED } from '../tracker/attach-refusal.js'
import type { Queryable } from '../storage/database.js'
import { installed } from '../updates/watcher.js'
import { MachineLogbook } from '../logbook/machine.js'
import type { TranscriptReads } from '../machine/services.js'
import type { Feed } from '../sessions/transcript.js'
import { answerOfApps, appProjectOf } from './app-road.js'
import type { Apps } from './apps.js'
import { projectOfFolder } from './git-credentials.js'
import type { MachineContext } from './machine-context.js'

/** Above the longest call a gateway server holds: a secret request waits 10 minutes (BTN-2154). */
export const RELAY_TIMEOUT_MS = 12 * 60_000
const FORWARD = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
const BACK = ['content-type', 'mcp-session-id']

export interface HubMcpDeps {
  db: Queryable
  /** The hub's gateway; `undefined` — it does not listen (yet). */
  origin(): string | undefined
  /** The hub's own machine. */
  own(): string
  /** Every project of the hub, by id. */
  projects(): string[]
  /** The desktop apps (BTN-2365), which answer a session's calls to the tabs in them; none (tests) — 503. */
  apps?: Pick<Apps, 'call' | 'move'>
  log: (line: string) => void
  /** `RELAY_TIMEOUT_MS` by default. */
  timeoutMs?: number
}

const answerOf = (status: number): McpAnswer => ({ status, headers: {}, body: '' })

/**
 * The hub's side of the MCP servers a machine's gateway carries (BTN-990): a machine asks only the servers of the
 * projects it is briefed, and on `/tasks` with no project each call reaches only such a project (BTN-1573). That is every
 * project of the hub for the own machine and, for a machine elsewhere, each one with its row in the pool, turned on or off: a
 * machine turned off keeps the project in its brief, installs and probes its packages and finishes the task it holds
 * (BTN-1517).
 */
export class HubMcp {
  /**
   * Machine and project of each refusal already logged: a machine taken out of a pool asks its servers until its next
   * brief (BTN-1325). Forgotten once the machine is admitted there again.
   */
  private readonly refused = new Set<string>()
  private readonly agent = new Agent({ keepAlive: false })

  constructor(private readonly deps: HubMcpDeps) {}

  /** May the machine ask this path of the hub's gateway? */
  async admits(machine: string, path: string): Promise<boolean> {
    return (await this.scopeOf(machine, path)).admitted
  }

  /**
   * May a call of the machine on `/tasks` without a project reach the project (`TasksDeps.inPool`, BTN-1573)? A hand
   * session there names the project in each call, so the tasks server asks each call's project here.
   */
  async inPool(machine: string, project: string): Promise<boolean> {
    const admitted = await this.placed(machine, project)
    const key = `${machine}\u0000${project}`
    if (admitted) this.refused.delete(key)
    else if (!this.refused.has(key)) {
      this.deps.log(`link: machine ${machine} called the tasks server on project ${project}, outside its pool: refused`)
      this.refused.add(key)
    }
    return admitted
  }

  private async placed(machine: string, project: string): Promise<boolean> {
    if (machine === this.deps.own()) return this.deps.projects().includes(project)
    return placedIn(this.deps.db, project, machine)
  }

  /**
   * The project the path names (`*` for `/tasks` alone, the path itself for none) and whether the machine may ask it.
   * `/tasks` alone is every machine's: the tasks server checks the project of each of its calls (`inPool`).
   */
  private async scopeOf(machine: string, path: string): Promise<{ scope: string; admitted: boolean }> {
    const pathname = new URL(path, 'http://hub').pathname
    const tasks = tasksProjectOf(pathname)
    const project = tasks !== undefined ? tasks : (appProjectOf(pathname) ?? parseRoute(pathname)?.project)
    if (project === undefined) return { scope: pathname, admitted: false }
    if (project === null) return { scope: '*', admitted: true }
    return { scope: project, admitted: await this.placed(machine, project) }
  }

  /** The hub's gateway's answer to the machine's request, read whole. */
  async relay(machine: string, asked: McpRequest): Promise<McpAnswer> {
    const { scope, admitted } = await this.scopeOf(machine, asked.path)
    const key = `${machine}\u0000${scope}`
    if (!admitted) {
      if (!this.refused.has(key)) this.deps.log(`link: machine ${machine} asked ${asked.path}, a server of a project outside its pool: refused`)
      this.refused.add(key)
      return answerOf(403)
    }
    this.refused.delete(key)
    if (appProjectOf(asked.path) !== undefined) return this.deps.apps === undefined ? answerOf(503) : answerOfApps(this.deps.apps, machine, scope, asked)
    const origin = this.deps.origin()
    if (origin === undefined) return answerOf(503)
    try {
      const headers = { ...Object.fromEntries(Object.entries(asked.headers).filter(([name]) => FORWARD.includes(name.toLowerCase()))), [MACHINE_HEADER]: machine }
      const response = await this.send(`${origin}${asked.path}`, asked, headers)
      const back: Record<string, string> = {}
      for (const name of BACK) {
        const value = response.headers[name]
        if (typeof value === 'string') back[name] = value
      }
      const chunks: Buffer[] = []
      for await (const chunk of response) chunks.push(chunk as Buffer)
      return { status: response.statusCode ?? 502, headers: back, body: Buffer.concat(chunks).toString('utf8') }
    } catch (error) {
      this.deps.log(`link: the hub's MCP gateway did not answer ${asked.path}: ${errorReason(error)}`)
      return answerOf(502)
    }
  }

  /**
   * Over `node:http`, not `fetch`: undici gives up on an answer whose headers take over 300 s whatever the signal says,
   * and the gateway sends its headers with the whole answer (BTN-2397).
   */
  private send(url: string, { method, body }: McpRequest, headers: Record<string, string>): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const signal = AbortSignal.timeout(this.deps.timeoutMs ?? RELAY_TIMEOUT_MS)
      request(url, { method, headers, agent: this.agent, signal }, resolve).on('error', (error) => reject(signal.aborted ? signal.reason : error)).end(body)
    })
  }

  /**
   * A write the machine kept while the hub was away. A hub that cannot make it now throws, and the machine sends it
   * again; any answer of the tasks server, a refusal too, is the write's end: the session was told it went later. Only
   * a refused attachment does not take the rest with it (BTN-2205): nobody is left to send the comment again.
   */
  async write(machine: string, write: KeptWrite): Promise<void> {
    const refused = await this.deliver(machine, write)
    const bare = refused?.includes(ATTACH_REFUSED) === true ? withoutFiles(write) : undefined
    if (bare === undefined) return
    this.deps.log(`link: machine ${machine} sends it again without its files`)
    await this.deliver(machine, bare)
  }

  /** One try of a kept write; returns why the tasks server refused it. */
  private async deliver(machine: string, write: KeptWrite): Promise<string | undefined> {
    const body = JSON.stringify(write.message)
    const answer = await this.relay(machine, { path: write.path, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body })
    if (answer.status === 502 || answer.status === 503) throw new Error(`the hub's MCP gateway answered ${answer.status}`)
    const name = (write.message.params as { name?: unknown } | undefined)?.name
    const refused = answer.status !== 200 ? `answered ${answer.status}` : refusalIn(answer.body)
    if (refused === undefined) this.deps.log(`link: machine ${machine} delivered a ${String(name)} it kept while the hub was away`)
    else this.deps.log(`link: a ${String(name)} machine ${machine} kept while the hub was away is dropped: ${refused}`)
    return refused
  }
}

/** The write with no `attach`, on its tasks neither; `undefined` — it has none, or nothing else to say. */
function withoutFiles(write: KeptWrite): KeptWrite | undefined {
  const params = write.message.params as { name?: string; arguments?: Record<string, unknown> } | undefined
  const { attach, ...args } = params?.arguments ?? {}
  const tasks = Array.isArray(args.tasks) ? (args.tasks as Record<string, unknown>[]) : undefined
  if (attach === undefined && tasks?.some((each) => each.attach !== undefined) !== true) return undefined
  if (params?.name === 'task_update' && Object.keys(args).every((each) => each === 'key' || each === 'keys' || each === 'project')) return undefined
  const bare = tasks === undefined ? args : { ...args, tasks: tasks.map(({ attach: _, ...task }) => task) }
  return { ...write, message: { ...write.message, params: { ...params, arguments: bare } } }
}

function refusalIn(body: string): string | undefined {
  try {
    const reply = JSON.parse(body) as { result?: { isError?: boolean; content?: { text?: string }[] }; error?: { message?: string } }
    if (reply.error !== undefined) return reply.error.message ?? 'an error'
    return reply.result?.isError === true ? (reply.result.content?.[0]?.text ?? 'a tool error') : undefined
  } catch {
    return 'an answer that is not JSON'
  }
}

/**
 * The working folder of a call on the machine: a chain session's worktree, otherwise the repository of the project
 * the call names (its project key or task key) or of the address's project.
 */
export function machineFolderOf(ctx: Pick<MachineContext, 'sessions' | 'configStore' | 'readers'>, scope: TasksScope, named: string | null): string | null {
  const own = scope.task === null ? undefined : ctx.sessions.find((each) => each.task === scope.task && each.lamp !== 'finished' && each.cwd !== '')
  if (own !== undefined) return own.cwd
  const { projects } = ctx.configStore.current
  if (named !== null) {
    const prefix = (/^([a-z][\w]*)-\d+$/i.exec(named)?.[1] ?? named).toUpperCase()
    const readers = ctx.readers()
    const reader = Object.keys(readers.projects).find((each) => idPrefixOf(readers, each).toUpperCase() === prefix)
    const repo = reader === undefined ? undefined : projects[ownerOf(readers, reader)]
    if (repo !== undefined) return repo
  }
  return scope.project === null ? null : (projects[scope.project] ?? null)
}

/** The tasks server of the machine's gateway, over the machine's end of the link. */
export function machineTasks(ctx: Pick<MachineContext, 'sessions' | 'configStore' | 'readers' | 'briefed'>, end: MachineEnd): MachineTasks {
  return new MachineTasks({
    forward: (request) => end.mcp(request),
    keep: async (write) => void (await end.emit(KEPT_WRITE_EVENT, write)),
    delivered: () => end.flushed(),
    folderOf: (scope, named) => machineFolderOf(ctx, scope, named),
    attachmentLimit: () => ctx.configStore.current.attachmentLimit * 1024 * 1024,
    briefOf: (task) => ctx.briefed.kept(task),
    writerOf: (task) => writerOf(ctx, task),
    version: installed(root).version,
  })
}

/**
 * The logbook of the machine's gateway (BTN-1781): a session of the machine's account folders is the project's when the
 * folder it ran in, by its transcript or the machine's view of it, is in the project's folder here.
 */
export function machineLogbook(ctx: Pick<MachineContext, 'sessions' | 'configStore'>, transcript: Pick<TranscriptReads, 'record' | 'feed' | 'logbook'>, end: Pick<MachineEnd, 'mcp'>): MachineLogbook {
  return new MachineLogbook({
    record: async (sessionId) => (await transcript.record(sessionId)) as { workdir?: string | null } | undefined,
    feed: async (sessionId) => (await transcript.feed(sessionId, 0)) as Feed | undefined,
    logbook: (sessionId, query) => transcript.logbook(sessionId, query),
    inProject: (project, sessionId, workdir) => {
      const projects = ctx.configStore.current.projects
      const view = ctx.sessions.find((each) => each.sessionId === sessionId)
      return [workdir, view?.cwd].some((folder) => typeof folder === 'string' && folder !== '' && projectOfFolder(projects, folder) === project)
    },
    forward: (request) => end.mcp(request),
    version: installed(root).version,
  })
}

/** The task's session on the machine that is making a call: the working one, else the newest one not finished. */
export function writerOf(ctx: Pick<MachineContext, 'sessions'>, task: string): Omit<NoteWriter, 'at'> | undefined {
  const open = ctx.sessions.filter((each) => each.task === task && each.lamp !== 'finished')
  const session = open.find((each) => each.lamp === 'working') ?? open.at(-1)
  return session === undefined ? undefined : { session: session.sessionId, branch: session.branch }
}
