import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closedFields } from '../chain/archive.js'
import { Dispatcher, type LaunchEntry } from '../chain/dispatcher.js'
import { carryNameOf, fixNameOf, isCarryName, isFixName, isOwnName, projectOfCarry, projectOfFix } from '../chain/fix.js'
import { chainQuiet, ForwardMerger } from '../chain/forward.js'
import { hubMainDeps } from '../chain/mainci.js'
import type { CarrySession, ChainState } from '../chain/model.js'
import { PROMPTS } from '../chain/prompts.js'
import { DEFAULT_QUIET } from '../chain/quiet.js'
import { RunnerRetries } from '../chain/runnerretry.js'
import { loadChainState, saveChainState, saveClosedTask } from '../chain/store.js'
import { gitlabUrls } from '../ci/adapters.js'
import { createCiWatches } from '../ci/wiring.js'
import { DEFAULT_BRANCH, DEFAULT_CI, isPlain, mergeTargetOf, projectLabel, readerIds } from '../config.js'
import { withCredentials } from '../git/credentials.js'
import { runGit } from '../git/run.js'
import { slotPaths } from '../git/slot.js'
import { folderGitCredentials } from './git-credentials.js'
import { LOGBOOK_SERVER } from '../logbook/server.js'
import { launchBlockAt, namedBlock } from '../machine/block-names.js'
import type { MachinePort } from '../machine/port.js'
import { fail, notice } from '../notice/notice.js'
import { isInside } from '../paths.js'
import { profileFor } from '../profiles/model.js'
import { BranchControl } from '../projects/branch-control.js'
import { railOrder } from '../projects/folders.js'
import { DEFAULT_PRIORITY } from '../projects/order.js'
import { checkoutRemotes, remotePeers, repositoryIds, sameRepository, sharedRemote } from '../projects/remotes.js'
import { type RemovalFacts } from '../projects/removal.js'
import { reviewDeps } from '../review/wiring.js'
import type { ServiceContext } from '../service.js'
import { isLive } from '../sessions/agents.js'
import type { ProjectForm } from '../state.js'
import { setStateValue } from '../storage/service-state.js'
import { readFresh } from '../tracker/health.js'
import { issueLink } from '../tracker/model.js'
import { disabledBlock } from './accounts.js'
import { branchMachines } from './branch-machines.js'
import { midTurn } from './cleanup.js'
import { wireClosing } from './closing.js'
import { placing } from './task-place.js'
export { wireBriefed, wireChangelogs, wireWithProject } from './chain-prompts.js'
export { deferLeftFolder, STOP_RETRY_MS, stopLingering, stopTaskSessions } from './cleanup.js'
export { approved, goOnWith, occupantsOf, resumeWith, slotSpan, slotUse, steer, syncProject, taskRun, vacateSlot, wireKeepWarm, wireMachine, wirePlaces, wireWorks } from './machine-chain.js'

