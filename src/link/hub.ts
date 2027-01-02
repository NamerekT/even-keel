import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { HubStore, MachineRecord } from './hub-store.js'
import {
  API_VERSION, COMMAND_TRIES, HEARTBEAT_MS, INVITE_MS, LARGE_COMMAND_BYTES, MISSED_PULSES, STREAM_FLOWS_EVENT, credentialsOf, encodeToken, megabytes,
  type Command, type EventsAnswer, type EventsPost, type Frame, type HookAnswer, type HookPost, type HookRequest, type JoinAnswer, type JoinPost, type MachineAbout, type MachineEvent, type MachineHello, type McpAnswer, type McpPost,
  type McpRequest, type NumberedCommand, type Refusal, type SnapshotPost, type TallyAnswer, type TallyPost, type CredentialsAnswer, type CredentialsPost, type GitAnswer, type GitPost, type GitRequest,
} from './protocol.js'

/** A connection string just issued: the line is shown once, the hub keeps only the hash of its secret. */
export interface Invite {
  line: string
  machine: string
  expiresAt: number
}

/** Where a machine's frames go: the stream of its connection. */
export interface FrameSink {
  send(frame: Frame): void
  close(): void
}

/** A command given up: its number, type and size on the wire. */
export interface Undelivered {
  seq: number
  type: string
  bytes: number
}

export interface HubHandlers {
  /** One event of a machine, once: a throw leaves it untaken and the machine sends it again. */
  event(machine: string, event: MachineEvent): Promise<void> | void
  /** What the machine holds right now, the first thing it says on every connection. */
  snapshot(machine: string, snapshot: unknown): Promise<void> | void
  /** Its stream opened, or one held on the way began to flow (BTN-1844): `HubEnd.connected` tells which it is now. */
  online?(machine: string): void
  /** The connection is gone: the stream closed, two pulses were missed, a newer connection took its place or the token was revoked. */
  offline?(machine: string): void
  /** A handshake refused for its API version brought the machine's report, already kept: no snapshot will follow. */
  refused?(machine: string, about: MachineAbout): void
  /** A large command the machine did not take in `COMMAND_TRIES` connections in a row is not sent again (EKR-240). */
  undelivered?(machine: string, command: Undelivered): void
  /** A session's request to an MCP server of the hub, carried by the machine's gateway (BTN-990). */
  mcp?(machine: string, request: McpRequest): Promise<McpAnswer>
  /** A session's hook asking the hub's page, carried from the machine's receiver (BTN-1260). */
  hook?(machine: string, request: HookRequest): Promise<HookAnswer>
  /** Rows of the machine's own Tally collector (BTN-1280); without a handler none are taken. */
  tally?(machine: string, rows: unknown): Promise<TallyAnswer>
  /** The tokens of a project's remotes for one git call of the machine (BTN-1541); without a handler, none. */
  credentials?(machine: string, project: string, urls: string[]): Promise<CredentialsAnswer> | CredentialsAnswer
  /** One request of git to a project's memory repository (BTN-1648); without a handler, 404. */
  git?(machine: string, project: string, request: GitRequest): Promise<GitAnswer> | GitAnswer
}

export interface HubOptions {
  store: HubStore
  handlers: HubHandlers
  log: (line: string) => void
  heartbeatMs?: number
  now?: () => number
  /** The machines this end serves; another one's token is refused here (the hub's own machine is not served over the network). */
  admits?: (machine: string) => boolean
  /**
   * Types of events whose handler runs aside of the machine's turn (BTN-1912): the post is answered without it, the event
   * is taken once the handler ends, and its repeats meanwhile wait for that run instead of starting another. For a
   * handler that waits on work which itself may queue behind the machine's turn, as a kept tasks write does.
   */
  aside?: ReadonlySet<string>
  /** The hub's version of Even Keel, told to a machine of another API version with its refusal. */
  version?: string
  /** The commit of the checkout the hub runs from, told with `version` (BTN-1275); none for a package of npm. */
  commit?: string
}

/** One piece of a machine's queued work while it runs. */
interface Turn {
  machine: string
  running: boolean
}

