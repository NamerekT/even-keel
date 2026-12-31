import { randomUUID } from 'node:crypto'
import { CLAUDE } from '../claude/name.js'
import { AccountIdentities } from '../limits/identity.js'
import { accountTie, type AccountTie } from '../limits/polls.js'
import { MachineEnd, type FolderMarks, type HubTransport } from '../link/machine.js'
import type { MachineStore } from '../link/machine-store.js'
import type { CarryTab } from '../link/tab-line.js'
import type { CarryTunnel } from '../link/tunnel.js'
import type { HookAnswer, HookRequest, MachineAbout, VersionRefusal } from '../link/protocol.js'
import { accountsHere, freeMissing } from '../machine/account-here.js'
import { NO_SIGN_IN } from '../agent/providers.js'
import { OPENCODE } from '../opencode/name.js'
import { copiesMayStart } from '../machine/brief.js'
import { foldersHere } from './folders-here.js'
import { withSpare } from './spare-folders.js'
import { sameJson } from '../machine/facts.js'
import { MachineMoves, type HeldMove } from '../machine/moves.js'
import { machineValue, setMachineValue } from '../machine/state.js'
import { MachineRecords } from '../machine/records.js'
import { CheckoutWatch } from '../machine/branch-here.js'
import { isPlain } from '../config.js'
import { HubWords } from '../machine/hub-words.js'
import { HANDOFF_EVENT, LEFTOVER_EVENT, MachineRunner, TRANSCRIPT_EVENT } from '../machine/runner.js'
import { briefAsks, factsScope, scopedDeps, type FactsScope } from '../machine/scope.js'
import { byTrial } from '../sessions/cache.js'
import type { SessionMail } from '../sessions/mail.js'
import { holdsPins, steers } from '../sessions/view-index.js'
import { appsOverLink } from './app-road.js'
import type { MachineContext } from './machine-context.js'
import { steer, toldWaiting, wireMachine } from './machine-chain.js'
import { machineLogbook, machineTasks } from './hub-mcp.js'
import { wireMachineChats } from './machine-chats.js'
import { wireMachineServices } from './machine-services.js'
import { CLONE_PROGRESS_EVENT, cloneTold, type MachineServices } from '../machine/services.js'

export interface MachineSideOptions {
  transport: HubTransport
  store: MachineStore
  /** The marks of the folders it agrees to (`docs/machines/machine-side.md`, "The folder's mark"). */
  marks?: FolderMarks
  /** What the machine tells of itself at each handshake: a machine on the network only. */
  about?: () => Promise<MachineAbout>
  /** The link's status changed. */
  changed?: (end: MachineEnd) => void
  /** The hub refused this machine's API version (BTN-1275): the machine may move itself to the hub's. */
  versionRefused?: (refusal: VersionRefusal) => void
  /** The hub of the same API asks for its build (BTN-1609): the installation's update process. */
  update?: MachineServices['update']
  /** The folders of projects of a machine elsewhere (BTN-2126). */
  roots?: MachineServices['roots']
  /** The way of a watched tab to the hub, apart from `transport` (BTN-2208): a machine elsewhere only. */
  tabs?: CarryTab
  /** The way of a tunnel to this machine's `localhost` to the hub (BTN-2365): a machine elsewhere only. */
  tunnels?: CarryTunnel
  heartbeatMs?: number
  /** The hub's brief changed: what follows it (the memory folders, BTN-1648) applies it. */
  briefed?: () => void
  /**
   * A machine of its own (BTN-1226): while the link is down it follows and guards the tasks the hub gave it, and keeps
   * the hub's last word on them and the hub's brief in its database. The hub's own machine never loses its link.
   */
  alone?: boolean
  /**
   * A task's pins here something besides this machine's sessions holds (BTN-1994): on the hub's own machine, a task
   * given to a machine elsewhere, whose pins the hub keeps for it.
   */
  pinHeld?: (project: string, task: string) => boolean
  log: (line: string) => void
}

export interface MachineSide {
  end: MachineEnd
  runner: MachineRunner
  records: MachineRecords
  /** `start` before the link's: the moves held from before are read back, and the clock of the moves alone starts. */
  moves: MachineMoves
  /** Resolves once the link went online the first time. */
  online: Promise<void>
  /** The branch of each project's folder; `start` on a machine of its own, whose folders the hub cannot read (BTN-1567). */
  checkouts: CheckoutWatch
  /** A session's hook asking the hub's page (`MachineEnd.hook`), its mail behind the words on their way there (BTN-2360). */
  hook(request: HookRequest): Promise<HookAnswer | undefined>
  /** From here the servers holding keys are reached over the link (BTN-990): once the first brief may have come. */
  throughHub(): void
  /** The machine's services as its own process has them: for the hub's own machine, past the link's checks (BTN-2726). */
  services: MachineServices
}