export type ChainContext = Pick<ServiceContext,
  | 'CHANGELOG_TIMEOUT_MS'
  | 'CI_TIMEOUT_MS'
  | 'WORK_TTL_MS'
  | 'account'
  | 'accountNow'
  | 'agentExtras'
  | 'envFile'
  | 'gitFound'
  | 'agentOf'
  | 'agentStatus'
  | 'agents'
  | 'agentsRead'
  | 'approvals'
  | 'approved'
  | 'archive'
  | 'archiveClosed'
  | 'branchOf'
  | 'briefOn'
  | 'briefed'
  | 'checkReports'
  | 'choiceFor'
  | 'ciTokenOf'
  | 'ciWatches'
  | 'cliCopies'
  | 'cliLease'
  | 'configStore'
  | 'configuredProject'
  | 'daemons'
  | 'db'
  | 'dispatcher'
  | 'eventLog'
  | 'failedLaunches'
  | 'getState'
  | 'giveBackAnswer'
  | 'goOnWith'
  | 'homeOf'
  | 'homes'
  | 'hub'
  | 'intake'
  | 'keepWarm'
  | 'launchIn'
  | 'launches'
  | 'journal'
  | 'lingering'
  | 'ledger'
  | 'limits'
  | 'linkFor'
  | 'linkOf'
  | 'liveView'
  | 'mailbox'
  | 'machineLink'
  | 'models'
  | 'memory'
  | 'monitor'
  | 'occupantsOf'
  | 'owners'
  | 'packages'
  | 'parentsByProject'
  | 'pendingCloses'
  | 'places'
  | 'planFor'
  | 'profileBlock'
  | 'profiles'
  | 'projectOf'
  | 'projectFolders'
  | 'projectOrder'
  | 'promptLanguage'
  | 'pullBlock'
  | 'pullRefusals'
  | 'pullRequestsOn'
  | 'readerFor'
  | 'readerMoves'
  | 'readerRules'
  | 'readers'
  | 'refreshProject'
  | 'remotes'
  | 'reports'
  | 'runnerRetries'
  | 'resumeIn'
  | 'resumeWith'
  | 'retryAfterLimit'
  | 'rulesOf'
  | 'runOfTask'
  | 'sameRepositoryOf'
  | 'sessions'
  | 'setTaskRun'
  | 'settingsFor'
  | 'tempSweep'
  | 'slotSpan'
  | 'slotUse'
  | 'slotsSeen'
  | 'statusMover'
  | 'stopIn'
  | 'stopTaskSessions'
  | 'syncProject'
  | 'taskRun'
  | 'taskSource'
  | 'tasksByProject'
  | 'trackerPlace'
  | 'trackers'
  | 'vacateSlot'
  | 'warmable'
  | 'withProject'
  | 'withSource'
  | 'works'
  | 'writes'
>

export function archiveClosed(ctx: ChainContext, project: string, task: string): void {
  const at = ctx.archive.findIndex((each) => each.project === project && each.task === task)
  const reads = [ctx.tasksByProject.get(project) ?? [], ctx.parentsByProject.get(project) ?? []]
  const fields = closedFields(task, reads, at >= 0 ? ctx.archive[at] : undefined)
  if (fields === null) {
    console.warn(`chain: ${task} of ${projectLabel(ctx.configStore.current, project)} is not archived: no tracker read gives its title`)
    return
  }
  const { tracker, profile, url } = ctx.taskSource(project, task)
  const closed = { project, task, tracker, url, closedAt: new Date().toISOString(), profile, ...fields }
  ctx.writes.add(`the archive of ${task}`, saveClosedTask(ctx.db, closed))
  if (at >= 0) ctx.archive.splice(at, 1)
  ctx.archive.push(closed)
}

export function withSource(ctx: ChainContext, entry: LaunchEntry): LaunchEntry {
  if (isOwnName(entry.task) || ctx.configStore.current.projects[entry.project] === undefined) return entry
  const { profile, url } = ctx.taskSource(entry.project, entry.task)
  const title = ctx.tasksByProject.get(entry.project)?.find((each) => each.id === entry.task)?.title
  return { ...entry, ...(profile === null ? {} : { profile }), ...(url === null ? {} : { url }), ...(title === undefined ? {} : { title }) }
}

export function taskSource(ctx: ChainContext, project: string, task: string): { tracker: string; profile: string | null; url: string | null } {
  const reader = ctx.readerFor(project, task)
  const tracker = ctx.readers().trackers[reader]!
  return {
    tracker,
    profile: profileFor(ctx.profiles.current(), reader, tracker)?.id ?? null,
    url: issueLink(ctx.trackers.setupOf(reader)?.issueUrl(reader) ?? null, task),
  }
}

function saveChain(ctx: ChainContext, state: ChainState): void {
  ctx.writes.add('the chain state', saveChainState(ctx.db, state))
  ctx.hub.broadcastSoon('state', ctx.getState)
}

