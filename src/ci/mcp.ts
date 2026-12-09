import { isFixName } from '../chain/fix.js'
import { englishOf, noticeOf } from '../notice/notice.js'
import type { TasksScope } from '../taskmcp/calls.js'
import type { ToolSpec } from '../taskmcp/tools.js'
import type { CiJob, CiRun, CiSource, CiView } from './model.js'
import { logTail } from './report.js'
import { CI_TITLES } from './verdict.js'

/** The CI server of the built-in `agent-bridge` plugin (BTN-2043): its name in the plugin's `.mcp.json`. */
export const CI_SERVER = 'ci'
/** The gateway's path of the server: a package route whose entry is a local address with this path. */
export const CI_PATH = '/ci'
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])

/** A server entry whose address is the gateway's own CI server (the `agent-bridge` plugin's `.mcp.json`). */
export function isCiUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  try {
    const parsed = new URL(url)
    return LOCAL_HOSTS.has(parsed.hostname) && parsed.pathname === CI_PATH
  } catch {
    return false
  }
}

/**
 * Who gets the server: a fix of a red main and a project chat (`task` null). A task's session never does: the dispatcher
 * waits for main's verdict, and a rerun in its hands would hide a flaky test.
 */
export function getsCi(task: string | null): boolean {
  return task === null || isFixName(task)
}

/** One CI of the project as the server uses it: a `CiWatch`. */
export interface CiPlace {
  readonly view: Pick<CiView, 'kind' | 'remote' | 'repository' | 'url'>
  readonly api: CiSource | null
  rerun(run: CiRun): Promise<void>
  dispatch(workflow: string, ref: string): Promise<void>
}

export interface CiMcpDeps {
  /** The project's CIs Even Keel sees: neither hidden from its token nor turned off (`CiWatches.shown`). */
  shown(project: string): readonly CiPlace[]
  /** The project's main branch (its `branch` key). */
  branchOf(project: string): string
}

type Message = Record<string, unknown>
type Caller = 'fix' | 'chat'

class Refused extends Error {}

const RUNS = 10
const MAX_RUNS = 30
/** Runs read to find a commit's: it may be on any branch. */
const COMMIT_RUNS = 50
const LINES = 60
const MAX_LINES = 400
const NOT_SEEN = "Even Keel sees no CI of this project: it has none, no profile's token reaches it, or the forge has its CI turned off."

const remoteField = { type: 'string', description: 'git remote of the CI; needed only when the project has several' }
const idField = (what: string) => ({ type: 'integer', minimum: 1, description: what })

