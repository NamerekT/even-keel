import type { Changes } from '../git/types.js'
import { fits, sameChoice, type MachineChoice, type MachineSystems } from '../machine/choice.js'
import { englishOf, notice, noticeOf, type Notice } from '../notice/notice.js'
import { OFF_LINK } from './cleanup.js'
import { isOwnName } from './fix.js'
import { dropLanding } from './landings.js'
import { laneMachine } from './lanes.js'
import { freeMachine } from './limit-moves.js'
import type { ActiveChain, ChainMachines, ChainState, CurrentTask, DispatcherDeps, PlacingDeps } from './model.js'
import type { HandoffSession } from './relay.js'

interface MachineChangeHost {
  /** `Cleanups.vacate`. */
  vacate: (project: string, task: string) => Promise<boolean>
  /** Pauses the chain on its current task, which stays current. */
  hold: (chain: ActiveChain, error: Notice) => void
}

/**
 * The task's own machines once its session asked for `entry`; `undefined` — a person keeps it off them. A person's
 * choice that has the entry is narrowed, never widened: of "Windows or the server" the ask for Windows leaves Windows,
 * and of two machines named, those of the system asked for.
 */
export function narrowed(choice: MachineChoice | undefined, entry: string, systems: MachineSystems): string[] | undefined {
  if (choice === undefined || choice.length === 0 || choice.includes(entry) || fits(choice, entry, systems)) return [entry]
  const named = choice.filter((each) => fits([entry], each, systems))
  return named.length === 0 ? undefined : named
}

// A session on a machine where its task cannot be done or checked ends the turn with `CHANGE MACHINE: <where> — <why>`
// (BTN-2513). With nothing beyond main and a clean folder the task leaves the machine and a new session takes it where
// the line says (invariant 1, exception 18); otherwise the session stays as it is, as with a question, and the page
// says why (`CurrentTask.stays`). A fix of main, a carry and a project without git have no such mark.
export class MachineChange {
  constructor(
    private readonly state: ChainState,
    private readonly deps: DispatcherDeps,
    private readonly host: MachineChangeHost,
  ) {}

  /** The current task's mark on each step: `true` — the task left its machine (the lane has no current task), or waits to. */
  async follow(chain: ActiveChain, current: CurrentTask): Promise<boolean> {
    const { placing, machines } = this.deps
    const { project } = chain
    const { task } = current
    if (placing === undefined || machines === undefined || isOwnName(task) || this.deps.plain?.(task) === true) return false
    if (current.leaving !== undefined) return this.leave(chain, current, placing, machines)
    // As for `NO CHANGES:`, a turn that ended on a background command of its own is over once the folder is clean.
    const shell = this.deps.machine.shell(task)
    if (this.deps.machine.busy(task) && !shell) return false
    const session = this.deps.machine.handoff(task)
    const mark = session?.sessionId === current.sessionId ? session?.changeMachine : undefined
    if (session === undefined || mark === undefined) {
      if (current.stays !== undefined) {
        delete current.stays
        this.deps.save(this.state)
      }
      return false
    }
    const own = placing.choice(project, task)
    const known = current.stays?.at === session.lastReplyAt ? current.stays : undefined
    if (known !== undefined && sameOwn(own, known.choice)) return false

    const from = laneMachine(chain, machines)
    // A person who chose other machines after the refusal has answered it: the task goes by that choice.
    const picked = known !== undefined && own !== undefined && !fits(own, from, placing.systems()) ? [...own] : undefined
    const to = picked ?? this.target(project, task, mark.to, own, from, placing)
    const why = Array.isArray(to) ? await this.unmovable(project, task, mark.to, session) : to
    if (chain.current !== current) return true
    if (why === 'later' || (why !== null && shell)) return false
    if (why !== null || !Array.isArray(to)) {
      this.stay(current, session, own, why ?? notice('chain.staysUnknown', { task, to: mark.to }))
      return false
    }
    // Someone wrote to the session while its folder was looked at: the new turn speaks for the task now.
    const now = this.deps.machine.handoff(task)
    if (now?.sessionId !== session.sessionId || now.lastReplyAt !== session.lastReplyAt || this.deps.machine.midTurn(task) !== shell) return false

    delete current.stays
    current.leaving = { to }
    this.deps.save(this.state)
    this.deps.journal({ at: this.deps.now().toISOString(), project, task, sessionId: session.sessionId, reason: 'changeMachine', to, why: mark.why })
    placing.told(project, task, from, to, mark.why)
    this.deps.log(`chain: ${task} leaves machine ${from} for ${to.join(', ')}, as its session ${session.sessionId} asked: ${mark.why || 'no reason given'}`)
    return this.leave(chain, current, placing, machines)
  }