/** Reruns of the runs no runner took, on every shown CI of every project (BTN-2683). */
export function wireRunnerRetries(ctx: ChainContext): RunnerRetries {
  return new RunnerRetries({
    gates: () => ctx.dispatcher.state.ci,
    watches: () => [...ctx.ciWatches.byProject.keys()].flatMap((project) => ctx.ciWatches.shown(project).map((watch) => ({ project, watch }))),
    enabled: (project, kind) => {
      const { guard, rerunFailed, kinds } = ctx.configStore.current.settings[project]?.ci ?? DEFAULT_CI
      return guard && rerunFailed && kinds.includes(kind)
    },
    save: () => saveChain(ctx, ctx.dispatcher.state),
    event: (draft) => ctx.eventLog.add(draft),
    log: (message) => console.log(message),
    now: () => new Date(),
  })
}

export async function wireDispatcher(ctx: ChainContext, machine: MachinePort): Promise<Dispatcher> {
  const closing = wireClosing(ctx)
  return new Dispatcher(await loadChainState(ctx.db), {
    machine,
    archiveClosed: ctx.archiveClosed,
    recordClosed: (project, task, outcome) => {
      ctx.reports.closed(project, task, outcome)
      ctx.tempSweep.soon()
    },
    event: (draft) => ctx.eventLog.add(draft),
    projects: () => railOrder(ctx.projectOrder, ctx.projectFolders, Object.keys(ctx.configStore.current.projects)),
    saveProjectOrder: (order) => {
      ctx.projectOrder = order
      ctx.writes.add('the order of the projects', setStateValue(ctx.db, 'projects.order', order))
    },
    projectFolders: () => ctx.projectFolders,
    saveProjectFolders: (folders) => {
      ctx.projectFolders = folders
      ctx.writes.add('the folders of the projects', setStateValue(ctx.db, 'projects.folders', folders))
    },
    parallel: () => ctx.configStore.current.parallel,
    machines: ctx.machineLink.machines,
    priority: (project) => ctx.configStore.current.settings[project]?.priority ?? DEFAULT_PRIORITY,
    waitsForTasks: (project) => ctx.configStore.current.settings[project]?.waitForTasks ?? false,
    rules: ctx.rulesOf,
    fillsMilestone: (project) => ctx.configStore.current.settings[project]?.fillMilestone ?? false,
    landingHold: (project) => ctx.configStore.current.settings[project]?.landingHold ?? true,
    quiet: (project) => {
      const settings = ctx.configStore.current.settings[project]
      return settings === undefined ? DEFAULT_QUIET : { quiet: settings.quietMinutes, wake: settings.wakeMinutes }
    },
    milestoneOrder: (project) => ctx.configStore.current.settings[project]?.milestoneOrder ?? [],
    blocked: (project, task, lane) => {
      const reason = ctx.profileBlock(project) ?? ctx.pullBlock(project)
      if (reason !== undefined || task === undefined) return reason
      const link = ctx.machineLink
      const own = link.own()
      const { machines } = link
      const bound = link.assignments.machineOf(project, task)
      const open = () => machines.list().map(({ id }) => id).filter((id) => machines.serves(project, id) && machines.runs(project, task, id))
      // The pool routes a task bound to a machine there and one bound to none to the own machine.
      const blockOf = (id: string) => (id === bound || id === own ? machine.launchBlock(project, task) : link.network.port(id)?.launchBlock(project, task))
      const found = launchBlockAt({ bound, lane, open }, blockOf)
      if (found === undefined) return undefined
      const id = found.machine
      return namedBlock(found.block, { id, name: link.network.names()[id] ?? '', own: id === own }, ctx.cliCopies.consented())
    },
    save: (state) => saveChain(ctx, state),
    failedLaunch: ctx.failedLaunches.of,
    journal: (launched) => {
      const link = ctx.machineLink
      const machine = link.assignments.machineOf(launched.project, launched.task) ?? link.machines.own()
      const entry = ctx.withSource(machine === '' ? launched : { ...launched, machine })
      ctx.writes.add(`the launch of ${entry.task}`, ctx.machineLink.records.launch(entry))
      // The hub's record goes through its own machine's outbox; the machine the session runs on learns of it (BTN-1803).
      if (machine !== '' && machine !== link.own()) link.network.launched(machine, entry)
    },
    moveStatus: (project, task, when) => ctx.statusMover.move(project, task, when),
    now: () => new Date(),
    trackerBlock: (project) => {
      const server = machine.trackerMissing(project)
      return server === undefined ? undefined : notice('chain.noTrackerMcp', { project: projectLabel(ctx.configStore.current, project), server })
    },
    listBlock: (project) => {
      const off = disabledBlock(ctx, project)
      if (off !== undefined) return off
      const views = ctx.trackers.views()
      for (const reader of readerIds(ctx.configStore.current, project)) {
        const view = views.find((each) => each.projects.includes(reader))
        // A tracker that is off has no list to go stale: Start says why it is empty.
        if (view === undefined || view.health.state === 'off' || readFresh(view, reader)) continue
        return notice('chain.unread', { project: projectLabel(ctx.configStore.current, project), tracker: view.title })
      }
      return undefined
    },
    promptLanguage: (task) => ctx.promptLanguage(ctx.projectOf(task)),
    mainBranch: (task) => {
      const project = ctx.projectOf(task)
      return project === undefined ? DEFAULT_BRANCH : ctx.branchOf(project)
    },
    pullRequests: (task) => {
      const project = ctx.projectOf(task)
      return project !== undefined && ctx.pullRequestsOn(project)
    },
    logbook: (task, sessionId) => {
      const project = ctx.projectOf(task)
      if (project === undefined || !ctx.packages.bringsServer(project, LOGBOOK_SERVER)) return undefined
      const machine = ctx.machineLink.sessionMachine(sessionId) ?? ctx.machineLink.own()
      return ctx.machineLink.network.names()[machine] ?? machine
    },
    plain: (task) => {
      const project = ctx.projectOf(task)
      return project !== undefined && isPlain(ctx.configStore.current, project)
    },
    continueCutOff: (task) => {
      const project = ctx.projectOf(task)
      return project !== undefined && ctx.configStore.current.settings[project]?.continueCutOff === true
    },
    refresh: async (project) => void (await ctx.refreshProject(project)),
    giveBack: (project, task, sessionId, { text, files }) => void ctx.giveBackAnswer(project, task, sessionId, text, files),
    log: (message) => console.log(message),
    reviews: reviewDeps({
      gitlabUrls: () => gitlabUrls(ctx.profiles.current().profiles),
      git: withCredentials(runGit, folderGitCredentials(ctx)),
      // The task's machine pushes the branch with the profile's token, as the CI and the pull request (BTN-1541, BTN-1965).
      push: (project, task, request) => machine.pushPull(project, task, request),
      repo: (project) => ctx.configStore.current.projects[project]!,
      main: ctx.branchOf,
      on: ctx.pullRequestsOn,
      token: (project, target) => ctx.ciTokenOf(project, target)?.token ?? null,
      complete: closing.review,
      // The issue is named only to show the link on GitHub: a tracker that does not answer leaves the body as it is.
      closingRef: async (project, task) =>
        (await ctx.linkFor(project, task)?.run(async (tracker) => tracker.closingRef?.(task) ?? null).catch(() => null)) ?? null,
      outsider: (project, task) => ctx.intake.outsider(project, task),
      refusals: ctx.pullRefusals,
      now: () => new Date(),
      timeoutMs: ctx.CI_TIMEOUT_MS,
    }),
    unchanged: {
      complete: closing.unchanged,
      accept: closing.accept,
    },
    placing: placing(ctx),
    main: hubMainDeps({
      projects: () => Object.keys(ctx.configStore.current.projects),
      peers: (project) => remotePeers(ctx.remotes.view, ctx.branchOf, project),
      watches: (project) => (ctx.ciWatches.found ? ctx.ciWatches.shown(project) : null),
      settings: (project) => ctx.configStore.current.settings[project]?.ci ?? DEFAULT_CI,
      commands: (project) => ctx.configStore.current.settings[project]?.check ?? [],
      language: () => ctx.configStore.current.language ?? ctx.promptLanguage(),
      promptLanguage: ctx.promptLanguage,
      create: async (task) => (await ctx.linkOf(task.project)?.run(async (tracker) => tracker.create?.(task))) ?? null,
      comment: async (task, body) => {
        const project = ctx.configuredProject(task)
        const link = project === undefined ? undefined : ctx.linkFor(project, task)
        await link?.run(async (tracker) => tracker.comment?.(task, body))
      },
      afterGreen: (project) => ctx.configStore.current.settings[project]?.afterGreen ?? [],
      green: (project, commit) => ctx.machineLink.afterGreen.green(project, commit),
      fixName: (project) => fixNameOf(ctx.configStore.current.keys, project),
      event: (draft) => ctx.eventLog.add(draft),
      now: () => new Date(),
    }, machine),
  })
}

