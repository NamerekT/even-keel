import { existsSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { type AccountHome } from '../account/homes.js'
import { accountAt } from '../account/ledger.js'
import { accountId, launchBlock } from '../account/model.js'
import type { SessionStart } from '../agent/contract.js'
import { sessionBase } from '../agent/env.js'
import { isOwnName } from '../chain/fix.js'
import { limitSpent } from '../chain/limitNotice.js'
import { TaskPlaces } from '../chain/places.js'
import { carryPrompt, fixPrompt, noteOf, resumePrompt, startPrompt, type HandoffSession } from '../chain/relay.js'
import { readNote, snapshotReason, type HandoffSnapshot } from '../chain/snapshots.js'
import { cutUserMessage } from '../chain/user-message.js'
import { DEFAULT_CI, isPlain, projectLabel } from '../config.js'
import { changesOf } from '../git/changes.js'
import { landTask, type LandOutcome } from '../git/landing.js'
import { landedCommit } from '../git/merged.js'
import { pushTaskBranch, restoreBranch } from '../git/push.js'
import type { PullPush, PullPushRequest } from '../review/model.js'
import { pushPullBranch } from '../review/open.js'
import { guardedFiles } from '../review/outsider.js'
import { finishSlot, heldSlot, prepareSlot, slotPaths, type SlotUse } from '../git/slot.js'
import { DEFAULT_SLOT_CLEANUP } from '../settings/defaults.js'
import { samePath, shownUnder } from '../paths.js'
import { fastForwardMain, fastForwardTo, syncMain, type MergeCheck } from '../git/sync.js'
import { FolderCache, TaskWorks, worksOf } from '../git/work.js'
import { dropRemoteBranch, ensureIgnored, finishWorktree, prepareWorktree, requireBranch, requireCheckedOut } from '../git/worktree.js'
import { exhaustedReset, limitReopenedAt, spentModelWeek } from '../limits/model.js'
import { overageSession } from '../limits/overage-session.js'
import { mainMachineDeps } from '../machine/main.js'
import type { MachinePort } from '../machine/port.js'
import { readsFileMemory } from '../memory/mcp.js'
import { megabytes } from '../notice/en-values.js'
import { englishOf, fail, notice, NoticeError, noticeOf, type Notice } from '../notice/notice.js'
import { replyParts } from '../sessions/ask.js'
import { withBriefCopies } from '../taskmcp/downloads.js'
import { typedText } from '../sessions/commandPrompt.js'
import { KEEP_WARM_PROMPT, KeepWarm, type WarmFacts } from '../sessions/keepwarm.js'
import { warmPingOf } from '../sessions/warm-pings.js'
import { WARM_EVENT } from '../machine/records.js'
import { slotOccupants } from '../sessions/occupants.js'
import { locateWorktree } from '../sessions/place.js'
import { unaskedDialog } from '../sessions/needs-reply.js'
import { tellMail } from '../sessions/inboxes.js'
import { agentOfSession, liveViewOf, steers, viewOf } from '../sessions/view-index.js'
import { inboxMailOf } from './machine-services.js'
import { folderProcesses } from '../sessions/folder-processes.js'
import { accountEnv, runAfterGreen, runBeforeStart, runCheck, systemShell, type SetupRun } from '../sessions/setup.js'
import { mismatchedAccount, mismatchNotice } from './accounts.js'
import type { MachineContext } from './machine-context.js'
import { deferLeftFolder, type stopTaskSessions } from './cleanup.js'

/**
 * The single local implementation of the machine port. Settings and callbacks remain live.
 * `handedOver` takes a handoff snapshot on its way to the hub, which keeps it.
 */
export function wireMachine(ctx: MachineContext, handedOver: (snapshot: HandoffSnapshot) => Promise<void>): MachinePort {
  // Before the first read of the accounts the view lists no folder, which `launchBlock` would call gone (BTN-2822).
  const accountBlock = (key: string) => (ctx.account.ready ? launchBlock(ctx.account.view, key) : notice('account.reading', {}))
  return {
    launch: async (project, task, extra, brief) => {
      const home = ctx.homeOf(ctx.choiceFor(project, task).account)
      await ctx.daemons.prepare(home)
      if (brief?.restore !== undefined) {
        const error = await restoreBranch(ctx.git, ctx.configStore.current.projects[project]!, brief.restore.branch)
        if (error !== null) throw fail('reassign.notRestored', { task, branch: brief.restore.branch, error })
      }
      const place = await ctx.places.ready(project, task)
      const git = !isPlain(ctx.configStore.current, project)
      const plain = startPrompt(task, place, ctx.promptLanguage(project), ctx.branchOf(project), ctx.pullRequestsOn(project), git, git ? slotCleanOf(ctx, project, place.path) : [])
      const briefed = ctx.briefed.apply(task, plain + (brief?.restore?.text ?? ''), brief, readsFileMemory(home.agent))
      const started = ctx.withProject(await withBriefCopies(briefed, task, ctx.briefed.kept(task), place.path), project)
      const { prompt, model } = ctx.planFor(task, extra === undefined ? started : `${started}\n${extra}\n`, project)
      const extras = ctx.agentExtras(home, project, task)
      const sessionId = startedWith(ctx, project, task, await ctx.launchIn(home, { name: task, cwd: place.path, prompt, model, settings: await ctx.settingsFor(task, place.path, project), ...extras }, project))
      return { sessionId }
    },
    liveSession: (task) => liveViewOf(ctx.sessions, task)?.sessionId,
    lastSession: (project, task) => ctx.journal.findLast((entry) => entry.project === project && entry.task === task)?.sessionId,
    modelRefusal: (task, sessionId) => {
      const view = viewOf(ctx.sessions, task, sessionId)
      return view?.apiErrorKind === 'model' ? view.apiErrorNotice : undefined
    },
    modelBlock: async (project, task) => {
      const choice = ctx.choiceFor(project, task)
      return ctx.models.refusal(ctx.homeOf(choice.account), task, choice.model)
    },
    busy: (task) => {
      const status = ctx.agentStatus(task)
      return status === 'busy' || status === 'waiting'
    },
    midTurn: (task) => ctx.agentStatus(task) === 'busy',
    unaskedDialog: (task) => {
      const view = ctx.liveView(task)
      return view !== undefined && ctx.agentStatus(task) === 'waiting' && unaskedDialog(view)
    },
    silentSince: (task) => ctx.liveView(task)?.silentSince ?? null,
    shell: (task) => {
      const view = ctx.liveView(task)
      return view !== undefined && agentOfSession(ctx.agents, view.sessionId)?.status === 'shell'
    },
    asked: (task) => ctx.liveView(task)?.ask?.id ?? null,
    approving: (task) => ctx.liveView(task)?.ask?.permission !== undefined,
    limited: (task) => ctx.monitor.limited(task),
    overage: (task) => {
      const session = ctx.monitor.handoff(task)
      const entry = ctx.account.view.accounts.find((entry) => entry.key === session?.account)
      const home = entry === undefined ? undefined : ctx.homes.find(entry.key)
      const account = entry === undefined ? undefined : { ...entry, apiKey: entry.apiKey && (home === undefined || ctx.agentOf(home).keyUsage !== true) }
      return overageSession(session, session === undefined ? undefined : agentOfSession(ctx.agents, session.sessionId), account, new Date())
    },
    handoff: (task) => {
      const session = ctx.monitor.handoff(task)
      return session === undefined ? undefined : { ...session, warmedAt: ctx.keepWarm.warmedAt(session.sessionId) }
    },
    locate: locateWorktree,
    account: (project, task) => {
      const key = ctx.choiceFor(project, task).account
      const now = ctx.accountNow(key)
      const home = ctx.homes.find(key)
      // A resume waits out the CLI check holding the folder (BTN-569), as it waits out a sign-in.
      return home !== undefined && ctx.cliLease.held(home) ? { ...now, ready: false } : now
    },
    accountAt: (key, at) => accountId(key, accountAt(ctx.ledger, key, at)),
    limitReset: (project, task) => exhaustedReset(ctx.limits.limits(ctx.choiceFor(project, task).account)),
    sessionBlock: (task) => {
      const key = ctx.monitor.handoff(task)?.account
      if (key === undefined) return undefined
      const until = exhaustedReset(ctx.limits.limits(key))
      return until === null ? accountBlock(key) : limitSpent(until, ctx.accountNow(key))
    },
    modelWeek: (project, task) => {
      const choice = ctx.choiceFor(project, task)
      const week = spentModelWeek(ctx.limits.limits(choice.account), choice.model)
      return week === null ? null : { model: week.model, until: week.resetsAt }
    },
    limitResetAfter: ctx.retryAfterLimit,
    limitReopenedAt: (key, at, resetsAt, project, task) => limitReopenedAt(ctx.limits.limits(key), at, resetsAt, ctx.choiceFor(project, task).model),
    limitsUnread: (project, task) => {
      const { account } = ctx.choiceFor(project, task)
      return ctx.limits.unread(account) ? { account, next: ctx.limits.nextPoll() } : undefined
    },
    packagesBlocked: (project) => ctx.packages.blocked(project),
    packagesHeld: (project) => ctx.packages.held(project),
    packagesPause: (project) => {
      const packages = ctx.packages.unready(project)
      return packages.length === 0 ? undefined : notice('chain.packagesNotReady', { project: projectLabel(ctx.configStore.current, project), packages })
    },
    // Until the hub's first brief the machine knows none of its projects' settings: no chain steps on an empty config.
    accountsRead: () => ctx.account.ready && ctx.brief.received,
    sessionsRead: () => ctx.agentsRead,
    resume: (task, session) => ctx.resumeWith(task, session, resumePrompt(ctx.promptLanguage(ctx.projectOf(task)))),
    reply: async (task, session, prompt, user) => {
      const live = user !== false && user !== undefined && !(await restarts(ctx, task, session))
      const told = live && ((await typedIn(ctx, task, session, prompt)) || (user === true && (await toldInbox(ctx, task, session, prompt))))
      return told ? session.sessionId : ctx.resumeWith(task, session, prompt)
    },
    relay: async (task, session, handoff, reason, brief) => {
      // Before the stop: without a brief the handoff pauses, and the session it was to replace is left as it is.
      // The user's message goes last, after the brief and every setting's text: the agent and the page look for it there.
      const cut = reason === 'message' ? cutUserMessage(handoff) : null
      const project = ctx.projectOf(task)
      const home = ctx.homeOf(ctx.choiceFor(project, task).account)
      const told = await withBriefCopies(ctx.briefed.apply(task, cut?.rest ?? handoff, brief, readsFileMemory(home.agent)), task, ctx.briefed.kept(task), session.workdir)
      const previous = ctx.homes.find(session.account)
      if (previous !== undefined && !session.stopped) await ctx.stopIn(previous, session)
      // Behind the launch: a slow pre-push hook does not hold the next session, which only adds commits meanwhile.
      ctx.writes.add(`the push of ${task}`, pushOf(ctx, project, task, session.workdir))
      await ctx.daemons.prepare(home)
      const plan = ctx.planFor(task, ctx.withProject(told, project), project)
      const { model } = plan
      const prompt = cut === null ? plan.prompt : `${plan.prompt.trimEnd()}\n\n${cut.tail}`
      // A note the prompt holds whole comes with the session; only without one does the prompt point at a file.
      const notePath = session.note == null ? noteOf(session) : null
      const note = session.note ?? await readNote(notePath)
      const at = new Date().toISOString()
      const extras = ctx.agentExtras(home, project, task)
      const sessionId = startedWith(ctx, project, task, await ctx.launchIn(home, { name: task, cwd: session.workdir, prompt, model, settings: await ctx.settingsFor(task, session.workdir, project), ...extras }, project))
      const snapshot = { at, task, sessionId, previous: session.sessionId, reason: snapshotReason(reason), prompt, notePath, note }
      ctx.writes.add(`the handoff snapshot of ${task}`, handedOver(snapshot))
      return sessionId
    },
    launchFix: async (project, name, report, reran) => {
      const home = ctx.homeOf(ctx.choiceFor(project).account)
      await ctx.daemons.prepare(home)
      const place = await ctx.places.ready(project, name)
      const text = fixPrompt(report, place, ctx.promptLanguage(project), ctx.branchOf(project), reran === true)
      const { prompt, model } = ctx.planFor(name, ctx.withProject(text, project), project)
      const extras = ctx.agentExtras(home, project, name)
      return startedWith(ctx, project, name, await ctx.launchIn(home, { name, cwd: place.path, prompt, model, settings: await ctx.settingsFor(name, place.path, project), ...extras }, project))
    },
    launchCarry: async (project, name, report) => {
      const home = ctx.homeOf(ctx.choiceFor(project).account)
      await ctx.daemons.prepare(home)
      const place = await ctx.places.ready(project, name)
      const { prompt, model } = ctx.planFor(name, ctx.withProject(carryPrompt(report, place, ctx.promptLanguage(project), ctx.branchOf(project)), project), project)
      const extras = ctx.agentExtras(home, project, name)
      return startedWith(ctx, project, name, await ctx.launchIn(home, { name, cwd: place.path, prompt, model, settings: await ctx.settingsFor(name, place.path, project), ...extras }, project))
    },
    carried: (project, commit) => landedCommit(ctx.git, ctx.configStore.current.projects[project]!, commit, ctx.branchOf(project)),
    // PR mode is the forge's landing, a project without git has nothing to land (BTN-1581).
    land: async (project, task, commit) => {
      if (isPlain(ctx.configStore.current, project) || ctx.pullRequestsOn(project)) return { state: 'none' }
      const repo = ctx.configStore.current.projects[project]!
      const check = landingCheck(ctx, project, repo)
      const outcome = await landTask(ctx.git, repo, { task, main: ctx.branchOf(project), ...(commit !== undefined && { commit }), ...(check !== undefined && { check }) })
      if (outcome.state !== 'none') console.log(`git: the landing of ${task} into ${ctx.branchOf(project)}: ${landingLine(outcome)}`)
      return outcome
    },
    // Another machine pushed main (BTN-1583): only a fast-forward, a checkout in use is left as it is.
    forward: (project, commit) => fastForwardTo(ctx.git, ctx.configStore.current.projects[project]!, ctx.branchOf(project), commit),
    stop: async (session) => {
      await ctx.stopIn(ctx.homeOf(session.account), session)
      const task = ctx.sessions.find((view) => view.sessionId === session.sessionId)?.task
      if (task !== undefined) ctx.writes.add(`the push of ${task}`, pushOf(ctx, ctx.projectOf(task), task, session.workdir))
    },
    finish: async (project, task, pull) => {
      const repo = ctx.configStore.current.projects[project]!
      if (isPlain(ctx.configStore.current, project)) {
        // The folder is the project's and stays: only the task's own sessions and packages go.
        const { warnings } = await ctx.stopTaskSessions(project, repo, task, 0, true)
        ctx.packages.release(project, task)
        for (const warning of warnings) console.warn(`cleanup: ${task}: ${englishOf(warning)}`)
        // The task's agent may have made the folder a repository: the page then offers to turn git on (BTN-1025).
        void ctx.gitFound.check(project)
        return { warnings, syncError: null }
      }
      const span = isOwnName(task) ? 0 : ctx.slotSpan(project)
      let stopped: Awaited<ReturnType<typeof stopTaskSessions>>
      let finished: Awaited<ReturnType<typeof finishWorktree>>
      try {
        stopped = await ctx.stopTaskSessions(project, repo, task, Math.max(span, 1))
        const main = ctx.branchOf(project)
        const check = mergeCheck(ctx, project, repo)
        const drop = { ...(pull === undefined ? {} : { force: pull.force, remote: pull.remote }), ...(check === undefined ? {} : { check }) }
        const cleanup = ctx.configStore.current.settings[project]?.slotCleanup
        finished = await (span > 0 ? finishSlot(ctx.git, repo, task, span, main, drop, cleanup) : finishWorktree(ctx.git, repo, task, main, drop))
      } catch (error) {
        console.error(`git: cleanup after ${task} failed: ${englishOf(noticeOf(error))}`)
        throw error
      }
      ctx.packages.release(project, task)
      const left = deferLeftFolder(ctx, project, repo, task, finished.warnings)
      const outcome = { ...finished, warnings: [...stopped.warnings, ...left] }
      if (finished.freed !== undefined) {
        const { slot, bytes, files } = finished.freed
        console.log(`cleanup: ${task}: the slot ${slot} freed ${megabytes(bytes)} MB of temporary files (${files} ${files === 1 ? 'file' : 'files'})`)
      }
      for (const warning of outcome.warnings) console.warn(`git: ${task}: ${englishOf(warning)}`)
      if (outcome.syncError !== null) console.error(`git: sync of ${project} after ${task} failed: ${englishOf(outcome.syncError)}`)
      // The task's row shows what the cleanup left as soon as the cleanup is over, not the folder it has just removed.
      await ctx.works.refresh(project)
      return outcome
    },
    sync: ctx.syncProject,
    dropRemoteBranch: (project, branch, remote) => dropRemoteBranch(ctx.git, ctx.configStore.current.projects[project]!, branch, remote),
    changes: (project, workdir) => changesOf(ctx.git, workdir, ctx.branchOf(project)),
    pushPull: (project, task, request) => pushPullOf(ctx, project, task, request),
    trackerMissing: (project) => ctx.packages.trackerMissing(project),
    launchBlock: (project, task) => {
      const choice = ctx.choiceFor(project, task)
      const mismatch = mismatchNotice(choice, task || projectLabel(ctx.configStore.current, project), mismatchedAccount(ctx, choice))
      if (mismatch !== undefined) return mismatch
      // The hub's chain names the machine (`blocked` in `src/service/chain.ts`): only it knows the name the person gave it.
      if (choice.absent !== undefined) return notice('machines.accountAbsent', { account: ctx.brief.accountOf(choice.absent)?.email ?? choice.absent, machine: '', name: '', agent: choice.provider })
      return ctx.cliCopies.blocked(choice.provider) ?? ctx.openCodeMove.blocked(choice.provider) ?? accountBlock(choice.account)
    },
    ...mainMachineDeps({
      repo: (project) => ctx.configStore.current.projects[project]!,
      plain: (project) => isPlain(ctx.configStore.current, project),
      main: ctx.branchOf,
      git: ctx.git,
      pullRequests: ctx.pullRequestsOn,
      settings: (project) => ctx.configStore.current.settings[project]?.ci ?? DEFAULT_CI,
      commands: (project) => ctx.configStore.current.settings[project]?.check ?? [],
      reported: (project, task) => ctx.brief.report(project, task),
      prepare: (project, task) => ctx.places.prepare(project, task),
      place: async (project, task) => (await ctx.places.readyAhead(project, task)).path,
      runCheck: (project, task, cwd) => runCheck(ctx.configStore.current.settings[project]?.check ?? [], ctx.taskRun(task, cwd, ctx.choiceFor(project, task).account)),
      runAfterGreen: (project, cwd) => runAfterGreen(ctx.configStore.current.settings[project]?.afterGreen ?? [], ctx.taskRun(project, cwd, ctx.choiceFor(project).account)),
      forward: (project, commit) => fastForwardTo(ctx.git, ctx.configStore.current.projects[project]!, ctx.branchOf(project), commit),
    }),
  }
}

export function wirePlaces(ctx: MachineContext): TaskPlaces {
  return new TaskPlaces({
    git: ctx.git,
    main: ctx.branchOf,
    plain: (project) => isPlain(ctx.configStore.current, project),
    place: async (project, task, { ahead = false, at } = {}) => {
      const repo = ctx.configStore.current.projects[project]!
      if (isPlain(ctx.configStore.current, project)) {
        await mkdir(repo, { recursive: true })
        // One session at a time in the folder: what released tasks left in it goes before the launch (exception 5).
        if (!ahead) await ctx.vacateSlot(repo, task, true)
        return { path: repo, branch: null }
      }
      const main = ctx.branchOf(project)
      await requireBranch(ctx.git, repo, project, main)
      if (!ahead) await requireCheckedOut(ctx.git, repo, project, main)
      await ensureIgnored(ctx.git, repo)
      // Not ahead: while the chain waits for the CI or the commands after green, main must stay at the commit they judge.
      if (!ahead) await fastForwardMain(ctx.git, repo, main)
      const count = ctx.configStore.current.slots[project]
      const span = ctx.slotSpan(project)
      if (isOwnName(task)) return prepareWorktree(ctx.git, repo, task, main, ahead)
      if (count === undefined) return (span > 0 ? await heldSlot(ctx.git, repo, task, span) : undefined) ?? prepareWorktree(ctx.git, repo, task, main, ahead)
      const pool = { count, span, main, ahead, occupancy: (path: string) => ctx.slotUse(path, task), vacate: (path: string) => ctx.vacateSlot(path, task) }
      return prepareSlot(ctx.git, repo, task, at === undefined ? pool : { ...pool, at })
    },
    setUp: (project, task, path) => {
      // Only a worktree or a slot: the project's own checkout is the person's, not the task's.
      const own = !isPlain(ctx.configStore.current, project) && !samePath(path, ctx.configStore.current.projects[project]!)
      const folder = own ? folderProcesses({ folder: path, task, agents: () => (ctx.agentsRead ? ctx.agents : null) }) : undefined
      return runBeforeStart(ctx.configStore.current.settings[project]?.beforeStart ?? [], ctx.taskRun(task, path, ctx.choiceFor(project, task).account), folder)
    },
  })
}

export function taskRun(ctx: MachineContext, task: string, cwd: string, account: string): SetupRun {
  const env = () => accountEnv(account, (key) => ctx.homes.find(key), ctx.agentOf, sessionBase(process.env, ctx.packages.keyNames(), ctx.envFile.own()))
  return { task, cwd, shell: systemShell(env), log: (line) => console.log(line) }
}

export async function syncProject(ctx: MachineContext, project: string): Promise<Notice | null> {
  const repo = ctx.configStore.current.projects[project]!
  if (isPlain(ctx.configStore.current, project)) return null
  const remotes = (await ctx.git(repo, ['remote'])).out.split(/\s+/).filter(Boolean)
  return remotes.length === 0 ? null : syncMain(ctx.git, repo, remotes, ctx.branchOf(project), mergeCheck(ctx, project, repo))
}

/**
 * The project's `commands.check` on main merged with another machine's commits, before its push (BTN-995): only for a
 * project several tasks run at once (`width` above 1), whose lanes may push from different machines.
 */
function mergeCheck(ctx: MachineContext, project: string, repo: string): MergeCheck | undefined {
  if ((ctx.configStore.current.settings[project]?.width ?? 1) <= 1) return undefined
  return landingCheck(ctx, project, repo)
}

/** The project's `commands.check` on main merged with what a remote got meanwhile, before a landing pushes it (BTN-1581): whatever the width. */
function landingCheck(ctx: MachineContext, project: string, repo: string): MergeCheck | undefined {
  const commands = ctx.configStore.current.settings[project]?.check ?? []
  if (commands.length === 0) return undefined
  return { run: () => runCheck(commands, ctx.taskRun(project, repo, ctx.choiceFor(project).account)) }
}

const FAILED_LINE = {
  network: 'the remote is out of reach',
  server: "the remote's server answered with an error",
  race: 'the fetch met a parallel update of the refs',
  refused: 'refused',
} as const

function landingLine(outcome: LandOutcome): string {
  if (outcome.state === 'landed') return 'pushed'
  if (outcome.state === 'failed') return `${FAILED_LINE[outcome.transient ?? 'refused']}: ${englishOf(outcome.failure)}`
  if (outcome.state === 'returned' && 'files' in outcome) return `conflicts with ${outcome.remote} in ${outcome.files.join(', ')}, main rolled back`
  if (outcome.state === 'returned') return `${outcome.red.command} exited with ${outcome.red.code} on the merge with ${outcome.remote}, main rolled back`
  return 'nothing to land'
}

export function wireKeepWarm(ctx: MachineContext): KeepWarm {
  return new KeepWarm({
    hours: () => ctx.configStore.current.keepWarm,
    sessions: (): WarmFacts[] =>
      ctx.brief.warm().flatMap((each) => {
        const view = ctx.warmable(each)
        if (view === undefined) return []
        const session = ctx.monitor.handoff(view.task)
        const forks = session !== undefined && ctx.agentOf(ctx.homeOf(session.account)).warmsOnTool === true
        // A session stopped for the fix of main has no live turn to tell an open tool call by: its agent's fork decides (BTN-1616).
        const onTool = (view.onTool === true || each.interrupted === true) && forks
        return [{
          ...(each.interrupted && { stopped: true as const }),
          task: view.task,
          sessionId: view.sessionId,
          busy: ctx.agentStatus(view.task) === 'busy',
          onTool,
          // `shell` is Claude's own sign of a background command; a background agent may show as plain `busy`, the transcript's turn end covers both.
          ended: view.turnEnded === true || agentOfSession(ctx.agents, view.sessionId)?.status === 'shell',
          held: ctx.monitor.holds.held(view.sessionId),
          limited: view.lamp === 'limit',
          cache: view.cache,
        }]
      }),
    ping: async ({ task, sessionId, cache, stopped }) => {
      const view = ctx.warmable({ task, sessionId, ...(stopped && { interrupted: true as const }) })
      const session = ctx.monitor.handoff(task)
      if (view === undefined || session === undefined) throw new Error(`the session ${sessionId} is not live`)
      const home = ctx.homeOf(session.account)
      const project = ctx.projectOf(task)
      const start: SessionStart = { name: task, cwd: session.cwd, prompt: KEEP_WARM_PROMPT, model: view.model, settings: await ctx.settingsFor(task, session.cwd), ...ctx.agentExtras(home, project, task) }
      const at = new Date().toISOString()
      const spend = await ctx.agentOf(home).warm!(home, session, start)
      // What the ping took from the limit reaches Tally only this way (BTN-1413): its fork writes no transcript.
      const ping = warmPingOf(spend, { at, sessionId, task, project: project ?? null, account: session.account, model: view.model, ttl: cache?.ttl ?? '5m' })
      // A fork that sent no request took nothing, and its zeros would read as a miss after a restart (BTN-1860).
      if (ping.input + ping.cacheRead + ping.cacheWrite5m + ping.cacheWrite1h > 0) ctx.writes.add(`the keep-warm ping of ${task}`, ctx.tell.record(WARM_EVENT, ping))
      return spend
    },
    onWarm: () => ctx.tell.changed(),
    transcript: async ({ task }) => {
      const path = ctx.monitor.handoff(task)?.transcript
      if (path == null) return null
      const info = await stat(path)
      return { size: info.size, modifiedAt: info.mtime.toISOString(), lastEntryAt: ctx.liveView(task)?.lastActivityAt ?? null }
    },
    now: () => new Date(),
    log: (line) => console.log(line),
  })
}

export function wireWorks(ctx: MachineContext): TaskWorks {
  /** By project and folder: a project removed from the config leaves a few entries behind until the restart. */
  const caches = new Map<string, FolderCache>()
  const cacheOf = (project: string) => caches.get(project) ?? caches.set(project, new FolderCache()).get(project)!
  return new TaskWorks({
    read: async (project) => {
      const repo = ctx.configStore.current.projects[project]!
      // A folder not on this disk holds no work: the project lives on another machine (BTN-2466).
      if (isPlain(ctx.configStore.current, project) || !existsSync(repo)) return { works: {}, diffs: {} }
      return worksOf(ctx.git, repo, ctx.branchOf(project), ctx.brief.tasksOf(project), cacheOf(project))
    },
    ttlMs: ctx.WORK_TTL_MS,
    now: () => Date.now(),
    activity: (task) => {
      const times = ctx.sessions.filter((each) => each.task === task && each.lastActivityAt !== null).map((each) => Date.parse(each.lastActivityAt!))
      return times.length === 0 ? null : Math.max(...times)
    },
    busy: (task) => ctx.agentStatus(task) === 'busy',
    onChange: () => ctx.tell.changed(),
    log: (line) => console.warn(line),
  })
}

export function resumeWith(ctx: MachineContext, task: string, session: HandoffSession, prompt: string): Promise<string> {
  return ctx.monitor.holds.during(session.sessionId, async () => {
    if (ctx.approved(task, session, prompt)) return session.sessionId
    const home = ctx.homeOf(session.account)
    const start = await ctx.goOnWith(home, task, session, prompt)
    const went = session.stopped || ctx.liveView(task)?.hungSince != null ? undefined : await ctx.agentOf(home).reply?.(home, session, start)
    if (went != null) return went
    ctx.monitor.holds.starts(session.sessionId)
    const started = Date.now()
    if (!session.stopped) await ctx.stopIn(home, session)
    const stopped = Date.now()
    let sessionId: string
    try {
      await ctx.daemons.prepare(home)
      sessionId = await ctx.resumeIn(home, session, start)
    } catch (error) {
      if (!session.stopped) await unstopAfter(ctx, home, task, session)
      throw error
    }
    console.log(`sessions: ${task} resumed in ${Date.now() - started} ms (stop ${stopped - started} ms)`)
    return startedWith(ctx, ctx.projectOf(task), task, sessionId)
  }, ctx.liveView(task)?.ask?.id ?? null)
}

/** Remembers the packages the task's session got (BTN-2041): its start left them in the task's pin. */
function startedWith(ctx: MachineContext, project: string | undefined, task: string, sessionId: string): string {
  if (project !== undefined) ctx.startedPackages.record(sessionId, project, task, ctx.packages.pinnedNames(project, task))
  return sessionId
}

/**
 * Whether the user's message goes into the task's or chat's live session by a stop and a resume: servers of a Claude
 * `--bg` session changed in a way only a new process takes (invariant 1, exception 17, BTN-2319). Only between turns, with
 * no background command, question or dialog; at any other time the message goes as ever and the set waits for the next
 * one. A session that steers takes its set right here, a change that failed before tried again.
 */
export async function restarts(ctx: MachineContext, task: string, session: HandoffSession): Promise<boolean> {
  if (steers(ctx.agents, session.sessionId)) {
    await ctx.liveApply.apply(task, true)
    return false
  }
  return takesLive(ctx, task, session) && ctx.agentStatus(task) === 'idle' && agentOfSession(ctx.agents, session.sessionId)?.status !== 'shell' && ctx.liveApply.pending(task)
}

/** A refused resume leaves the session as the stop before it found it (EKR-188): a reply from the page may try again. */
async function unstopAfter(ctx: MachineContext, home: AccountHome, task: string, session: HandoffSession): Promise<void> {
  try {
    await ctx.agentOf(home).unstop?.(home, session)
  } catch (error) {
    console.warn(`sessions: ${task} stays stopped after a refused resume: ${String(error)}`)
  }
}

/**
 * The user's reply to a live Claude session that ended its turn, written into its inbox socket (BTN-1322): the session
 * starts its next turn by itself, with no stop and no resume. Not for a session that waits on a question or a
 * permission dialog (the stop and the resume answer it), one stopped or hung, or one that steers (`resumeWith` puts the
 * reply straight in). The reply becomes a mailbox row, for its mark in the transcript and its delivery in the chat.
 */
export async function toldInbox(ctx: MachineContext, task: string, session: HandoffSession, prompt: string): Promise<boolean> {
  if (!ctx.inboxes.knows(session.sessionId) || !takesLive(ctx, task, session)) return false
  const { text, files } = replyParts(prompt, null)
  return tellMail(inboxMailOf(ctx), task, session.sessionId, typedText(text), files)
}

/**
 * The user's reply to a live session that ended its turn (a turn on a background command too), typed in as its own
 * prompt by its agent (`Agent.typeIn`, a Claude `--bg` session's daemon, BTN-1824): unlike the inbox, the session sees
 * it as its user's, not another session's. Tried before the inbox, never mid-turn; the same sessions are left out.
 */
export async function typedIn(ctx: MachineContext, task: string, session: HandoffSession, prompt: string): Promise<boolean> {
  if (!takesLive(ctx, task, session)) return false
  const status = ctx.agentStatus(task)
  // The chain's status counts a turn ended on a background command as busy for an hour (`turnStatus`): the daemon's own `shell` tells it from mid-turn (BTN-1842).
  const shell = status === 'busy' && agentOfSession(ctx.agents, session.sessionId)?.status === 'shell' && !ctx.monitor.holds.turning(session.sessionId, null)
  const home = ctx.homes.find(session.account)
  if ((status !== 'idle' && !shell) || home === undefined) return false
  if ((await ctx.agentOf(home).typeIn?.(home, session, prompt)) !== true) return false
  console.log(`chain: ${task}: the page's message was typed into the session ${session.sessionId} by its daemon`)
  return true
}

/**
 * The user's chat message to a session mid-turn (`MachineChat.tell`, BTN-1923). Only a turn that waits on a background
 * command (the daemon's `shell`) gets it here: typed in by its daemon, or else through its inbox. A turn at work —
 * a tool call, a foreground command, the model writing — is `false` and takes it from the hooks' mailbox at its next
 * call: the CLI hands an inbox message over as another session's, and a model may drop it as not its user's (ASD-60).
 */
export async function toldWaiting(ctx: MachineContext, task: string, session: HandoffSession, prompt: string): Promise<boolean> {
  if (agentOfSession(ctx.agents, session.sessionId)?.status !== 'shell') return false
  return (await typedIn(ctx, task, session, prompt)) || (await toldInbox(ctx, task, session, prompt))
}

/** A live session that may take the user's message with no stop: not one stopped, hung, steering, or waiting on a question or a permission dialog. */
function takesLive(ctx: MachineContext, task: string, session: HandoffSession): boolean {
  if (session.stopped || steers(ctx.agents, session.sessionId)) return false
  const view = ctx.liveView(task)
  return view?.ask == null && view?.hungSince == null && ctx.approvals.ask(session.sessionId) === null
}

export function approved(ctx: MachineContext, task: string, session: HandoffSession, prompt: string): boolean {
  const ask = ctx.approvals.ask(session.sessionId)
  const move = ask === null ? null : ctx.approvals.answer(session.sessionId, prompt)
  if (move === null) return false
  if (move.kind === 'allow' && move.message !== null) {
    const { text, files } = replyParts(prompt, ask)
    // The mailbox keeps a chat command as typed: the hook expands it again when it delivers the message. A machine
    // elsewhere hands it to the hub's, where its sessions' hooks ask (BTN-1931).
    const toHub = ctx.tell.mail
    if (toHub === undefined) ctx.mailbox.post(task, session.sessionId, typedText(text), files)
    else toHub(task, session.sessionId, typedText(text), files)
  }
  console.log(`sessions: ${task}: the user ${move.kind === 'allow' ? 'allowed' : 'denied'} the call the session ${session.sessionId} waited to have approved`)
  return true
}

export async function goOnWith(ctx: MachineContext, home: AccountHome, task: string, session: HandoffSession, prompt: string): Promise<SessionStart> {
  const { model } = ctx.planFor(task, prompt)
  const extras = ctx.agentExtras(home, ctx.projectOf(task), task)
  return { name: task, cwd: session.cwd, prompt, model, settings: await ctx.settingsFor(task, session.cwd), ...extras }
}

export async function steer(ctx: MachineContext, task: string, session: HandoffSession, prompt: string): Promise<boolean> {
  const home = ctx.homeOf(session.account)
  return (await ctx.agentOf(home).reply?.(home, session, await ctx.goOnWith(home, task, session, prompt))) != null
}

export function occupantsOf(ctx: MachineContext, slot: string, task: string): { idle: import("../sessions/occupants.js").Occupant[]; busy: import("../sessions/occupants.js").Occupant[]; } {
  const owners = new Map(ctx.journal.map((entry) => [entry.sessionId, entry.task]))
  return slotOccupants(ctx.agents, owners, slot, task)
}

export function slotUse(ctx: MachineContext, slot: string, task: string): SlotUse {
  const { idle, busy } = ctx.occupantsOf(slot, task)
  return { idle: idle.length > 0, busy: busy.map((each) => `${each.task} (${each.agent.sessionId})`) }
}

/**
 * Stops the live sessions other tasks left in the slot before `task` takes it, refusing while one is mid-turn.
 * `shared` — the folder of a project without git, which every task works in (BTN-962): the same stop, its own notices.
 */
export async function vacateSlot(ctx: MachineContext, slot: string, task: string, shared = false): Promise<void> {
  const { idle, busy } = ctx.occupantsOf(slot, task)
  if (busy.length > 0) {
    if (shared) throw fail('folder.busy', { tasks: [...new Set(busy.map((each) => each.task))], task })
    throw fail('slot.busyStart', { slot, sessions: busy.map((each) => `${each.task} (${each.agent.sessionId})`), task })
  }
  for (const { agent, task: owner } of idle) {
    try {
      await ctx.stopIn(ctx.homeOf(agent.account ?? 'global'), { agentId: agent.id!, sessionId: agent.sessionId })
    } catch (error) {
      const params = { session: agent.sessionId, owner, task }
      throw shared
        ? fail('folder.stopFailed', params, { cause: noticeOf(error) }, { cause: error })
        : fail('slot.stopFailed', { ...params, slot }, { cause: noticeOf(error) }, { cause: error })
    }
    console.log(`${shared ? 'folder' : 'slot'}: stopped the session ${agent.sessionId} of ${owner} before ${task} took ${slot}`)
  }
}

/**
 * Pushes the task's branch from its folder (BTN-1270, `docs/chain/worktrees.md`, "Task branches on the remote"), so
 * another machine can take the task over. The chain's own sessions and plain projects have none; a refused push is a
 * log line, never a stop of the chain. A task the hub did not vouch for (`LaunchBrief.own`, BTN-1419) may be an
 * outsider's (BTN-1207): its branch is not pushed while it changes a file `guardedFiles` names, since the push runs the
 * branch's workflows (BTN-1274, BTN-1418). `onlyNew` — at the end of a turn (BTN-1274): only a branch with new
 * commits, in PR mode too, where the branch then reaches the forge before its pull request.
 */
export async function pushOf(ctx: MachineContext, project: string | undefined, task: string, folder: string, onlyNew = false): Promise<void> {
  if (project === undefined || isOwnName(task) || isPlain(ctx.configStore.current, project)) return
  try {
    const options = { main: ctx.branchOf(project), ...(onlyNew && { onlyNew }), ...(!ctx.briefed.own(task) && { held: guardedFiles }) }
    const pushed = await pushTaskBranch(ctx.git, folder, task, options)
    if ('skipped' in pushed && pushed.skipped === 'held') {
      console.log(`push: the branch of ${task} is not pushed: ${pushed.failure ?? `it changes ${pushed.files.join(', ')}`}`)
    } else if ('failed' in pushed && pushed.failed !== undefined) console.warn(`push: ${pushed.branch} of ${task} was not pushed to ${pushed.remote}: ${pushed.failed.trim()}`)
    else if ('branch' in pushed) console.log(`push: ${pushed.branch} of ${task} is pushed to ${pushed.remote}`)
  } catch (error) {
    console.warn(`push: the branch of ${task} was not pushed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The git half of opening a pull request in the task's folder here (BTN-1965); a refusal names it under the project's checkout (BTN-1150). */
async function pushPullOf(ctx: MachineContext, project: string, task: string, request: PullPushRequest): Promise<PullPush | null> {
  const { workdir, note, remote, base, outsider } = request
  try {
    return await pushPullBranch(ctx.git, workdir, note, remote, base, outsider === true ? task : undefined)
  } catch (error) {
    const why = noticeOf(error)
    if (why.code !== 'review.noBranch' && why.code !== 'review.dirty' && why.code !== 'review.gitFailed') throw error
    throw new NoticeError({ ...why, params: shownUnder(why.params.path, ctx.configStore.current.projects[project]!) })
  }
}

/** The patterns a slot's cleanup after Done deletes when the task's place is one of the project's slots (BTN-1315); `[]` — not a slot. */
function slotCleanOf(ctx: MachineContext, project: string, path: string): readonly string[] {
  const span = ctx.slotSpan(project)
  if (span === 0) return []
  const repo = ctx.configStore.current.projects[project]!
  if (!slotPaths(repo, span).some((slot) => samePath(slot, path))) return []
  return (ctx.configStore.current.settings[project]?.slotCleanup ?? DEFAULT_SLOT_CLEANUP).clean
}

export function slotSpan(ctx: MachineContext, project: string): number {
  const span = Math.max(ctx.slotsSeen.get(project) ?? 0, ctx.configStore.current.slots[project] ?? 0)
  ctx.slotsSeen.set(project, span)
  return span
}
