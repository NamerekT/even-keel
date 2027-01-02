import { englishOf, NoticeError, type Notice } from '../notice/notice.js'
import { isModelRefusal } from '../sessions/launch-error.js'
import { isFixName } from './fix.js'
import { waitsForLimits } from './limitNotice.js'
import { laneMachine } from './lanes.js'
import type { ActiveChain, ChainState, DispatcherDeps } from './model.js'

/** Launch blocks Start and Resume go in paused on and the chain lifts by itself once they are gone (`cleared`). */
const SELF_CLEARING: readonly string[] = [
  'review.notReady', 'agent.copyMissing', 'machines.copyMissing', 'chain.noTrackerMcp', 'chain.packagesNotReady', 'chain.profileAgent', 'machines.profileAgent', 'chain.noAccount',
  'account.planLapsed', 'account.copilotOff', 'account.signedOut', 'account.loginExpired', 'machines.accountSignedOut', 'machines.accountAbsent',
  'agent.opencodeMoving', 'account.reading',
]

/** Blocks whose text may promise that the chain goes on: true only of a paused one, not of a refusal shown elsewhere (BTN-2746). */
const PROMISING: readonly string[] = ['account.reading', 'account.planLapsed', 'account.copilotOff', 'account.signedOut', 'account.loginExpired', 'machines.accountSignedOut']

/** A block as the reason a chain is paused on. */
export const pauseReason = (block: Notice): Notice => {
  // Widened: spreading the union of every code is more than the compiler compares (TS2859).
  const plain: { code: string; params: object } = block
  return PROMISING.includes(plain.code) ? ({ ...plain, params: { ...plain.params, paused: true } } as Notice) : block
}

