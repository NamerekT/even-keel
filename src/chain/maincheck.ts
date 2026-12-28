import type { FinishOutcome } from '../git/types.js'
import type { MachineMainPort } from '../machine/port.js'
import { failedKey } from '../ci/model.js'
import { shortCommit, type CiVerdict, type RedRun } from '../ci/verdict.js'
import { englishOf, notice, noticeOf, type Notice } from '../notice/notice.js'
import { isFixName } from './fix.js'
import { retriesOf, retryAlive, RUNNER_WINDOW_MS } from './runnerretry.js'
import type { AfterGreenRun, ChainState, MainCheckDeps, MainCheckRun, MainCiView, MainFailure, MainGate, MainPush, PushBy, RedReport, SessionFix } from './model.js'

/** How long the chain waits for the tracker to list the fix task it has just created. */
export const FIX_LISTED_MS = 5 * 60_000

/** How long a push left unchecked is still watched for a late verdict (BTN-719), past the last rerun of its runs. */
export const LATE_MS = 60 * 60_000

/** How long the rerun of a red commit's failed jobs is awaited before the red it started from decides (BTN-846). */
export const RERUN_MS = 60 * 60_000

/** How many latest pushes of a project's main the panel can say who made. */
const PUSHES_KEPT = 50

export interface MainStop {
  project: string
  notice: Notice
}

type IsOpen = (project: string, task: string) => boolean

/** The fix of the remote's red main another project (`by`) is doing; `at` — when it began. */
export interface PeerFix {
  by: string
  task: string
  commit: string
  at: string
}

/** The tasks of the project's pushes still awaiting a verdict. */
const pushedTasks = (gate: MainGate): string[] => [...(gate.check?.tasks ?? []), ...(gate.local?.tasks ?? [])]

// The CI after a push of main (BTN-103): the next launch waits for its verdict, a red main becomes one fix task,
// and a red push of that fix stops the chain instead of filing another. Without a CI to judge it, the project's
// own check does (BTN-104): before the merge on the task's branch, and on main in the next task's place if main moved.
// With `ci.fixTask` off (BTN-115) the fix is a session without a task, which the dispatcher starts (`MainFix`).
// A green main runs the project's `commands.afterGreen` in its checkout (BTN-156), one run at a time per project.
// Projects of one remote and main branch (BTN-217) share the fix: while one fixes a red main, the others' launches wait
// and their red pushes start no second fix.
export class MainCheck {
  private readonly prepared = new Map<string, string>()
  /** The run of `commands.afterGreen` going on, by project, and the green push due after it. */
  private readonly afterRuns = new Map<string, { commit: string; since: string; next?: MainPush }>()
  /** The remote's main of each project as last seen; the first look is no push. */
  private readonly remotes = new Map<string, string>()
  /** The latest push of main the chain did not make, by project (BTN-707): awaited only for `commands.afterGreen`, it holds no launch. */
  private readonly outside = new Map<string, MainPush>()
  /** Who pushed the latest commits of each project's main the service saw (BTN-829), oldest first. */
  private readonly pushers = new Map<string, Map<string, PushBy>>()
  /** The commit the latest landing of each project pushed, until `pushed` takes it after the task's close (BTN-1941). */
  private readonly landedCommits = new Map<string, string>()
  /** Whether the red commit of the project's fix is behind its green one, asked of git once per pair (`outrun`). */
  private readonly pasts = new Map<string, { key: string; past: boolean }>()

  constructor(
    private readonly state: ChainState,
    private readonly deps: MainCheckDeps,
    private readonly machine: MachineMainPort,
    private readonly now: () => Date,
    private readonly log: (message: string) => void,
    /** `save` — the state must reach the disk now; `wake` — a run of `commands.afterGreen` ended. */
    private readonly hooks: { save: () => void; wake: () => void },
  ) {}

  /** The run of the project's `commands.afterGreen` the next launch waits for. */
  afterGreenRun(project: string): { commit: string; since: string } | undefined {
    const run = this.afterRuns.get(project)
    return run === undefined ? undefined : { commit: run.commit, since: run.since }
  }