export async function checkMergeTarget(ctx: ChainContext, project: string, form: ProjectForm): Promise<void> {
  const current = ctx.configStore.current
  const records = Object.entries(current.keys).map(([id, key]) => ({ id, key }))
  const into = mergeTargetOf(records, project, form.mergeInto)
  const repo = into === null ? undefined : current.projects[into]
  if (into === null || repo === undefined || into === project) return
  const [own, target] = await Promise.all([form.repo, repo].map(async (folder) => repositoryIds(await checkoutRemotes(runGit, folder), folder)))
  if (!sameRepository(own!, target!)) throw fail('config.mergeIntoForeign', { project: projectLabel(current, project), into: projectLabel(current, into) })
}

export function wireForwards(ctx: ChainContext): ForwardMerger {
  return new ForwardMerger({
    pairs: () => Object.entries(ctx.configStore.current.settings).flatMap(([from, { mergeInto: into }]) => (into === null ? [] : [{ from, into }])),
    sameRepository: ctx.sameRepositoryOf,
    remote: (from, into) => sharedRemote(ctx.remotes.urls[into] ?? [], ctx.configStore.current.projects[into]!, ctx.remotes.view[from] ?? []),
    repo: (project) => ctx.configStore.current.projects[project]!,
    branch: ctx.branchOf,
    label: (project) => projectLabel(ctx.configStore.current, project),
    quiet: (project) => {
      // A landing goes on after its chain stopped, on another machine too, where the checkout's turn does not see it.
      if (!ctx.agentsRead || ctx.dispatcher.landingUnderway(project)) return false
      const status = (task: string) => ctx.agentStatus(task)
      return chainQuiet(ctx.dispatcher.state.active.find((chain) => chain.project === project), (task) => status(task) === 'busy' || status(task) === 'waiting')
    },
    // Its fetch of the remote reads with the profile's token (BTN-1541).
    git: withCredentials(runGit, folderGitCredentials(ctx)),
    read: (repo, path) => readFile(join(repo, path), 'utf8').catch(() => null),
    sync: ctx.syncProject,
    now: () => new Date(),
    changed: () => ctx.hub.broadcastSoon('state', ctx.getState),
    log: (message) => console.log(message),
    carrying: (from) => ctx.dispatcher.carrying(from) ?? null,
    auto: (from) => ctx.configStore.current.settings[from]?.carryAgent === true || ctx.configStore.current.unattended,
    resolve: async (from, ask) => {
      const config = ctx.configStore.current
      const report = PROMPTS[ctx.promptLanguage(ask.into)].carryReport({
        release: projectLabel(config, from),
        branch: ctx.branchOf(from),
        into: projectLabel(config, ask.into),
        main: ctx.branchOf(ask.into),
        ref: ask.ref,
        commit: ask.commit,
        commits: ask.commits,
        files: ask.files,
        output: ask.output,
      })
      const at = new Date().toISOString()
      const carry: CarrySession = { task: carryNameOf(config.keys, from), into: ask.into, at, commit: ask.commit, commits: ask.commits, report }
      if (ask.conflict !== undefined) carry.conflict = ask.conflict
      ctx.dispatcher.carry(from, carry)
    },
  })
}

