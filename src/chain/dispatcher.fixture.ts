import type { EventDraft } from '../event-log/model.js'
import type { FinishOutcome } from '../git/types.js'
import type { MachineMainPort, MachinePort } from '../machine/port.js'
import { textNotice, type Notice } from '../notice/notice.js'
import type { ProjectFolder } from '../projects/folders.js'
import type { PackagesHeld } from '../state.js'
import { fakeTask } from '../tracker/fixture.js'
import type { Task, TaskStatus } from '../tracker/model.js'
import { Dispatcher, emptyChainState, type ChainState, type LaunchEntry } from './dispatcher.js'
import type { ChainMachines, DispatcherDeps, LimitsWait, MainCheckDeps, ModelWeekHold, PlacingDeps, PullCleanup, ReviewDeps, UnchangedDeps } from './model.js'
import { DEFAULT_QUIET, type QuietWaits } from './quiet.js'
import type { AccountNow, HandoffSession, LimitedSession } from './relay.js'
import { DEFAULT_RULES, type ChainRules } from './rules.js'
export const backlog: TaskStatus = { name: 'Backlog', category: 'UnStarted' }
export const review: TaskStatus = { name: 'In Review', category: 'Active' }
export const todo: TaskStatus = { name: 'Todo', category: 'ToDo' }
export const active: TaskStatus = { name: 'In Progress', category: 'Active' }
export const done: TaskStatus = { name: 'Done', category: 'Won' }
export const canceled: TaskStatus = { name: 'Canceled', category: 'Lost' }

export const task = (id: string, status: TaskStatus = todo, ...blockedBy: string[]): Task => fakeTask(id, { status, blockedBy })

/** Puts a chain into the state the dispatcher itself sets after an error. */
export function pause(dispatcher: Dispatcher, project: string): void {
  const chain = dispatcher.state.active.find((candidate) => candidate.project === project)
  if (chain === undefined) throw new Error(`no active chain ${project}`)
  chain.paused = true
  dispatcher['changed']()
}