  /** What the CI panel shows of the project's main (BTN-829). */
  view(project: string): MainCiView {
    const late = this.state.ci[project]?.late
    const judging = this.state.ci[project]?.check?.commit ?? late?.push.commit
    const record = this.state.ci[project]?.afterGreenRun
    const after = record !== undefined && this.deps.afterGreen(project) ? { ...record, running: this.afterRuns.get(project)?.commit === record.commit } : undefined
    const until = late === undefined ? '' : new Date(this.lateSince(project, late.push) + LATE_MS).toISOString()
    return {
      ...(judging !== undefined && { judging }),
      ...(late !== undefined && { late: { commit: late.push.commit, until, ...(late.unanswered && { unanswered: true as const }) } }),
      ...(after !== undefined && { afterGreen: after }),
      pushes: Object.fromEntries(this.pushers.get(project) ?? []),
    }
  }

  private pushedBy(project: string, commit: string, by: PushBy): void {
    const pushes = this.pushers.get(project) ?? new Map<string, PushBy>()
    this.pushers.set(project, pushes)
    pushes.delete(commit)
    pushes.set(commit, by)
    for (const old of pushes.keys()) {
      if (pushes.size <= PUSHES_KEPT) break
      pushes.delete(old)
    }
  }

  /** The tree the check before the task's merge reported, read before its cleanup; `null` — no report. */
  reportedTree(project: string, task: string): string | null {
    try {
      return this.machine.reportedTree(project, task)
    } catch {
      return null
    }
  }

  /**
   * A landing pushed main of the remote at `commit` (BTN-1941): the push is the chain's from now on, not one from outside,
   * though `pushed` judges it only after the tracker closed the task. A move to it seen before is taken back.
   */
  landed(project: string, commit: string): void {
    this.landedCommits.set(project, commit)
    this.pushedBy(project, commit, 'chain')
    if (this.outside.get(project)?.commit === commit) this.outside.delete(project)
  }

  /**
   * After the cleanup of a done task synced main: the CI's verdict on the commit is awaited; `tree` — `reportedTree`.
   * `from` — what the machine that pushed said (BTN-995): the commit and tree it pushed, else the machine whose main to
   * read; neither — the own machine's.
   */
  async pushed(project: string, task: string, tree: string | null, from: Pick<FinishOutcome, 'main' | 'machine'> = {}): Promise<void> {
    let commit: string | null
    try {
      commit = from.main?.commit ?? (await this.machine.head(project, from.machine))
    } catch (error) {
      this.log(`ci: ${project}: main after ${task} is unknown: ${englishOf(noticeOf(error))}`)
      return
    }
    if (commit === null) return
    this.pushedBy(project, commit, 'chain')
    if (this.outside.get(project)?.commit === commit) this.outside.delete(project)
    if (this.landedCommits.get(project) === commit) this.landedCommits.delete(project)
    const gate = this.gate(project)
    if (gate.check?.commit === commit) {
      if (!gate.check.tasks.includes(task)) gate.check.tasks.push(task)
      return
    }
    if (gate.green === commit) return
    delete gate.late
    const pushedTree = from.main?.tree ?? (tree === null ? null : await this.machine.tree(project, commit, from.machine).catch(() => null))
    const checked = tree !== null && pushedTree === tree
    const earlier = [...(gate.local?.tasks ?? []), ...(gate.check?.tasks ?? [])]
    delete gate.local
    const push: MainPush = {
      commit,
      at: this.now().toISOString(),
      tasks: [...earlier, task],
      ...(checked ? { checked: true as const } : {}),
      ...(tree === null && this.deps.checking(project).commands.length > 0 ? { unreported: true as const } : {}),
    }
    if (this.deps.verdict(project, commit, push.at).state === 'none') {
      delete gate.check
      this.withoutCi(project, gate, push, [])
      return
    }
    gate.check = push
    // A watch polls when its checkout's remote main moves; a push of a machine elsewhere need not move it, and unpolled
    // the push would pass for one no runner took.
    this.deps.lookAgain(project)
    this.log(`ci: ${project}: main is at ${shortCommit(commit)} after ${push.tasks.join(', ')}; waiting for the CI`)
  }

