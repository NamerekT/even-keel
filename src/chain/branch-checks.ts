import { transientFailure } from '../git/sync.js'
import { englishOf, noticeOf, type Notice } from '../notice/notice.js'
import type { BranchCheck, ChainState, DispatcherDeps } from './model.js'

/** The waits before each next try of what a cleanup could not do for a remote out of reach: three tries in all (BTN-267). */
export const RETRY_MS = [30_000, 120_000]

/** The machine of a retry is off the link now and not revoked: its tries wait for it. */
export function awayFrom(deps: DispatcherDeps, machine: string | undefined): boolean {
  const machines = deps.machines
  if (machines === undefined || machine === undefined || machine === machines.own()) return false
  if (machines.gone?.(machine) === true) return false
  return !machines.list().some(({ id }) => id === machine)
}

const branchOf = (warning: Notice) => warning.params as { branch: string; remote: string }

/**
 * The deletions of task branches on a remote that a cleanup after Done could not reach (BTN-2585). Kept in the chain
 * state, so neither the next cleanup nor a restart drops one.
 */
export class BranchChecks {
  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    /** The warning of a check that is given up, for the task's leftovers. */
    private readonly giveUp: (project: string, task: string, warning: Notice) => void,
  ) {}

  /** Takes the warnings a later try may undo; the others are returned. */
  take(project: string, task: string, warnings: Notice[], machine: string | undefined): Notice[] {
    return warnings.filter((warning) => {
      if (transientFailure(warning) === null) return true
      const check: BranchCheck = { task, warning, tries: 0, due: 0, ...(machine === undefined ? {} : { machine }) }
      const same = ({ machine: at, warning: kept }: BranchCheck) => at === machine && branchOf(kept).branch === branchOf(warning).branch && branchOf(kept).remote === branchOf(warning).remote
      this.keep(project, [...this.of(project).filter((each) => !same(each)), check])
      this.wait(project, check)
      return false
    })
  }

  /** Tries each check that is due; the last failed try, or one the remote refused, becomes the task's warning. */
  async retry(): Promise<void> {
    for (const project of Object.keys(this.state.branchChecks)) {
      for (const check of this.of(project)) {
        if (this.deps.now().getTime() < check.due || awayFrom(this.deps, check.machine)) continue
        await this.try(project, check)
        this.deps.save(this.state)
      }
    }
  }

  private async try(project: string, check: BranchCheck): Promise<void> {
    const { task, machine } = check
    const { branch, remote } = branchOf(check.warning)
    const what = `git: the branch ${branch} on ${remote} after ${task}`
    const drop = () => this.keep(project, this.of(project).filter((each) => each !== check))
    if (machine !== undefined && this.deps.machines?.gone?.(machine) === true) {
      drop()
      this.deps.log(`${what} is not tried again: machine ${machine} was revoked`)
      return this.giveUp(project, task, check.warning)
    }
    check.tries++
    let failure: Notice | null
    try {
      failure = await this.deps.machine.dropRemoteBranch(project, branch, remote, machine)
    } catch (error) {
      failure = noticeOf(error)
    }
    if (failure === null) {
      drop()
      this.deps.log(`${what} went through on try ${check.tries + 1}`)
    } else if (failure.code === 'machine.lockLost' || failure.code === 'machine.queryLost') {
      // The machine went off the link: the try does not count, the check waits for it.
      check.tries--
      this.wait(project, check)
    } else if (transientFailure(failure) !== null && check.tries < RETRY_MS.length) {
      check.warning = failure
      this.wait(project, check)
    } else {
      drop()
      this.deps.log(`${what} failed on try ${check.tries + 1}: ${englishOf(failure)}`)
      this.giveUp(project, task, failure.code.startsWith('cleanup.') ? failure : check.warning)
    }
  }

  private wait(project: string, check: BranchCheck): void {
    const wait = RETRY_MS[check.tries]!
    check.due = this.deps.now().getTime() + wait
    const { branch, remote } = branchOf(check.warning)
    const failed = check.tries === 0 ? 'failed' : `failed on try ${check.tries + 1}`
    this.deps.log(`git: the branch ${branch} on ${remote} after ${check.task} ${failed}, trying again in ${wait / 1000} s: ${englishOf(check.warning)}`)
  }

  private of(project: string): BranchCheck[] {
    return this.state.branchChecks[project] ?? []
  }

  private keep(project: string, checks: BranchCheck[]): void {
    if (checks.length === 0) delete this.state.branchChecks[project]
    else this.state.branchChecks[project] = checks
  }
}
