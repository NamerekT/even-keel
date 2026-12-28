import { isFinished, type CiKind, type CiRun, type CiView, type RunnerRetryView } from '../ci/model.js'
import { shortCommit } from '../ci/verdict.js'
import type { EventDraft } from '../event-log/model.js'
import { englishOf, notice, noticeOf } from '../notice/notice.js'
import type { MainGate, RunnerRetry } from './model.js'

export const RUNNER_PAUSE_MS = 15 * 60_000
export const RUNNER_ATTEMPTS = 10
/** A run that ended longer ago than this is not started on, and no push is watched longer for its reruns. */
export const RUNNER_WINDOW_MS = 24 * 60 * 60_000
/** Records kept per project, the latest ones. */
const KEPT = 20

export const retryKey = (view: CiView, id: number): string => `${view.url}#${id}`

/** A rerun is still to come or under way. */
export const retryAlive = (retry: RunnerRetry): boolean => retry.stopped === undefined && (retry.attempts < RUNNER_ATTEMPTS || retry.counted === true)

export const retriesOf = (gates: Record<string, MainGate>, commit: string): RunnerRetry[] =>
  Object.values(gates)
    .flatMap((gate) => Object.values(gate.retries ?? {}))
    .filter((retry) => retry.commit === commit)

/** What `RunnerRetries` needs of a `CiWatch`. */
export interface RetryWatch {
  view: CiView
  readonly rerunnable: boolean
  want(): void
  rerun(run: CiRun): Promise<void>
}

export interface RunnerRetryDeps {
  /** The `ci` of the chain state, where the records are kept. */
  gates: () => Record<string, MainGate>
  /** The shown CIs of every project. */
  watches: () => { project: string; watch: RetryWatch }[]
  /** `ci.rerunFailed` with the guard on, for a CI the project counts. */
  enabled: (project: string, kind: CiKind) => boolean
  /** The records changed: the state must reach the disk. */
  save: () => void
  event: (draft: EventDraft) => void
  log: (message: string) => void
  now: () => Date
}

interface Holder {
  project: string
  watch: RetryWatch
}

type EndedRun = CiRun & { stoppedAt: string }

const untaken = (run: CiRun): run is EndedRun => run.status === 'failure' && run.notTaken === true && run.stoppedAt !== null

/** A run that checks the branch itself: not a night's, which GitHub lists under `main`, nor a pull request's. */
const ofBranch = (run: CiRun): boolean => run.event !== 'schedule' && run.event !== 'pull'

const after = (time: string, ms: number): string => new Date(Date.parse(time) + ms).toISOString()

/** A newer commit of the branch: pushed and not taken by a run yet, or with a run of its own. */
const superseded = (run: CiRun, holders: Holder[]): boolean =>
  holders.some(({ watch: { view } }) => {
    const newer = (commit: string, at: string) => commit !== run.commit && Date.parse(at) > Date.parse(run.createdAt)
    return (view.pushed !== null && newer(view.pushed.commit, view.pushed.at)) || view.history.some((other) => ofBranch(other) && newer(other.commit, other.createdAt))
  })

// Reruns the failed jobs of a run no runner took (BTN-2683), on every watched branch's last commit: after a pause, up to
// `RUNNER_ATTEMPTS` times. The records are in the chain state, one per run however many projects watch its repository.
export class RunnerRetries {
  constructor(private readonly deps: RunnerRetryDeps) {}

  /** Looks at what the watches have read; a run due for a rerun is rerun once its history was read after the due time. */
  step(): void {
    const found = new Map<string, { run: CiRun; checkedAt: string; holders: Holder[] }>()
    for (const holder of this.deps.watches()) {
      const { view } = holder.watch
      if (!holder.watch.rerunnable || view.health !== 'ok' || view.checkedAt === null || !this.deps.enabled(holder.project, view.kind)) continue
      for (const run of view.history) {
        const key = retryKey(view, run.id)
        const known = found.get(key)
        if (known === undefined) found.set(key, { run, checkedAt: view.checkedAt, holders: [holder] })
        else {
          known.holders.push(holder)
          // The freshest read says what the run is: an older one may still show how it was before a rerun.
          if (Date.parse(view.checkedAt) > Date.parse(known.checkedAt)) Object.assign(known, { run, checkedAt: view.checkedAt })
        }
      }
    }
    let changed = false
    for (const [key, { run, holders }] of found) changed = this.observe(key, run, holders) || changed
    if (changed) this.deps.save()
  }

  /** What the page shows of the runs of a project's CI no runner took. */
  viewOf(project: string, view: CiView): Record<number, RunnerRetryView> | undefined {
    if (!this.deps.enabled(project, view.kind)) return undefined
    const shown = view.history.flatMap((run): [number, RunnerRetryView][] => {
      if (!untaken(run)) return []
      const retry = this.find(retryKey(view, run.id))?.retry
      if (retry === undefined || retry.ended !== run.stoppedAt || retry.stopped === 'superseded') return []
      const of = RUNNER_ATTEMPTS
      if (retry.stopped === 'refused') return [[run.id, { attempt: retry.attempts, of, gaveUp: 'refused' }]]
      // Asked for and not seen under way yet: the run still looks as it ended.
      if (retry.counted === true) return []
      if (retry.attempts >= of) return [[run.id, { attempt: retry.attempts, of, gaveUp: 'limit' }]]
      return [[run.id, { attempt: retry.attempts + 1, of, next: retry.next }]]
    })
    return shown.length === 0 ? undefined : Object.fromEntries(shown)
  }