  /**
   * The push the next launch of the project waits on; `fix` — the tracker has yet to list the fix task; a `PeerFix` —
   * another project of the remote is fixing its red main.
   */
  holds(project: string, listed: string[], open: IsOpen): MainPush | 'fix' | PeerFix | null {
    return this.ownHold(project, listed) ?? this.peerFix(project, open) ?? null
  }

  private ownHold(project: string, listed: string[]): MainPush | 'fix' | null {
    const gate = this.state.ci[project]
    if (gate === undefined) return null
    const now = this.now().getTime()
    if (gate.check !== undefined) {
      const wait = this.deps.waitMs(project)
      if (wait === null || now - Date.parse(gate.check.at) < wait) return gate.check
    }
    const fix = gate.fix
    const awaited = fix !== undefined && !isFixName(fix.task) && !listed.includes(fix.task) && !pushedTasks(gate).includes(fix.task)
    return awaited && now - Date.parse(fix.at) < FIX_LISTED_MS ? 'fix' : null
  }

  /**
   * The fix of a red main another project of the same remote is doing (BTN-217): a session about to start or at work,
   * a fix task still open, or a push of either still awaiting its verdict. A fix task gone from the tracker with no push
   * of it holds nobody.
   */
  private peerFix(project: string, open: IsOpen): PeerFix | undefined {
    for (const peer of this.deps.peers(project)) {
      const gate = this.state.ci[peer]
      const fix = gate?.fix
      if (gate === undefined || fix === undefined) continue
      const live = fix.report !== undefined || pushedTasks(gate).includes(fix.task) || open(peer, fix.task)
      if (live) return { by: peer, task: fix.task, commit: fix.commit, at: fix.at }
    }
    return undefined
  }

  /** The fix a session without a task does or is about to do; gone once its branch has landed. */
  sessionFix(project: string): SessionFix | undefined {
    const fix = this.state.ci[project]?.fix
    return fix?.report === undefined ? undefined : { task: fix.task, commit: fix.commit, report: fix.report, ...(fix.reran === true ? { reran: true as const } : {}) }
  }

  /**
   * The fix session's branch is in main and cleaned up: its push, if one went out, is what judges the fix.
   * Returns the commit main went out at, `null` when it is not known.
   */
  fixLanded(project: string): string | null {
    const gate = this.state.ci[project]
    const fix = gate?.fix
    if (gate === undefined) return null
    if (fix !== undefined && pushedTasks(gate).includes(fix.task)) delete fix.report
    else delete gate.fix
    return gate.check?.commit ?? gate.local?.commit ?? gate.green ?? null
  }

  /**
   * The verdict on the red commit the fix session is for, asked again once its session finds nothing to fix (EKR-88):
   * `green` — a rerun passed, main counts as green and the fix is over; `red` — still red; `waiting` — no verdict yet.
   */
  refixed(project: string): 'green' | 'red' | 'waiting' {
    const gate = this.state.ci[project]
    const fix = gate?.fix
    if (gate === undefined || fix?.report === undefined) return 'waiting'
    const verdict = this.deps.verdict(project, fix.commit, fix.at)
    if (verdict.state !== 'green') {
      // The runs of the commit are over: without a fresh look a rerun would never be seen.
      this.deps.lookAgain(project)
      return verdict.state === 'red' ? 'red' : 'waiting'
    }
    delete gate.fix
    this.passed(project, gate, { commit: fix.commit, at: fix.at, tasks: [] }, 'is green after all, the fix session found nothing to fix')
    return 'green'
  }

