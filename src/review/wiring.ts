import { ciSource } from '../ci/adapters.js'
import { failedKey, failedUntaken, type CiKind } from '../ci/model.js'
import type { CiTarget } from '../ci/remote.js'
import { readFailure, type FailedRun } from '../ci/report.js'
import type { ReviewDeps } from '../chain/model.js'
import type { Git } from '../git/types.js'
import { fail, NoticeError, noticeOf } from '../notice/notice.js'
import { remotesIn } from '../projects/remotes.js'
import { forgejoPulls } from './forgejo.js'
import { githubPulls } from './github.js'
import { gitlabPulls } from './gitlab.js'
import { eventKey } from './events.js'
import { othersOnly, type Forge, type Opened, type PullPush, type PullPushRequest } from './model.js'
import { closingOf, noToken, openPushed, pullReadiness, pullTarget, unsupportedHost } from './open.js'
import type { PullRefusals } from './refusals.js'

const RUNS_POLLED = 20
/**
 * Forgejo checks mergeability after a push in the background and answers `mergeable: false` until it ends, as it does
 * for a conflict (BTN-717): in this long after Even Keel's push its "not mergeable" is taken for "not computed yet".
 */
const FORGEJO_RECHECK_MS = 60_000

/** The pull requests of each forge; the end-to-end tests put their fake in place of one (`src/e2e/forge.fixture.ts`). */
export const FORGES: Record<CiKind, (target: CiTarget, token: string, timeoutMs: number) => Forge> = {
  forgejo: ({ web, owner, repo }, token, timeoutMs) => forgejoPulls({ web, owner, repo, token }, timeoutMs),
  github: ({ owner, repo }, token, timeoutMs) => githubPulls({ owner, repo, token }, timeoutMs),
  gitlab: ({ web, owner, repo }, token, timeoutMs) => gitlabPulls({ web, owner, repo, token }, timeoutMs),
}

export interface ReviewWiring {
  gitlabUrls?: () => readonly string[]
  /** Reads the remotes of the project's checkout on the hub. */
  git: Git
  /** The git half of opening a pull request, on the task's machine (`MachinePort.pushPull`, BTN-1965). */
  push: (project: string, task: string, request: PullPushRequest) => Promise<PullPush | null>
  repo: (project: string) => string
  main: (project: string) => string
  on: (project: string) => boolean
  /** The token for the remote's forge (`ciToken`); `null` — no profile has one. */
  token: (project: string, target: CiTarget) => string | null
  complete: ReviewDeps['complete']
  /** How the task's tracker names its issue to a forge (`TaskSource.closingRef`); `null` — it does not. */
  closingRef?: (project: string, task: string) => Promise<string | null>
  /** Whether the task came from an outsider's issue (`Intake.outsider`, BTN-1207); none — no task is. */
  outsider?: (project: string, task: string) => boolean
  /** Where a token the forge refused to open a pull request with is told, for the profile's card (EKR-9). */
  refusals?: PullRefusals
  now: () => Date
  timeoutMs: number
}

