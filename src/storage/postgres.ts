import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import pg from 'pg'
import { notice } from '../notice/notice.js'
import type { Database, Tx } from './database.js'
import { connectionLost, connectServer, endQuietly, serverName, ServerSession, ServerWaitError, type Answer, type ServerSettings } from './postgres-client.js'

// The state database in a Postgres (BTN-2161): one connection for the whole life of the service, its queries run in the
// order they were called, as PGlite runs them, reads sent without waiting for the answers before them (BTN-2287), and an
// advisory lock on the same connection — whoever may write holds it. `docs/storage/postgres.md`.

const RETRY_MS = 3_000
/** How long a stopping service waits for a lost connection before it gives its queue up: under `SHUTDOWN_MS`. */
const STOP_GRACE_MS = 5_000
/** A query unanswered for so long has its connection asked about: a machine that vanished sends no goodbye. */
const PROBE_AFTER_MS = 20_000
const LOCK = [0x45564b4c, 1] as const // 'EVKL'

/** The connection of the state database as the page's state needs it. */
export interface ServerLink {
  /** `host:port/name`. */
  server: string
  /** Since when the connection is lost; `null` — it holds. */
  lostAt: string | null
}

export interface PostgresOptions {
  log: (line: string) => void
  /**
   * The lock went to another Even Keel while the connection was lost: what this process holds in memory is stale, and
   * nothing of it may be written any more. The service exits here.
   */
  fenced: (error: Error) => void
  /** Whether the database is still this process's after a reconnection: no one else wrote to it meanwhile. */
  own?: (db: Tx) => Promise<boolean>
  retryMs?: number
  stopGraceMs?: number
  probeAfterMs?: number
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A read can be asked again after a lost connection; a write may have been done. */
const READS = /^\s*(select|show|values|table)\b/i
const READS_WITH = /^\s*with\b(?![^]*\b(insert|update|delete|merge)\b)/i
const onlyReads = (sql: string) => READS.test(sql) || READS_WITH.test(sql)

/** A job says when it is sent: its answer may still be on the way, but nothing called later can reach the server before it. */
type Job<T> = (sent: () => void) => Promise<T>

/** Jobs in the order they were added: the place is taken at the call. */
class Line {
  private sent: Promise<unknown> = Promise.resolve()
  private over: Promise<unknown> = Promise.resolve()

  /** Starts once every job before it is over. */
  alone<T>(job: Job<T>): Promise<T> {
    return this.add(this.over, job)
  }

  /** Starts once every job before it is sent. */
  behind<T>(job: Job<T>): Promise<T> {
    return this.add(this.sent, job)
  }

  async empty(): Promise<void> {
    for (let seen: unknown; seen !== this.over; ) {
      seen = this.over
      await this.over
    }
  }

  private add<T>(after: Promise<unknown>, job: Job<T>): Promise<T> {
    const { promise: sent, resolve } = Promise.withResolvers<void>()
    const { over } = this
    const run = after.then(() => job(resolve))
    // A job that failed before it was sent holds nobody.
    const done = run.then(() => resolve(), () => resolve())
    this.sent = sent
    this.over = done.then(() => over)
    return run
  }
}

/** Calls `silent` each time queries wait and none has been answered for `ms`. */
class Watch {
  private asked = 0
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly ms: number, private readonly silent: () => void) {}

  async over<T>(ask: () => Promise<T>): Promise<T> {
    if (this.asked++ === 0) this.timer = setInterval(this.silent, this.ms).unref()
    try {
      return await ask()
    } finally {
      if (--this.asked === 0) clearInterval(this.timer)
      else this.timer?.refresh()
    }
  }
}

export class PostgresDatabase implements Database {
  private readonly line = new Line()
  private readonly session = new ServerSession()
  private readonly watch: Watch
  private readonly listeners = new Set<() => void>()
  /** Names this process among the server's sessions: after a lost connection its own dead session is told from another hub. */
  private readonly name = `even-keel ${hostname().slice(0, 30)}:${process.pid}:${randomBytes(3).toString('hex')}`
  private client: pg.Client | null = null
  private link = Promise.withResolvers<pg.Client>()
  private refusal: Error | null = null
  private lostAt: string | null = null
  private ending = false
  private stopTimer: NodeJS.Timeout | undefined
  /** The stopping service has waited its time: a connection lost now is not waited for. */
  private leaving = false

  private constructor(
    private readonly settings: ServerSettings,
    private readonly options: PostgresOptions,
  ) {
    this.link.promise.catch(() => {})
    this.watch = new Watch(options.probeAfterMs ?? PROBE_AFTER_MS, () => void this.probe())
  }

  /** Connects and takes the lock; `ServerWaitError` — no answer, no entry or another Even Keel holds the database. */
  static async open(settings: ServerSettings, options: PostgresOptions): Promise<PostgresDatabase> {
    const db = new PostgresDatabase(settings, options)
    db.hold(await db.locked())
    return db
  }

