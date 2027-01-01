import { headerLevels, inheritedLevels } from '../account/header-levels.js'
import type { AccountView } from '../account/model.js'
import { AGENTS } from '../agent/adapters.js'
import { outdatedDaemonView } from '../agent/versions.js'
import { archivedShown, withClosedAt } from '../chain/archive.js'
import { archivePage } from '../chain/archive-pages.js'
import { outsideArchivePage, outsideTasks } from '../chain/outside.js'
import { fixEpisodes, journalSessions, launchDays, withSessionFacts, type TaskSession } from '../chain/launches.js'
import { spentLimit } from '../chain/limitNotice.js'
import { projectPulses } from '../chats/pulse.js'
import { ciViews } from '../ci/wiring.js'
import { idPrefixOf, projectLabels, readerIds, runSettings } from '../config.js'
import { machinesPortOf } from '../link/address.js'
import { DEMO_ACCOUNT } from '../demo/model.js'
import { slowBuilds, type Part } from '../diagnostics/build-parts.js'
import { liveTarget } from '../dictation/live.js'
import { recordingTarget } from '../dictation/transcribe.js'
import { gitSetup } from '../git/setup.js'
import { hulyClient } from '../huly/client.js'
import { stepJobs } from '../jobs/runner.js'
import type { ArchivePage, EvenKeelState, OutsideTask, SessionView, TaskHistory } from '../state.js'
import { lostNotice } from '../storage/postgres-read.js'
import { isOpen, type Task } from '../tracker/model.js'
import { RAN_SHOWN_MS } from '../tracker/start.js'
import { runOf } from './demo.js'
import { folderedProjects } from '../projects/folders.js'
import type { SessionReads } from '../machine/page.js'
import { launchErrorOf } from '../sessions/launch-error.js'
import { placeOf } from '../machine/choice.js'
import { pinnable, pinWaits, projectMachines } from '../machine/pins.js'
import { hubSystems } from './task-place.js'
import { queueWaits } from '../machine/queue-wait.js'
import type { HostingContext } from './hosting.js'
import { inContainer } from '../locations.js'
import { kindOf } from '../link/kinds.js'
import { recentHistory } from './page-history.js'
import { missingModels } from './missing-models.js'
import { runLevelsView } from './run-levels.js'
import { openCodeMovePlaces } from '../opencode/move-places.js'
import { stateTasks } from './state-tasks.js'
import type { TaskRun } from '../sessions/runs.js'

/** The hub's own machine as its icon shows it (BTN-1595): the hub's process knows its system and container itself. */
const OWN_KIND = kindOf({ os: process.platform, container: inContainer })