/** PR mode's reach into git, the forges and the tracker, for the dispatcher (BTN-205). */
export function reviewDeps(wiring: ReviewWiring): ReviewDeps {
  const { git, timeoutMs } = wiring

  /** The remote named, while git still has it on a forge. */
  async function targetOf(project: string, remote: string): Promise<CiTarget> {
    const remotes = await remotesIn(git, wiring.repo(project))
    const target = pullTarget(remotes.filter(({ name }) => name === remote), wiring.gitlabUrls?.())
    if (target === null) throw fail('review.noRemote', { project })
    if (target.kind === null) throw new NoticeError(unsupportedHost(target))
    return target
  }

  function tokenOf(project: string, target: CiTarget): string {
    const token = wiring.token(project, target)
    if (token === null) throw new NoticeError(noToken(target))
    return token
  }

  const forgeOf = (target: CiTarget, token: string): Forge => FORGES[target.kind](target, token, timeoutMs)
  /** By pull request, the `failedKey`s of its head's failed runs whose jobs show no runner took them. */
  const untaken = new Map<string, Set<string>>()

  return {
    on: wiring.on,
    open: async (project, task, session) => {
      const ready = pullReadiness(project, await remotesIn(git, wiring.repo(project)), (target) => wiring.token(project, target), wiring.gitlabUrls?.())
      if ('notice' in ready) throw new NoticeError(ready.notice)
      const { target } = ready
      const forge = forgeOf(target, ready.token)
      const issue = target.kind === 'forgejo' ? null : await wiring.closingRef?.(project, task)
      const closes = (issue == null ? null : closingOf(target, issue)) ?? undefined
      const base = wiring.main(project)
      let opened: Opened | null
      try {
        const outsider = wiring.outsider?.(project, task) === true
        const request = { workdir: session.workdir, note: session.pullRequest ?? '', remote: target.remote, base, ...(outsider && { outsider }) }
        // The session's folder is the task machine's: the hub's git never reads it (BTN-1965).
        const pushed = await wiring.push(project, task, request)
        opened = pushed === null ? null : await openPushed(forge, base, pushed, wiring.now().toISOString(), closes)
      } catch (error) {
        if (noticeOf(error).code === 'review.denied') wiring.refusals?.note(project, target, ready.token)
        throw error
      }
      wiring.refusals?.clear(project)
      return opened === null ? null : { ...opened, remote: target.remote }
    },
    check: async (project, pull) => {
      const pullKey = `${project}:${pull.remote}:${pull.number}`
      const target = await targetOf(project, pull.remote)
      const token = tokenOf(project, target)
      const forge = forgeOf(target, token)
      const told = await forge.state(pull.number)
      const pushed = Date.parse(pull.pushedAt)
      const rechecking = target.kind === 'forgejo' && told.mergeable === false && wiring.now().getTime() - pushed < FORGEJO_RECHECK_MS
      const state = rechecking ? { ...told, mergeable: null } : told
      if (state.state !== 'open') untaken.delete(pullKey)
      if (state.state === 'merged') return { state, remarks: [], failed: [] }
      // A pull request closed unmerged: the task's next session gets every remark made on it (BTN-223).
      if (state.state === 'closed') return { state, remarks: othersOnly(await forge.remarks(pull.number, pull.at, () => true)), failed: [] }
      const remarks = othersOnly(await forge.remarks(pull.number, pull.pushedAt, (key, at) => Date.parse(at) > pushed && !pull.seen.includes(key)))
      // A CI that does not answer leaves the poll to the remarks and the conflict.
      const source = ciSource(target, token, timeoutMs)
      const runs = await (source?.runs(RUNS_POLLED) ?? Promise.resolve([])).catch(() => [])
      const known = untaken.get(pullKey) ?? new Set<string>()
      const failed = runs
        .filter((run) => run.commit === state.head && run.status === 'failure' && run.notTaken !== true && !known.has(failedKey(run)))
        .map((run): FailedRun => ({ kind: target.kind, run, jobs: null, log: null }))
      // Only a run the session has not been told of is worth its log; one that cannot be read goes with its link alone.
      const fresh = failed.filter(({ run }) => !pull.seen.includes(eventKey({ kind: 'ci', run, log: null })))
      if (source !== null) await Promise.all(fresh.map((each) => readFailure(source, each).catch(() => {})))
      // A run that failed only for want of a runner is no failure of the task (BTN-778): it is left out, and kept until it ends anew.
      const current = new Set(runs.map(failedKey))
      const notTaken = new Set([...known].filter((key) => current.has(key)))
      for (const { run, jobs } of fresh) if (jobs !== null && failedUntaken(jobs)) notTaken.add(failedKey(run))
      if (notTaken.size === 0) untaken.delete(pullKey)
      else untaken.set(pullKey, notTaken)
      return { state, remarks, failed: failed.filter(({ run }) => !notTaken.has(failedKey(run))) }
    },
    complete: wiring.complete,
  }
}