  get server(): string {
    return serverName(this.settings)
  }

  get closed(): boolean {
    return this.ending
  }

  view(): ServerLink {
    return { server: this.server, lostAt: this.lostAt }
  }

  /** `listener` runs when the connection is lost and when it is back. */
  onLink(listener: () => void): void {
    this.listeners.add(listener)
  }

  query<R>(sql: string, params?: unknown[]): Promise<Answer<R>> {
    return this.one(onlyReads(sql), (client, sent) => this.session.query<R>(client, sql, params, sent))
  }

  exec(sql: string): Promise<void> {
    // Several statements: the first one says nothing of the others.
    return this.one(false, (client, sent) => this.session.exec(client, sql, sent))
  }

  transaction<T>(body: (tx: Tx) => Promise<T>): Promise<T> {
    if (this.ending) return Promise.reject(closedError())
    return this.line.alone(() => this.whole(body))
  }

  /** Waits for what was called before, then lets the connection and its lock go. */
  async close(): Promise<void> {
    if (this.ending) return
    this.ending = true
    this.stopping()
    await this.line.empty()
    clearTimeout(this.stopTimer)
    this.refusal ??= closedError()
    const { client } = this
    this.client = null
    if (client !== null) await client.end().catch(() => {})
  }

  /**
   * The service stops: a lost connection is waited for only a little longer, then every waiting write is refused, so that
   * each gets its line in the log instead of going with the process.
   */
  stopping(): void {
    this.stopTimer ??= setTimeout(() => {
      this.leaving = true
      if (this.client === null) this.refuse(this.unanswered())
    }, this.options.stopGraceMs ?? STOP_GRACE_MS)
  }

  private unanswered(): Error {
    return new Error(`the database ${this.server} does not answer and the service stops`)
  }

  /**
   * A read goes out behind whatever is sent already. A write waits for every answer before it: after a lost connection
   * the unanswered reads are asked again and must not see it, and a write sent behind another would be lost with it.
   */
  private one<T>(reads: boolean, ask: (client: pg.Client, sent: () => void) => Promise<T>): Promise<T> {
    if (this.ending) return Promise.reject(closedError())
    const job: Job<T> = async (sent) => {
      for (;;) {
        const client = await this.connected()
        try {
          return await this.watch.over(() => ask(client, sent))
        } catch (error) {
          if (!(await this.lost(client, error))) throw error
          if (!reads) throw new ConnectionLostError('the connection to the database was lost during the write; it may or may not have been done', { cause: error })
        }
      }
    }
    return reads ? this.line.behind(job) : this.line.alone(job)
  }

  private async whole<T>(body: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.begun()
    const inside = new Line()
    let over = false
    // A transaction is done or lost as a whole, so its writes go ahead too.
    const add = <R>(ask: Job<R>): Promise<R> =>
      over ? Promise.reject(new Error('the transaction is closed')) : inside.behind((sent) => this.watch.over(() => ask(sent)))
    const tx: Tx = {
      query: <R>(sql: string, params?: unknown[]) => add((sent) => this.session.query<R>(client, sql, params, sent)),
      exec: (sql) => add((sent) => this.session.exec(client, sql, sent)),
    }
    let result: T
    try {
      result = await body(tx)
      await inside.empty()
      over = true
    } catch (error) {
      over = true
      await inside.empty()
      if (await this.lost(client, error)) throw new ConnectionLostError('the connection to the database was lost, the transaction was not done', { cause: error })
      await this.watch.over(() => client.query('rollback')).catch((failed: unknown) => this.drop(client, failed))
      throw error
    }
    let outcome: string
    try {
      outcome = (await this.watch.over(() => client.query('commit'))).command
    } catch (error) {
      if (await this.lost(client, error)) {
        throw new ConnectionLostError('the connection to the database was lost at the end of the transaction; it may or may not have been done', { cause: error })
      }
      throw error
    }
    // The body swallowed a failed statement: the server has rolled everything back.
    if (outcome === 'ROLLBACK') throw new Error('the transaction was rolled back: one of its statements had failed')
    return result
  }

  private async begun(): Promise<pg.Client> {
    for (;;) {
      const client = await this.connected()
      try {
        await this.watch.over(() => client.query('begin'))
        return client
      } catch (error) {
        if (!(await this.lost(client, error))) throw error
      }
    }
  }

  private async connected(): Promise<pg.Client> {
    for (;;) {
      if (this.refusal !== null) throw this.refusal
      const client = await this.link.promise
      if (client === this.client) return client
    }
  }

  private async lost(client: pg.Client, error: unknown): Promise<boolean> {
    if (this.client === client && !(await connectionLost(client, error))) return false
    this.drop(client, error)
    return true
  }