export function removalFacts(ctx: ChainContext, project: string, repo: string): RemovalFacts {
  const own = new Map(ctx.launches.filter((entry) => entry.project === project).map((entry) => [entry.sessionId, entry.task]))
  const slots = slotPaths(repo, ctx.configStore.current.slots[project] ?? 0)
  const sessions = ctx.agents
    .filter((agent) => isLive(agent) && (own.has(agent.sessionId) || [repo, ...slots].some((folder) => isInside(agent.cwd, folder))))
    .map((agent) => `${own.get(agent.sessionId) ?? agent.cwd} (${agent.sessionId})`)
  const { active, queue, leftovers } = ctx.dispatcher.state
  return {
    project,
    chain: active.some((chain) => chain.project === project) || queue.includes(project),
    sessions,
    held: ctx.dispatcher.held(project),
    leftovers: (leftovers[project] ?? []).map((leftover) => leftover.task),
  }
}

/**
 * A task of the project is in hand, or a session of its launches is mid-turn: the merge goes into the branch the task
 * started from, so the branch and the checkout hold until it ends (BTN-754).
 */
export function branchBusy(ctx: ChainContext, project: string): boolean {
  if (ctx.dispatcher.state.active.some((chain) => chain.project === project && chain.current !== null)) return true
  const own = new Set(ctx.launches.filter((entry) => entry.project === project).map((entry) => entry.sessionId))
  if (ctx.agents.some((agent) => own.has(agent.sessionId) && isLive(agent) && midTurn(agent))) return true
  // A session of the project on a machine elsewhere merges into that machine's folder, moved with the checkout (BTN-1567).
  // Asleep until its own alarm it is no more mid-turn than here (BTN-2462).
  return ctx.machineLink.network.pages().some((page) => page.sessions().some((view) => own.has(view.sessionId) && view.lamp === 'working' && view.wake === undefined))
}