interface Live {
  connection: string
  sink: FrameSink
  ping: ReturnType<typeof setInterval>
  watchdog?: ReturnType<typeof setTimeout>
}

export interface Opened {
  connection: string
  /** The carrier's word that the stream ended. */
  closed(): void
}

const hashOf = (secret: string): string => createHash('sha256').update(secret).digest('hex')
const sameHash = (secret: string, hash: string): boolean => {
  const given = Buffer.from(hashOf(secret))
  const kept = Buffer.from(hash)
  return given.length === kept.length && timingSafeEqual(given, kept)
}

/**
 * The hub's end of the link. Commands are numbered per machine and kept in the store until the machine names their
 * number as taken; events are taken once, by their number. Everything about one machine runs in the order it was
 * called, so a command sent while the machine reconnects never overtakes the ones resent to it.
 */
export class HubEnd {
  private readonly live = new Map<string, Live>()
  /** Streams given the handshake whose turn has not come yet (`open`): pulsed, not the machine's yet. */
  private readonly opening = new Set<Live>()
  /**
   * By machine whose handshake said its stream is held (BTN-1844), since when: kept through its reconnects, gone with a
   * handshake without it or the machine's `link.flowing`. In memory only: a hub started anew hears it at the next one.
   */
  private readonly heldSince = new Map<string, number>()
  /** By machine, the command its last connections began with and how many of them (`resent`). In memory only. */
  private readonly heads = new Map<string, { seq: number; tries: number }>()
  private readonly queues = new Map<string, Promise<unknown>>()
  /** By machine and number, the events set aside whose handler runs (`HubOptions.aside`). */
  private readonly asides = new Set<string>()
  private readonly turn = new AsyncLocalStorage<Turn>()
  private readonly heartbeatMs: number
  private readonly now: () => number

  constructor(private readonly options: HubOptions) {
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
    this.now = options.now ?? Date.now
  }

  /** A new machine and its connection token: the only time the secret is seen, the store keeps its hash. */
  async issue(name: string, hub: string, fingerprint: string): Promise<string> {
    const machine = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    await this.options.store.addMachine({ id: machine, name, secretHash: hashOf(secret), createdAt: this.now() })
    return encodeToken({ hub, fingerprint, machine, secret })
  }

  /**
   * A connection string for a machine elsewhere (BTN-1242): it opens only the join, once and for `INVITE_MS`, where it
   * is exchanged for the machine's own secret. A new one revokes the strings issued before and never joined with.
   */
  async invite(name: string, hub: string, fingerprint: string): Promise<Invite> {
    const { store } = this.options
    for (const record of await store.listMachines()) {
      if (record.inviteExpires !== null && record.joinedAt === null && record.revokedAt === null) await store.revoke(record.id, this.now())
    }
    const { machine, secret, expiresAt } = await this.admit(name)
    return { line: encodeToken({ hub, fingerprint, machine, secret }), machine, expiresAt }
  }

  /**
   * A secret to join with once, as a connection string's, without revoking the strings issued before: what a machine
   * let in from the page gets for its request (BTN-1620). No name — the machine is named by its host when it joins.
   */
  async admit(name = ''): Promise<{ machine: string; secret: string; expiresAt: number }> {
    const machine = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + INVITE_MS
    await this.options.store.addMachine({ id: machine, name, secretHash: hashOf(secret), createdAt: this.now(), inviteExpires: expiresAt })
    return { machine, secret, expiresAt }
  }

  /** The refusal of another API version, with the hub's build to catch up with; `undefined` — the hub's own. */
  versionRefusal(api: number): Refusal | undefined {
    return api === API_VERSION ? undefined : this.otherVersion()
  }

