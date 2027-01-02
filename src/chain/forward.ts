import { checkoutTaken, inCheckoutTurn } from '../git/in-turn.js'
import { mergeUnderWay } from '../git/sync.js'
import type { Git, GitResult } from '../git/types.js'
import { englishOf, fail, notice, type Notice, type NoticeError } from '../notice/notice.js'
import type { ConflictFile, ForwardView } from '../state.js'
import { readConflict } from './conflict.js'
import type { ActiveChain } from './model.js'

/** A release project and the project whose branch its own one merges into (`mergeInto`). */
export interface ForwardPair {
  from: string
  into: string
}

export interface ForwardDeps {
  pairs: () => ForwardPair[]
  /** Whether the two projects' checkouts are of one repository (`sameRepository`); `undefined` — not read yet. */
  sameRepository: (from: string, into: string) => boolean | undefined
  /**
   * The name of a remote of `into`'s checkout that `from`'s checkout has too (EKR-221): the release branch is fetched
   * from it, since a machine of the pool lands release tasks there and not in `from`'s folder; `null` — none, the
   * folder is fetched.
   */
  remote: (from: string, into: string) => string | null
  /** The project's main checkout. */
  repo: (project: string) => string
  /** The project's main branch. */
  branch: (project: string) => string
  /** What the merge commit names the project by (`projectLabel`): the service names it by id. */
  label: (project: string) => string
  /** Whether nothing of the project's chain may merge into its branch now (`chainQuiet`). */
  quiet: (project: string) => boolean
  git: Git
  /** A file of the checkout as text, `null` — unreadable: the conflict's lines are counted in it. */
  read: (repo: string, path: string) => Promise<string | null>
  /** Pushes the project's branch the way the cleanup after Done does (`syncMain`). */
  sync: (project: string) => Promise<Notice | null>
  now: () => Date
  changed: () => void
  log: (message: string) => void
  /** The session that resolves the release project's carry or is about to (BTN-369), with the conflict it was asked for (EKR-135); `null` — none. */
  carrying: (from: string) => { task: string; conflict?: ConflictFile[] } | null
  /** Asks for that session after the current task of the project the release branch merges into. */
  resolve: (from: string, ask: CarryAsk) => Promise<void>
  /** Whether a conflict goes to that session by itself, without "Resolve with the agent" (`carryAgent` or unattended mode, BTN-370). */
  auto: (from: string) => boolean
}

/** What the carry session is told: the release commit to merge and how git failed it. */
export interface CarryAsk {
  into: string
  ref: string
  commit: string
  commits: number
  files: string[]
  output: string
  /** The conflicted files with their lines (EKR-134), kept with the session so the page shows them after a restart. */
  conflict?: ConflictFile[]
}

/**
 * Whether the chain is quiet enough for the release branch to go into its project's branch: stopped, empty, or paused
 * with its session not working, and neither cleaning up after a task nor waiting on a push of main.
 */
export function chainQuiet(chain: ActiveChain | undefined, busy: (task: string) => boolean): boolean {
  if (chain === undefined) return true
  if (chain.closing !== undefined || chain.ciWait !== undefined) return false
  if (chain.current === null) return true
  return chain.paused && !busy(chain.current.task)
}

/**
 * Carries the branch of each release project into the branch of the project it merges into (BTN-172), in that
 * project's main checkout: by `merge --no-edit` once its chain is quiet, or at once on "Carry now". A failed merge
 * (a conflict, or git refusing with no conflicted file, BTN-314) is aborted, so the checkout stays clean and the chain goes on, and holds the carry until "Carry now", an agent's session or until the branch
 * has the commits by a merge by hand. The hold lives in memory: after a restart the carry is tried once more, unless a
 * session resolves it; then the page shows the conflict that session was asked for (EKR-135).
 * A held conflict may be resolved by an agent (BTN-369); while its session is asked for, nothing is merged here.
 * With `auto` the session is asked for at the conflict itself (BTN-370), once per release commit: a held carry is then
 * tried again once the release branch has moved, and a session that did not land it gets no successor before that.
 */