/** How often a machine elsewhere reads its CLI folders not added for a sign-in its hub has an account of (BTN-1568). */
const GLOBALS_OFFER_MS = 10 * 60_000
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
/** The projects of a brief's chains that run, not paused. */
const running = (active: { project: string; paused: boolean }[]): string[] => active.filter((chain) => !chain.paused).map((chain) => chain.project)

/**
 * The machine's end of the link (`docs/machines.md`): its port behind `MachineRunner`, talking to a hub through
 * `MachineEnd` over the transport given — a call in the hub's own process, HTTPS on a machine of its own (BTN-1247).
 * Nothing is connected until `end.start()`.
 */
export function wireMachineSide(machine: MachineContext, options: MachineSideOptions): MachineSide {
  const { log } = options
  if (options.alone === true) machine.account.offerGlobals(GLOBALS_OFFER_MS)
  const local = wireMachine(machine, async (snapshot) => void (await end.emit(HANDOFF_EVENT, snapshot)))
  /** Kept for one computation of the facts, which asks per project: `projectOf` scans every project's tasks. */
  let pass: Map<string, string[]> | undefined
  const passOf = (): Map<string, string[]> => {
    if (pass !== undefined) return pass
    const running = new Map<string, string[]>()
    for (const task of machine.monitor.tasks()) {
      const project = machine.projectOf(task)
      if (project !== undefined) running.set(project, [...(running.get(project) ?? []), task])
    }
    return running
  }
  /** A machine elsewhere tells its hub only what the hub asks about (BTN-1559); kept for one computation, as `pass`. */
  let scoped: FactsScope | undefined
  const scopeOf = (): FactsScope | undefined => {
    if (options.alone !== true) return undefined
    if (scoped !== undefined) return scoped
    return factsScope({ views: machine.sessions, journal: machine.journal, asked: briefAsks(machine.brief.whole), now: Date.now() })
  }
  const moves = new MachineMoves({
    local,
    emit: (type, payload) => end.emit(type, payload),
    // The launch journal is the hub's record that the machine's outbox carries (`docs/machines.md`, "Journal").
    journal: (entry) => machine.writes.add(`the launch of ${entry.task}`, records.launch(entry)),
    now: () => new Date(),
    log,
    ...(options.alone === true && {
      alone: {
        online: () => end.status().state === 'online',
        permits: (project, task) => {
          const { brief } = machine
          if (!brief.held) return true
          return brief.currentOf(task) === project && brief.active().some((chain) => chain.project === project && !chain.paused)
        },
        keep: {
          load: async () => ((await machineValue(machine.machineDb, 'moves.held')) as HeldMove[] | undefined) ?? [],
          save: (held) => machine.writes.add('the moves held', setMachineValue(machine.machineDb, 'moves.held', held)),
        },
      },
    }),
  })
  const checkouts = new CheckoutWatch({
    git: machine.git,
    projects: () => {
      const config = machine.configStore.current
      return Object.fromEntries(Object.entries(config.projects).filter(([project]) => !isPlain(config, project)))
    },
    changed: () => runner.changed(),
    log,
  })
  const identities = new AccountIdentities()
  /** The hub had a free OpenCode folder in the brief before this one: a folder removed here since is not made again. */
  let hubFree = false
  const makeFree = () => {
    const had = hubFree
    hubFree = Object.values(machine.brief.accounts()).some((wanted) => wanted.free === true)
    if (had || !hubFree || !freeMissing(machine.brief.accounts(), foldersHere(machine, identities, machine.brief.keySalt()))) return
    try {
      machine.account.add(OPENCODE, NO_SIGN_IN)
      log('accounts: a free OpenCode folder is made here, as the hub has one (EKR-170)')
    } catch (error) {
      log(`accounts: no free OpenCode folder is made here: ${messageOf(error)}`)
    }
  }
  const ownRun = (project: string, task: string): boolean => !sameJson(machine.choiceFor(project, task), machine.choiceFor(project))
  const services = wireMachineServices(machine, {
    steer: (task, session, prompt) => steer(machine, task, session, prompt),
    tell: (task, session, prompt) => toldWaiting(machine, task, session, prompt),
    restore: async ({ launches, windows, mail, warm, chats }) => {
      if (launches !== undefined) records.restore(launches)
      machine.chatSessions.restore(chats ?? [])
      machine.mailbox.restore(mail)
      if (windows !== undefined) machine.monitor.restoreWindows(windows)
      machine.keepWarm.restore(warm ?? [])
    },
    launched: async (entry) => records.launched(entry),
    cloneProgress: cloneTold((payload) => void end.emit(CLONE_PROGRESS_EVENT, payload).catch(() => {})),
    chats: wireMachineChats(machine),
    checkouts: () => checkouts.check(),
    ...(options.update !== undefined && { update: options.update }),
    ...(options.roots !== undefined && { roots: options.roots }),
    ...(options.tabs !== undefined && { tabs: options.tabs }),
    ...(options.tunnels !== undefined && { tunnels: options.tunnels }),
  })
  const runner: MachineRunner = new MachineRunner(scopedDeps({
    local,
    emit: (type, payload) => end.emit(type, payload),
    boot: randomUUID(),
    projects: () => Object.keys(machine.configStore.current.projects),
    tasks: () => {
      const sessions = new Map<string, Set<string>>()
      const of = (task: string): Set<string> => sessions.get(task) ?? sessions.set(task, new Set()).get(task)!
      for (const task of machine.monitor.tasks()) of(task)
      for (const agent of machine.agents) if (agent.name !== undefined) of(agent.name)
      for (const view of machine.sessions) of(view.task).add(view.sessionId)
      return [...sessions].map(([task, ids]) => ({ task, sessions: [...ids] }))
    },
    // Only a task with its own run can choose apart from its project (BTN-1317): a project lists thousands of tasks.
    runs: (project) => {
      const listed = machine.brief.tasksOf(project)
      return [...new Set([...listed, ...(passOf().get(project) ?? [])])]
        .filter((task) => machine.runOfTask(project, task) !== undefined && ownRun(project, task))
    },
    runsStamp: (project) => machine.brief.runsStamp(project),
    reported: (project) => machine.brief.reported(project),
    pins: (project) => machine.packages.pinsOf(project),
    model: (project, task) => machine.choiceFor(project, task).model,
    accounts: () => machine.homes.all().map((home) => home.key),
    limitsOf: (account) => machine.limits.limits(account),
    ledger: () => machine.ledger.accounts,
    sessions: () => {
      const trial = machine.configStore.current.cacheTrial
      return machine.sessions.map((view) => {
        const warm = machine.keepWarm.kept(view.sessionId, view.cache)
        const byIt = byTrial(view, trial)
        const packages = view.lamp === 'finished' || view.ended === true ? undefined : machine.liveApply.viewOf(view)
        return warm === null && !byIt && packages === undefined
          ? view
          : { ...view, ...(warm !== null && { warm }), ...(byIt && { cacheTrial: true }), ...(packages !== undefined && { packages }) }
      })
    },
    mailbox: () => Object.fromEntries(machine.sessions.flatMap((view): [string, SessionMail][] => {
      const mail = machine.mailbox.of(view.sessionId)
      const steered = steers(machine.agents, view.sessionId)
      const listens = steered || machine.mailbox.listens(view.sessionId) || machine.inboxes.knows(view.sessionId)
      return listens || mail.length > 0 ? [[view.sessionId, { listens, steers: steered, mail }]] : []
    })),
    // Read with the CLI copies the page shows, so it never sees a CLI as found there and missing here (BTN-639).
    panel: () => {
      const copies = machine.cliCopies.downloads()
      const view = machine.account.view
      return { ...view, accounts: withSpare(machine, view.accounts, identities), missing: machine.account.missingNow(), ...(Object.keys(copies).length > 0 && { copies }) }
    },
    usageOf: (account) => machine.limits.usage(account),
    owners: () => {
      const owners: Record<string, string> = {}
      for (const { sessionId } of machine.journal) {
        const key = machine.owners.of(sessionId)
        if (key !== undefined) owners[sessionId] = key
      }
      for (const agent of machine.agents) {
        const key = agent.account ?? machine.owners.of(agent.sessionId)
        if (key !== undefined) owners[agent.sessionId] = key
      }
      return owners
    },
    compactions: () => machine.monitor.compactionCounts(),
    identities: () => {
      const ties: Record<string, AccountTie> = {}
      for (const home of machine.homes.all()) {
        if (home.agent !== CLAUDE) continue
        const signed = identities.of(machine.homes.configFile(home))
        const tie = accountTie(signed, machine.account.longToken(home.key)?.account, machine.limits.pollable(home.key), machine.limits.skipped(home.key))
        if (tie !== undefined) ties[home.key] = tie
      }
      return ties
    },
    accountsHere: () => accountsHere(machine.brief.accounts(), foldersHere(machine, identities, machine.brief.keySalt()), machine.brief.links()),
    limitsPlan: (plan) => machine.limits.plan(plan),
    brief: (brief) => {
      const first = !machine.brief.received
      const changed = !sameJson(brief, machine.brief.whole)
      const before = machine.brief.whole
      const runningBefore = running(machine.brief.active())
      machine.brief.take(brief)
      // The hub's consent is the machine's too (BTN-1516): a copy it now may fetch, or the newly chosen one, starts at once.
      if (copiesMayStart(before, brief)) machine.cliCopies.resume()
      // A chain started or resumed asks its failing servers again at once, not after their backoff (BTN-1518).
      if (running(machine.brief.active()).some((project) => !runningBefore.includes(project))) machine.packages.retryProbes()
      // A machine elsewhere follows the hub's catalog of its projects' packages (BTN-1299).
      if (brief.packages !== undefined) {
        try {
          machine.packages.follow(brief.packages)
        } catch (error) {
          log(`packages: the hub's catalog was not followed: ${messageOf(error)}`)
        }
      }
      // A task cancelled or gone from the tracker gets no cleanup: its pins go here, unless a running session holds them (BTN-1994, BTN-1997).
      try {
        machine.packages.releaseDropped((project, task) => machine.brief.dropped(project, task) && !holdsPins(machine.liveView(task), machine.agents) && options.pinHeld?.(project, task) !== true)
      } catch (error) {
        log(`packages: the pins of the tasks out of the chain were not released: ${messageOf(error)}`)
      }
      if (options.alone === true && changed) machine.writes.add('the hub brief', setMachineValue(machine.machineDb, 'brief.kept', brief))
      // The projects without git are known from the first brief on: what their folders have become is read then.
      if (first) void machine.gitFound.checkAll().catch((error: unknown) => log(`git: the projects without git were not read: ${messageOf(error)}`))
      if (options.alone === true) makeFree()
      // A brief may name another folder or a project new to the machine: its branch is read with it.
      if (changed && options.alone === true) void checkouts.check()
      if (changed) options.briefed?.()
    },
    works: () => machine.works.view(),
    diffs: () => machine.works.diffs(),
    ...(options.alone === true && { checkouts: () => checkouts.view() }),
    gitFound: () => machine.gitFound.view(),
    consents: () => machine.packages.browserConsents(),
    downloads: () => machine.packages.tabDownloads(),
    moves,
    services,
    scope: (body) => machine.account.batch(() => machine.packages.pass(() => machine.choiceFor.pass(() => {
      pass = passOf()
      scoped = scopeOf()
      try {
        return body()
      } finally {
        pass = undefined
        scoped = undefined
      }
    }))),
    log,
  }, scopeOf))

  let wentOnline = (): void => {}
  const online = new Promise<void>((resolve) => (wentOnline = resolve))
  const end: MachineEnd = new MachineEnd({
    transport: options.transport,
    store: options.store,
    concurrent: true,
    snapshot: () => runner.snapshot(),
    command: (command) => runner.command(command),
    ...(options.about !== undefined && { about: options.about }),
    ...(options.marks !== undefined && { marks: options.marks }),
    ...(options.heartbeatMs !== undefined && { heartbeatMs: options.heartbeatMs }),
    ...(options.versionRefused !== undefined && { versionRefused: options.versionRefused }),
    changed: () => {
      if (end.status().state === 'online') wentOnline()
      options.changed?.(end)
    },
    log,
  })
  const records = new MachineRecords((type, payload) => end.emit(type, payload), machine.journal)
  const words = new HubWords(end, options.store, log)
  machine.tell.connect({
    record: async (type, payload) => void await end.emit(type, payload),
    leftover: (project, task, notice) => void end.emit(LEFTOVER_EVENT, { project, task, notice }).catch((error: unknown) => log(`machine: what the cleanup left on ${task} was not told: ${messageOf(error)}`)),
    transcript: (sessionId) => void end.emit(TRANSCRIPT_EVENT, { sessionId }).catch(() => {}),
    // A machine of its own has no page: its sessions' hooks ask the hub's (`HookReceiver`), and so does their mail.
    ...(options.alone === true && { mail: (task: string, sessionId: string, text: string, files: string[]) => words.send(task, sessionId, text, files) }),
    changed: () => runner.changed(),
    credentials: (project, urls) => end.credentials(project, urls),
  })
  machine.mailbox.persistWith(async (change) => {
    await records.mailbox(change)
    await runner.publish()
  })

  return {
    end,
    runner,
    records,
    moves,
    online,
    checkouts,
    services,
    hook: (request) => words.hook(request),
    throughHub: () => {
      machine.packages.throughHub({ servers: () => machine.brief.hubServers(), relay: (request) => end.mcp(request), tasks: machineTasks(machine, end), logbook: machineLogbook(machine, services.transcript, end) })
      machine.packages.appsThrough(appsOverLink(end))
    },
  }
}