  /**
   * A machine joins with its connection string: once, before it expires. The answer is the machine's own secret, and
   * from here the string's works no more.
   */
  async join(authorization: string | undefined, post: JoinPost): Promise<JoinAnswer | Refusal> {
    const credentials = credentialsOf(authorization)
    if (credentials === undefined) return { refused: 'token' }
    if (post.api !== API_VERSION) return this.otherVersion()
    return this.queued(credentials.machine, async () => {
      const { store } = this.options
      const record = await store.machine(credentials.machine)
      if (record === undefined || record.revokedAt !== null || record.inviteExpires === null || this.options.admits?.(record.id) === false) return { refused: 'token' } as const
      if (record.joinedAt !== null) return { refused: 'used' } as const
      if (!sameHash(credentials.secret, record.secretHash)) return { refused: 'token' } as const
      if (this.now() > record.inviteExpires) return { refused: 'expired' } as const
      const secret = randomBytes(32).toString('base64url')
      if (!(await store.joined(record.id, hashOf(secret), post.about, this.now()))) return { refused: 'used' } as const
      this.options.log(`link: machine ${record.id} (${post.about.host}) joined with its connection string`)
      return { secret }
    })
  }

  /** The token stops working and the machine's connection is closed. Its commands stay: nothing takes them. */
  async revoke(machine: string): Promise<void> {
    await this.queued(machine, async () => {
      await this.options.store.revoke(machine, this.now())
      this.heldSince.delete(machine)
      this.heads.delete(machine)
      this.drop(machine)
    })
  }

  /** The machine's stream is open and carries frames: one held by a proxy (`held`) gets nothing the hub sends. */
  connected(machine: string): boolean {
    return this.live.has(machine) && !this.heldSince.has(machine)
  }

  /** Since when the machine's stream is held on the way, as its handshake said (BTN-1844); `undefined` — not so. */
  held(machine: string): number | undefined {
    return this.heldSince.get(machine)
  }

  /**
   * Keeps the command and sends it if the machine is connected; otherwise it goes at the next connection. A send made
   * while the machine's own turn runs (a handler of its event or snapshot) is part of that turn: queued behind it, it
   * would wait for the turn that waits for it, and the machine's queue would stand for good (BTN-1555).
   */
  async send(machine: string, command: Command): Promise<number> {
    const body = async () => {
      const seq = await this.options.store.addCommand(machine, command, this.now())
      this.live.get(machine)?.sink.send({ kind: 'command', command: { ...command, seq } })
      return seq
    }
    const turn = this.turn.getStore()
    return turn?.machine === machine && turn.running ? body() : this.queued(machine, body)
  }

  /**
   * A machine opens its stream: the handshake and the pulse at once, then in the machine's turn the connection becomes
   * its own and every command it has not taken yet follows. Not the handshake in the turn (BTN-1913): a turn busy past
   * two pulses left the stream without a frame, and the machine took the hub for a proxy holding it back. The commands
   * stay in the turn, so one sent meanwhile still never overtakes the ones sent again; the machine's posts with the new
   * connection are queued behind it too.
   */
  async open(authorization: string | undefined, hello: MachineHello, sink: FrameSink): Promise<Opened | Refusal> {
    const record = await this.known(authorization)
    if (record === undefined) return { refused: 'token' }
    if (hello.api !== API_VERSION) {
      // The report's shape has not changed since API 10: the page names the machine's version and API beside the hub's.
      if (typeof hello.about === 'object' && hello.about !== null) {
        const about = withApi(hello.about, hello.api)
        await this.options.store.described(record.id, about)
        this.options.handlers.refused?.(record.id, about)
      }
      return this.otherVersion()
    }
    const machine = record.id
    const connection = randomUUID()
    const live: Live = { connection, sink, ping: setInterval(() => sink.send({ kind: 'ping' }), this.heartbeatMs) }
    let gone = false
    const shut = () => {
      clearInterval(live.ping)
      this.opening.delete(live)
      sink.close()
    }
    this.opening.add(live)
    sink.send({ kind: 'hello', hello: { api: API_VERSION, connection, heartbeatMs: this.heartbeatMs, lastEvent: record.lastEvent } })
    void this.queued(machine, async () => {
      const { store } = this.options
      // The token may have been revoked while this waited its turn.
      const fresh = await store.machine(machine)
      if (fresh === undefined || fresh.revokedAt !== null) return shut()
      this.drop(machine)
      await store.seen(machine, hello.host, hello.api, this.now())
      if (hello.about !== undefined) await store.described(machine, withApi(hello.about, hello.api))
      await store.dropCommands(machine, hello.lastCommand)
      // The hub's database may be an older copy than the machine's: a number the machine has had would never be answered.
      await store.numberPast(machine, hello.lastCommand)
      this.heldOn(machine, hello.held === true)
      if (gone) return
      this.opening.delete(live)
      this.live.set(machine, live)
      this.watch(machine, live)
      for (const command of await this.resent(machine, hello)) sink.send({ kind: 'command', command })
      this.options.handlers.online?.(machine)
    }).catch((error: unknown) => {
      this.options.log(`link: the stream of machine ${machine} is closed, its handshake failed: ${error instanceof Error ? error.message : String(error)}`)
      if (this.live.get(machine) === live) this.drop(machine)
      else shut()
    })
    return {
      connection,
      closed: () => {
        gone = true
        clearInterval(live.ping)
        this.opening.delete(live)
        if (this.live.get(machine) === live) this.drop(machine)
      },
    }
  }

