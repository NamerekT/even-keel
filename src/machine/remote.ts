import type { NoteText } from '../chain/handoff-note.js'
import type { HandoffSnapshot } from '../chain/snapshots.js'
import { isOwnName } from '../chain/fix.js'
import type { HandoffSession } from '../chain/relay.js'
import { BRIEF_COMMAND, runsStamp, type HubBrief } from './brief.js'
import { LIMITS_PLAN_COMMAND, type LimitsPlan } from '../limits/polls.js'
import type { HubHandlers } from '../link/hub.js'
import { FAILED_EVENT, INTERRUPTED_EVENT, REFUSED_EVENT, megabytes, type Command, type MachineEvent } from '../link/protocol.js'
import { asNotice, fail, NoticeError, type Notice } from '../notice/notice.js'
import type { TaskRun } from '../sessions/runs.js'
import type { AssignedTask } from '../tracker/source.js'
import type { HeldChanges } from './assignments.js'
import type { FolderSpec } from './folder-check.js'
import { applyPatch, mirrorReads, type MachineFacts } from './facts.js'
import { MOVE_PREFIX, MOVE_STATE_EVENT, type MoveDone, type MoveSaved } from './move-call.js'
import type { LaunchBrief, MachinePort } from './port.js'
import { pageReads, type PageReads } from './page.js'
import { readLimit } from './read-limits.js'
import { isRecordEvent } from './records.js'
import { remoteServices, SERVICE_TYPES, type MachineServices } from './services.js'
import { COMMAND_PREFIX, DONE_EVENT, FACTS_EVENT, HANDOFF_EVENT, HUB_MAIL_EVENT, LEFTOVER_EVENT, TRANSCRIPT_EVENT, type CommandDone, type FactsPosted, type FactsSnapshot, type PortCommand } from './runner.js'

export interface RemoteDeps {
  /** Keeps the command for the machine and gives its number. */
  send: (machine: string, command: Command) => Promise<number>
  /** The machine this port stands for. */
  machine: () => string
  projectOf: (task: string) => string | undefined
  /** The project of the launch that made the session; `undefined` — the journal has none. */
  projectOfSession: (sessionId: string) => string | undefined
  /** The session of the task's newest entry in the hub's launch journal. */
  lastSession: (project: string, task: string) => string | undefined
  /** The hub's task runs of the project, which the machine's facts are read against (`MachinePort.runsUnread`). */
  runsOf?: (project: string) => Record<string, TaskRun>
  /** `retained` avoids reading the tracker on every follow while a limit waits. */
  brief?: (project: string, task: string, retained?: boolean) => Promise<LaunchBrief>
  /** Reads the hub's branch protection before a command that can launch a session. */
  audit?: (project: string) => Promise<void>
  /** The task's newest handoff note (`lastHandoffNote`, BTN-1046): sent with a move that may hand the task over. */
  note?: (project: string, task: string) => Promise<NoteText | undefined>
  /** Keeps the note a session of the task gave as its turn's last message (`HandoffSession.note`, BTN-2124). */
  keepNote?: (task: string, session: HandoffSession) => Promise<void>
  /** Keeps a handoff snapshot the machine sent; a throw leaves the event with the machine, which sends it again. */
  saveSnapshot: (snapshot: HandoffSnapshot) => Promise<void> | void
  record?: (event: MachineEvent) => Promise<void>
  changed?: () => void
  /** A session the chain asked to stop has stopped on the machine. */
  stopped?: (session: HandoffSession) => void
  /** What a cleanup the machine finished late left on a task (`LEFTOVER_EVENT`). */
  leftover?: (project: string, task: string, notice: Notice) => void
  /** A session's transcript changed on the machine (`TRANSCRIPT_EVENT`). */
  transcript?: (sessionId: string) => void
  /** Words for a session whose hooks ask the hub's page (`HUB_MAIL_EVENT`, BTN-1931): into the hub's mailbox. */
  mail?: (task: string, sessionId: string, text: string, files: string[]) => void
  /** The task went to the machine with a launch; its place there is cleaned up. */
  assigned?: (project: string, task: string) => void
  released?: (project: string, task: string) => void
  /**
   * Squares the hub's record of the machine's tasks with the first snapshot of a connection that has read the sessions
   * (`docs/machines/pool.md`, "Tasks to machines"): `named` — every task the machine knows a session of, `live` — the ones
   * with a live session there.
   */
  held?: (named: ReadonlySet<string>, live: AssignedTask[]) => HeldChanges
  /** A machine elsewhere's package pins by project and task, after each post (`ProjectFacts.pins`, BTN-1992). */
  pins?: (pins: Record<string, Record<string, Record<string, string>>>) => void
  /**
   * With the machine in this process: has it post what changed and waits until the hub took it, so a step of the chain
   * reads the machine as it is now. Absent for a machine elsewhere, whose mirror is as fresh as its last event.
   */
  catchUp?: (whole?: boolean) => Promise<void>
  /**
   * Hands the machine the hub's brief as it is now, if it changed, and waits until the machine took it: called before a
   * command that starts a session or reads its model, so a task's run set just before reaches the launch (BTN-1514).
   * It never throws: a brief not taken leaves the command to the brief the machine holds.
   */
  briefNow?: () => Promise<void>
  log: (line: string) => void
}