  /**
   * Main is green past the red commit the fix session is for (BTN-1328): someone fixed it outside the chain, a push by
   * hand or from another clone, so the fix is no longer wanted and is dropped. Returns that green commit, `null` — none.
   */
  async outrun(project: string): Promise<string | null> {
    const gate = this.state.ci[project]
    const fix = gate?.fix
    const green = gate?.green
    if (gate === undefined || fix?.report === undefined || green === undefined || green === fix.commit) return null
    const key = `${fix.commit} ${green}`
    let past = this.pasts.get(project)
    if (past?.key !== key) {
      // `history` names the candidates behind the commit: here, whether the red one is.
      const found = await this.machine.history(project, green, [fix.commit]).catch(() => null)
      if (found === null) return null
      past = { key, past: found.greens.includes(fix.commit) }
      this.pasts.set(project, past)
    }
    // A skip may have dropped the fix while git was asked.
    if (!past.past || gate.fix !== fix) return null
    delete gate.fix
    this.pasts.delete(project)
    this.log(`ci: ${project}: main is green at ${shortCommit(green)} past ${shortCommit(fix.commit)}; the fix session ${fix.task} is no longer needed`)
    return green
  }

  /** The user gave the fix session up: main stays as it is. */
  dropFix(project: string): void {
    delete this.state.ci[project]?.fix
  }

  /** Landed in the main of the remotes; `local` — merged into the checkout's own main, the landing still to come. */
  merged(project: string, task: string, local = false): Promise<boolean> {
    return this.machine.merged(project, task, local).then((commits) => commits.length > 0, () => false)
  }

  /** The fix task goes before the chain's order while it is open in the chain. */
  fixOf(project: string, listed: string[]): string | undefined {
    const task = this.state.ci[project]?.fix?.task
    return task !== undefined && listed.includes(task) ? task : undefined
  }

  /** Prepares the place of the task the chain waits to launch, once per task. */
  ahead(project: string, task: string): void {
    if (this.prepared.get(project) === task) return
    this.prepared.set(project, task)
    this.machine.prepare(project, task).catch((error: unknown) => {
      this.log(`chain: ${project}: ${task} was not prepared ahead: ${englishOf(noticeOf(error))}`)
    })
  }

  /** The push of main the project's check runs on before the next launch. */
  due(project: string): MainPush | undefined {
    return this.state.ci[project]?.local
  }

  /** Runs the project's check on main in the place of `task`; returns why the chain must stop, if it must. */
  async checkLocally(project: string, task: string, open: IsOpen): Promise<Notice | null> {
    const gate = this.state.ci[project]
    const push = gate?.local
    if (gate === undefined || push === undefined) return null
    let run: MainCheckRun
    try {
      run = await this.machine.checkMain(project, task, push.commit)
    } catch (error) {
      run = { state: 'skipped', reason: englishOf(noticeOf(error)) }
    }
    delete gate.local
    if (run.state === 'green') this.passed(project, gate, push, `passed the check in the place of ${task}`)
    else if (run.state === 'red') return this.red(project, gate, push, { check: run.failure }, open)
    else this.unchecked(project, gate, push, run.reason)
    return null
  }

  /**
   * Asks for the verdict on every awaited push; returns the chains a red push of a fix must stop and the projects
   * whose red main a session without a task is to fix.
   */
  async settle(open: IsOpen): Promise<{ changed: boolean; stops: MainStop[]; fixes: string[] }> {
    const stops: MainStop[] = []
    const fixes: string[] = []
    let changed = this.settleOutside()
    for (const [project, gate] of Object.entries(this.state.ci)) {
      const push = gate.check
      if (push === undefined) continue
      const rerunBefore = gate.rerun
      const { verdict, reran } = await this.judged(project, gate, push)
      if (gate.rerun !== rerunBefore) changed = true
      if (verdict.state === 'pending') continue
      changed = true
      delete gate.check
      if (verdict.state === 'green') {
        this.passed(project, gate, push, reran ? 'is green on a rerun of its failed jobs' : 'is green')
      } else if (verdict.state === 'red') {
        const before = gate.fix
        const stop = await this.red(project, gate, push, { ci: verdict.failed, ...(reran ? { reran: true as const } : {}) }, open)
        if (stop !== null) stops.push({ project, notice: stop })
        else if (gate.fix !== before && gate.fix?.report !== undefined) fixes.push(project)
      } else {
        this.withoutCi(project, gate, push, verdict.state === 'unavailable' ? verdict.reasons : [])
      }
    }
    changed = (await this.settleLate(open, stops, fixes)) || changed
    return { changed, stops, fixes }
  }