  /** Where the mark sends the task, or why it sends it nowhere. */
  private target(project: string, task: string, name: string, own: MachineChoice | undefined, from: string, placing: PlacingDeps): string[] | Notice {
    const about = { task, to: name }
    const systems = placing.systems()
    const entry = placing.entryOf(project, name)
    if (entry === undefined) return notice('chain.staysUnknown', about)
    if (fits([entry], from, systems)) return notice('chain.staysHere', about)
    // Machines of its own that exclude this one: a first move cut off by a stop of the chain, to be seen through.
    if (placing.moved(project, task) && (own === undefined || fits(own, from, systems))) return notice('chain.staysMoved', about)
    return narrowed(own, entry, systems) ?? notice('chain.staysChosen', about)
  }

  /** Why the session's folder keeps the task here: work in it; `later` — the machine did not answer, to be asked again. */
  private async unmovable(project: string, task: string, to: string, session: HandoffSession): Promise<Notice | 'later' | null> {
    let changes: Changes
    try {
      changes = await this.deps.machine.changes(project, session.workdir)
    } catch (error) {
      const cause = noticeOf(error)
      return OFF_LINK.has(cause.code) ? 'later' : notice('chain.staysUnchecked', { task, to }, { cause })
    }
    return changes.ahead > 0 || changes.files > 0 ? notice('chain.staysWork', { task, to }) : null
  }

  private stay(current: CurrentTask, session: HandoffSession, own: MachineChoice | undefined, why: Notice): void {
    current.stays = { at: session.lastReplyAt, why, choice: own === undefined ? null : [...own] }
    this.deps.log(`chain: ${current.task} stays on its machine: ${englishOf(why)}`)
    this.deps.save(this.state)
  }

  /** Sees the move through, from wherever a restart or a lost link left it; each part done twice does nothing more. */
  private async leave(chain: ActiveChain, current: CurrentTask, placing: PlacingDeps, machines: ChainMachines): Promise<boolean> {
    const { project } = chain
    const { task } = current
    const leaving = current.leaving!
    if (leaving.chosen !== true) {
      placing.choose(project, task, leaving.to)
      leaving.chosen = true
      this.deps.save(this.state)
    }
    try {
      if (!(await this.host.vacate(project, task))) return true
    } catch (error) {
      if (chain.current === current) this.host.hold(chain, notice('chain.machineNotLeft', { task }, { cause: noticeOf(error) }))
      return true
    }
    if (chain.current !== current) return true
    chain.current = null
    dropLanding(this.state, project, task)
    // The lane goes along when the new machine has a place: the task keeps its turn, ahead of what is left for this one.
    const to = freeMachine(this.state, machines, chain, task)
    if (to !== undefined) chain.machine = to
    this.deps.log(`chain: ${task} left its machine; ${to === undefined ? 'it waits for a machine that may take it' : `the lane of ${project} goes to machine ${to} with it`}`)
    this.deps.save(this.state)
    return true
  }
}

const sameOwn = (own: MachineChoice | undefined, kept: MachineChoice | null): boolean => (own === undefined || kept === null ? own === undefined && kept === null : sameChoice(own, kept))