export function wireGetState(ctx: HostingContext): () => EvenKeelState {
  // The machine's sessions and accounts come from the hub's mirror (`docs/machines/pool.md`, "The mirror"), never its objects.
  const machine = ctx.machineLink.page
  const panel = (): AccountView => ({ ...(machine.panel() ?? EMPTY_PANEL), active: ctx.activeAccount() })
  const timed = slowBuilds('state', (line) => console.log(line))
  // What several fields read is built once per build (BTN-2068); the parts that may cost are timed (`slowBuilds`).
  const read = (part: Part) => {
    const projects = Object.keys(ctx.configStore.current.projects)
    return {
      projects,
      shown: part('tasks', () => new Map(projects.map((project) => [project, shownTasks(ctx, project)]))),
      runs: part('runs', () => projectRuns(ctx)),
      views: part('trackers', () => ctx.trackers.views()),
      readers: ctx.readers(),
      shared: runSettings(ctx.configStore.current, undefined),
      answers: ctx.dispatcher.heldAnswers(),
    }
  }
  const view = (
    part: Part,
    orders: ReturnType<HostingContext['dispatcher']['orders']>,
    accounts: AccountView,
    { projects, shown, runs, views, readers, shared, answers }: ReturnType<typeof read>,
  ): EvenKeelState => ({
    protection: ctx.protectionAudit.view,
    intakeTemplates: ctx.intakeTemplateHits,
    startedAt: ctx.startedAt,
    ...(ctx.machineLink.hubCommit !== null && { hubCommit: ctx.machineLink.hubCommit }),
    platform: process.platform,
    ...folderedProjects(ctx.projectOrder, ctx.projectFolders, Object.keys(ctx.configStore.current.projects)),
    projectKeys: ctx.configStore.current.keys,
    projectLabels: projectLabels(ctx.configStore.current),
    taskPrefixes: Object.fromEntries(Object.keys(ctx.configStore.current.keys).map((project) => [project, idPrefixOf(ctx.configStore.current, project)])),
    formerPrefixes: ctx.formerNames.prefixes(),
    demo: ctx.demo.view(),
    config: ctx.configStore.view(ctx.lockedReaders()),
    branchDrift: ctx.branches.view(),
    machineDrift: ctx.branches.machineDrift(),
    chain: {
      // The page names each lane's machine: one on the own machine gets its id too.
      active: ctx.dispatcher.state.active.map((lane) => {
        const spent = lane.current === null ? null : spentLimit({ machine: ctx.machineLink.port }, lane.project, lane.current.task)
        return { ...lane, ...(lane.machine === undefined && { machine: ctx.machineLink.machines.own() }), ...(spent !== null && { spent }) }
      }),
      parallel: ctx.configStore.current.parallel,
      queue: ctx.dispatcher.state.queue,
      ...part('awaiting', () => {
        const awaiting = ctx.dispatcher.awaiting()
        return awaiting.length > 0 ? { awaiting } : {}
      }),
      projects: orders,
      skipped: ctx.dispatcher.state.skipped,
      leftovers: ctx.dispatcher.state.leftovers,
      landings: ctx.dispatcher.landingFacts(),
      ...(Object.keys(answers).length > 0 && { answers }),
    },
    tasks: stateTasks(projects, shown),
    archiveMore: part('archiveMore', () => archiveMore(ctx, views, shown)),
    runs,
    ...runLevelsView(ctx),
    missingModels: part('missingModels', () => missingModels(ctx, runs)),
    ...part('modelNames', () => {
      const wants = [...ctx.configStore.current.profiles, ...projects.flatMap((project) => Object.values(runs[project] ?? {}))]
      return { modelNames: ctx.modelNames.links(wants), modelLacks: ctx.modelNames.lacks(wants) }
    }),
    parents: Object.fromEntries(projects.flatMap((project) => {
      const parents = ctx.parentsByProject.get(project)
      return parents === undefined ? [] : [[project, parents]]
    })),
    sessions: part('sessions', () => pageSessions(ctx)),
    limits: machine.limits(ctx.activeAccount()),
    usage: machine.usage(ctx.activeAccount()),
    account: {
      ...accounts,
      // The demo's account is no account of the person's: the accounts' lists and pickers never show it (BTN-776).
      accounts: accounts.accounts.filter((entry) => entry.key !== DEMO_ACCOUNT),
      headerLevels: part('levels', () => Object.fromEntries(projects.map((project) => [project, headerLevels({
        shared,
        project: runOf(ctx, project),
        runOf: (task) => ctx.runOfTask(project, task),
        tasks: ctx.tasksByProject.get(project) ?? [],
        order: orders[project]?.order ?? [],
        current: ctx.dispatcher.state.active.find((chain) => chain.project === project)?.current ?? null,
        holding: [...(ctx.dispatcher.state.skipped[project] ?? []), ...(orders[project]?.waiting ?? [])],
        sessionAccount: (sessionId) => machine.ownerOf(sessionId),
        hasAccount: (provider, key) => machine.hasAccount(provider, key),
      })]))),
      inheritedLevels: part('levels', () => Object.fromEntries(projects.map((project) => [project, inheritedLevels({
        shared,
        project: runOf(ctx, project),
        hasAccount: (provider, key) => machine.hasAccount(provider, key),
      })]))),
    },
    trackers: views.map((view) => {
      const moveFailures = Object.fromEntries(view.projects.flatMap((reader) => {
        const failures = ctx.statusMover.failures(reader)
        return failures.length === 0 ? [] : [[reader, failures]]
      }))
      return Object.keys(moveFailures).length === 0 ? view : { ...view, moveFailures }
    }),
    trackerUrls: {
      default: ctx.trackers.setupOf(null)?.issueUrl(null) ?? null,
      projects: Object.fromEntries(Object.keys(readers.projects).map((reader) => [idPrefixOf(readers, reader), ctx.trackers.setupOf(reader)?.issueUrl(reader) ?? null])),
      pages: Object.fromEntries(Object.keys(readers.projects).map((reader) => [reader, ctx.trackers.setupOf(reader)?.projectUrl?.(reader) ?? null])),
    },
    ci: ciViews(ctx.ciWatches, (project, view) => ctx.runnerRetries.viewOf(project, view)),
    mainCi: Object.fromEntries([...ctx.ciWatches.byProject.keys()].flatMap((project) => {
      const main = ctx.dispatcher.main?.view(project)
      return main === undefined ? [] : [[project, main]]
    })),
    remotes: ctx.remotes.view,
    sameRepository: Object.fromEntries(
      Object.keys(ctx.remotes.repositories).map((project) => [project, Object.keys(ctx.remotes.repositories).filter((other) => other !== project && ctx.sameRepositoryOf(project, other))]),
    ),
    pullReadiness: Object.fromEntries(
      Object.entries(ctx.remotes.urls)
        .filter(([project]) => ctx.configStore.current.projects[project] !== undefined)
        .map(([project, urls]) => {
          const ready = ctx.pullReadinessOf(project, urls)
          return [project, 'notice' in ready ? ready.notice : null]
        }),
    ),
    launches: part('launches', () => launchDays(ctx.launches, new Date(), ctx.LAUNCH_CHART_DAYS, (project) => ctx.configStore.current.keys[project] !== undefined)),
    // Without what a machine tells of each: that is asked only for the runs `recentHistory` keeps (BTN-2810).
    taskSessions: part('taskSessions', () => journalSessions(ctx.launches, ctx.machineLink.sessions.sessions())),
    fixes: part('fixes', () => fixEpisodes(ctx.launches).episodes),
    works: machine.works(),
    diffs: machine.diffs(),
    context: ctx.configStore.current.context,
    configError: ctx.configStore.error ?? ctx.listenError,
    packages: ctx.packages.view(),
    secrets: ctx.secrets.view(),
    profiles: ctx.profiles.view(),
    language: ctx.configStore.current.language,
    unattended: ctx.dispatcher.state.unattended,
    trimTools: ctx.dispatcher.state.trimTools,
    showTests: { home: ctx.configStore.current.homeShowTests, stats: ctx.configStore.current.statsShowTests },
    tally: ctx.tallyMode(),
    tallyHealth: ctx.tally.health(),
    dictation: recordingTarget(process.env) !== undefined,
    dictationLive: liveTarget(process.env) !== undefined,
    hulyClient: hulyClient.view(),
    updates: { ...ctx.releasesView(), ...ctx.updater.view() },
    backup: ctx.backups.view(),
    databaseLost: lostNotice(ctx.stateDb.link?.view()),
    stateDb: ctx.stateDb.link === undefined ? 'local' : 'server',
    memoryMirror: ctx.memory.mirrorView(),
    configConflicts: ctx.memory.configConflicts((id) => ctx.machineLink.network.names()[id]),
    pulse: part('pulse', () => projectPulses(projects, ctx.projectChats.list(), (project) => ctx.projectChats.archivedAt(project), ctx.launches)),
    noticesDismissed: ctx.dismissedNotices,
    hotkeys: ctx.browserHotkeys,
    leakChoices: Object.fromEntries(Object.keys(ctx.configStore.current.projects).flatMap((project) => {
      const choices = ctx.leakChoices.of(project)
      return choices.length === 0 ? [] : [[project, choices]]
    })),
    siteHint: { ports: [ctx.listen.port, ctx.mcpPort, machinesPortOf(process.env)], offers: ctx.siteOffers.all() },
    cliVersions: [...ctx.cliVersions.view(), ...ctx.daemons.outdated().map((daemon) => outdatedDaemonView(daemon, AGENTS[daemon.agent]!.title))],
    cliCopies: Object.fromEntries(Object.entries(ctx.cliCopies.view()).map(([name, copy]) => [name, { ...copy, installed: ctx.cliVersions.installedOf(name) }])),
    cliChecks: ctx.cliChecks.view(),
    git: gitSetup.view(),
    gitFound: machine.gitFound(),
    machineSignIns: ctx.machineLink.network.signIns(),
    openCodeMoves: openCodeMovePlaces([
      { name: ctx.machineLink.network.names()[ctx.machineLink.machines.own()] ?? '', online: true, panel: machine.panel() },
      ...ctx.machineLink.network.openCodeSources(),
    ]),
    signIns: ctx.signIns.cards(),
    secretRequests: ctx.secretRequests.cards(),
    browserConsents: ctx.machineLink.consents.cards(),
    keptSecrets: ctx.keptSecrets.all(),
    machineRequests: ctx.machineLink.requests.waiting(),
    machineNames: ctx.machineLink.network.names(),
    machineRevoked: ctx.machineLink.network.revokedAt(),
    liveMachines: ctx.machineLink.network.live(),
    machineColors: ctx.machineLink.network.colors(),
    machineKinds: { ...ctx.machineLink.network.kinds(), [ctx.machineLink.machines.own()]: OWN_KIND },
    ownMachine: ctx.machineLink.machines.own(),
    stranded: ctx.machineLink.reassigner.stranded(),
    pools: Object.fromEntries(Object.keys(ctx.configStore.current.projects).map((project) => [
      project,
      pinnable(ctx.machineLink.network.poolOf(project), ctx.machineLink.network.live(), ctx.machineLink.own()),
    ])),
    projectMachines: Object.fromEntries(Object.keys(ctx.configStore.current.projects).map((project) => {
      const { network, own } = ctx.machineLink
      return [project, projectMachines(network.listedOf(project), network.poolOf(project), network.live(), own())]
    })),
    pinWaits: Object.fromEntries(Object.keys(ctx.configStore.current.projects).flatMap((project) => {
      const runs = ctx.runsOfProject(project)
      const pins = Object.fromEntries((ctx.tasksByProject.get(project) ?? []).flatMap((task) => {
        const { choice, own } = placeOf(runs[task.id], task)
        // A closed task keeps its component and waits for nothing.
        return choice.length === 0 || !isOpen(task.status) ? [] : [[task.id, { choice, inherited: !own }]]
      }))
      if (Object.keys(pins).length === 0) return []
      const waits = pinWaits(project, pins, ctx.dispatcher.state, ctx.machineLink.machines, hubSystems(ctx.machineLink.network, ctx.machineLink.own()))
      return Object.keys(waits).length === 0 ? [] : [[project, waits]]
    })),
    jobs: stepJobs.view(),
    mailbox: ctx.machineLink.sessions.mailbox(),
    changelogs: ctx.changelogs.writtenTasks(),
    forwards: ctx.forwards.view(),
    eventLog: [...ctx.eventLog.entries],
    notify: ctx.notify.view(),
  })
  return () => timed((part) => {
    const state = view(part, part('orders', () => ctx.dispatcher.orders()), part('panel', panel), read(part))
    const current = ctx.dispatcher.state.active.flatMap((chain) => (typeof chain.current?.sessionId === 'string' ? [chain.current.sessionId] : []))
    const recent = part('recent', () => recentHistory({ ...state, current }, new Date()))
    const runsShown = part('taskSessions', () => withMachineFacts(recent.taskSessions, ctx.machineLink.sessions))
    const waits = part('queueWaits', () => queueWaits(ctx.dispatcher.state, ctx.machineLink.machines, state.stranded ?? {}, state.machineNames ?? {}))
    return { ...state, ...recent, taskSessions: runsShown, ...(Object.keys(waits).length > 0 && { queueWaits: waits }) }
  })
}