export interface SetupOptions {
  state?: ChainState
  failLaunch?: string
  /** Launch errors by task; the test deletes an entry to let the next attempt through. */
  refuse?: Record<string, Error>
  live?: Record<string, string>
  projects?: string[]
  parallel?: number
  /** The projects' priorities (BTN-2665); a project not named has the default. The test may change them. */
  priority?: Record<string, number>
  /** The projects with "Wait for new tasks" on (BTN-2666). The test may change them. */
  awaits?: Set<string>
  blocked?: string | Notice | DispatcherDeps['blocked']
  modelRefusal?: MachinePort['modelRefusal']
  failedLaunch?: DispatcherDeps['failedLaunch']
  modelBlock?: MachinePort['modelBlock']
  limited?: Record<string, LimitedSession>
  overage?: MachinePort['overage']
  account?: AccountNow
  accountAt?: (account: string, at: string) => string | null
  failRelay?: boolean
  reply?: MachinePort['reply']
  failStop?: boolean
  /** Why the account of the task's session refuses an answer; `limitReset` and `blocked` are the selected account's. */
  sessionBlock?: MachinePort['sessionBlock']
  limitReset?: string | null
  /** The limit's reset by task, ahead of `limitReset`: with machines, the one of the machine the task is bound to. */
  limitResetOf?: (project: string, task: string) => string | null
  limitResetAfter?: (account: string, at: string, text?: string) => string | null
  limitReopenedAt?: (account: string, at: string, resetsAt: string, project: string, task: string) => string | null
  /** The model's own week used up on the account the task would start on (BTN-816). */
  modelWeek?: ModelWeekHold | null
  /** The account has not answered its first limits poll; absent — it has. */
  limitsUnread?: LimitsWait
  /** The tasks whose machine has not read the hub's task runs yet (BTN-1914); the set may change during the test. */
  runsUnread?: Set<string>
  /** Projects whose set of packages has a problem that holds the chain. */
  packagesBlocked?: Set<string>
  /** What holds them (`MachinePort.packagesHeld`); absent — the port does not tell. */
  packagesHeld?: PackagesHeld
  /** Brief is off and no package brings the tracker's MCP server. */
  trackerBlock?: Notice
  /** Why a user's Start does not go by the project's task list (BTN-830). */
  listBlock?: (project: string) => Notice | undefined
  /** A package of the set is not installed, failed to install or lacks a key. */
  packagesPause?: Notice
  /** Whether the service has read its account folders since its start; absent — it has. */
  accountsRead?: boolean
  /** Whether the monitor has read the sessions since the service's start; absent — it has. */
  sessionsRead?: boolean
  /** The tasks whose machine has not read its sessions since the hub's start (BTN-1610); the set may change during the test. */
  unread?: Set<string>
  busy?: Set<string>
  silentSince?: Record<string, string>
  waiting?: Set<string>
  /** Tasks whose session waits on a permission dialog with no question on the page. */
  unaskedDialog?: Set<string>
  /** Sessions whose turn has ended while their own background command runs: busy and mid-turn to the chain. */
  shell?: Set<string>
  /** The open `AskUserQuestion` of a task's session, by task. */
  asked?: Record<string, string>
  /** Tasks whose open question is a tool call waiting to be approved. */
  approving?: Set<string>
  unattended?: boolean
  located?: Partial<HandoffSession>
  finish?: (task: string) => FinishOutcome
  /** What a sync of main out of a cleanup gives, by project; absent — it goes through. */
  sync?: (project: string) => Notice | null
  /** What a later try at a branch on the remote gives; absent — it goes through. */
  dropRemote?: (branch: string) => Notice | null
  /** By project, or by the id prefix of a feed's tasks. */
  rules?: Record<string, ChainRules>
  fillMilestone?: boolean
  /** The `landingHold` setting of every project; absent — on, as the default. */
  landingHold?: boolean
  /** The waits of unattended mode of every project (BTN-2462), read on every step; absent — the default. */
  quiet?: QuietWaits
  /** The saved milestone order by project (BTN-792), read on every `setTasks`; none — automatic. */
  milestoneOrder?: Record<string, string[]>
  /** The status moves reject, as the service's never do. */
  failMove?: boolean
  main?: MainCheckDeps & MachineMainPort
  reviews?: ReviewDeps
  unchanged?: UnchangedDeps
  /** What the task's folder has beyond main; absent — as `unchanged` says, else nothing. */
  changes?: MachinePort['changes']
  /** The tasks' own machines, for a `CHANGE MACHINE:` line (BTN-2513). */
  placing?: PlacingDeps
  /** PR mode without the review's deps; `reviews` turns it on too. */
  pullRequests?: boolean
  /** Every project is one without git (BTN-883). */
  plain?: boolean
  /** The machines of the chain's pull (BTN-993); absent — the own machine alone. */
  machines?: ChainMachines
  /** The landing of a session's merge (BTN-1581); absent — a merge counts as landed. */
  land?: MachinePort['land']
  /** The fast-forward of a machine's main after another one pushed (BTN-1583). */
  forward?: MachinePort['forward']
  landingWaitMs?: number
  /** The task's own commits the checkout's main has (BTN-1834); absent — none, or one when `land` is given: the session merged. */
  merged?: MachinePort['merged']
  /** Every project continues a turn a restart broke off by itself (BTN-1970). */
  continueCutOff?: boolean
}

const MERGE_COMMIT = 'f'.repeat(40)

