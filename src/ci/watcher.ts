import { remoteHead } from '../git/remote-head.js'
import type { Git } from '../git/types.js'
import { englishOf, fail, notice, noticeOf, sameNotice } from '../notice/notice.js'
import { broughtOf, currentRunOf, failedKey, failedUntaken, isFinished, lengthCounts, pushesOf, pushKey, runOfJobs, usualLength, type CiJob, type CiRun, type CiSource, type CiView, type CurrentRun, type WorkflowRun } from './model.js'
import type { CiTarget } from './remote.js'
import { readFailure, type FailedRun } from './report.js'
import { CI_TITLES } from './verdict.js'

/** How often an unfinished run or a fresh push is polled. */
export const POLL_MS = 15_000
/** How long after a push the CI is polled for a run to take it. */
export const PUSH_WINDOW_MS = 10 * 60_000
export const ERROR_RETRY_MS = 60_000
/** How long one `want` keeps a finished history polled: the chain asks again on each of its steps while it waits. */
export const WANT_MS = 2 * 60_000
/** Runs, not pushes: a push of several workflows takes a run of each (BTN-828). */
export const HISTORY = 20
/** A run's tasks come from at most this many commits since the previous run. */
const TASK_COMMITS = 50
/** A range git could not read is asked again after this long, if the remote main has not moved before (BTN-2153). */
export const RANGE_RETRY_MS = 10 * 60_000

export interface CiWatchDeps {
  target: CiTarget
  /** `null` — no profile has a token for it. */
  source: CiSource | null
  git: Git
  repo: string
  /** The project's main branch, read at each look; `main` without it. */
  main?: () => string
  /**
   * Whether the project counts this CI (`ci.kinds`), read at each look; counted without it. A push an uncounted CI
   * takes no run for is polled for but not shown as waiting (BTN-707): its workflow may run only by hand.
   */
  counted?: () => boolean
  now?: () => Date
  log: (message: string) => void
  onChange: () => void
  /** The CI answers again after an error: the profile whose token it takes is checked again (BTN-678). */
  onRecovered?: () => void
}

// One CI of one repository. A push is seen locally: `git push` and `git fetch` move `refs/remotes/<remote>/<main branch>`,
// so the API is asked only at the start, while a run is unfinished and for a while after a push.
export class CiWatch {
  view: CiView
  private head: string | null | undefined
  /** The push no run has taken yet, shown or not: the CI is polled for it during the push window. */
  private push: { commit: string; at: string } | null = null
  private branch: string | undefined
  private polledAt = -Infinity
  private wantedAt = -Infinity
  /** What each push brought, by its `git log` range, kept for the ranges of the last poll's history. */
  private brought = new Map<string, PushBrought>()
  /**
   * The ranges git could not read — a repository without those commits, often one whose folder is on another machine —
   * with the remote main and the time of the read: each poll asking again would fork git for nothing (BTN-2153).
   */
  private unreadRanges = new Map<string, { head: string | null | undefined; at: number }>()
  /**
   * The jobs of each finished run, read once, by `failedKey`: of a failed run to tell one no runner took (BTN-761), of a
   * run that went to the end for the usual length of one going (BTN-1869).
   */
  private readonly finishedJobs = new Map<string, CiJob[]>()
  /** The failed runs whose jobs could not be read, logged once each. */
  private readonly unread = new Set<string>()
  private busy = false
  private source: CiSource | null

  constructor(private readonly deps: CiWatchDeps) {
    const { kind, remote, web, owner, repo } = deps.target
    this.source = deps.source
    this.view = {
      kind,
      remote,
      repository: `${owner}/${repo}`,
      counted: deps.counted?.() ?? true,
      url: `${web}/${owner}/${repo}/${kind === 'gitlab' ? '-/pipelines' : 'actions'}`,
      health: deps.source === null ? 'off' : 'ok',
      error: deps.source === null ? notice('ci.noToken', { kind }) : null,
      checkedAt: null,
      current: null,
      history: [],
      brought: {},
      pushed: null,
    }
  }

  /**
   * A CI no profile's token reaches — none at all, or the API refuses it or does not show the repository — is not shown
   * and does not judge a main, for every forge.
   */
  get hidden(): boolean {
    if (this.source === null) return true
    const error = this.view.health === 'error' ? this.view.error : null
    return error?.code === 'ci.denied' || (error?.code === 'ci.http' && (error.params as { status: number }).status === 404)
  }