interface Waiter {
  type: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

/** A sent command whose caller may stop waiting for it (`RemoteMachine.within`). */
interface Sent {
  seq?: number
  over: boolean
}

/** The commands whose result rests on the task's run in the machine's brief (`RemoteDeps.briefNow`). */
const ON_RUN = new Set<PortCommand>(['launch', 'launchFix', 'launchCarry', 'relay', 'resume', 'modelBlock'])

/** The commands that run under the lock of main: they sync it with its remote. */
const LOCKED = new Set([COMMAND_PREFIX + 'finish', COMMAND_PREFIX + 'sync'])

type Outcome = { value: unknown } | { error: Error | ((type: string) => Error) }
type Place = { project?: string | undefined; folder?: string | undefined }

/**
 * The hub's side of the port (`docs/machines/seam.md`, "The chain over the link"). A command or a query goes to the machine
 * as a numbered command and the call waits for the event that names its number; a snapshot member reads the mirror,
 * which the machine's snapshot replaces at every connection and its `facts` events keep up between them.
 */
export class RemoteMachine {
  private mirror: FactsSnapshot | undefined
  /** The connection's snapshot came and the machine's tasks are not squared with it yet (`held`). */
  private unsquared = false
  private readonly waiters = new Map<number, Waiter>()
  /** Results that came while a send had not yet learnt its number. */
  private readonly early = new Map<number, Outcome>()
  private sending = 0
  /** The calls held against the machine's next loss (`orLost`). */
  private readonly lossWatch = new Set<() => void>()
  /** Where the state of a move's task the machine kept goes: the chain's moves (`MovesPort.onSaved`). */
  private takeSaved: ((saved: MoveSaved) => void) | undefined
  /** The chain's commands wait for it while the machine moves to the hub's build (`hold`). */
  private gate: { opened: Promise<void>; open: () => void } | undefined
  /** Told each time a call stops waiting for its result (`idle`). */
  private readonly eased = new Set<() => void>()
  /** By task, the message note last handed to `keepNote`: a post that repeats it hands nothing. */
  private readonly notesKept = new Map<string, { sessionId: string; note: string }>()

  constructor(private readonly deps: RemoteDeps) {}

  /** The page's and the chat's reads of the machine's sessions and accounts. */
  readonly page: PageReads = pageReads(() => this.facts())

  facts(): MachineFacts | undefined {
    return this.mirror?.facts
  }

