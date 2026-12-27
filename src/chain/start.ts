import { englishOf, notice, noticeOf, sameNotice, type Notice } from '../notice/notice.js'
import type { ActiveChain, CarrySession, ChainState, CurrentTask, DispatcherDeps, SessionFix } from './model.js'

/** A launch is the hub's decision and one command of the port (`docs/machines/seam.md`, "Moves"). */
type StartDeps = Pick<DispatcherDeps, 'machine' | 'save' | 'journal' | 'moveStatus' | 'now' | 'log'>

const SLOT_REFUSALS = new Set(['slot.noneFree', 'slot.busyStart'])

/** How long a session the chain has just started may go unseen by the monitor and still count as mid-turn. */
const LAUNCH_SEEN_MS = 60_000

/**
 * Whether "Stop after the turn" has a turn to wait out: a session seen working, or one the chain started within the
 * last minute that has not replied yet and waits on no question — the monitor shows it working seconds later (BTN-1044).
 * Sessions of the task's machine not read since the start are unknown, not a turn over: they are waited for (BTN-1610).
 */
export function inTurn(deps: Pick<DispatcherDeps, 'machine' | 'now'>, current: CurrentTask): boolean {
  if (!deps.machine.sessionsRead(current.task) || deps.machine.midTurn(current.task)) return true
  const fresh = (at: string) => deps.now().getTime() - Date.parse(at) < LAUNCH_SEEN_MS
  if (current.starting !== undefined) return fresh(current.starting)
  if (current.sessionId === null || !fresh(current.since) || deps.machine.busy(current.task)) return false
  const session = deps.machine.handoff(current.task)
  return session === undefined || session.sessionId !== current.sessionId || session.lastReplyAt === null
}

/** A fix of main or a carry instead of a task, or what the task's first prompt ends with. */
interface StartWith {
  fix?: SessionFix | undefined
  carry?: CarrySession | undefined
  /** The feedback on the task's pull request. */
  feedback?: string | undefined
  /** The user's answer to the task's gone session (BTN-2187). */
  answer?: string | undefined
}

/** Starts the prepared task and records its session, or leaves an unattended chain waiting for a slot. */
export async function startTask(
  state: ChainState,
  deps: StartDeps,
  chain: ActiveChain,
  current: CurrentTask,
  what: StartWith,
  halt: (failure: Notice) => void,
  launched: () => void,
): Promise<void> {
  const { task, since } = current
  const { fix, carry, feedback, answer } = what
  const extra = [feedback, answer].filter((each) => each !== undefined).join('\n\n')
  const own = fix ?? carry
  try {
    const { sessionId } =
      fix !== undefined
        ? { sessionId: await deps.machine.launchFix(chain.project, task, fix.report, fix.reran === true) }
        : carry !== undefined
          ? { sessionId: await deps.machine.launchCarry(chain.project, task, carry.report) }
          : extra !== ''
            ? await deps.machine.launch(chain.project, task, extra)
            : await deps.machine.launch(chain.project, task)
    launched()
    deps.journal({
      at: since,
      project: chain.project,
      task,
      sessionId,
      ...(own !== undefined && { commit: own.commit }),
      ...(feedback !== undefined && { reason: 'review' as const }),
    })
    current.sessionId = sessionId
    delete current.starting
    delete chain.slotWait
    deps.save(state)
    // A fix or a carry session runs no tracker task. A refused move is the page's to show, never the chain's halt.
    if (own === undefined) void deps.moveStatus?.(chain.project, task, 'start').catch((error) => deps.log(`chain: ${task} was not moved on its start: ${String(error)}`))
  } catch (error) {
    const failure = noticeOf(error)
    // The CLI check holds the account folder for minutes and lets it go by itself (BTN-569): a wait in any mode.
    if (failure.code === 'cliCheck.busy') waitForSlot(state, deps, chain, notice('cliCheck.chainWaits', { task, account: failure.params.account }))
    // A released task's turn in the folder of a project without git ends by itself (BTN-962): a wait in any mode.
    else if (failure.code === 'folder.busy') waitForSlot(state, deps, chain, failure)
    else if (state.unattended && SLOT_REFUSALS.has(failure.code)) waitForSlot(state, deps, chain, notice('slot.waiting', { task }, { items: failure.items ?? [failure] }))
    else halt(failure)
  }
}

/** The task never started, so it is not released: the chain picks it again once a slot frees up. */
function waitForSlot(state: ChainState, deps: StartDeps, chain: ActiveChain, waiting: Notice): void {
  chain.current = null
  if (!sameNotice(chain.slotWait?.notice ?? null, waiting)) deps.log(`chain: ${chain.project}: ${englishOf(waiting)}`)
  chain.slotWait = { notice: waiting, at: deps.now().toISOString() }
  deps.save(state)
}
