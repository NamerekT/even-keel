import type { Changes } from '../git/types.js'
import { fail, notice, noticeOf, type Notice } from '../notice/notice.js'
import { MESSAGE_LIMIT, withoutMark } from '../sessions/transcript.js'
import { isFixName, isOwnName } from './fix.js'
import type { TaskMoves as Handovers } from '../machine/tasks.js'
import type { ActiveChain, ChainState, CurrentTask, DispatcherDeps } from './model.js'
import { PROMPTS } from './prompts.js'
import type { HandoffSession } from './relay.js'
import { outdated, shelve } from './shelved.js'

// Out of PR mode a session merges its branch, and the merge closes the task. A task with nothing to merge — done in
// main already, research, an answer — never closes that way: its session ends the turn with `NO CHANGES: <why>`
// instead (EKR-10). With nothing beyond main and a clean worktree the task is moved to Done with the reason as a
// comment, and the chain's own Done cleans up after it (invariant 1, exception 4); otherwise the session is told.
// A task its session has parked with a question is not closed by the mark, whatever its last line says (BTN-2409).
// A fix session of a red main marks it too when the code is not broken (EKR-88): `MainFix.unneeded` takes it from there.
export class Unchanged {
  /** The `lastReplyAt` of each task's mark acted on: only a new turn of the session marks again. A service restart forgets it. */
  private readonly tried = new Map<string, string | null>()
  /** The `lastReplyAt` of each task's mark found clean and not acted on yet: a fix of main waits on it for a verdict. */
  private readonly clean = new Map<string, string | null>()

  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    private readonly handovers: Handovers,
    /** Pauses the chain on its current task, which stays current. */
    private readonly hold: (chain: ActiveChain, error: Notice) => void,
    /** The status the task waits in with an open question, outside the chain, by the tracker's last read. */
    private readonly parkedIn: (project: string, task: string) => string | undefined,
  ) {}

  /** The current task's mark on each step: `true` — the chain acted on it. */
  async follow(chain: ActiveChain, current: CurrentTask): Promise<boolean> {
    const mark = await this.check(chain, current)
    if (mark === null) return false
    if (mark === 'acted') return true
    const { project } = chain
    const { task } = current
    this.clean.delete(task)
    const main = this.deps.mainBranch(task)
    const texts = PROMPTS[this.deps.promptLanguage(task)].unchanged
    try {
      if (this.deps.plain?.(task) === true) {
        // The comment is the answer, so it goes first and a failed one leaves the task open, as "Accept as answer" does.
        const message = this.deps.machine.handoff(task)?.lastMessage ?? ''
        this.deps.log(`chain: ${task} is marked as done by its session; its last message goes on the task and the task is done`)
        await this.deps.unchanged!.accept(project, task, texts.answered(withoutMark(message) || mark.reason, message.length >= MESSAGE_LIMIT))
      } else {
        this.deps.log(`chain: ${task} needs no change and its branch has nothing beyond ${main}; the task is done`)
        await this.deps.unchanged!.complete(project, task, texts.comment(mark.reason))
      }
    } catch (error) {
      // Nothing else closes a task of a folder without git, so Resume tries the same mark again (BTN-1044).
      if (this.closesByMark(task)) this.tried.delete(task)
      this.hold(chain, notice('chain.unchangedNotCompleted', { task }, { cause: noticeOf(error) }))
      return true
    }
    this.deps.log(`chain: ${task} is moved to done in the tracker`)
    await this.deps.refresh(project).catch(() => undefined)
    return true
  }

  /** The task is closed by its session's mark alone, with no merge or tracker move of the session's own: a project without git. */
  closesByMark(task: string): boolean {
    return this.deps.unchanged !== undefined && this.deps.plain?.(task) === true && !isOwnName(task)
  }

  /**
   * The session the chain launched last on the task, now over, whose last turn ended with the mark (BTN-1044): the
   * task is closed by it instead of being run again. A turn after the mark without one has cleared it in the transcript.
   */
  left(project: string, task: string): string | undefined {
    if (!this.closesByMark(task)) return undefined
    const session = this.deps.machine.handoff(task)
    if (session === undefined || (session.noChanges ?? null) === null || outdated(this.state, project, task, session)) return undefined
    return this.deps.machine.lastSession?.(project, task) === session.sessionId ? session.sessionId : undefined
  }

  /**
   * The released tasks whose last session parked them with a question and marked them all the same while no chain ran:
   * shelved as the running chain does it, so that the task back in the chain is not closed by the old mark (BTN-2409).
   */
  shelveParked(project: string): boolean {
    let shelved = false
    for (const task of this.state.released[project] ?? []) {
      if (this.parkedIn(project, task) === undefined || this.deps.machine.asked(task) !== null) continue
      const session = this.deps.machine.handoff(task)
      if (session === undefined || (session.noChanges ?? null) === null || outdated(this.state, project, task, session)) continue
      if (this.deps.machine.lastSession?.(project, task) !== session.sessionId) continue
      shelve(this.state, this.deps, project, { task, sessionId: session.sessionId })
      shelved = true
    }
    return shelved
  }

  /** Asks the tracker anew: the session parks the task moments before its turn ends, later than the chain's last read. */
  private async parked(project: string, task: string): Promise<boolean> {
    if (isOwnName(task)) return false
    await this.deps.refresh(project).catch(() => undefined)
    const status = this.parkedIn(project, task)
    if (status === undefined) return false
    this.deps.log(`chain: ${task} is marked as done, but it waits in ${status} with a question; the mark does not close it`)
    return true
  }

  /**
   * "Accept as answer" (BTN-885): the user takes the last message of a session that stopped without the mark for the
   * task's answer. Only a clean branch with nothing beyond main closes this way, since commits close by a merge. The
   * message goes on the task as a comment, the task to Done, and the chain's own Done cleans up (exception 4). A
   * refusal rejects for the page and leaves the chain as it is.
   */
  async accept(chain: ActiveChain, current: CurrentTask, session: HandoffSession, message: string): Promise<void> {
    const { project } = chain
    const { task } = current
    const unchanged = this.deps.unchanged
    if (unchanged === undefined) throw fail('accept.notChecked', { task })
    let changes: Changes
    try {
      changes = this.deps.plain?.(task) === true ? { ahead: 0, files: 0 } : await this.deps.machine.changes(project, session.workdir)
    } catch (error) {
      throw fail('accept.notChecked', { task }, { cause: noticeOf(error) })
    }
    if (changes.ahead > 0) throw fail('accept.ahead', { task, count: changes.ahead, main: this.deps.mainBranch(task) })
    if (changes.files > 0) throw fail('accept.dirty', { task, count: changes.files })
    const texts = PROMPTS[this.deps.promptLanguage(task)].unchanged
    this.deps.log(`chain: ${task}: the user accepted the last message of its session ${session.sessionId} as the answer; the task is done`)
    try {
      await unchanged.accept(project, task, texts.accepted(message))
    } catch (error) {
      throw fail('accept.notCompleted', { task }, { cause: noticeOf(error) })
    }
    this.deps.log(`chain: ${task} is moved to done in the tracker`)
    await this.deps.refresh(project).catch(() => undefined)
  }

  /**
   * The current session's `NO CHANGES:` mark: `null` — none to act on; `acted` — the chain halted, the session was told
   * its branch is not clean, or the task is parked with a question and the next step lets it go; a reason — the branch has nothing beyond main, asked again on each step until the session
   * takes another turn (a fix of main waits on it for the verdict, EKR-88).
   */
  async check(chain: ActiveChain, current: CurrentTask): Promise<{ reason: string } | 'acted' | null> {
    const unchanged = this.deps.unchanged
    const { project } = chain
    const { task } = current
    // A turn that ended on a background command is over, as for Done (BTN-202): only a clean branch goes on without it.
    const busy = this.deps.machine.busy(task)
    const shell = busy && this.deps.machine.shell(task)
    // A fix of main merges by itself even in PR mode, so it marks no pull request either.
    if (unchanged === undefined || (busy && !shell) || (!isFixName(task) && this.deps.pullRequests?.(task) === true)) return null
    const session = this.deps.machine.handoff(task)
    if (session === undefined || session.sessionId !== current.sessionId) return null
    const reason = session.noChanges ?? null
    if (reason === null) return null
    if (this.clean.has(task) && this.clean.get(task) === session.lastReplyAt) return { reason }
    if (this.tried.has(task) && this.tried.get(task) === session.lastReplyAt) return null
    this.tried.set(task, session.lastReplyAt)
    const main = this.deps.mainBranch(task)
    const texts = PROMPTS[this.deps.promptLanguage(task)].unchanged

    let changes: Changes
    try {
      // A folder without git has nothing to count: the mark alone closes the task (BTN-883).
      changes = this.deps.plain?.(task) === true ? { ahead: 0, files: 0 } : await this.deps.machine.changes(project, session.workdir)
    } catch (error) {
      this.hold(chain, notice('chain.unchangedNotChecked', { task }, { cause: noticeOf(error) }))
      return 'acted'
    }
    if (changes.ahead > 0 || changes.files > 0) {
      if (shell) {
        // The work is not over: the session is told once its command ends or counts as hung.
        this.tried.delete(task)
        return null
      }
      if (await this.parked(project, task)) return 'acted'
      // Told as a chat answer is, by `--resume` whatever its cache: the reply belongs to the session's own turn.
      const what = changes.ahead > 0 ? `${changes.ahead} commit(s) beyond ${main}` : 'uncommitted changes'
      this.deps.log(`chain: ${task} is marked as needing no change, but its branch has ${what}; the session is told`)
      await this.handovers.deliver(chain, current, session, changes.ahead > 0 ? texts.ahead(main) : texts.dirty(main), null)
      return 'acted'
    }
    if (await this.parked(project, task)) return 'acted'
    this.clean.set(task, session.lastReplyAt)
    return { reason }
  }
}