/** What keeps a chain's new sessions from starting, and the pauses on it that lift by themselves. */
export class LaunchPauses {
  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    private readonly firstOf: (project: string, chain?: ActiveChain) => string | undefined,
  ) {}

  selfClearing(code: string): boolean {
    return SELF_CLEARING.includes(code)
  }

  /** The lane's machine, where its next task goes; `undefined` — no machines. */
  private machineOf(chain: ActiveChain): string | undefined {
    return this.deps.machines === undefined ? undefined : laneMachine(chain, this.deps.machines)
  }

  /**
   * A pause because PR mode had nowhere to go ends by itself once it has: a remote or a token added (EKR-12); so does
   * one because sessions would not see their task, once a package brings the tracker's server or brief is on (BTN-656);
   * so does one on a model the account lacks, once the first task's model is one it has (BTN-679).
   */
  async cleared(chain: ActiveChain): Promise<boolean> {
    const error = chain.error
    const task = this.firstOf(chain.project, chain)
    const model = error?.code === 'chain.unknownModel'
    const relaunch = this.relaunches(chain)
    if (!model && !relaunch && !SELF_CLEARING.includes(error?.code ?? '')) return false
    if (this.block(chain.project, task, this.machineOf(chain)) !== undefined) return false
    if (model && !(await this.modelFits(chain.project, task))) return false
    // The user may have resumed or stopped the chain while the model list was read.
    if (!chain.paused || chain.error !== error || !this.state.active.includes(chain)) return false
    chain.paused = false
    chain.error = null
    delete chain.refused
    const why = relaunch ? `a new session of ${task} is due` : model ? `the account of ${task} has its model now` : 'its launch requirement is ready'
    this.deps.log(`chain: ${chain.project} goes on: ${why}`)
    this.deps.save(this.state)
    return true
  }

  /** The pause on a refused model, whose session a new launch is due for (BTN-2734). */
  private relaunches(chain: ActiveChain): boolean {
    const current = chain.current
    if (!isModelRefusal(chain.error?.code) || current?.sessionId == null) return false
    return this.deps.failedLaunch?.(chain.project, current.task, current.sessionId)?.why !== undefined
  }

  private async modelFits(project: string, task: string | undefined): Promise<boolean> {
    if (task === undefined || this.deps.machine.modelBlock === undefined) return false
    try {
      return (await this.deps.machine.modelBlock(project, task)) === undefined
    } catch (error) {
      this.deps.log(`chain: the model of ${task} was not checked: ${String(error)}`)
      return false
    }
  }

  /**
   * Start and Resume refuse while launches are blocked, except by PR mode with nowhere to go: then the chain waits
   * paused on `review.notReady` (or the other `SELF_CLEARING` codes), which `cleared` lifts by itself (BTN-316).
   * Unsupported OpenCode Copilot also admits a paused chain, but requires an explicit resume after the model or account
   * is changed.
   */
  admit(chain: ActiveChain): void {
    const task = this.firstOf(chain.project, chain)
    const reason = this.block(chain.project, task, this.machineOf(chain))
    if (reason !== undefined && ![...SELF_CLEARING, 'chain.opencodeCopilot'].includes(reason.code)) throw new NoticeError(reason)
    chain.paused = reason !== undefined
    chain.error = reason === undefined ? null : pauseReason(reason)
    if (reason === undefined || task === undefined) delete chain.refused
    else chain.refused = task
    if (reason !== undefined) this.deps.log(`chain: ${chain.project} paused: ${englishOf(reason)}`)
  }

  require(project: string, task?: string): void {
    const reason = this.block(project, task)
    if (reason !== undefined) throw new NoticeError(reason)
  }

  /**
   * What keeps a new session of the project from starting: the service's blocks, then a tracker its sessions would not
   * see, then a package only the user can make ready, which a fix session of a red main does not wait for. While the
   * task's machine has not read its run (BTN-1914), only the project's own blocks: the task's account is not known yet.
   * `machine` — the lane's, where a task bound to none yet goes (BTN-1986).
   */
  block(project: string, task?: string, machine?: string): Notice | undefined {
    const packages = task !== undefined && isFixName(task) ? undefined : this.deps.machine.packagesPause(project, task)
    const unread = task !== undefined && this.deps.machine.runsUnread?.(project, task) === true
    return this.deps.blocked(project, unread ? undefined : task, machine) ?? this.deps.trackerBlock(project) ?? packages
  }

  /**
   * Whether the launch of `task` waits without a pause: for its account's first limits poll, a limit's reset, the
   * model's week or the project's packages. The wait is written into the chain for the page.
   */
  waits(chain: ActiveChain, task: string, fix: boolean): boolean {
    const forAccount = this.waitsForAccount(chain, task)
    // A session would start without some of its tools; the page shows why (`packages` in the state, or the chain's
    // `packagesWait` for the lane's machine elsewhere).
    const packages = !forAccount && !fix && this.deps.machine.packagesBlocked(chain.project, task)
    const held = packages ? this.deps.machine.packagesHeld?.(chain.project, task) : undefined
    this.notePackages(chain, held?.machine === undefined ? undefined : { ...held, machine: held.machine })
    return forAccount || packages
  }

  private notePackages(chain: ActiveChain, wait: ActiveChain['packagesWait']): void {
    if (JSON.stringify(chain.packagesWait) === JSON.stringify(wait)) return
    if (wait === undefined) delete chain.packagesWait
    else chain.packagesWait = wait
    this.deps.save(this.state)
  }

  private waitsForAccount(chain: ActiveChain, task: string): boolean {
    if (waitsForLimits(this.deps, chain, task, () => this.deps.save(this.state))) return true
    const reset = this.deps.machine.limitReset(chain.project, task)
    if (reset !== null) {
      if (chain.limitUntil !== reset || chain.modelWeek !== undefined) {
        chain.limitUntil = reset
        delete chain.modelWeek
        this.deps.save(this.state)
      }
      return true
    }
    // The model's own week is used up: the task waits for it, and only the poll can say when it opens (BTN-816).
    const week = this.deps.machine.modelWeek?.(chain.project, task) ?? null
    if (week !== null) {
      if (chain.modelWeek?.model !== week.model || chain.modelWeek.until !== week.until || chain.limitUntil !== undefined) {
        chain.modelWeek = week
        delete chain.limitUntil
        this.deps.save(this.state)
      }
      return true
    }
    return false
  }
}