const READ: ToolSpec[] = [
  {
    name: 'ci_runs',
    description: "CI runs (actions) of the project's branch or of a commit, with their status.",
    inputSchema: {
      type: 'object',
      properties: {
        branch: { type: 'string', description: "default: the project's main branch" },
        commit: { type: 'string', description: 'full or short sha: its runs on any branch' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_RUNS },
        remote: remoteField,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ci_jobs',
    description: 'Jobs of a CI run, with their status.',
    inputSchema: { type: 'object', properties: { run: idField('run id from ci_runs'), remote: remoteField }, required: ['run'], additionalProperties: false },
  },
  {
    name: 'ci_log',
    description: "The tail of a CI job's log.",
    inputSchema: {
      type: 'object',
      properties: { job: idField('job id from ci_jobs'), lines: { type: 'integer', minimum: 1, maximum: MAX_LINES }, remote: remoteField },
      required: ['job'],
      additionalProperties: false,
    },
  },
]

const RERUN: ToolSpec = {
  name: 'ci_rerun',
  description: "Reruns a CI run's failed jobs.",
  inputSchema: { type: 'object', properties: { run: idField('run id from ci_runs'), remote: remoteField }, required: ['run'], additionalProperties: false },
}

const DISPATCH: ToolSpec = {
  name: 'ci_dispatch',
  description: 'Starts a CI workflow (workflow_dispatch) on a branch.',
  inputSchema: {
    type: 'object',
    properties: {
      workflow: { type: 'string', description: 'file name of the workflow, e.g. ci.yml (GitLab: any, it starts a pipeline)' },
      ref: { type: 'string', description: "branch or tag; default: the project's main branch" },
      remote: remoteField,
    },
    required: ['workflow'],
    additionalProperties: false,
  },
}

/**
 * Even Keel's CI MCP server (BTN-2043, `docs/ci/layer.md`), answered in the hub's gateway: the project's CIs read with
 * the token the service already holds, so a session needs neither a token nor the CI's web page. A fix of main reads
 * and reruns; a project chat also starts workflows. A tool the caller may not use is not in its list.
 */
export class CiMcp {
  constructor(
    private readonly deps: CiMcpDeps,
    private readonly version: string,
  ) {}

  /** The reply to one JSON-RPC message; `null` for a notification or a reply of the client. */
  async handle(message: Message, scope: TasksScope): Promise<Message | null> {
    const { id, method } = message
    if (id === undefined || id === null || typeof method !== 'string') return null
    const params = typeof message.params === 'object' && message.params !== null ? (message.params as Message) : {}
    const result = (value: unknown): Message => ({ jsonrpc: '2.0', id, result: value })
    switch (method) {
      case 'initialize':
        return result({
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'even-keel-ci', version: this.version },
        })
      case 'ping':
        return result({})
      case 'tools/list':
        return result({ tools: this.tools(scope) })
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : ''
        const args = typeof params.arguments === 'object' && params.arguments !== null ? (params.arguments as Message) : {}
        try {
          return result({ content: [{ type: 'text', text: await this.call(name, args, scope) }] })
        } catch (error) {
          const text = error instanceof Refused ? error.message : englishOf(noticeOf(error))
          return result({ content: [{ type: 'text', text }], isError: true })
        }
      }
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
    }
  }

  /** The caller's tools: rerun and start only where one of the project's CIs can. */
  tools(scope: TasksScope): ToolSpec[] {
    const caller = callerOf(scope)
    if (caller === null || scope.project === null) return []
    const apis = this.deps.shown(scope.project).map((place) => place.api)
    return [
      ...READ,
      ...(apis.some((api) => api?.rerun !== undefined) ? [RERUN] : []),
      ...(caller === 'chat' && apis.some((api) => api?.dispatch !== undefined) ? [DISPATCH] : []),
    ]
  }

  /** The text of a call; what the session can act on throws `Refused`, a CI's own error its notice. */
  async call(name: string, args: Message, scope: TasksScope): Promise<string> {
    const project = scope.project
    if (project === null) throw new Refused("the CI server serves a project's sessions: its address names no project")
    if (!this.tools(scope).some((tool) => tool.name === name)) throw new Refused(`there is no tool ${name}`)
    switch (name) {
      case 'ci_runs':
        return this.runs(project, args)
      case 'ci_jobs': {
        const { api } = this.one(project, args)
        const jobs = await api.jobs(runOf(idOf(args, 'run')))
        if (jobs.length === 0) return 'The run has no jobs.'
        return jobs.map(jobLine).join('\n')
      }
      case 'ci_log': {
        const { api } = this.one(project, args)
        if (api.log === undefined) throw new Refused('this CI gives no logs through its API')
        const lines = Math.min(numberOf(args, 'lines') ?? LINES, MAX_LINES)
        const tail = logTail(await api.log(jobOf(idOf(args, 'job'))), lines)
        return tail === '' ? 'The log is empty.' : tail
      }
      case 'ci_rerun': {
        const { place } = this.one(project, args, (api) => api.rerun !== undefined)
        const run = idOf(args, 'run')
        await place.rerun(runOf(run))
        return `Rerunning the failed jobs of run ${run}.`
      }
      case 'ci_dispatch': {
        const { place } = this.one(project, args, (api) => api.dispatch !== undefined)
        const workflow = stringOf(args, 'workflow')
        const ref = optionalString(args, 'ref') ?? this.deps.branchOf(project)
        await place.dispatch(workflow, ref)
        return `Started ${workflow} on ${ref}; its run shows in ci_runs once the CI takes it.`
      }
      default:
        throw new Refused(`there is no tool ${name}`)
    }
  }

  private async runs(project: string, args: Message): Promise<string> {
    const places = this.places(project, args)
    const commit = optionalString(args, 'commit')?.toLowerCase()
    const branch = optionalString(args, 'branch') ?? (commit === undefined ? this.deps.branchOf(project) : undefined)
    const limit = Math.min(numberOf(args, 'limit') ?? RUNS, MAX_RUNS)
    const parts = await Promise.all(places.map(async ({ view, api }) => {
      const read = await api.runs(commit === undefined ? limit : COMMIT_RUNS, branch)
      const runs = commit === undefined ? read : read.filter((run) => run.commit.toLowerCase().startsWith(commit)).slice(0, limit)
      const scope = commit === undefined ? `branch ${branch}` : `commit ${commit}${branch === undefined ? '' : ` on ${branch}`}`
      const head = `${CI_TITLES[view.kind]}, remote ${view.remote} (${view.repository}), ${scope}: ${view.url}`
      return [head, ...(runs.length === 0 ? ['no runs'] : runs.map(runLine))].join('\n')
    }))
    return parts.join('\n\n')
  }

  /** The project's CIs the call names (all of them without `remote`), each with its API. */
  private places(project: string, args: Message): { place: CiPlace; view: CiPlace['view']; api: CiSource }[] {
    const shown = this.deps.shown(project).flatMap((place) => (place.api === null ? [] : [{ place, view: place.view, api: place.api }]))
    if (shown.length === 0) throw new Refused(NOT_SEEN)
    const remote = optionalString(args, 'remote')
    if (remote === undefined) return shown
    const named = shown.filter((each) => each.view.remote === remote)
    if (named.length === 0) throw new Refused(`no CI of this project is on remote ${remote}; its remotes: ${remotesOf(shown)}`)
    return named
  }

  /** The one CI a call about a run or a job goes to. */
  private one(project: string, args: Message, can: (api: CiSource) => boolean = () => true): { place: CiPlace; api: CiSource } {
    const places = this.places(project, args).filter((each) => can(each.api))
    if (places.length === 0) throw new Refused('no CI of this project can do it through its API')
    if (places.length > 1) throw new Refused(`this project has several CIs: name one by remote: ${remotesOf(places)}`)
    return places[0]!
  }
}