  /** A late verdict on a push left unchecked: green as any green, red files the fix as any red main. */
  private async settleLate(open: IsOpen, stops: MainStop[], fixes: string[]): Promise<boolean> {
    let changed = false
    for (const [project, gate] of Object.entries(this.state.ci)) {
      const push = gate.late?.push
      if (push === undefined) continue
      const rerunBefore = gate.rerun
      const { verdict, reran } = await this.judged(project, gate, push)
      if (gate.rerun !== rerunBefore) changed = true
      if (verdict.state === 'green') {
        delete gate.late
        changed = true
        this.passed(project, gate, push, 'is green after all')
      } else if (verdict.state === 'red') {
        delete gate.late
        changed = true
        const before = gate.fix
        const stop = await this.red(project, gate, push, { ci: verdict.failed, ...(reran ? { reran: true as const } : {}) }, open)
        if (stop !== null) stops.push({ project, notice: stop })
        else if (gate.fix !== before && gate.fix?.report !== undefined) fixes.push(project)
      } else if (verdict.state === 'none') {
        delete gate.late
        changed = true
      } else if (this.lateOver(project, push)) {
        delete gate.late
        changed = true
        const minutes = Math.round((this.now().getTime() - Date.parse(push.at)) / 60_000)
        this.log(`ci: ${project}: ${shortCommit(push.commit)} was not judged within ${minutes} minutes; no longer watched`)
      } else {
        // A run GitHub failed for want of a runner is over (BTN-761): only a fresh look sees its rerun.
        this.deps.lookAgain(project)
      }
    }
    return changed
  }

  /** What the late watch of a push lasts `LATE_MS` from: the push, or the latest rerun of its runs. */
  private lateSince(project: string, push: MainPush): number {
    const gate = this.state.ci[project]
    const reruns = retriesOf(this.state.ci, push.commit).map((retry) => retry.at)
    if (gate?.rerun?.commit === push.commit) reruns.push(gate.rerun.at)
    return Math.max(Date.parse(push.at), ...reruns.map((at) => Date.parse(at)))
  }

  /** A rerun for want of a runner still to come keeps the watch, though no longer than `RUNNER_WINDOW_MS` (BTN-2683). */
  private lateOver(project: string, push: MainPush): boolean {
    const now = this.now().getTime()
    if (now - this.lateSince(project, push) < LATE_MS) return false
    const awaited = this.deps.rerunFailed(project) && now - Date.parse(push.at) < RUNNER_WINDOW_MS && retriesOf(this.state.ci, push.commit).some(retryAlive)
    return !awaited
  }

  /**
   * The verdict on a push the chain awaits, with the rerun of its failed jobs (BTN-846): the first red on a commit
   * reruns them and waits instead; until each rerun run ends anew, or `RERUN_MS` runs out, neither the old red nor a CI
   * that cannot say decides. `reran` — the commit's failed jobs were rerun, so a red now is red again.
   */
  private async judged(project: string, gate: MainGate, push: MainPush): Promise<{ verdict: CiVerdict; reran: boolean }> {
    const verdict = this.deps.verdict(project, push.commit, push.at)
    const rerun = gate.rerun?.commit === push.commit ? gate.rerun : undefined
    if (rerun === undefined) {
      if (verdict.state !== 'red' || !this.deps.rerunFailed(project)) return { verdict, reran: false }
      const started = await this.rerunFailed(project, gate, push, verdict.failed)
      return { verdict: started ? { state: 'pending' } : verdict, reran: false }
    }
    const awaited = this.now().getTime() - Date.parse(rerun.at) < RERUN_MS
    const notEnded = verdict.state === 'red' && verdict.failed.every(({ run }) => rerun.runs.includes(failedKey(run)))
    if (awaited && (notEnded || verdict.state === 'unavailable')) {
      // The runs looked finished before the rerun: only a fresh look sees them under way again.
      this.deps.lookAgain(project)
      return { verdict: { state: 'pending' }, reran: true }
    }
    const place = { view: 'ci', project } as const
    const params = { project, commit: shortCommit(push.commit) }
    if (verdict.state === 'green') this.deps.event({ level: 'info', notice: notice('eventLog.ciRerunGreen', params), place })
    if (verdict.state === 'red') this.deps.event({ level: 'info', notice: notice('eventLog.ciRerunRed', params), place })
    return { verdict, reran: true }
  }

