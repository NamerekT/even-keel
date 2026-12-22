import { machineHost } from '../machine/about.js'
import { DONE_EVENT, type CommandDone } from '../machine/runner.js'
import { isInside } from '../paths.js'
import type { Consent, MachineStore } from './machine-store.js'
import {
  API_VERSION, ASSIGN_COMMAND, EVENT_BATCH, FAILED_EVENT, HEARTBEAT_MS, INTERRUPTED_EVENT, MAX_BODY_BYTES, MISSED_PULSES, RECONNECT_FIRST_MS, RECONNECT_MAX_MS, REFUSED_EVENT, SNAPSHOT_TOO_LARGE_EVENT, STREAM_FLOWS_EVENT, TAKEN_EVENT, TooLarge, isRefusal, megabytes,
  type AssignPayload, type SnapshotTooLarge, type Command, type FolderTaken, type EventsAnswer, type EventsPost, type Frame, type HookAnswer, type HookPost, type HookRequest, type HubHello, type MachineAbout, type MachineEvent, type MachineHello, type McpAnswer, type McpPost, type McpRequest, type NumberedCommand,
  type Refusal, type SnapshotPost, type TallyAnswer, type TallyPost, type VersionRefusal, type CredentialsAnswer, type CredentialsPost, type GitAnswer, type GitPost, type GitRequest,
} from './protocol.js'
import type { GitCredential } from '../git/credentials.js'

/**
 * What a stream tells the machine: it is connected, some bytes came (told ahead of the frames they end), a frame came,
 * it ended (with the hub's refusal, if it gave one). A carrier that gives frames whole tells no bytes.
 */
export interface StreamSink {
  opened(): void
  bytes(): void
  frame(frame: Frame): void
  closed(refusal?: Refusal): void
}

/** How the machine reaches its hub. A post rejects when it did not get through; the stream never throws, it closes. */
export interface HubTransport {
  open(hello: MachineHello, sink: StreamSink): { close(): void }
  events(post: EventsPost): Promise<EventsAnswer | Refusal>
  snapshot(post: SnapshotPost): Promise<EventsAnswer | Refusal>
  mcp(post: McpPost): Promise<McpAnswer | Refusal>
  hook(post: HookPost): Promise<HookAnswer | Refusal>
  tally(post: TallyPost): Promise<TallyAnswer | Refusal>
  credentials(post: CredentialsPost): Promise<CredentialsAnswer | Refusal>
  git(post: GitPost): Promise<GitAnswer | Refusal>
}

export type LinkState = 'offline' | 'connecting' | 'online'

/**
 * The message codes of the machine's page: the stream is held back by a proxy, the token is not taken, the versions
 * differ, the machine's snapshot is over the hub's limit (BTN-1559).
 */
export type LinkNotice = 'link.buffered' | 'link.token' | 'link.version' | 'link.tooLarge'

export interface LinkStatus {
  state: LinkState
  notice?: LinkNotice
}

/** The machine that holds a project's folder, as its mark there names it (`docs/machines/machine-side.md`, "The folder's mark"). */
export interface FolderOwner {
  machine: string
  name: string
}

/** The marks `.git/even-keel-machine` of the folders a machine takes. */
export interface FolderMarks {
  /** Marks the folder as this machine's; another machine's mark is left and its machine named, unless it is `takeOver`. */
  claim(folder: string, takeOver?: string): Promise<FolderOwner | undefined>
  /** Removes this machine's marks from the folders; another machine's stays. */
  release(folders: string[]): Promise<void>
}

export interface MachineOptions {
  transport: HubTransport
  store: MachineStore
  /** The marks of the folders it agrees to; without them no folder is marked or refused. */
  marks?: FolderMarks
  /** What the machine holds right now: its tasks, its live sessions and their state. */
  snapshot: () => unknown | Promise<unknown>
  /** Runs one command, already checked against what the machine agreed to. A throw is reported to the hub. */
  command: (command: NumberedCommand) => Promise<void> | void
  log: (line: string) => void
  /**
   * Commands are taken in order and their handlers run side by side: a long one — a check of main, a launch — does not
   * hold a stop or a query behind it. Without it a handler ends before the next command is taken.
   */
  concurrent?: boolean
  host?: string
  /** What the machine tells about itself at every handshake; the hub's own machine has nothing to tell. */
  about?: () => Promise<MachineAbout>
  /** The status changed. */
  changed?: () => void
  /** Every refusal of the API version, with what the hub said of its own (BTN-1275). */
  versionRefused?: (refusal: VersionRefusal) => void
  heartbeatMs?: number
  api?: number
  now?: () => number
}