export function wireBranches(ctx: ChainContext): BranchControl {
  return new BranchControl({
    git: runGit,
    // A project without git has no checkout to stand off its branch.
    repo: (project) => (isPlain(ctx.configStore.current, project) ? undefined : ctx.configStore.current.projects[project]),
    branch: ctx.branchOf,
    key: (project) => ctx.configStore.current.keys[project] ?? project,
    elsewhere: (project) => ctx.machineLink.network.homeOf(project) !== undefined,
    busy: (project) => branchBusy(ctx, project),
    write: (project, branch) => {
      const base = ctx.configStore.view().projects[project]!
      ctx.configStore.saveProject(project, { ...base, branch }, base, profileFor(ctx.profiles.current(), project, ctx.configStore.current.trackers[project]!)?.rules)
    },
    changed: () => ctx.hub.broadcastSoon('state', ctx.getState),
    machines: branchMachines({ network: ctx.machineLink.network, own: () => ctx.machineLink.own() }),
  })
}

export function projectOf(ctx: ChainContext, task: string): string | undefined {
  for (const [project, tasks] of ctx.tasksByProject) if (tasks.some((each) => each.id === task)) return project
  const { keys, settings } = ctx.configStore.current
  const fixed = isFixName(task)
    ? projectOfFix(keys, task)
    : isCarryName(task)
      ? projectOfCarry(keys, (from) => settings[from]?.mergeInto ?? undefined, task)
      : undefined
  return fixed ?? ctx.dispatcher.state.active.find((chain) => chain.current?.task === task)?.project
}

export function sameRepositoryOf(ctx: ChainContext, a: string, b: string): boolean | undefined {
  const ids = ctx.remotes.repositories
  return ids[a] === undefined || ids[b] === undefined ? undefined : sameRepository(ids[a], ids[b])
}

export function wireCiWatches(ctx: ChainContext): import("../ci/watches.js").CiWatches<import("../ci/watcher.js").CiWatch> {
  return createCiWatches({
    profiles: () => ctx.profiles.current().profiles,
    git: runGit,
    token: (project, target) => ctx.ciTokenOf(project, target)?.token ?? null,
    branch: ctx.branchOf,
    counted: (project, kind) => (ctx.configStore.current.settings[project]?.ci ?? DEFAULT_CI).kinds.includes(kind),
    timeoutMs: ctx.CI_TIMEOUT_MS,
    log: (message) => console.log(message),
    onChange: () => {
      ctx.hub.broadcastSoon('state', ctx.getState)
      ctx.dispatcher.check()
    },
    recovered: (project, target) => {
      const profile = ctx.ciTokenOf(project, target)?.profile
      if (profile !== undefined) ctx.profiles.recheckSoon(profile)
    },
  })
}