  port(): MachinePort {
    const { deps } = this
    const ofTask = (task: string, session: HandoffSession) => this.placed(deps.projectOf(task), session)
    const ofSession = (session: HandoffSession) => this.placed(deps.projectOfSession(session.sessionId), session)
    const call = <T>(name: PortCommand, place: Place, args: unknown[]) => this.call(name, place, args) as Promise<T>
    return {
      ...mirrorReads(() => this.facts(), deps.lastSession),
      ...(deps.runsOf === undefined ? {} : {
        runsUnread: (project: string) => {
          const echoed = this.facts()?.projects[project]?.runs
          return echoed !== undefined && echoed !== runsStamp(deps.runsOf!(project))
        },
      }),
      launch: async (project, task, extra, brief) => {
        const prepared = brief ?? await deps.brief?.(project, task)
        const launched = await call<Awaited<ReturnType<MachinePort['launch']>>>('launch', { project }, [project, task, extra, prepared])
        deps.assigned?.(project, task)
        return launched
      },
      launchFix: (project, name, report, reran) => call('launchFix', { project }, [project, name, report, reran]),
      launchCarry: (project, name, report) => call('launchCarry', { project }, [project, name, report]),
      resume: (task, session) => call('resume', ofTask(task, session), [task, session]),
      reply: (task, session, prompt, user) => call('reply', ofTask(task, session), user === undefined || user === false ? [task, session, prompt] : [task, session, prompt, user]),
      relay: async (task, session, prompt, reason, brief) => {
        const project = deps.projectOf(task)
        const prepared = brief ?? (project === undefined || isOwnName(task) ? undefined : await deps.brief?.(project, task))
        return call('relay', ofTask(task, session), [task, session, prompt, reason, prepared])
      },
      stop: async (session) => {
        await call('stop', ofSession(session), [session])
        deps.stopped?.(session)
      },
      locate: (session) => call('locate', ofSession(session), [session]),
      finish: async (project, task, pull) => {
        const outcome = await call<Awaited<ReturnType<MachinePort['finish']>>>('finish', { project }, [project, task, pull])
        deps.released?.(project, task)
        return outcome
      },
      sync: (project) => call('sync', { project }, [project]),
      dropRemoteBranch: (project, branch, remote) =>
        this.untilLost(call('dropRemoteBranch', { project }, [project, branch, remote]), 'dropRemoteBranch'),
      prepare: (project, task) => call('prepare', { project }, [project, task]),
      checkMain: (project, task, commit) => call('checkMain', { project }, [project, task, commit]),
      runAfterGreen: (project, commit, forward) => call('runAfterGreen', { project }, forward === true ? [project, commit, true] : [project, commit]),
      head: (project) => call('head', { project }, [project]),
      tree: (project, commit) => call('tree', { project }, [project, commit]),
      // The checkout's own main is asked by the landing and the main check, each taking a failure for "not known yet".
      merged: (project, task, local, commit) =>
        local === true
          ? this.untilLost(call('merged', { project }, commit === undefined ? [project, task, true] : [project, task, true, commit]), 'merged')
          : call('merged', { project }, [project, task]),
      carried: (project, commit) => call('carried', { project }, [project, commit]),
      land: (project, task, commit) => call('land', { project }, commit === undefined ? [project, task] : [project, task, commit]),
      forward: (project, commit) => call('forward', { project }, [project, commit]),
      changes: (project, workdir) => call('changes', { project, folder: workdir }, [project, workdir]),
      pushPull: (project, task, request) => call('pushPull', { project, folder: request.workdir }, [project, task, request]),
      history: (project, commit, candidates) => call('history', { project }, [project, commit, candidates]),
      modelBlock: (project, task) => call('modelBlock', { project }, [project, task]),
      ...(deps.catchUp === undefined ? {} : { catchUp: deps.catchUp }),
      moves: {
        run: async (name, move) => {
          if (name !== 'guard') await deps.audit?.(move.project)
          const { task } = move
          const replyOnly = name === 'guard' || name === 'deliver' || name === 'deliverLoose'
          if (!replyOnly) await deps.briefNow?.()
          const brief = replyOnly || isOwnName(task) ? undefined : await deps.brief?.(move.project, task, name === 'follow')
          const note = replyOnly ? undefined : await deps.note?.(move.project, task)
          const context = { ...move.context, ...(brief === undefined ? {} : { brief }), ...(note === undefined ? {} : { note }) }
          return this.send(MOVE_PREFIX + name, { project: move.project }, { ...move, context }) as Promise<MoveDone>
        },
        onSaved: (take) => {
          this.takeSaved = take
        },
      },
    }
  }