/** The machines of the chain's pull for a test: `own` first, every one serving every project, each task free to bind. */
export function fakeMachines(
  capacities: Record<string, number>,
  options: {
    width?: Record<string, number>
    runs?: ChainMachines['runs']
    held?: Record<string, string>
    serves?: ChainMachines['serves']
    gone?: Set<string>
    /** The machines off the link now (BTN-1583); the set may change during the test. */
    offline?: Set<string>
    /** The machines moving to the hub's build now (BTN-1925); the set may change during the test. */
    updating?: Set<string>
    /** The switch "Go on where a limit is left" (BTN-996). */
    switchOnLimit?: boolean
    hasLimit?: ChainMachines['hasLimit']
    /** The projects with "Lanes by component" on (BTN-1273). */
    componentLanes?: string[]
  } = {},
) {
  const bound: Record<string, string> = { ...options.held }
  const listed = { ...capacities }
  /** The tasks given past a limit, `<task>: <from> → <to>`. */
  const limitMoves: string[] = []
  const machines: ChainMachines = {
    own: () => Object.keys(capacities)[0]!,
    list: () => Object.entries(listed).map(([id, capacity]) => ({ id, capacity })),
    serves: options.serves ?? (() => true),
    width: (project) => options.width?.[project] ?? 1,
    componentLanes: (project) => options.componentLanes?.includes(project) === true,
    holder: (_project, task) => bound[task],
    runs: options.runs ?? (() => true),
    gone: (machine) => options.gone?.has(machine) === true,
    online: (machine) => options.offline?.has(machine) !== true,
    updating: (machine) => options.updating?.has(machine) === true,
    bind: (_project, task, machine) => {
      bound[task] = machine
    },
    switchOnLimit: () => options.switchOnLimit === true,
    hasLimit: options.hasLimit ?? (() => true),
    limitMoved: (_project, task, from, to) => limitMoves.push(`${task}: ${from} → ${to}`),
  }
  return { machines, bound, listed, limitMoves }
}