/** The runs of the projects' tasks (`state.runs`); a project without any has no key. */
function projectRuns(ctx: HostingContext): Record<string, Record<string, TaskRun>> {
  return Object.fromEntries(Object.keys(ctx.configStore.current.projects).flatMap((project) => {
    const runs = ctx.runsOfProject(project)
    return Object.keys(runs).length === 0 ? [] : [[project, runs]]
  }))
}

/**
 * The project's tasks the page gets: those its readers read, and the archive's lately closed ones they no longer give
 * — neither among the tasks nor among the parents, where a closed task that got subtasks has its row (BTN-1917). A closed
 * one its tracker does not date takes the chain's close (`withClosedAt`, BTN-1973).
 */
function shownTasks(ctx: HostingContext, project: string): Task[] {
  const listed = ctx.tasksByProject.get(project) ?? []
  const given = [...listed, ...(ctx.parentsByProject.get(project) ?? [])]
  const readers = readerIds(ctx.configStore.current, project)
  const merged = (task: string) => readers.map((reader) => ctx.mergeMarks.closedAt(reader, task)).find((at) => at !== undefined)
  return withClosedAt([...listed, ...archivedShown(ctx.archive, project, given, new Date(Date.now() - RAN_SHOWN_MS))], project, ctx.archive, merged)
}