  /** Reruns the failed jobs of a red commit once; `false` — they were not rerun, and the red decides at once. */
  private async rerunFailed(project: string, gate: MainGate, push: MainPush, failed: RedRun[]): Promise<boolean> {
    const commit = shortCommit(push.commit)
    try {
      await this.deps.rerun(project, failed)
    } catch (error) {
      const why = noticeOf(error)
      this.log(`ci: ${project}: ${commit} is red; its failed jobs were not rerun: ${englishOf(why)}`)
      // A CI without a rerun is how it is built, nothing for a person to do: the log line is enough.
      if (why.code !== 'ci.rerunUnsupported') {
        const place = why.code === 'ci.rerunDenied' ? { view: 'settings' as const, project: null } : { view: 'ci' as const, project }
        this.deps.event({ level: 'warning', notice: notice('eventLog.ciRerunFailed', { project, commit }, { cause: why }), place })
      }
      return false
    }
    gate.rerun = { commit: push.commit, at: this.now().toISOString(), runs: failed.map(({ run }) => failedKey(run)) }
    this.hooks.save()
    this.deps.lookAgain(project)
    this.log(`ci: ${project}: ${commit} is red; its failed jobs are rerun once before a fix`)
    const cis = [...new Set(failed.map(({ kind }) => kind))]
    this.deps.event({ level: 'info', notice: notice('eventLog.ciRerun', { project, commit, cis }), place: { view: 'ci', project } })
    return true
  }

  /**
   * Notes a move of the remote's main the chain did not make, a `git push` by hand, and judges the latest one awaited
   * (BTN-707). A green one runs `commands.afterGreen` as a push of the chain would; a red one files no fix and stops nothing.
   * Runs before the chain's own pushes are judged, so a push of the chain is still in `check` when its move is seen.
   * Returns whether the state changed.
   */
  private settleOutside(): boolean {
    for (const [project, head] of Object.entries(this.deps.remoteHeads())) {
      const before = this.remotes.get(project)
      this.remotes.set(project, head)
      if (before === undefined || before === head) continue
      const gate = this.state.ci[project]
      if (gate !== undefined && (gate.check?.commit === head || gate.local?.commit === head || gate.green === head)) continue
      if (this.landedCommits.get(project) === head) continue
      this.outside.set(project, { commit: head, at: this.now().toISOString(), tasks: [] })
      this.pushedBy(project, head, 'hand')
      this.log(`ci: ${project}: main of the remote is at ${shortCommit(head)}, pushed outside the chain; waiting for the CI`)
    }
    let changed = false
    for (const [project, push] of this.outside) {
      const verdict = this.deps.verdict(project, push.commit, push.at)
      if (verdict.state === 'pending') continue
      this.outside.delete(project)
      const commit = shortCommit(push.commit)
      if (verdict.state === 'green') {
        changed = true
        this.passed(project, this.gate(project), push, 'is green, pushed outside the chain')
      } else if (verdict.state === 'red') {
        this.log(`ci: ${project}: ${commit} is red, pushed outside the chain; the chain does not fix it`)
      } else {
        const why = verdict.state === 'unavailable' ? `: ${verdict.reasons.map(englishOf).join('; ')}` : ''
        this.log(`ci: ${project}: ${commit} stays unchecked, pushed outside the chain${why}`)
      }
    }
    return changed
  }