  /** Checks a silent connection from another one, and drops it when the server knows it no more. */
  private async probe(): Promise<void> {
    const { client } = this
    if (client === null) return
    const pid = pidOf(client)
    let known = false
    try {
      const other = await connectServer(this.settings, `${this.name} probe`)
      try {
        const { rowCount } = await other.query('select 1 from pg_stat_activity where pid = $1 and application_name = $2', [pid, this.name])
        known = rowCount === 1
      } finally {
        await endQuietly(other)
      }
    } catch {
      // No answer on a new connection either.
    }
    if (!known && this.client === client) this.drop(client, new Error('the server does not answer'))
  }

  private hold(client: pg.Client): void {
    this.client = client
    client.on('error', (error) => this.drop(client, error))
    client.on('end', () => this.drop(client, new Error('the server closed the connection')))
    this.link.resolve(client)
  }

  private drop(client: pg.Client, error: unknown): void {
    if (this.client !== client) return
    this.client = null
    this.link = Promise.withResolvers()
    this.link.promise.catch(() => {})
    // Not `end()`: it would wait for an answer that does not come; the query in flight fails at once.
    ;(client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy()
    this.lostAt = new Date().toISOString()
    this.options.log(`storage: the connection to the database ${this.server} is lost: ${messageOf(error)}; trying again every ${Math.round((this.options.retryMs ?? RETRY_MS) / 1000)} s`)
    this.tell()
    if (this.leaving) this.refuse(this.unanswered())
    void this.reconnect(pidOf(client))
  }

  private async reconnect(old: number): Promise<void> {
    let logged: string | undefined
    for (let client: pg.Client | null = null; client === null; ) {
      if (this.refusal !== null) return
      try {
        client = await this.locked(old)
        if (!((await this.options.own?.(this.direct(client))) ?? true)) {
          await endQuietly(client)
          return this.fence(new Error(`another Even Keel wrote to the database ${this.server} while the connection was lost`))
        }
        if (this.refusal !== null) return await endQuietly(client)
        this.lostAt = null
        this.hold(client)
      } catch (error) {
        if (client !== null) await endQuietly(client)
        client = null
        if (error instanceof LockHeldError) return this.fence(error)
        const cause = error instanceof Error && error.cause !== undefined ? `: ${messageOf(error.cause)}` : ''
        const line = `${messageOf(error)}${cause}`
        if (line !== logged) this.options.log(line)
        logged = line
        await new Promise((resolve) => setTimeout(resolve, this.options.retryMs ?? RETRY_MS))
      }
    }
    this.options.log(`storage: the connection to the database ${this.server} is back`)
    this.tell()
  }

  private direct(client: pg.Client): Tx {
    return { query: (sql, params) => this.session.query(client, sql, params), exec: (sql) => this.session.exec(client, sql) }
  }

  private fence(error: Error): void {
    this.refuse(error)
    this.options.fenced(error)
  }

  private refuse(error: Error): void {
    this.refusal ??= error
    this.link.reject(error)
  }

  private tell(): void {
    for (const listener of this.listeners) listener()
  }

  /** A connection that holds the lock. `old` — the server's pid of this process's lost session: it is ended if it still holds it. */
  private async locked(old?: number): Promise<pg.Client> {
    const client = await connectServer(this.settings, this.name)
    try {
      for (let attempt = 0; ; attempt++) {
        const { rows } = await client.query<{ taken: boolean }>('select pg_try_advisory_lock($1, $2) as taken', [...LOCK])
        if (rows[0]!.taken) return client
        const holder = await holderOf(client)
        // Let go between the two queries.
        if (holder === undefined && attempt < 3) continue
        const mine = old !== undefined && holder !== undefined && holder.pid === old && holder.name === this.name
        if (!mine || attempt > 20) throw new LockHeldError(this.server)
        await client.query('select pg_terminate_backend($1)', [old])
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    } catch (error) {
      await endQuietly(client)
      throw error
    }
  }
}

/** The connection broke under a write or a transaction, which is not repeated. */
export class ConnectionLostError extends Error {}

/** Another session holds the database's lock. */
export class LockHeldError extends ServerWaitError {
  constructor(server: string) {
    super(notice('storage.serverHeld', { server }))
  }
}

async function holderOf(client: pg.Client): Promise<{ pid: number; name: string } | undefined> {
  const { rows } = await client.query<{ pid: number; name: string }>(
    `select a.pid, a.application_name as name from pg_locks l join pg_stat_activity a on a.pid = l.pid
     where l.locktype = 'advisory' and l.granted and l.classid = $1 and l.objid = $2 and l.objsubid = 2
       and l.database = (select oid from pg_database where datname = current_database())`,
    [...LOCK],
  )
  return rows[0]
}

/** The server's process of the connection. */
const pidOf = (client: pg.Client): number => (client as unknown as { processID: number }).processID

const closedError = () => new Error('the database is closed')