/** `EvenKeelState.archiveMore` (BTN-1445): the closed tasks the readers' trackers count, less the closed ones shown. */
function archiveMore(ctx: HostingContext, views: ReturnType<HostingContext['trackers']['views']>, shown: Map<string, Task[]>): Record<string, number> {
  return Object.fromEntries([...shown].flatMap(([project, tasks]) => {
    const counts = readerIds(ctx.configStore.current, project).flatMap((reader) => views.find((view) => view.projects.includes(reader))?.closedTotal?.[reader] ?? [])
    if (counts.length === 0) return []
    const closed = tasks.filter((task) => !isOpen(task.status)).length
    return [[project, Math.max(0, counts.reduce((sum, count) => sum + count, 0) - closed)]]
  }))
}

/** `archive/page`: a page of the project's closed tasks beyond those in the state (BTN-1445). */
export function archiveOf(ctx: HostingContext, project: string, after: string | null, focus?: string): Promise<ArchivePage> {
  return archivePage(
    {
      readers: (id) => readerIds(ctx.configStore.current, id),
      linkOf: ctx.linkOf,
      rulesOf: ctx.readerRules,
      shown: (id) => new Set(shownTasks(ctx, id).map((task) => task.id)),
    },
    project,
    after,
    focus,
  )
}