  /** No CI judged the push: the project's check takes it, if the project has one. */
  private withoutCi(project: string, gate: MainGate, push: MainPush, reasons: Notice[]): void {
    const commit = shortCommit(push.commit)
    const why = reasons.map(englishOf).join('; ')
    const { commands, recheck } = this.deps.checking(project)
    if (commands.length === 0) {
      if (this.fixed(gate, push)) delete gate.fix
      if (reasons.length > 0) this.log(`ci: ${project}: ${commit} stays unchecked: ${why}`)
      // One failed poll in the middle of a run must not drop the commit (EKR-136): what the CI says later still judges it.
      if (reasons.length > 0) {
        const unanswered = !reasons.some((reason) => reason.code === 'ci.notTaken')
        gate.late = { push, ...(unanswered && { unanswered }) }
        this.log(`ci: ${project}: ${commit} is still watched: ${unanswered ? 'the CI judges it once it answers' : 'a run taken later judges it'}`)
      }
      return
    }
    if (reasons.length > 0) this.log(`ci: ${project}: the CI cannot judge ${commit} (${why}); the project's check takes it`)
    if (push.checked === true) this.passed(project, gate, push, 'is the tree the check before the merge reported')
    // Without a report nothing shows the check ran, whatever the trees: the check of main is not the user's to skip then.
    else if (!recheck && push.unreported !== true) this.unchecked(project, gate, push, 'main moved past the checked branch, and the check of main is off')
    else {
      gate.local = push
      const why = push.unreported === true ? ': the check before the merge did not report' : ''
      this.log(`ci: ${project}: ${commit} is checked in the next task's place before it starts${why}`)
    }
  }

  private passed(project: string, gate: MainGate, push: MainPush, how: string): void {
    gate.green = push.commit
    if (this.fixed(gate, push)) delete gate.fix
    this.log(`ci: ${project}: ${shortCommit(push.commit)} ${how}`)
    this.afterGreen(project, gate, push)
    // The machines elsewhere run theirs beside the own one; no launch waits for them.
    this.deps.green?.(project, push.commit)
  }

  /** The mark goes to the disk before the commands start: one of them may restart the service itself. */
  private afterGreen(project: string, gate: MainGate, push: MainPush): void {
    if (gate.afterGreen === push.commit || !this.deps.afterGreen(project)) return
    const running = this.afterRuns.get(project)
    if (running !== undefined) {
      running.next = push
      return
    }
    const since = this.now().toISOString()
    gate.afterGreen = push.commit
    gate.afterGreenRun = { commit: push.commit, since }
    this.afterRuns.set(project, { commit: push.commit, since })
    this.hooks.save()
    this.log(`afterGreen: ${project}: running the commands after ${shortCommit(push.commit)}`)
    // Another machine of the pool may have pushed the commit: the own checkout's main is brought up to it first (BTN-1597).
    void this.machine
      .runAfterGreen(project, push.commit, true)
      .catch((error: unknown): AfterGreenRun => ({ state: 'skipped', reason: noticeOf(error) }))
      .then((run) => this.afterGreenEnded(project, push, run))
  }

  private afterGreenEnded(project: string, push: MainPush, run: AfterGreenRun): void {
    const next = this.afterRuns.get(project)?.next
    this.afterRuns.delete(project)
    const commit = shortCommit(push.commit)
    const record = this.state.ci[project]?.afterGreenRun
    if (record?.commit === push.commit) {
      const at = this.now().toISOString()
      record.end =
        run.state === 'failed' ? { at, state: 'failed', command: run.failure.command, code: run.failure.code } : run.state === 'skipped' ? { at, state: 'skipped', reason: run.reason } : { at, state: 'done' }
      this.hooks.save()
    }
    if (run.state === 'done') this.log(`afterGreen: ${project}: the commands after ${commit} are done`)
    else if (run.state === 'skipped') this.log(`afterGreen: ${project}: skipped after ${commit}: ${englishOf(run.reason)}`)
    else {
      const { command, code } = run.failure
      this.log(`afterGreen: ${project}: ${command} after ${commit} exited with ${code}`)
      // A leftover is shown as the task's: a push from outside the chain has none, so its failure stays in the log.
      const task = push.tasks.at(-1)
      if (task !== undefined) (this.state.leftovers[project] ??= []).push({ task, at: this.now().toISOString(), notice: notice('afterGreen.failed', { command, code, commit }) })
    }
    if (next !== undefined) this.afterGreen(project, this.gate(project), next)
    this.hooks.wake()
  }