  /**
   * The commands a new connection begins with. The machine takes them in order, so only the first can hold the rest: a
   * large one that was first at `COMMAND_TRIES` connections in a row is dropped and its caller told. A small one is
   * kept, as is everything behind a proxy that holds the stream: there it is the way that carries nothing.
   */
  private async resent(machine: string, hello: MachineHello): Promise<NumberedCommand[]> {
    const { store, handlers, log } = this.options
    const commands = await store.commandsAfter(machine, hello.lastCommand)
    if (hello.held === true) return commands
    const [first, ...rest] = commands
    if (first === undefined) {
      this.heads.delete(machine)
      return commands
    }
    const last = this.heads.get(machine)
    const tries = last?.seq === first.seq ? last.tries : 0
    const bytes = tries < COMMAND_TRIES ? 0 : Buffer.byteLength(JSON.stringify(first))
    if (bytes < LARGE_COMMAND_BYTES) {
      this.heads.set(machine, { seq: first.seq, tries: tries + 1 })
      return commands
    }
    const { seq, type } = first
    await store.dropCommands(machine, seq)
    log(`link: command ${seq} (${type}) of ${megabytes(bytes)} is given up: machine ${machine} did not take it in ${COMMAND_TRIES} connections in a row, and the commands behind it waited`)
    if (rest[0] === undefined) this.heads.delete(machine)
    else this.heads.set(machine, { seq: rest[0].seq, tries: 1 })
    handlers.undelivered?.(machine, { seq, type, bytes })
    return rest
  }

  /** The machine's events and its pulse: an event at or below the last taken number is a repeat and is dropped. */
  async events(authorization: string | undefined, post: EventsPost): Promise<EventsAnswer | Refusal> {
    return this.posted(authorization, post, async (machine, lastEvent) => {
      let taken = lastEvent
      for (const event of post.events) {
        if (event.seq <= taken) continue
        if (this.options.aside?.has(event.type) === true) {
          // The events after it wait for it: they come again with the machine's next post.
          this.aside(machine, event)
          break
        }
        try {
          if (event.type === STREAM_FLOWS_EVENT) this.flows(machine)
          else await this.options.handlers.event(machine, event)
        } catch (error) {
          this.options.log(`link: event ${event.seq} (${event.type}) of machine ${machine} was not taken: ${error instanceof Error ? error.message : String(error)}`)
          break
        }
        await this.options.store.eventTaken(machine, event.seq)
        taken = event.seq
      }
      return taken
    })
  }