export class ForwardMerger {
  private readonly views = new Map<string, ForwardView>()
  private readonly pendingPush = new Map<string, { into: string; repo: string; branch: string; commit: string }>()
  /** The release commit whose merge failed last, and the one a session was asked for by itself. */
  private readonly failedAt = new Map<string, string>()
  private readonly askedAt = new Map<string, string>()
  private work: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ForwardDeps) {}

  view(): Record<string, ForwardView> {
    return Object.fromEntries(
      [...this.views].map(([from, view]) => {
        const carry = this.deps.carrying(from)
        if (carry === null) return [from, view]
        const conflict = view.conflict ?? carry.conflict
        return [from, conflict === undefined ? { ...view, agent: carry.task } : { ...view, agent: carry.task, conflict }]
      }),
    )
  }

  tick(): Promise<void> {
    return this.queue(async () => {
      const pairs = this.deps.pairs()
      for (const from of [...this.views.keys()]) {
        if (!pairs.some((pair) => pair.from === from)) {
          this.views.delete(from)
          this.pendingPush.delete(from)
        }
      }
      for (const pair of pairs) await this.step(pair, false)
    })
  }

  /** "Carry now": no wait for the chain, and a held carry is tried again. */
  carry(from: string): Promise<void> {
    const pair = this.deps.pairs().find((each) => each.from === from)
    if (pair === undefined) return Promise.reject(fail('forward.notRelease', { project: from }))
    const agent = this.deps.carrying(from)
    if (agent !== null) return Promise.reject(fail('forward.agent', { from, task: agent.task }))
    return this.queue(() => this.step(pair, true))
  }

  /** "Resolve with the agent": only a held conflict, told with the release commit it is to bring in. */
  resolve(from: string): Promise<void> {
    return this.queue(async () => {
      const view = this.views.get(from)
      const hold = view?.held === true ? view.hold : null
      if (view === undefined || hold?.code !== 'forward.conflict' || view.behind === null) throw fail('forward.noConflict', { from })
      const commit = await this.commitOf(view.into, from)
      if (typeof commit !== 'string') throw commit
      await this.ask(from, view, hold, commit)
      this.deps.changed()
    })
  }

  private ask(from: string, view: ForwardView, hold: Notice, commit: string): Promise<void> {
    const files = (hold.params as { files: string[] }).files
    const ask: CarryAsk = { into: view.into, ref: refOf(from), commit, commits: view.behind ?? 0, files, output: hold.detail ?? '' }
    if (view.conflict !== undefined) ask.conflict = view.conflict
    return this.deps.resolve(from, ask)
  }

  /** The release commit fetched for the carry, or why it could not be read. */
  private async commitOf(into: string, from: string): Promise<string | NoticeError> {
    const read = await this.deps.git(this.deps.repo(into), ['rev-parse', '--verify', '--quiet', `${refOf(from)}^{commit}`])
    const commit = read.out.trim()
    return read.code !== 0 || commit === '' ? fail('forward.fetch', { from }, { detail: read.out }) : commit
  }

  private queue(run: () => Promise<void>): Promise<void> {
    const next = this.work.then(run)
    this.work = next.catch((error) => this.deps.log(`forward: ${error instanceof Error ? error.message : String(error)}`))
    return next
  }

  private async step({ from, into }: ForwardPair, now: boolean): Promise<void> {
    const before = this.views.get(from)
    const view: ForwardView = { into, behind: before?.behind ?? null, hold: before?.hold ?? null, held: before?.held ?? false }
    if (before?.last !== undefined) view.last = before.last
    if (before?.conflict !== undefined) view.conflict = before.conflict
    await this.carryInto(view, from, now)
    if (!view.held) delete view.conflict
    if (JSON.stringify(view) !== JSON.stringify(before)) {
      this.views.set(from, view)
      this.deps.changed()
    }
  }

  private async carryInto(view: ForwardView, from: string, now: boolean): Promise<void> {
    const { git } = this.deps
    const into = view.into
    const repo = this.deps.repo(into)
    const branch = this.deps.branch(into)
    const same = this.deps.sameRepository(from, into)
    if (same === undefined) return
    if (!same) return wait(view, notice('forward.foreign', { from, into }))
    await this.checkPush(view, from, repo, branch)
    const ref = refOf(from)
    const fetched = await this.fetchRelease(repo, from, into, ref)
    if (fetched.code !== 0) return wait(view, notice('forward.fetch', { from }, { detail: fetched.out }))
    const counted = await git(repo, ['rev-list', '--count', `refs/heads/${branch}..${ref}`])
    const behind = Number.parseInt(counted.out.trim(), 10)
    if (counted.code !== 0 || !Number.isInteger(behind)) return wait(view, notice('forward.fetch', { from }, { detail: counted.out }))
    view.behind = behind
    if (behind === 0) {
      Object.assign(view, { hold: null, held: false })
      this.failedAt.delete(from)
      this.askedAt.delete(from)
      return
    }
    if (this.deps.carrying(from) !== null) return
    if (view.held && !now && (!this.deps.auto(from) || (await this.commitOf(into, from)) === this.failedAt.get(from))) return
    // A landing or a sync has the checkout also after its chain stopped (EKR-277): "Carry now" waits in line for it.
    if (!now && (!this.deps.quiet(into) || checkoutTaken(repo))) return wait(view, notice('forward.busy', { into }))
    await inCheckoutTurn(repo, () => this.mergeRelease(view, from, repo, branch, behind))
  }

  /** The merge of the fetched release commit into the checkout's branch and the push of it, in the checkout's turn. */
  private async mergeRelease(view: ForwardView, from: string, repo: string, branch: string, behind: number): Promise<void> {
    const { git } = this.deps
    const into = view.into
    const ref = refOf(from)
    const current = (await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim()
    if (current !== branch) return wait(view, notice('forward.notOnBranch', { repo, branch, current }))
    const status = await git(repo, ['status', '--porcelain', '--untracked-files=no'])
    if (status.code !== 0 || status.out.trim() !== '') return wait(view, notice('forward.dirty', { repo }, { detail: status.out }))
    if (await mergeUnderWay(git, repo)) return wait(view, notice('sync.merging', { repo }))

    const merged = await git(repo, ['merge', '--no-edit', '-m', `Merge branch '${this.deps.branch(from)}' of ${this.deps.label(from)} into ${branch}`, ref])
    if (merged.code !== 0) {
      const files = (await git(repo, ['diff', '--name-only', '--diff-filter=U'])).out.split(/\r?\n/).filter((line) => line.trim() !== '')
      const conflict = files.length > 0 ? await readConflict(git, repo, files, (path) => this.deps.read(repo, path)) : undefined
      await git(repo, ['merge', '--abort'])
      if (conflict === undefined) delete view.conflict
      else view.conflict = conflict
      const hold =
        files.length > 0 ? notice('forward.conflict', { from, into, files }, { detail: merged.out }) : notice('forward.failed', { from, into }, { detail: merged.out })
      this.deps.log(`forward: ${files.length > 0 ? englishOf(hold) : `${englishOf(hold)}: ${merged.out.trim()}`}`)
      Object.assign(view, { hold, held: true })
      if (!this.deps.auto(from)) return
      const commit = await this.commitOf(into, from)
      if (typeof commit !== 'string') return
      this.failedAt.set(from, commit)
      if (files.length === 0 || this.askedAt.get(from) === commit) return
      this.askedAt.set(from, commit)
      await this.ask(from, view, hold, commit).catch((error) => this.deps.log(`forward: ${from}: the carry session was not asked for: ${error instanceof Error ? error.message : String(error)}`))
      return
    }
    const read = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])
    const commit = read.out.trim()
    const push = await this.deps.sync(into)
    this.pendingPush.delete(from)
    if (push !== null && read.code === 0 && commit !== '') this.pendingPush.set(from, { into, repo, branch, commit })
    this.deps.log(`forward: ${from} carried ${behind} commit(s) into ${branch} of ${into}${push === null ? '' : `; the push failed: ${englishOf(push)}`}`)
    Object.assign(view, { behind: 0, hold: null, held: false, last: { at: this.deps.now().toISOString(), commits: behind, push } })
  }

  /** The release branch into `ref`: from the shared remote, or from the release folder when there is none or it fails. */
  private async fetchRelease(repo: string, from: string, into: string, ref: string): Promise<GitResult> {
    const spec = `+refs/heads/${this.deps.branch(from)}:${ref}`
    const remote = this.deps.remote(from, into)
    if (remote !== null) {
      const fetched = await this.deps.git(repo, ['fetch', '--quiet', '--no-tags', remote, spec])
      if (fetched.code === 0) return fetched
    }
    return this.deps.git(repo, ['fetch', '--quiet', this.deps.repo(from), spec])
  }

  private async checkPush(view: ForwardView, from: string, repo: string, branch: string): Promise<void> {
    const pending = this.pendingPush.get(from)
    if (view.last?.push == null || pending === undefined || pending.into !== view.into || pending.repo !== repo || pending.branch !== branch) return
    const { git } = this.deps
    const listed = await git(repo, ['remote'])
    const remotes = listed.out.split(/\s+/).filter(Boolean)
    if (listed.code !== 0 || remotes.length === 0) return
    const ref = `refs/even-keel/forward-push/${from}`
    for (const remote of remotes) {
      const fetched = await git(repo, ['fetch', '--no-tags', '--quiet', remote, `+refs/heads/${branch}:${ref}`])
      if (fetched.code !== 0 || (await git(repo, ['merge-base', '--is-ancestor', pending.commit, ref])).code !== 0) return
    }
    view.last = { ...view.last, push: null }
    this.pendingPush.delete(from)
  }
}

function refOf(from: string): string {
  return `refs/even-keel/forward/${from}`
}

/** A held carry stays held: the conflict is still there. */
function wait(view: ForwardView, hold: Notice): void {
  view.hold = hold
}