  private unchecked(project: string, gate: MainGate, push: MainPush, why: string): void {
    if (this.fixed(gate, push)) delete gate.fix
    this.log(`ci: ${project}: ${shortCommit(push.commit)} stays unchecked: ${why}`)
  }

  private fixed(gate: MainGate, push: MainPush): boolean {
    return gate.fix !== undefined && push.tasks.includes(gate.fix.task)
  }

  private async red(project: string, gate: MainGate, push: MainPush, failure: MainFailure, open: IsOpen): Promise<Notice | null> {
    const commit = shortCommit(push.commit)
    const ci = 'ci' in failure
    const what = ci ? 'red' : 'red by the check'
    if (this.fixed(gate, push)) {
      const task = gate.fix!.task
      delete gate.fix
      this.log(`ci: ${project}: ${commit} is ${what} after the fix ${task}; the chain stops`)
      return notice(ci ? 'ci.fixFailed' : 'check.fixFailed', { task, commit })
    }
    const fix = gate.fix
    if (fix?.report !== undefined) {
      this.log(`ci: ${project}: ${commit} is ${what}; the session ${fix.task} is already fixing main`)
      return null
    }
    // One fix per red main of a remote: a push carrying the commit another project already fixes waits for that fix.
    const peer = this.peerFix(project, open)
    if (peer !== undefined) {
      this.log(`ci: ${project}: ${commit} is ${what}; ${peer.task} of ${peer.by} is already fixing main of the remote`)
      return null
    }
    const byTask = this.deps.fixTask(project)
    let report: RedReport
    try {
      report = await this.deps.report(project, push, failure, this.greens(project))
    } catch (error) {
      const code = byTask ? (ci ? 'ci.fixNotCreated' : 'check.fixNotCreated') : ci ? 'ci.fixNotStarted' : 'check.fixNotStarted'
      return notice(code, { commit }, { cause: noticeOf(error) })
    }
    if (fix !== undefined && open(project, fix.task)) {
      try {
        await this.deps.comment(fix.task, report.comment)
        this.log(`ci: ${project}: ${commit} is ${what}; the log goes to ${fix.task}, still open`)
      } catch (error) {
        this.log(`ci: ${project}: ${commit} is ${what}; the comment on ${fix.task} failed: ${englishOf(noticeOf(error))}`)
      }
      return null
    }
    if (!byTask) {
      const reran = ci && failure.reran === true ? { reran: true as const } : {}
      gate.fix = { task: this.deps.fixName(project), at: this.now().toISOString(), commit: push.commit, report: report.prompt, ...reran }
      this.log(`ci: ${project}: ${commit} is ${what}; a session without a task fixes it`)
      return null
    }
    let task: string | null
    try {
      task = await this.deps.create(project, { title: report.title, description: report.description, priority: 'high', milestoneOf: push.tasks.at(-1) ?? null })
    } catch (error) {
      return notice(ci ? 'ci.fixNotCreated' : 'check.fixNotCreated', { commit }, { cause: noticeOf(error) })
    }
    if (task === null) return notice(ci ? 'ci.cannotCreate' : 'check.cannotCreate', { commit })
    gate.fix = { task, at: this.now().toISOString(), commit: push.commit }
    this.log(`ci: ${project}: ${commit} is ${what}; ${task} is created to fix it`)
    return null
  }

  /** The last green commit of the project and of each project of its remote and main branch: one main, so one history. */
  private greens(project: string): string[] {
    const all = [project, ...this.deps.peers(project)].map((each) => this.state.ci[each]?.green)
    return [...new Set(all.filter((green) => green !== undefined))]
  }

  private gate(project: string): MainGate {
    return (this.state.ci[project] ??= {})
  }
}