  /**
   * Starts the handler of an event set aside, unless its run is under way, outside the machine's turn. Every event
   * before it is taken, so its end takes it in its own turn; a failure leaves it for the machine's next post.
   */
  private aside(machine: string, event: MachineEvent): void {
    const key = `${machine}\u0000${event.seq}`
    if (this.asides.has(key)) return
    this.asides.add(key)
    const { store, handlers, log } = this.options
    void this.turn.exit(async () => {
      try {
        await handlers.event(machine, event)
        await this.queued(machine, async () => {
          if (((await store.machine(machine))?.lastEvent ?? 0) < event.seq) await store.eventTaken(machine, event.seq)
        })
      } catch (error) {
        log(`link: event ${event.seq} (${event.type}) of machine ${machine} was not taken: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        this.asides.delete(key)
      }
    })
  }

  async snapshot(authorization: string | undefined, post: SnapshotPost): Promise<EventsAnswer | Refusal> {
    return this.posted(authorization, post, async (machine, lastEvent) => {
      await this.options.handlers.snapshot(machine, post.snapshot)
      return lastEvent
    })
  }

  /**
   * A request of the machine's gateway to an MCP server of the hub. Not queued with the machine's other work: a call
   * may take minutes, and the machine's events and pulse must not wait behind it. It counts as the machine's pulse.
   */
  async mcp(authorization: string | undefined, post: McpPost, admitted?: string): Promise<McpAnswer | Refusal> {
    const handler = this.options.handlers.mcp
    return this.asked(authorization, admitted, post.connection, (machine) => handler?.(machine, post.request) ?? { status: 404, headers: {}, body: '' })
  }

  /** A session's hook asking the hub's page (BTN-1260): as `mcp`, not queued and counted as the machine's pulse. */
  async hook(authorization: string | undefined, post: HookPost, admitted?: string): Promise<HookAnswer | Refusal> {
    const handler = this.options.handlers.hook
    return this.asked(authorization, admitted, post.connection, (machine) => handler?.(machine, post.request) ?? { status: 404, body: '' })
  }

  /** Rows of the machine's Tally collector (BTN-1280): as `mcp`, not queued with its events and counted as its pulse. */
  async tally(authorization: string | undefined, post: TallyPost, admitted?: string): Promise<TallyAnswer | Refusal> {
    const handler = this.options.handlers.tally
    return this.asked(authorization, admitted, post.connection, (machine) => handler?.(machine, post.rows) ?? { taken: false })
  }

  /** The tokens of a project's remotes for one git call (BTN-1541): as `mcp`, not queued and counted as the pulse. */
  async credentials(authorization: string | undefined, post: CredentialsPost, admitted?: string): Promise<CredentialsAnswer | Refusal> {
    const handler = this.options.handlers.credentials
    return this.asked(authorization, admitted, post.connection, (machine) => handler?.(machine, post.project, post.urls) ?? { credentials: [] })
  }

  /** A request of the machine's git to a project's memory repository (BTN-1648): as `credentials`. */
  async git(authorization: string | undefined, post: GitPost, admitted?: string): Promise<GitAnswer | Refusal> {
    const handler = this.options.handlers.git
    return this.asked(authorization, admitted, post.connection, (machine) => handler?.(machine, post.project, post.request) ?? { status: 404, contentType: 'text/plain', body: '' })
  }

  /** The handshake says whether the stream before it was held: the mark is set, kept or cleared by it. */
  private heldOn(machine: string, held: boolean): void {
    if (!held) {
      if (this.heldSince.delete(machine)) this.options.log(`link: machine ${machine} opens its stream without a proxy holding it back`)
      return
    }
    if (this.heldSince.has(machine)) return
    this.heldSince.set(machine, this.now())
    this.options.log(`link: machine ${machine} hears nothing over its stream: a proxy on the way holds it back, so nothing is sent to it till the stream flows`)
  }

  /** The machine heard a pulse over a stream it said was held: it is online again (BTN-1844). */
  private flows(machine: string): void {
    if (!this.heldSince.delete(machine)) return
    this.options.log(`link: machine ${machine} hears the hub over its stream again`)
    if (this.live.has(machine)) this.options.handlers.online?.(machine)
  }

  private otherVersion(): Refusal {
    const { version, commit } = this.options
    return { refused: 'version', api: API_VERSION, ...(version !== undefined && { evenKeel: version }), ...(commit !== undefined && { commit }) }
  }

  /** `admitted` spares a second read of the token; a machine revoked since the door has no connection left. */
  private async asked<T>(authorization: string | undefined, admitted: string | undefined, connection: string, answer: (machine: string) => Promise<T> | T): Promise<T | Refusal> {
    const machine = admitted ?? (await this.known(authorization))?.id
    if (machine === undefined) return { refused: 'token' }
    const live = this.live.get(machine)
    if (live === undefined || live.connection !== connection) return { refused: 'connection' }
    this.watch(machine, live)
    return answer(machine)
  }

  /** Closes every connection, for the shutdown. */
  stop(): void {
    for (const machine of [...this.live.keys()]) this.drop(machine)
    for (const live of [...this.opening]) {
      clearInterval(live.ping)
      live.sink.close()
    }
    this.opening.clear()
  }

  private async posted(
    authorization: string | undefined,
    post: { connection: string; lastCommand: number },
    body: (machine: string, lastEvent: number) => Promise<number>,
  ): Promise<EventsAnswer | Refusal> {
    const machine = credentialsOf(authorization)?.machine
    if (machine === undefined) return { refused: 'token' }
    return this.queued(machine, async () => {
      // One read for the token and for `lastEvent`, in the turn: the turns before this one move both.
      const record = await this.known(authorization)
      if (record === undefined) return { refused: 'token' } as const
      const live = this.live.get(machine)
      if (live === undefined || live.connection !== post.connection) return { refused: 'connection' } as const
      this.watch(machine, live)
      await this.options.store.dropCommands(machine, post.lastCommand)
      return { lastEvent: await body(machine, record.lastEvent) }
    })
  }

  /**
   * Whether the door may read a request's body at all (BTN-1873), and if so the machine: a joined machine's token, or
   * for the join a connection string the hub issued and has not revoked. The join's own answer still tells used, expired
   * and a wrong secret apart, so this one does not look at the secret. The answer stands for this one request only.
   */
  async admitted(authorization: string | undefined, joining: boolean): Promise<string | undefined> {
    if (!joining) return (await this.known(authorization))?.id
    const credentials = credentialsOf(authorization)
    if (credentials === undefined) return undefined
    const record = await this.options.store.machine(credentials.machine)
    const invited = record !== undefined && record.revokedAt === null && record.inviteExpires !== null && this.options.admits?.(record.id) !== false
    return invited ? record.id : undefined
  }

  /** The machine whose token this is; `undefined` — no machine's of this end, or it is not connected now. */
  async connectedAs(authorization: string | undefined): Promise<string | undefined> {
    const id = (await this.known(authorization))?.id
    return id !== undefined && this.live.has(id) ? id : undefined
  }

  private async known(authorization: string | undefined): Promise<MachineRecord | undefined> {
    const credentials = credentialsOf(authorization)
    if (credentials === undefined) return undefined
    const record = await this.options.store.machine(credentials.machine)
    if (record === undefined || record.revokedAt !== null || this.options.admits?.(record.id) === false) return undefined
    // A connection string opens only the join.
    if (record.inviteExpires !== null && record.joinedAt === null) return undefined
    return sameHash(credentials.secret, record.secretHash) ? record : undefined
  }

  /** Two pulses without a post from the machine: the connection is broken. */
  private watch(machine: string, live: Live): void {
    clearTimeout(live.watchdog)
    live.watchdog = setTimeout(() => {
      if (this.live.get(machine) !== live) return
      this.options.log(`link: machine ${machine} missed ${MISSED_PULSES} pulses, its connection is closed`)
      this.drop(machine)
    }, this.heartbeatMs * MISSED_PULSES)
  }

  private drop(machine: string): void {
    const live = this.live.get(machine)
    if (live === undefined) return
    this.live.delete(machine)
    clearInterval(live.ping)
    clearTimeout(live.watchdog)
    live.sink.close()
    this.options.handlers.offline?.(machine)
  }

  private queued<T>(machine: string, body: () => Promise<T>): Promise<T> {
    // Work the turn starts and leaves running past its end keeps the context, but no longer counts as the turn.
    const turn: Turn = { machine, running: false }
    const step = async () => {
      turn.running = true
      try {
        return await this.turn.run(turn, body)
      } finally {
        turn.running = false
      }
    }
    const run = (this.queues.get(machine) ?? Promise.resolve()).then(step, step)
    const settled = run.catch(() => {})
    this.queues.set(machine, settled)
    void settled.then(() => {
      if (this.queues.get(machine) === settled) this.queues.delete(machine)
    })
    return run
  }
}

/** The report with the API its handshake spoke (BTN-1609): what tells the page a machine of another protocol. */
function withApi(about: MachineAbout, api: unknown): MachineAbout {
  return typeof api === 'number' ? { ...about, api } : about
}