/**
 * Why the machine does not run a command: `project` — it never agreed to serve it, `folder` — the folder is outside
 * the ones agreed for the project, or named without a project. The folder a command touches is its `folder` field,
 * never something in its payload. Inside a folder of projects of the machine (`roots`) any project's folder is agreed to;
 * a project the machine knows no folder of is still refused when the command names none.
 */
export function refusalOf(command: Command, consents: Consent[], roots: readonly string[] = []): 'project' | 'folder' | undefined {
  const { project, folder } = command
  if (project === undefined) return folder === undefined ? undefined : 'folder'
  const inRoot = folder !== undefined && roots.some((root) => isInside(folder, root))
  const agreed = consents.filter((consent) => consent.project === project)
  if (agreed.length === 0) return roots.length === 0 || folder === undefined ? 'project' : inRoot ? undefined : 'folder'
  if (folder === undefined || inRoot) return undefined
  return agreed.some((consent) => isInside(folder, consent.folder)) ? undefined : 'folder'
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * The machine's end of the link. It opens the stream and opens it again after every break, says what it holds first,
 * then sends the events its hub has not taken; a command is recorded before it runs, so it runs at most once.
 */
export class MachineEnd {
  private state: LinkState = 'offline'
  private notice: LinkNotice | undefined
  private contactAt: number | undefined
  /** Grows with every connection and every break: what belongs to an older one is ignored. */
  private generation = 0
  private stopped = true
  private stream: { close(): void } | undefined
  private connection: string | undefined
  private opened = false
  private frames = 0
  private pause = RECONNECT_FIRST_MS
  private heartbeatMs: number
  private watchdog: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private pulse: ReturnType<typeof setInterval> | undefined
  private posting: Promise<void> = Promise.resolve()
  private commands: Promise<void> = Promise.resolve()
  private readonly api: number
  private readonly now: () => number
  /** The projects whose folder another machine's mark holds: their commands are refused by that machine. */
  private readonly taken = new Map<string, FolderOwner>()
  /** Commands recorded as received and not done yet, by number: what a stop of the machine would cut. */
  private readonly running = new Map<number, NumberedCommand>()
  /** Told each time a command under way is done (`drain`). */
  private readonly ended = new Set<() => void>()
  /** Ahead of an update (BTN-1925): no command is taken, so none is cut by the restart. */
  private draining = false

  constructor(private readonly options: MachineOptions) {
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
    this.api = options.api ?? API_VERSION
    this.now = options.now ?? Date.now
  }

  status(): LinkStatus {
    return { state: this.state, ...(this.notice === undefined ? {} : { notice: this.notice }) }
  }

  /** When the hub was last heard: a frame or an answer to a post; `undefined` — not since the start. */
  contact(): number | undefined {
    return this.contactAt
  }

  async start(): Promise<void> {
    const { store } = this.options
    this.stopped = false
    for (const seq of await store.unfinishedCommands()) {
      this.options.log(`link: command ${seq} was cut short by a stop of the machine, it is not run again`)
      await store.appendEvent(INTERRUPTED_EVENT, this.now(), { seq })
      await store.commandDone(seq, this.now())
    }
    await this.connect()
  }

  /** Another machine's mark holds the project's folder (`owner`), or no longer does: its commands are refused by it. */
  hold(project: string, owner: FolderOwner | undefined): void {
    if (owner === undefined) this.taken.delete(project)
    else this.taken.set(project, owner)
  }

  /**
   * Marks every folder the machine agreed to, before it connects: a folder that got its git since, or whose mark went.
   * A folder another machine took over meanwhile is given up — the consent goes and its commands are refused.
   */
  async settleMarks(): Promise<void> {
    const { marks, store, log } = this.options
    if (marks === undefined) return
    for (const { project, folder } of await store.consents()) {
      const owner = await marks.claim(folder)
      this.hold(project, owner)
      if (owner === undefined) continue
      log(`link: the folder ${folder} of project ${project} is served by machine ${owner.machine} (${owner.name}) now: this machine gives it up`)
      await store.withdraw(project, folder)
    }
  }

  stop(): void {
    this.stopped = true
    this.release()
    this.set('offline', this.notice)
  }

  /**
   * Ahead of a restart for an update (BTN-1925): takes no command from now on and resolves once the ones under way are
   * done, but those `except` names — `true`, or `false` when `ms` ran out first. A command not taken is not recorded,
   * so the restart reports it as no cut command and the hub sends it again at the next connection.
   */
  drain(ms: number, except: (command: NumberedCommand) => boolean = () => false): Promise<boolean> {
    this.draining = true
    const left = () => [...this.running.values()].some((command) => !except(command))
    if (!left()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (all: boolean) => {
        clearTimeout(timer)
        this.ended.delete(check)
        resolve(all)
      }
      const check = () => { if (!left()) done(true) }
      const timer = setTimeout(() => done(false), ms)
      this.ended.add(check)
    })
  }

  /** The update did not start after all: commands are taken again, and the hub sends the ones let pass meanwhile anew. */
  undrain(): void {
    if (!this.draining) return
    this.draining = false
    if (this.stopped) return
    this.release()
    this.set('offline', this.notice)
    void this.connect()
  }

  /** Keeps the event and sends it as soon as the hub is there; the number is the event's. */
  async emit(type: string, payload?: unknown): Promise<number> {
    const event = await this.options.store.appendEvent(type, this.now(), payload)
    void this.flush(false)
    return event.seq
  }

  /**
   * A session's request to an MCP server of the hub (BTN-990); `undefined` — the hub is not reachable now: no
   * connection, the post failed or was refused. It does not break the connection: the pulse tells a lost hub.
   */
  mcp(request: McpRequest): Promise<McpAnswer | undefined> {
    return this.ask('a request to an MCP server of the hub', (connection) => this.options.transport.mcp({ connection, request }))
  }

  /** A session's hook asking the hub's page (BTN-1260); `undefined` — the hub is not reachable now, as for `mcp`. */
  hook(request: HookRequest): Promise<HookAnswer | undefined> {
    return this.ask(`a hook's request ${request.method} ${request.path.split('?')[0]}`, (connection) => this.options.transport.hook({ connection, request }))
  }

  /**
   * The tokens of a project's HTTPS remotes for one git call (BTN-1541), kept only by that call; `[]` — the hub is not
   * reachable now or has no profile for them, and git works with what it has of its own.
   */
  async credentials(project: string, urls: readonly string[]): Promise<GitCredential[]> {
    const answer = await this.ask('a request for git credentials', (connection) => this.options.transport.credentials({ connection, project, urls: [...urls] }))
    return answer?.credentials ?? []
  }

  /** A request of git to the project's memory repository on the hub (BTN-1648); `undefined` — the hub is not reachable now. */
  git(project: string, request: GitRequest): Promise<GitAnswer | undefined> {
    return this.ask(`a git request for the memory of ${project}`, (connection) => this.options.transport.git({ connection, project, request }))
  }

  /** Rows of the machine's Tally collector (BTN-1280); `false` — the hub did not take them now, as `undefined` of `mcp`. */
  async tally(rows: unknown): Promise<boolean> {
    const answer = await this.ask('Tally rows', (connection) => this.options.transport.tally({ connection, rows }))
    return answer?.taken === true
  }

  private async ask<T extends object>(what: string, post: (connection: string) => Promise<T | Refusal>): Promise<T | undefined> {
    const connection = this.connection
    if (connection === undefined || this.state !== 'online') return undefined
    try {
      const answer = await post(connection)
      return isRefusal(answer) ? undefined : answer
    } catch (error) {
      this.options.log(`link: ${what} did not get through: ${messageOf(error)}`)
      return undefined
    }
  }

  /** Resolves once the events kept at the call were posted to the hub; at once without a connection. */
  flushed(): Promise<void> {
    return this.flush(false)
  }

  private set(state: LinkState, notice: LinkNotice | undefined): void {
    if (state === this.state && notice === this.notice) return
    this.state = state
    this.notice = notice
    this.options.changed?.()
  }

  private async connect(): Promise<void> {
    if (this.stopped) return
    const generation = ++this.generation
    const mine = () => generation === this.generation && !this.stopped
    this.set('connecting', this.notice)
    const lastCommand = await this.options.store.lastCommand()
    const about = await this.aboutNow()
    if (!mine()) return
    this.opened = false
    this.frames = 0
    this.posting = Promise.resolve()
    this.watch(generation)
    const held = this.notice === 'link.buffered'
    const hello = { api: this.api, host: this.options.host ?? machineHost(), lastCommand, ...(about === undefined ? {} : { about }), ...(held && { held }) }
    const stream = this.options.transport.open(hello, {
      opened: () => { if (mine()) this.opened = true },
      bytes: () => { if (mine()) this.bytes(generation) },
      frame: (frame) => { if (mine()) this.frame(generation, frame) },
      closed: (refusal) => { if (mine()) this.lost(refusal) },
    })
    if (mine()) this.stream = stream
    else stream.close()
  }

  /** A report that fails to read leaves the hub with the last one it has: the connection does not wait for it. */
  private async aboutNow(): Promise<MachineAbout | undefined> {
    if (this.options.about === undefined) return undefined
    try {
      return await this.options.about()
    } catch (error) {
      this.options.log(`link: what the machine is could not be read: ${messageOf(error)}`)
      return undefined
    }
  }

  /**
   * A piece of a frame is the hub's pulse too: the pings wait behind a large frame, which may take longer than two of
   * them (EKR-240). Not before the first whole frame: bytes that never make one are still a stream held on the way.
   */
  private bytes(generation: number): void {
    if (this.frames === 0) return
    this.contactAt = this.now()
    this.watch(generation)
  }

  private frame(generation: number, frame: Frame): void {
    this.frames += 1
    this.contactAt = this.now()
    this.watch(generation)
    if (frame.kind === 'hello') this.greeted(generation, frame.hello)
    // The handshake alone may be a proxy's first flush; a pulse shows that the stream flows.
    else if (frame.kind === 'ping') this.flows()
    else this.take(frame.command)
  }

  /** The hub heard of the held stream at the handshake: it is told that the stream flows now (BTN-1844). */
  private flows(): void {
    if (this.notice !== 'link.buffered') return
    this.set(this.state, undefined)
    void this.emit(STREAM_FLOWS_EVENT).catch((error: unknown) => this.options.log(`link: the hub is not told that the stream flows: ${messageOf(error)}`))
  }

  private greeted(generation: number, hello: HubHello): void {
    const { transport, store } = this.options
    this.connection = hello.connection
    this.heartbeatMs = hello.heartbeatMs
    this.pause = RECONNECT_FIRST_MS
    this.watch(generation)
    void this.post(generation, async (live) => {
      const snapshot = await this.options.snapshot()
      let answer: EventsAnswer | Refusal
      try {
        answer = await transport.snapshot({ connection: hello.connection, snapshot, lastCommand: await store.lastCommand() })
      } catch (error) {
        if (error instanceof TooLarge && live()) await this.tellTooLarge(error, live)
        throw error
      }
      if (!live()) return
      if (isRefusal(answer)) return this.lost(answer)
      this.contactAt = this.now()
      await store.dropEvents(answer.lastEvent)
      if (!live()) return
      this.set('online', this.notice === 'link.buffered' ? this.notice : undefined)
      clearInterval(this.pulse)
      this.pulse = setInterval(() => void this.flush(true), this.heartbeatMs)
    })
    void this.flush(false)
  }

  /**
   * Sends what the outbox holds, in order. With `pulse` it posts even when there is nothing to send: the post is the
   * machine's pulse and names the last command taken.
   */
  private flush(pulse: boolean): Promise<void> {
    if (this.connection === undefined) return Promise.resolve()
    return this.post(this.generation, (live) => this.sendEvents(live, pulse))
  }

  /**
   * The hub hears that the snapshot does not reach it, and takes what the outbox holds — the results of the commands
   * that ran — before the connection goes (BTN-1560). At every try: a hub started since knows nothing of the last one.
   */
  private async tellTooLarge(error: TooLarge, live: () => boolean): Promise<void> {
    await this.options.store.appendEvent(SNAPSHOT_TOO_LARGE_EVENT, this.now(), { bytes: error.bytes, parts: error.parts } satisfies SnapshotTooLarge)
    try {
      await this.sendEvents(live, false)
    } catch (sent) {
      this.options.log(`link: the hub is not told that this machine's state is over its limit: ${messageOf(sent)}`)
    }
  }

  private async sendEvents(live: () => boolean, pulse: boolean): Promise<void> {
    const { transport, store } = this.options
    let batch = EVENT_BATCH
    for (let first = true; this.connection !== undefined; first = false) {
      const events = await store.eventsAfter(0, batch)
      if (events.length === 0 && !(pulse && first)) return
      let answer: EventsAnswer | Refusal
      try {
        answer = await transport.events({ connection: this.connection, events, lastCommand: await store.lastCommand() })
      } catch (error) {
        if (!(error instanceof TooLarge) || !live()) throw error
        if (events.length > 1) {
          batch = Math.ceil(events.length / 2)
          continue
        }
        // One event the hub can never take would hold back every event after it; the next snapshot tells its state.
        const [event] = events as [MachineEvent]
        this.options.log(`link: event ${event.seq} (${event.type}) is not sent: ${error.message}; its largest parts: ${error.parts}`)
        await store.dropEvents(event.seq)
        // A command's result that never comes would hold the hub's call for good: the hub gets a refusal instead (EKR-230).
        if (event.type === DONE_EVENT) {
          const { seq } = event.payload as CommandDone
          const notice = { code: 'machine.answerTooLarge', params: { size: megabytes(error.bytes), limit: megabytes(MAX_BODY_BYTES) } } as const
          await store.appendEvent(DONE_EVENT, this.now(), { seq, notice } satisfies CommandDone)
        }
        continue
      }
      if (!live()) return
      if (isRefusal(answer)) return this.lost(answer)
      this.contactAt = this.now()
      await store.dropEvents(answer.lastEvent)
      // The hub did not take them all: the next pulse brings the rest again.
      if (!live() || events.length === 0 || answer.lastEvent < events.at(-1)!.seq) return
    }
  }

  /** One post after another over the connection they were made for; a post that fails breaks it. */
  private post(generation: number, body: (live: () => boolean) => Promise<void>): Promise<void> {
    const live = () => generation === this.generation && !this.stopped
    const run = this.posting.then(async () => {
      if (!live()) return
      try {
        await body(live)
      } catch (error) {
        if (!live()) return
        if (error instanceof TooLarge) return this.lost(undefined, error)
        this.options.log(`link: a post to the hub did not get through: ${messageOf(error)}`)
        this.lost()
      }
    })
    this.posting = run
    return run
  }

  private take(command: NumberedCommand): void {
    this.commands = this.commands
      .then(() => this.run(command))
      .catch((error: unknown) => this.options.log(`link: command ${command.seq} (${command.type}) was not finished: ${messageOf(error)}`))
  }

  private async run(command: NumberedCommand): Promise<void> {
    const { seq, type } = command
    if (this.draining) {
      this.options.log(`link: command ${seq} (${type}) is not taken: this machine restarts for an update, the hub sends it again`)
      return
    }
    if (!(await this.options.store.commandReceived(seq, this.now()))) return
    this.running.set(seq, command)
    let detached = false
    try {
      detached = await this.screen(command)
    } finally {
      if (!detached) this.finished(seq)
    }
  }

  private finished(seq: number): void {
    if (!this.running.delete(seq)) return
    for (const check of [...this.ended]) check()
  }

  /** Refuses, takes an assignment or runs the command; `true` — its handler goes on beside the next commands. */
  private async screen(command: NumberedCommand): Promise<boolean> {
    const { store } = this.options
    const { seq, type } = command
    void this.flush(true)
    // A project's folder the hub names counts as agreed only inside the root: an assignment never gets one of its own.
    const assigned = type === ASSIGN_COMMAND
    const reason = assigned && (command.project === undefined || command.folder === undefined)
      ? 'folder'
      : refusalOf(command, assigned ? [] : await store.consents(), await store.roots())
    const holder = !assigned && reason === 'project' && command.project !== undefined ? this.taken.get(command.project) : undefined
    if (holder !== undefined) {
      this.options.log(`link: command ${seq} (${type}) is refused: the project's folder is served by machine ${holder.machine} (${holder.name})`)
      await this.emit(REFUSED_EVENT, { seq, type, reason: 'taken', ...holder })
      await store.commandDone(seq, this.now())
      return false
    }
    if (reason !== undefined) {
      this.options.log(`link: command ${seq} (${type}) is refused: ${reason === 'project' ? 'this machine did not agree to its project' : 'its folder is outside the agreed ones'}`)
      await this.emit(REFUSED_EVENT, { seq, type, reason })
      await store.commandDone(seq, this.now())
      return false
    }
    if (assigned) {
      const project = command.project!
      const folder = command.folder!
      const takeOver = (command.payload as AssignPayload | undefined)?.takeOver
      const owner = await this.options.marks?.claim(folder, typeof takeOver === 'string' ? takeOver : undefined)
      this.hold(project, owner)
      if (owner !== undefined) {
        this.options.log(`link: the hub put project ${project} into ${folder}, which machine ${owner.machine} (${owner.name}) serves: refused`)
        await this.emit(TAKEN_EVENT, { project, folder, ...owner } satisfies FolderTaken)
        await store.commandDone(seq, this.now())
        return false
      }
      if (takeOver !== undefined) this.options.log(`link: the folder ${folder} was taken over from machine ${takeOver}`)
      await store.agree(project, folder)
      this.options.log(`link: the hub put project ${command.project} into ${command.folder}`)
      await store.commandDone(seq, this.now())
      return false
    }
    const handled = this.handle(command)
    if (this.options.concurrent !== true) {
      await handled
      return false
    }
    void handled.catch((error: unknown) => this.options.log(`link: command ${seq} (${type}) was not finished: ${messageOf(error)}`))
    return true
  }

  private async handle(command: NumberedCommand): Promise<void> {
    const { seq, type } = command
    try {
      try {
        await this.options.command(command)
      } catch (error) {
        this.options.log(`link: command ${seq} (${type}) failed: ${messageOf(error)}`)
        await this.emit(FAILED_EVENT, { seq, type, error: messageOf(error) })
      }
      await this.options.store.commandDone(seq, this.now())
    } finally {
      this.finished(seq)
    }
  }

  /** Two pulses without a byte of the hub: the connection is broken — or, if not one frame came over it, held back on the way. */
  private watch(generation: number): void {
    clearTimeout(this.watchdog)
    this.watchdog = setTimeout(() => {
      if (generation !== this.generation) return
      if (this.opened && this.frames === 0) {
        if (this.notice !== 'link.buffered') {
          this.options.log('link: the stream to the hub is open and nothing comes over it: a proxy on the way seems to hold it back; turn its buffering off for the hub\'s address (docs/machines/link.md, "Behind a proxy")')
        }
        this.notice = 'link.buffered'
      } else {
        this.options.log(`link: the hub missed ${MISSED_PULSES} pulses, connecting again`)
      }
      this.lost()
    }, this.heartbeatMs * MISSED_PULSES)
  }

  private release(): void {
    this.generation += 1
    clearTimeout(this.watchdog)
    clearTimeout(this.retry)
    clearInterval(this.pulse)
    this.stream?.close()
    this.stream = undefined
    this.connection = undefined
  }

  /** The hub no longer takes this machine: its marks come off its folders, so another machine may take them. */
  private async unmark(): Promise<void> {
    const { marks, store, log } = this.options
    if (marks === undefined) return
    try {
      await marks.release((await store.consents()).map((consent) => consent.folder))
      log('link: this machine\'s marks were taken off its folders')
    } catch (error) {
      log(`link: this machine's marks were not taken off its folders: ${messageOf(error)}`)
    }
  }

  /**
   * The connection is gone: the next attempt comes after the pause, at once the longest one when the hub refused or
   * the snapshot is over its limit (`tooLarge`) — trying again sooner would not make it smaller.
   */
  private lost(refusal?: Refusal, tooLarge?: TooLarge): void {
    this.release()
    let wait = this.pause
    let notice = this.notice
    if (tooLarge !== undefined) {
      if (notice !== 'link.tooLarge') this.options.log(`link: the machine's state is not sent: ${tooLarge.message}; its largest parts: ${tooLarge.parts}`)
      notice = 'link.tooLarge'
      wait = RECONNECT_MAX_MS
    } else if (refusal?.refused === 'token') {
      if (notice !== 'link.token') {
        this.options.log('link: the hub does not take this machine\'s connection token: it is unknown to it or revoked')
        void this.unmark()
      }
      notice = 'link.token'
      wait = RECONNECT_MAX_MS
    } else if (refusal?.refused === 'version') {
      if (notice !== 'link.version') {
        const hub = [refusal.evenKeel === undefined ? undefined : `Even Keel ${refusal.evenKeel}`, refusal.commit === undefined ? undefined : `commit ${refusal.commit}`].filter((part) => part !== undefined).join(', ')
        this.options.log(hub === ''
          ? `link: the hub speaks API ${refusal.api}, this machine ${this.api}: both need the same version of Even Keel`
          : `link: the hub speaks API ${refusal.api} (${hub}), this machine ${this.api}: this machine needs the hub's version`)
      }
      notice = 'link.version'
      wait = RECONNECT_MAX_MS
      this.options.versionRefused?.(refusal)
    } else {
      this.pause = Math.min(this.pause * 2, RECONNECT_MAX_MS)
    }
    this.set('offline', notice)
    this.retry = setTimeout(() => void this.connect(), wait)
  }
}