  /**
   * The forge says the repository's CI is turned off (`ci.actionsOff`, BTN-1500): not shown, not judging a main and,
   * unlike `hidden`, no fault of a token. It is polled again after `ERROR_RETRY_MS` and comes back once turned on.
   */
  get off(): boolean {
    return this.source !== null && this.view.health === 'error' && this.view.error?.code === 'ci.actionsOff'
  }

  /** The remote's main this watch last read; `null` — not read yet or missing. */
  get remoteHead(): string | null {
    return this.head ?? null
  }

  /** The token changed: a new source is asked at the next tick, `null` turns the watch off. */
  setSource(source: CiSource | null): void {
    this.source = source
    this.polledAt = -Infinity
    this.view.checkedAt = null
    this.view.health = source === null ? 'off' : 'ok'
    this.view.error = source === null ? notice('ci.noToken', { kind: this.deps.target.kind }) : null
    this.deps.onChange()
  }

  /**
   * The chain waits for a fresh verdict on a commit whose runs are over — a red one the fix session reran (EKR-88):
   * no push and no run under way would poll for it, so the history is polled for `WANT_MS` after the last call.
   */
  want(): void {
    this.wantedAt = this.now().getTime()
  }

  async tick(): Promise<void> {
    const source = this.source
    if (source === null || this.busy) return
    this.busy = true
    try {
      const now = this.now()
      const branch = this.deps.main?.() ?? 'main'
      if (branch !== this.branch) {
        this.branch = branch
        this.head = undefined
        this.polledAt = -Infinity
        this.brought.clear()
        this.unreadRanges.clear()
        this.finishedJobs.clear()
        this.push = null
        this.view = { ...this.view, checkedAt: null, current: null, history: [], brought: {}, pushed: null }
      }
      const pushed = await this.readHead(now, branch)
      const counted = this.counted()
      const shown = counted ? this.push : null
      if (this.view.pushed !== shown || this.view.counted !== counted) {
        this.view.pushed = shown
        this.view.counted = counted
        this.deps.onChange()
      }
      if (!pushed && !this.due(now)) return
      this.polledAt = now.getTime()
      const before = JSON.stringify(this.view)
      await this.poll(source, now, branch)
      if (JSON.stringify(this.view) !== before) this.deps.onChange()
    } finally {
      this.busy = false
    }
  }

  get rerunnable(): boolean {
    return this.source?.rerun !== undefined
  }

  /**
   * Reruns the failed jobs of a run (BTN-846) and polls the history at once and then for `WANT_MS`, for the run
   * under way again. Throws `ci.rerunUnsupported` for a CI without a rerun, a CI's own error otherwise.
   */
  async rerun(run: CiRun): Promise<void> {
    const source = this.source
    if (source?.rerun === undefined) throw fail('ci.rerunUnsupported', { ci: CI_TITLES[this.view.kind] })
    await source.rerun(run)
    this.polledAt = -Infinity
    this.want()
  }

  /** The CI's API as the watch's token reaches it, for the sessions' CI tools (BTN-2043); `null` — no token. */
  get api(): CiSource | null {
    return this.source
  }

  /** Starts a workflow (`CiSource.dispatch`) and polls the history at once and then for `WANT_MS`, for its run. */
  async dispatch(workflow: string, ref: string): Promise<void> {
    const source = this.source
    if (source?.dispatch === undefined) throw new Error(`${CI_TITLES[this.view.kind]} cannot start a workflow through its API`)
    await source.dispatch(workflow, ref)
    this.polledAt = -Infinity
    this.want()
  }