function callerOf(scope: TasksScope): Caller | null {
  if (scope.task === null) return 'chat'
  return getsCi(scope.task) ? 'fix' : null
}

function remotesOf(places: { view: CiPlace['view'] }[]): string {
  return places.map((each) => `${each.view.remote} (${CI_TITLES[each.view.kind]})`).join(', ')
}

function runLine(run: CiRun): string {
  const event = run.event === undefined ? '' : `, ${run.event}`
  return `run ${run.id} #${run.number} ${run.workflow}: ${run.status}${event}, ${run.commit.slice(0, 10)}, ${run.createdAt} — ${run.title}`
}

function jobLine(job: CiJob): string {
  const failedStep = job.steps?.find((step) => step.status === 'failure')
  return `job ${job.id} ${job.name}: ${job.status}${job.notTaken === true ? ', no runner took it' : ''}${failedStep === undefined ? '' : `, failed at "${failedStep.name}"`}`
}

// The adapters read only the id of a run and of a job for jobs, a log and a rerun.
function runOf(id: number): CiRun {
  return { id, number: 0, title: '', workflow: '', commit: '', status: 'failure', createdAt: '', startedAt: null, stoppedAt: null, url: '' }
}

function jobOf(id: number): CiJob {
  return { id, name: '', status: 'failure', startedAt: null, stoppedAt: null, steps: null }
}

function numberOf(args: Message, field: string): number | undefined {
  const raw = args[field]
  if (raw === undefined) return undefined
  const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Refused(`${field} must be a whole number from 1`)
  return value
}

function idOf(args: Message, field: string): number {
  const value = numberOf(args, field)
  if (value === undefined) throw new Refused(`${field} is required`)
  return value
}

function stringOf(args: Message, field: string): string {
  const value = optionalString(args, field)
  if (value === undefined) throw new Refused(`${field} must be a non-empty string`)
  return value
}

function optionalString(args: Message, field: string): string | undefined {
  const value = args[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') throw new Refused(`${field} must be a non-empty string`)
  return value.trim()
}