  /**
   * The page's, the hooks' and the chat's commands to the machine (`MachineServices`). A command that writes into a
   * session's folder names it with its project, as the port's do: the machine checks it against what it agreed to.
   */
  services(): MachineServices {
    return remoteServices((group, name, args) => {
      let place: Place = {}
      if (group === 'chat' && name === 'steer') place = this.placed(this.deps.projectOf(args[0] as string), args[1] as HandoffSession)
      if (group === 'chat' && name === 'saveInbox') place = { project: args[0] as string, folder: args[1] as string }
      if (group === 'chats' && name === 'launch') place = { project: args[0] as string, folder: args[1] as string }
      if (group === 'chats' && name === 'send') place = { project: args[0] as string }
      if (group === 'folders') {
        const spec = (name === 'check' ? args[1] : args[0]) as FolderSpec
        place = { project: spec.project, folder: spec.folder }
      }
      return this.ask(`${group}.${name}`, place, args)
    })
  }

  /**
   * The machine went off the link: the lock of main it held goes with the connection (BTN-995). A cleanup or a sync of
   * main it ran is let go with `machine.lockLost`, so the hub's chain is not held until the machine is back; the cleanup
   * tries the sync again on that machine (`Cleanups`); a call held through `orLost` takes its fallback. Other calls keep
   * waiting for their results, which come after a break.
   */
  lost(): void {
    const watching = [...this.lossWatch]
    this.lossWatch.clear()
    for (const letGo of watching) letGo()
    for (const [seq, waiter] of this.waiters) {
      if (!LOCKED.has(waiter.type)) continue
      this.waiters.delete(seq)
      waiter.reject(fail('machine.lockLost', { command: waiter.type }))
    }
    this.ease()
  }

  /**
   * A call the hub makes only for its own bookkeeping and makes again later, such as the merge closer's `merged`
   * (BTN-1884): the machine's next loss lets it go with `fallback`, so nothing queued behind it waits for the machine
   * to come back. The command itself stays with the machine; its late result goes nowhere.
   */
  orLost<T>(call: Promise<T>, fallback: T): Promise<T> {
    let letGo = (): void => {}
    const lost = new Promise<T>((resolve) => {
      letGo = () => resolve(fallback)
      this.lossWatch.add(letGo)
    })
    return Promise.race([call, lost]).finally(() => this.lossWatch.delete(letGo))
  }

  /**
   * A query whose caller takes a failure for "not known yet": the machine's next loss lets it go with
   * `machine.queryLost`, so the chain's pass that awaits it is not held until the machine is back.
   */
  private untilLost<T>(call: Promise<T>, command: string): Promise<T> {
    let letGo = (): void => {}
    const lost = new Promise<never>((_resolve, reject) => {
      letGo = () => reject(fail('machine.queryLost', { command }))
      this.lossWatch.add(letGo)
    })
    return Promise.race([call, lost]).finally(() => this.lossWatch.delete(letGo))
  }

  /**
   * The machine's state does not reach the hub (BTN-1560): the results of the page's and the pool's calls to it come
   * no sooner than its state does, so each one waiting is let go with `error`. The chain's commands keep waiting.
   */
  refuseServices(error: () => Error): void {
    for (const [seq, waiter] of this.waiters) {
      if (!SERVICE_TYPES.has(waiter.type)) continue
      this.waiters.delete(seq)
      waiter.reject(error())
    }
    this.ease()
  }

  /**
   * The machine moves to the hub's build (BTN-1925): from `true` to `false` the chain's commands and moves wait on the
   * hub instead of going to a machine whose restart would cut them; the page's calls, the brief and the ask to move go.
   */
  hold(held: boolean): void {
    if (held) {
      if (this.gate !== undefined) return
      let open = (): void => {}
      const opened = new Promise<void>((resolve) => (open = resolve))
      this.gate = { opened, open }
      return
    }
    const gate = this.gate
    this.gate = undefined
    gate?.open()
  }