  /** A failed run with its jobs and the log tail of its first failed job, for the fix task; what cannot be read stays `null`. */
  async failed(run: CiRun): Promise<FailedRun> {
    const source = this.source
    const failed: FailedRun = { kind: this.view.kind, run, jobs: null, log: null }
    if (source === null) return failed
    const shown = this.view.current?.runs.find((each) => each.run.id === run.id && each.run.status === run.status)
    try {
      const known = shown?.jobs ?? this.finishedJobs.get(failedKey(run))
      await readFailure(source, failed, known)
    } catch (error) {
      this.deps.log(`ci: ${this.deps.target.remote} of ${this.deps.repo}: run ${run.number} is reported without its ${failed.jobs === null ? 'jobs' : 'log'}: ${englishOf(noticeOf(error))}`)
    }
    return failed
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private counted(): boolean {
    return this.deps.counted?.() ?? true
  }

  /** Whether the remote's main moved since the last look; the first look is not a push. */
  private async readHead(now: Date, branch: string): Promise<boolean> {
    const head = await remoteHead(this.deps.git, this.deps.repo, this.deps.target.remote, branch)
    const first = this.head === undefined
    const moved = !first && head !== null && head !== this.head
    this.head = head
    if (moved) this.push = { commit: head, at: now.toISOString() }
    return moved
  }

  private due(now: Date): boolean {
    const since = now.getTime() - this.polledAt
    if (this.view.checkedAt === null && this.view.health !== 'error') return true
    if (this.view.health === 'error') return since >= ERROR_RETRY_MS
    const running = this.view.current?.runs.some((each) => !isFinished(each.run.status)) === true
    const waiting = this.push !== null && now.getTime() - Date.parse(this.push.at) < PUSH_WINDOW_MS
    const wanted = now.getTime() - this.wantedAt < WANT_MS
    return (running || waiting || wanted) && since >= POLL_MS
  }

  private async poll(source: CiSource, now: Date, branch: string): Promise<void> {
    try {
      const read = await source.runs(HISTORY, branch)
      const run = currentRunOf(read)
      const brought = await this.readBrought(read, now)
      const current = run === null ? null : await this.currentOf(source, run, read, brought)
      // A run of the push its jobs showed at work (BTN-1576) is at work in the history too.
      const taken = read.map((each) => current?.runs.find((other) => other.run.id === each.id)?.run ?? each)
      const runs = await this.withUsual(source, await this.markUntaken(source, taken, current), current, now)
      const finished = new Set(runs.filter((each) => isFinished(each.status)).map(failedKey))
      for (const known of [this.finishedJobs, this.unread]) for (const key of known.keys()) if (!finished.has(key)) known.delete(key)
      const marked = (each: WorkflowRun) => ({ ...each, run: runs.find((other) => other.id === each.run.id) ?? each.run })
      this.view.current = current === null ? null : { ...current, runs: current.runs.map(marked) }
      this.view.history = runs
      this.view.brought = Object.fromEntries([...brought].flatMap(([commit, each]) => (each.subjects === null ? [] : [[commit, each.subjects]])))
      const pushed = this.push
      if (pushed !== null && runs.some((each) => each.commit === pushed.commit || Date.parse(each.createdAt) >= Date.parse(pushed.at))) {
        this.push = null
        this.view.pushed = null
      }
      if (this.view.health === 'error') {
        this.deps.log(`ci: ${this.deps.target.remote} of ${this.deps.repo} answers again`)
        this.deps.onRecovered?.()
      }
      this.view.health = 'ok'
      this.view.error = null
    } catch (error) {
      const failure = noticeOf(error)
      if (this.view.health !== 'error' || !sameNotice(this.view.error, failure)) {
        this.deps.log(`ci: ${this.deps.target.remote} of ${this.deps.repo}: ${englishOf(failure)}`)
      }
      this.view.health = 'error'
      this.view.error = failure
    }
    this.view.checkedAt = now.toISOString()
  }

  /** The push of `run` with each workflow's jobs; a finished run's jobs are read again only once it ends anew. */
  private async currentOf(source: CiSource, run: CiRun, runs: CiRun[], brought: Map<string, PushBrought>): Promise<CurrentRun> {
    const push = pushesOf(runs).find((each) => each.key === pushKey(run))!
    const shown = new Map((this.view.current?.runs ?? []).map((each) => [each.run.id, each]))
    const workflows: WorkflowRun[] = []
    for (const each of push.runs) {
      const known = shown.get(each.id)
      const same = known !== undefined && known.run.status === each.status && known.run.stoppedAt === each.stoppedAt && isFinished(each.status)
      const jobs = same ? known.jobs : await source.jobs(each)
      workflows.push({ run: runOfJobs(each, jobs), jobs })
    }
    const tasks = push.manual ? [] : (brought.get(push.commit)?.tasks ?? [])
    return { commit: push.commit, title: push.title, manual: push.manual, tasks, runs: workflows }
  }

  /**
   * The runs with `notTaken` set on each failed one whose jobs show no job really failed (BTN-761). A failed run's jobs
   * are read once, and again only when it ends anew; jobs that cannot be read leave the run failed until the next poll.
   */
  private async markUntaken(source: CiSource, runs: CiRun[], current: CurrentRun | null): Promise<CiRun[]> {
    const marked: CiRun[] = []
    for (const run of runs) {
      if (run.status !== 'failure') {
        marked.push(run)
        continue
      }
      const jobs = await this.finishedJobsOf(source, run, current)
      marked.push(jobs !== null && failedUntaken(jobs) ? { ...run, notTaken: true } : run)
    }
    return marked
  }

  /**
   * The runs with `usual` set on each one still going (BTN-1869), from the finished runs of its workflow and the jobs
   * each ran: those jobs are read once a run, and only while a run of the same workflow is going.
   */
  private async withUsual(source: CiSource, runs: CiRun[], current: CurrentRun | null, now: Date): Promise<CiRun[]> {
    const going = new Set(runs.filter((run) => !isFinished(run.status)).map((run) => run.workflow))
    if (going.size === 0) return runs
    const past: WorkflowRun[] = []
    for (const run of runs.filter((each) => going.has(each.workflow) && lengthCounts(each))) {
      const jobs = await this.finishedJobsOf(source, run, current)
      if (jobs !== null) past.push({ run, jobs })
    }
    return runs.map((run) => {
      if (isFinished(run.status)) return run
      const jobs = current?.runs.find((each) => each.run.id === run.id)?.jobs ?? []
      const usual = usualLength(past.filter((each) => each.run.workflow === run.workflow), jobs, now)
      return usual === null ? run : { ...run, usual }
    })
  }

  /** A finished run's jobs: those of the push shown, else read once and again only when it ends anew; `null` — not read. */
  private async finishedJobsOf(source: CiSource, run: CiRun, current: CurrentRun | null): Promise<CiJob[] | null> {
    const key = failedKey(run)
    const shown = current?.runs.find((each) => each.run.id === run.id)?.jobs
    const jobs = shown ?? this.finishedJobs.get(key) ?? (await this.readJobs(source, run, key))
    if (jobs !== null) this.finishedJobs.set(key, jobs)
    return jobs
  }

  private async readJobs(source: CiSource, run: CiRun, key: string): Promise<CiJob[] | null> {
    try {
      const jobs = await source.jobs(run)
      this.unread.delete(key)
      return jobs
    } catch (error) {
      if (!this.unread.has(key)) this.deps.log(`ci: ${this.deps.target.remote} of ${this.deps.repo}: the jobs of run ${run.number} are not read: ${englishOf(noticeOf(error))}`)
      this.unread.add(key)
      return null
    }
  }

  /**
   * What each push of the history brought since the previous push of another commit, by the push's commit: a run by hand
   * is no push and brings nothing. Each range is read from git once; the oldest push has only its own commit's tasks.
   */
  private async readBrought(runs: CiRun[], now: Date): Promise<Map<string, PushBrought>> {
    const pushes = pushesOf(runs).filter((push) => !push.manual)
    const read = new Map<string, PushBrought>()
    const ranges = new Map<string, PushBrought>()
    const unread = new Map<string, { head: string | null | undefined; at: number }>()
    for (const [index, push] of pushes.entries()) {
      if (read.has(push.commit)) continue
      const previous = pushes.slice(index + 1).find((each) => each.commit !== push.commit)
      const range = previous === undefined ? ['-1', push.commit] : [`-${TASK_COMMITS}`, `${previous.commit}..${push.commit}`]
      const key = range.join(' ')
      // A range git could not read is asked again once a fetch moved the remote main, else after RANGE_RETRY_MS.
      const failed = this.unreadRanges.get(key)
      const waits = failed !== undefined && failed.head === this.head && now.getTime() - failed.at < RANGE_RETRY_MS ? failed : undefined
      const brought = this.brought.get(key) ?? (waits !== undefined ? null : await this.readRange(range, previous !== undefined))
      if (brought !== null) ranges.set(key, brought)
      else unread.set(key, waits ?? { head: this.head, at: now.getTime() })
      read.set(push.commit, brought ?? { tasks: [], subjects: null })
    }
    this.brought = ranges
    this.unreadRanges = unread
    return read
  }

  private async readRange(range: string[], known: boolean): Promise<PushBrought | null> {
    const log = await this.deps.git(this.deps.repo, ['log', '--format=%P%x09%s', ...range])
    if (log.code !== 0) return null
    const brought = broughtOf(log.out.split('\n'))
    return { tasks: brought.tasks, subjects: known ? brought.subjects : null }
  }
}

/** `subjects` `null` — unknown: no previous push to count from, or git does not have the commits. */
interface PushBrought {
  tasks: string[]
  subjects: string[] | null
}