export function setup(options: SetupOptions = {}) {
  let projects = options.projects ?? ['ABC', 'XYZ', 'DEF']
  let folders: ProjectFolder[] = []
  const busy = options.busy ?? new Set<string>()
  const shell = options.shell ?? new Set<string>()
  const waiting = options.waiting ?? new Set<string>()
  const live: Record<string, string> = options.live ?? {}
  const clock = { now: new Date('2026-09-26T12:00:00Z') }
  const account: AccountNow = options.account ?? { id: 'john@example.com', ready: true }
  const limited: Record<string, LimitedSession> = options.limited ?? {}
  const handoffs: Record<string, HandoffSession> = {}
  const relays: { kind: string; task: string; sessionId: string; prompt?: string; workdir?: string; reason?: string; stopped?: true }[] = []
  const launched: string[] = []
  const fixes: { project: string; name: string; report: string; reran?: boolean }[] = []
  const carries: { project: string; name: string; report: string }[] = []
  /** The release commits each project's branch has, `<project>/<commit>`. */
  const carried = new Set<string>()
  const stopped: string[] = []
  const tried: string[] = []
  const refuse = options.refuse ?? {}
  const log: string[] = []
  const finished: string[] = []
  const synced: string[] = []
  /** The later tries at branches on the remote, `<project> <branch> <remote>`. */
  const dropped: string[] = []
  /** The cleanups after tasks with a pull request, by task. */
  const pulled: Record<string, PullCleanup> = {}
  /** The text each launch carried at the end of its prompt, by task. */
  const extras: Record<string, string> = {}
  const saved: ChainState[] = []
  const journal: LaunchEntry[] = []
  const events: EventDraft[] = []
  const recorded: { task: string; outcome: FinishOutcome | 'away' }[] = []
  /** The status moves asked for, `<when>/<task>`. */
  const moves: string[] = []
  /** What a read of the tracker out of turn (`refresh`) hands over, by project; none — the tracker does not answer. */
  const tracker: Record<string, Task[]> = {}
  const refreshed: string[] = []
  /** The kept answers given back to the chat. */
  const returned: { project: string; task: string; sessionId: string; text: string; files: string[] }[] = []
  let counter = 0
  const capacity = { parallel: options.parallel ?? 1 }
  const state = options.state ?? emptyChainState()
  if (options.unattended !== undefined) state.unattended = options.unattended
  const dispatcher = new Dispatcher(state, {
    machine: {
      launch: async (project, id, extra) => {
        tried.push(`${project}/${id}`)
        if (extra !== undefined) extras[id] = extra
        if (id === options.failLaunch) throw new Error(`claude: could not start ${id}`)
        if (refuse[id] !== undefined) throw refuse[id]
        launched.push(`${project}/${id}`)
        return { sessionId: `session-${++counter}` }
      },
      liveSession: (id) => live[id],
      lastSession: (project, id) => journal.findLast((entry) => entry.project === project && entry.task === id)?.sessionId,
      modelRefusal: options.modelRefusal,
      modelBlock: options.modelBlock,
      busy: (id) => busy.has(id) || shell.has(id) || waiting.has(id),
      unaskedDialog: (id) => options.unaskedDialog?.has(id) === true,
      silentSince: (id) => options.silentSince?.[id] ?? null,
      midTurn: (id) => (busy.has(id) || shell.has(id)) && !waiting.has(id),
      shell: (id) => shell.has(id),
      asked: (id) => options.asked?.[id] ?? null,
      approving: (id) => options.approving?.has(id) === true,
      limited: (id) => limited[id],
      overage: options.overage,
      handoff: (id) => handoffs[id],
      locate: async (session) => ({ ...session, ...options.located }),
      account: () => account,
      accountAt: options.accountAt ?? (() => account.id),
      limitReset: (project, id) => (id === undefined ? undefined : options.limitResetOf?.(project, id)) ?? options.limitReset ?? null,
      limitResetAfter: options.limitResetAfter ?? (() => options.limitReset ?? null),
      limitReopenedAt: options.limitReopenedAt ?? (() => null),
      modelWeek: () => options.modelWeek ?? null,
      limitsUnread: () => options.limitsUnread,
      runsUnread: (_project, id) => options.runsUnread?.has(id) === true,
      packagesBlocked: (project) => options.packagesBlocked?.has(project) ?? false,
      packagesHeld: (project) => (options.packagesBlocked?.has(project) === true ? options.packagesHeld : undefined),
      packagesPause: () => options.packagesPause,
      accountsRead: () => options.accountsRead ?? true,
      sessionsRead: (id) => (id === undefined || options.unread?.has(id) !== true) && (options.sessionsRead ?? true),
      resume: async (_task, session) => {
        relays.push({ kind: 'resume', task: '', sessionId: session.sessionId, ...(session.stopped && { stopped: true }) })
        return session.sessionId
      },
      reply: options.reply ?? (async (id, session, prompt) => {
        relays.push({ kind: 'reply', task: id, sessionId: session.sessionId, prompt })
        return session.sessionId
      }),
      relay: async (id, session, prompt, reason) => {
        if (options.failRelay) throw new Error(`claude: could not stop ${session.agentId}`)
        relays.push({ kind: 'relay', task: id, sessionId: session.sessionId, prompt, workdir: session.workdir, reason, ...(session.stopped && { stopped: true }) })
        return `session-${++counter}`
      },
      launchFix: async (project, name, report, reran) => {
        if (name === options.failLaunch) throw new Error(`claude: could not start ${name}`)
        launched.push(`${project}/${name}`)
        fixes.push({ project, name, report, ...(reran === true ? { reran } : {}) })
        return `session-${++counter}`
      },
      launchCarry: async (project, name, report) => {
        launched.push(`${project}/${name}`)
        carries.push({ project, name, report })
        return `session-${++counter}`
      },
      carried: async (project, commit) => carried.has(`${project}/${commit}`),
      stop: async (session) => {
        if (options.failStop) throw new Error(`claude: could not stop ${session.agentId}`)
        stopped.push(session.sessionId)
      },
      finish: async (project, id, pull) => {
        finished.push(`${project}/${id}`)
        if (pull !== undefined) pulled[id] = pull
        return options.finish?.(id) ?? { warnings: [], syncError: null }
      },
      sync: async (project, machine) => {
        synced.push(machine === undefined ? project : `${project}@${machine}`)
        return options.sync?.(project) ?? null
      },
      dropRemoteBranch: async (project, branch, remote) => {
        dropped.push(`${project} ${branch} ${remote}`)
        return options.dropRemote?.(branch) ?? null
      },
      launchBlock: () => undefined,
      sessionBlock: options.sessionBlock ?? (() => undefined),
      trackerMissing: () => undefined,
      changes: options.changes ?? ((project, workdir) => options.unchanged?.changes(project, workdir) ?? Promise.resolve({ ahead: 0, files: 0 })),
      // PR mode's opening comes whole with `reviews`.
      pushPull: async () => null,
      head: async () => null,
      prepare: async () => {},
      reportedTree: () => null,
      tree: async () => null,
      checkMain: async () => ({ state: 'green' }),
      merged: options.merged ?? (async () => (options.land === undefined ? [] : [MERGE_COMMIT])),
      runAfterGreen: async () => ({ state: 'done' }),
      history: async () => ({ commits: [], greens: [] }),
      ...(options.land !== undefined && { land: options.land }),
      ...(options.forward !== undefined && { forward: options.forward }),
      ...options.main,
    },
    projects: () => projects,
    saveProjectOrder: (order) => { projects = order },
    projectFolders: () => folders,
    saveProjectFolders: (next) => { folders = next },
    parallel: () => capacity.parallel,
    priority: (project) => options.priority?.[project] ?? 1000,
    waitsForTasks: (project) => options.awaits?.has(project) === true,
    fillsMilestone: () => options.fillMilestone ?? false,
    landingHold: () => options.landingHold ?? true,
    quiet: () => options.quiet ?? DEFAULT_QUIET,
    milestoneOrder: (project) => options.milestoneOrder?.[project] ?? [],
    rules: (project, task) => (task === undefined ? undefined : options.rules?.[task.slice(0, task.lastIndexOf('-'))]) ?? options.rules?.[project] ?? DEFAULT_RULES,
    blocked: (project, id, machine) => {
      const blocked = options.blocked
      if (typeof blocked === 'function') return blocked(project, id, machine)
      return typeof blocked === 'string' ? textNotice(blocked) : blocked
    },
    save: (state) => saved.push(structuredClone(state)),
    journal: (entry) => journal.push(entry),
    event: (draft) => events.push(draft),
    recordClosed: (_project, task, outcome) => recorded.push({ task, outcome }),
    moveStatus: async (_project, id, when) => {
      moves.push(`${when}/${id}`)
      if (options.failMove) throw new Error(`tracker: could not move ${id}`)
    },
    now: () => clock.now,
    trackerBlock: () => options.trackerBlock,
    ...(options.listBlock === undefined ? {} : { listBlock: options.listBlock }),
    promptLanguage: () => 'ru',
    mainBranch: () => 'main',
    refresh: async (project) => {
      refreshed.push(project)
      const tasks = tracker[project]
      if (tasks !== undefined) dispatcher.setTasks(project, tasks)
    },
    giveBack: (project, id, sessionId, { text, files }) => returned.push({ project, task: id, sessionId, text, files }),
    log: (message) => log.push(message),
    ...(options.failedLaunch === undefined ? {} : { failedLaunch: options.failedLaunch }),
    ...(options.main === undefined ? {} : { main: options.main }),
    ...(options.reviews === undefined ? {} : { reviews: options.reviews, pullRequests: () => true }),
    ...(options.unchanged === undefined ? {} : { unchanged: options.unchanged }),
    ...(options.placing === undefined ? {} : { placing: options.placing }),
    ...(options.pullRequests === true ? { pullRequests: () => true } : {}),
    ...(options.plain === true ? { plain: () => true } : {}),
    ...(options.machines === undefined ? {} : { machines: options.machines }),
    ...(options.landingWaitMs === undefined ? {} : { landingWaitMs: options.landingWaitMs }),
    ...(options.continueCutOff === true ? { continueCutOff: () => true } : {}),
  })
  return {
    dispatcher,
    projectOrder: () => projects,
    projectFolders: () => folders,
    launched,
    fixes,
    carries,
    carried,
    stopped,
    live,
    tried,
    refuse,
    log,
    finished,
    synced,
    dropped,
    pulled,
    extras,
    saved,
    journal,
    events,
    recorded,
    moves,
    clock,
    account,
    limited,
    handoffs,
    relays,
    busy,
    shell,
    waiting,
    capacity,
    tracker,
    refreshed,
    returned,
  }
}