  /** Resolves once no call waits for the machine's result: `true`, or `false` when `ms` ran out first. */
  idle(ms: number): Promise<boolean> {
    if (this.inFlight() === 0) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (all: boolean) => {
        clearTimeout(timer)
        this.eased.delete(check)
        resolve(all)
      }
      const check = () => { if (this.inFlight() === 0) done(true) }
      const timer = setTimeout(() => done(false), ms)
      this.eased.add(check)
    })
  }

  private inFlight(): number {
    return this.waiters.size + this.sending
  }

  private ease(): void {
    for (const check of [...this.eased]) check()
  }

  /** Tells the machine which account folders another machine polls and the newest limits of their accounts (BTN-991). */
  async tellLimits(plan: LimitsPlan): Promise<void> {
    await this.send(LIMITS_PLAN_COMMAND, {}, plan)
  }

  /** Hands the machine the hub's brief (`docs/machines/seam.md`, "The brief"); it waits for the machine to take it. */
  async tellBrief(brief: HubBrief): Promise<void> {
    await this.send(BRIEF_COMMAND, {}, brief)
  }

  handlers(): HubHandlers {
    return {
      snapshot: (machine, snapshot) => {
        if (!this.mine(machine)) return
        this.mirror = snapshot as FactsSnapshot
        this.unsquared = true
        this.square()
        this.tellPins()
        this.keepNotes()
        this.deps.changed?.()
      },
      event: (machine, event) => (this.mine(machine) ? this.event(event) : undefined),
      undelivered: (machine, { seq, bytes }) => {
        if (this.mine(machine)) this.settle(seq, 'the end of the tries', { error: (type) => fail('machine.commandUndelivered', { command: type, size: megabytes(bytes) }) })
      },
    }
  }

  /** Once per connection: a machine that has not read its sessions yet names none, which would empty its rows. */
  private square(): void {
    const facts = this.mirror?.facts
    const { held, log } = this.deps
    if (!this.unsquared || held === undefined || facts?.sessionsRead !== true) return
    this.unsquared = false
    const live = Object.entries(facts.tasks).flatMap(([task, each]) => {
      if (each.live === undefined) return []
      const project = this.deps.projectOfSession(each.live) ?? this.deps.projectOf(task)
      return project === undefined ? [] : [{ project, task }]
    })
    const machine = this.deps.machine()
    const { removed, added, refused, rehomed } = held(new Set(Object.keys(facts.tasks)), live)
    for (const { task } of removed) log(`machine: ${task} is no longer on machine ${machine}, its row in machine_tasks is removed`)
    for (const { task, to } of rehomed) log(`machine: ${task} is not on machine ${machine}, but has a live session on machine ${to}: its row in machine_tasks is ${to}'s now`)
    for (const { task } of refused) log(`machine: ${task} has a live session on machine ${machine}, but was moved off it by hand: the chain goes on with it elsewhere and leaves that session alone`)
    for (const { task, from } of added) {
      log(from === undefined
        ? `machine: ${task} has a live session on machine ${machine} and no row in machine_tasks, it is added`
        : `machine: ${task} has a live session on machine ${machine} and was ${from}'s in machine_tasks, it is ${machine}'s now`)
    }
  }

  /**
   * A turn that ended with its note as the last message and the `CHECKPOINT` line (BTN-2124): the hub keeps the note at
   * once, not at the handoff, so a machine that dies before it does not take the note along.
   */
  private keepNotes(): void {
    const { keepNote, log } = this.deps
    const tasks = this.mirror?.facts?.tasks
    if (keepNote === undefined || tasks === undefined) return
    for (const [task, facts] of Object.entries(tasks)) {
      const session = facts.handoff
      if (session === undefined || session.checkpoint === null || session.note == null) continue
      const kept = this.notesKept.get(task)
      if (kept?.sessionId === session.sessionId && kept.note === session.note) continue
      this.notesKept.set(task, { sessionId: session.sessionId, note: session.note })
      keepNote(task, session).catch((error: unknown) => {
        this.notesKept.delete(task)
        log(`machine: the handoff note of ${task} from session ${session.sessionId} was not kept: ${String(error)}`)
      })
    }
  }

  /** Only the projects whose facts carry pins: a machine older than BTN-1992 tells none. */
  private tellPins(): void {
    const { pins } = this.deps
    if (pins === undefined) return
    const projects = this.mirror?.facts?.projects
    if (projects === undefined) return
    pins(Object.fromEntries(Object.entries(projects).flatMap(([project, facts]) => (facts.pins === undefined ? [] : [[project, facts.pins] as const]))))
  }

  private mine(machine: string): boolean {
    if (machine === this.deps.machine()) return true
    this.deps.log(`machine: ${machine} is not a machine of this hub's chain, what it sent is dropped`)
    return false
  }

  /** The folder goes into the command only with its project: the machine checks it against what it agreed to. */
  private placed(project: string | undefined, session: HandoffSession): { project?: string; folder?: string } {
    if (project === undefined) return {}
    return typeof session.workdir === 'string' && session.workdir !== '' ? { project, folder: session.workdir } : { project }
  }

  private async call(name: PortCommand, place: Place, args: unknown[]): Promise<unknown> {
    if (place.project !== undefined && ['launch', 'launchFix', 'launchCarry', 'relay'].includes(name)) await this.deps.audit?.(place.project)
    if (ON_RUN.has(name)) await this.deps.briefNow?.()
    return this.ask(COMMAND_PREFIX + name, place, args)
  }

  private ask(type: string, place: Place, args: unknown[]): Promise<unknown> {
    const last = args.at(-1)
    const signal = last instanceof AbortSignal ? last : undefined
    if (signal !== undefined) args = args.slice(0, -1)
    while (args.length > 0 && args.at(-1) === undefined) args = args.slice(0, -1)
    const limit = readLimit(type)
    if (limit === undefined) return this.send(type, place, { args })
    return this.within(limit, signal, (sent) => this.send(type, place, { args }, sent))
  }

  /**
   * A read with a deadline (`read-limits.ts`, EKR-237), counted from the ask: past it, or once `signal` says that its
   * reader is gone, the call fails and the hub waits for the answer no more. An answer that comes later is dropped.
   */
  private within(ms: number, signal: AbortSignal | undefined, send: (sent: Sent) => Promise<unknown>): Promise<unknown> {
    const readerGone = () => new Error('the reader is gone')
    if (signal?.aborted === true) return Promise.reject(readerGone())
    const sent: Sent = { over: false }
    return new Promise((resolve, reject) => {
      const settled = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', gone)
      }
      const drop = (error: Error) => {
        settled()
        sent.over = true
        if (sent.seq !== undefined && this.waiters.delete(sent.seq)) this.ease()
        reject(error)
      }
      const gone = () => drop(readerGone())
      const timer = setTimeout(() => drop(fail('machine.readLate', { seconds: ms / 1000 })), ms)
      signal?.addEventListener('abort', gone, { once: true })
      send(sent).then(resolve, reject).finally(settled)
    })
  }

  private async send(type: string, place: Place, payload: unknown, sent?: Sent): Promise<unknown> {
    const command: Command = {
      type,
      ...(place.project === undefined ? {} : { project: place.project }),
      ...(place.folder === undefined ? {} : { folder: place.folder }),
      payload,
    }
    while (this.gate !== undefined && (type.startsWith(COMMAND_PREFIX) || type.startsWith(MOVE_PREFIX))) await this.gate.opened
    this.sending += 1
    let seq: number
    try {
      seq = await this.deps.send(this.deps.machine(), command)
    } catch (error) {
      this.sending -= 1
      this.ease()
      throw error
    }
    this.sending -= 1
    const came = this.early.get(seq)
    if (this.sending === 0) this.early.clear()
    else this.early.delete(seq)
    if (came !== undefined) {
      this.ease()
      if ('value' in came) return came.value
      throw typeof came.error === 'function' ? came.error(type) : came.error
    }
    if (sent?.over === true) {
      this.ease()
      return undefined
    }
    if (sent !== undefined) sent.seq = seq
    return new Promise((resolve, reject) => this.waiters.set(seq, { type, resolve, reject }))
  }

  private async event(event: MachineEvent): Promise<void> {
    const payload = (event.payload ?? {}) as Record<string, unknown>
    if (event.type === FACTS_EVENT) {
      const { boot, rev, patch } = payload as unknown as FactsPosted
      // A post older than the snapshot of this connection, kept by the machine while it was away.
      if (this.mirror === undefined || boot !== this.mirror.boot || rev <= this.mirror.rev) return
      this.mirror = { boot, rev, facts: applyPatch(this.mirror.facts, patch) }
      this.square()
      this.tellPins()
      this.keepNotes()
      this.deps.changed?.()
    } else if (event.type === DONE_EVENT) {
      const done = payload as unknown as CommandDone
      if (done.notice === undefined) this.settle(done.seq, event.type, { value: done.value })
      else this.settle(done.seq, event.type, { error: new NoticeError(asNotice(done.notice), done.cause === undefined ? undefined : { cause: new Error(done.cause) }) })
    } else if (event.type === FAILED_EVENT) {
      this.settle(Number(payload.seq), event.type, { error: (type) => fail('machine.commandFailed', { command: type, error: String(payload.error) }) })
    } else if (event.type === REFUSED_EVENT && payload.reason === 'taken') {
      this.settle(Number(payload.seq), event.type, { error: fail('machines.folderTaken', { name: String(payload.name || payload.machine), owner: String(payload.machine) }) })
    } else if (event.type === REFUSED_EVENT) {
      this.settle(Number(payload.seq), event.type, { error: (type) => fail('machine.commandRefused', { command: type, reason: payload.reason === 'folder' ? 'folder' : 'project' }) })
    } else if (event.type === INTERRUPTED_EVENT) {
      this.settle(Number(payload.seq), event.type, { error: (type) => fail('machine.commandInterrupted', { command: type }) })
    } else if (event.type === MOVE_STATE_EVENT) {
      if (this.takeSaved === undefined) this.deps.log('machine: the state of a move came before the chain, it is dropped')
      else this.takeSaved(payload as unknown as MoveSaved)
    } else if (event.type === HANDOFF_EVENT) {
      await this.deps.saveSnapshot(payload as unknown as HandoffSnapshot)
    } else if (event.type === LEFTOVER_EVENT) {
      const { project, task, notice } = payload as { project: string; task: string; notice: Notice }
      this.deps.leftover?.(project, task, asNotice(notice))
    } else if (event.type === TRANSCRIPT_EVENT) {
      this.deps.transcript?.(String(payload.sessionId))
    } else if (event.type === HUB_MAIL_EVENT) {
      const { task, sessionId, text, files } = payload as { task: string; sessionId: string; text: string; files?: string[] }
      if (this.deps.mail === undefined) this.deps.log(`machine: the words for the session ${sessionId} of ${task} have no mailbox on this hub, they are dropped`)
      else this.deps.mail(task, sessionId, text, files ?? [])
    } else if (isRecordEvent(event.type)) {
      if (this.deps.record === undefined) throw new Error(`machine: no writer for ${event.type}`)
      await this.deps.record(event)
    } else {
      this.deps.log(`machine: an event ${event.type} this hub does not know is dropped`)
    }
  }

  private settle(seq: number, event: string, outcome: Outcome): void {
    const waiter = this.waiters.get(seq)
    if (waiter === undefined) {
      if (this.sending > 0) this.early.set(seq, outcome)
      // The hub restarted since it sent the command: a launch it began is found by the chain's own recovery.
      else this.deps.log(`machine: ${event} of command ${seq} came and nothing waits for it`)
      return
    }
    this.waiters.delete(seq)
    if ('value' in outcome) waiter.resolve(outcome.value)
    else waiter.reject(typeof outcome.error === 'function' ? outcome.error(waiter.type) : outcome.error)
    this.ease()
  }
}