/** `outside/tasks`: the project's open tasks the rules keep out of both the chain and the backlog (BTN-1428). */
export function outsideOf(ctx: HostingContext, project: string): Promise<OutsideTask[]> {
  return outsideTasks(
    {
      readers: (id) => readerIds(ctx.configStore.current, id),
      linkOf: ctx.linkOf,
      rulesOf: ctx.readerRules,
      milestoneOrder: (id) => ctx.configStore.current.settings[id]?.milestoneOrder ?? [],
    },
    project,
  )
}

/** `outside/archive`: a page of the project's closed tasks the rules kept out of the chain (BTN-1673). */
export function outsideArchiveOf(ctx: HostingContext, project: string, after: string | null): Promise<ArchivePage> {
  return outsideArchivePage({ readers: (id) => readerIds(ctx.configStore.current, id), linkOf: ctx.linkOf, rulesOf: ctx.readerRules }, project, after)
}

// A finished session's feed is read from its record, and the page shows no action of it (`showsAction`); the one the
// chain waits on keeps both: delivering an answer stops it for a while, and the page shows it working (BTN-695).
// Every machine's sessions: a task a machine elsewhere runs leaves its start and shows its lamp as the hub's (BTN-1314).
function pageSessions(ctx: HostingContext, reads: SessionReads = ctx.machineLink.sessions): SessionView[] {
  return reads.sessions().map((view) => {
    // Told by the whole view: the feed cut below is what says whether someone wrote after the error.
    const shown = relaunchDue(ctx, view) ? { ...view, relaunch: true as const } : view
    return view.lamp !== 'finished'
      ? { ...shown, raisedAt: ctx.raised.of(view) }
      : ctx.dispatcher.state.active.some((chain) => chain.current?.sessionId === view.sessionId)
        ? shown
        : { ...shown, feed: [], action: null }
  })
}

/** The chain is to start a new session in place of this one, the task's last (BTN-2734). */
function relaunchDue(ctx: HostingContext, view: SessionView): boolean {
  if (launchErrorOf(view) === undefined) return false
  const project = ctx.projectOf(view.task)
  if (project === undefined || ctx.launches.findLast((entry) => entry.project === project && entry.task === view.task)?.sessionId !== view.sessionId) return false
  return ctx.failedLaunches.of(project, view.task, view.sessionId)?.why !== undefined
}

function withMachineFacts(runs: Record<string, TaskSession[]>, machine: SessionReads): Record<string, TaskSession[]> {
  return withSessionFacts(
    runs,
    (sessionId, at) => machine.sessionAccount(sessionId, at),
    (sessionId) => machine.compactionsOf(sessionId),
    (sessionId) => machine.sessionAgent(sessionId),
  )
}

function runsOfTask(ctx: HostingContext, task: string, machine: SessionReads = ctx.machineLink.sessions): TaskSession[] {
  const runs = journalSessions(ctx.launches, machine.sessions())[task] ?? []
  return withMachineFacts({ [task]: runs }, machine)[task]!
}

/**
 * `history/task`: every run of the task and every session of it or of its runs (BTN-1256), those a machine elsewhere
 * no longer tells in its facts asked of it (BTN-1561).
 */
export async function taskHistory(ctx: HostingContext, task: string): Promise<TaskHistory> {
  const known = runsOfTask(ctx, task).map((run) => run.sessionId)
  const reads = await ctx.machineLink.history(task, known)
  const runs = runsOfTask(ctx, task, reads)
  const ids = new Set(runs.map((run) => run.sessionId))
  return { runs, sessions: pageSessions(ctx, reads).filter((view) => view.task === task || ids.has(view.sessionId)) }
}

/** The accounts panel before the machine's first snapshot. */
const EMPTY_PANEL: AccountView = { active: '', accounts: [], login: null, loginBlock: null, apps: [], pool: [], missing: [] }