  private find(key: string): { project: string; retry: RunnerRetry } | undefined {
    for (const [project, gate] of Object.entries(this.deps.gates())) {
      const retry = gate.retries?.[key]
      if (retry !== undefined) return { project, retry }
    }
    return undefined
  }

  private observe(key: string, run: CiRun, holders: Holder[]): boolean {
    const known = this.find(key)
    if (!isFinished(run.status)) {
      // Under way again: a rerun not counted yet was made by someone else.
      if (known === undefined || known.retry.counted === true) return false
      known.retry.attempts++
      known.retry.counted = true
      known.retry.at = this.deps.now().toISOString()
      return true
    }
    if (!untaken(run)) return false
    if (known === undefined) {
      if (this.deps.now().getTime() - Date.parse(run.stoppedAt) >= RUNNER_WINDOW_MS || !ofBranch(run) || superseded(run, holders)) return false
      const project = holders[0]!.project
      const retry = this.add(project, key, run)
      this.deps.log(`ci: ${project}: no runner took run ${run.number} of ${shortCommit(run.commit)}; its failed jobs are rerun from ${retry.next}`)
      this.due(project, retry, run, holders)
      return true
    }
    const { project, retry } = known
    const ended = Date.parse(run.stoppedAt) - Date.parse(retry.ended)
    if (ended < 0) return false
    if (ended > 0) {
      if (retry.counted !== true) retry.attempts++
      delete retry.counted
      retry.ended = run.stoppedAt
      retry.next = after(run.stoppedAt, RUNNER_PAUSE_MS)
      retry.at = this.deps.now().toISOString()
      if (retry.attempts >= RUNNER_ATTEMPTS) this.deps.log(`ci: ${project}: no runner took run ${run.number} of ${shortCommit(run.commit)} after ${retry.attempts} reruns; left as it is`)
      return true
    }
    return this.due(project, retry, run, holders)
  }

  private add(project: string, key: string, run: EndedRun): RunnerRetry {
    const gate = (this.deps.gates()[project] ??= {})
    const retries = (gate.retries ??= {})
    const retry: RunnerRetry = { commit: run.commit, ended: run.stoppedAt, next: after(run.stoppedAt, RUNNER_PAUSE_MS), attempts: 0, at: this.deps.now().toISOString() }
    retries[key] = retry
    const old = Object.entries(retries).sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at)).slice(KEPT)
    for (const [each] of old) delete retries[each]
    return retry
  }

  /** Reruns the run if its time has come; returns whether the record changed. */
  private due(project: string, retry: RunnerRetry, run: CiRun, holders: Holder[]): boolean {
    const next = Date.parse(retry.next)
    if (retry.counted === true || retry.stopped !== undefined || retry.attempts >= RUNNER_ATTEMPTS || this.deps.now().getTime() < next) return false
    // The chain still waits for the verdict on the commit: a run under way again would make it wait longer. Its own
    // rerun of a real failure has a limit of its own, so that one is not held back.
    const held = holders.some(({ project }) => {
      const gate = this.deps.gates()[project]
      return gate?.check?.commit === run.commit && gate.rerun?.commit !== run.commit
    })
    if (held) return false
    if (superseded(run, holders)) {
      retry.stopped = 'superseded'
      return true
    }
    // Only a read made since the due time shows that nobody has rerun it meanwhile.
    const fresh = holders.find(({ watch }) => Date.parse(watch.view.checkedAt!) >= next)
    if (fresh === undefined) {
      for (const { watch } of holders) watch.want()
      return false
    }
    retry.attempts++
    retry.counted = true
    retry.at = this.deps.now().toISOString()
    void this.rerun(project, retry, run, fresh.watch)
    return true
  }

  private async rerun(project: string, retry: RunnerRetry, run: CiRun, watch: RetryWatch): Promise<void> {
    const commit = shortCommit(run.commit)
    const what = `rerun ${retry.attempts} of ${RUNNER_ATTEMPTS} of run ${run.number} of ${commit}`
    try {
      await watch.rerun(run)
      this.deps.log(`ci: ${project}: no runner took it: ${what}`)
    } catch (error) {
      const why = noticeOf(error)
      this.deps.log(`ci: ${project}: ${what} failed: ${englishOf(why)}`)
      if (why.code === 'ci.rerunDenied' || why.code === 'ci.rerunUnsupported') {
        retry.stopped = 'refused'
        const place = why.code === 'ci.rerunDenied' ? { view: 'settings' as const, project: null } : { view: 'ci' as const, project }
        this.deps.event({ level: 'warning', notice: notice('eventLog.ciRunnerRerunFailed', { project, commit }, { cause: why }), place })
      } else {
        delete retry.counted
        retry.next = after(this.deps.now().toISOString(), RUNNER_PAUSE_MS)
      }
      this.deps.save()
    }
  }
}
