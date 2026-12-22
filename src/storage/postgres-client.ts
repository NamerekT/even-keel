import { setImmediate as turn } from 'node:timers/promises'
import pg from 'pg'
import { queryStats } from '../diagnostics/query-stats.js'
import { fail, NoticeError, type Notice } from '../notice/notice.js'

// One connection to the Postgres of the state database (BTN-2161): its settings, and values in and out as PGlite gives
// and takes them, so that the code above does not know which engine it runs on. `docs/storage/postgres.md`.

export interface ServerSettings {
  host: string
  port: number
  database: string
  user: string
  password: string
}

/** The steps use `nulls not distinct`. */
export const OLDEST_POSTGRES = 15
export const DEFAULT_DB_USER = 'even_keel'
const CONNECT_TIMEOUT_MS = 10_000

/** The Postgres of `EVEN_KEEL_DB_*`; `null` — no host is set, the state is in the PGlite folder. */
export function stateDbSettings(env: NodeJS.ProcessEnv): ServerSettings | null {
  const host = env.EVEN_KEEL_DB_HOST?.trim()
  if (!host) return null
  const port = Number(env.EVEN_KEEL_DB_PORT || 5432)
  const wrong = [
    ...(['EVEN_KEEL_DB_NAME', 'EVEN_KEEL_DB_PASSWORD'] as const).filter((name) => !env[name]),
    ...(Number.isInteger(port) && port >= 1 && port <= 65_535 ? [] : ['EVEN_KEEL_DB_PORT']),
  ]
  if (wrong.length > 0) throw fail('storage.serverSettings', { names: wrong.join(', ') })
  return { host, port, database: env.EVEN_KEEL_DB_NAME!, user: env.EVEN_KEEL_DB_USER || DEFAULT_DB_USER, password: env.EVEN_KEEL_DB_PASSWORD! }
}

/** The database as messages and the log name it: no user, no password. */
export const serverName = ({ host, port, database }: ServerSettings) => `${host.includes(':') ? `[${host}]` : host}:${port}/${database}`

/** A refusal that can pass by itself — a server starting, a lock let go, a state moved: the start waits and tries again. */
export class ServerWaitError extends NoticeError {}

const broken = new WeakSet<pg.Client>()

/** A connection; `connectionLost` tells when it has died. */
export async function connectServer(settings: ServerSettings, applicationName: string): Promise<pg.Client> {
  const client = new pg.Client({
    ...settings,
    application_name: applicationName,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    // A query called while others are unanswered goes out at once; who calls them together decides (`PostgresDatabase`).
    pipeline: true,
    types: { getTypeParser: parserOf as typeof pg.types.getTypeParser },
  })
  // Without a listener a connection that breaks while idle throws out of the process.
  client.on('error', () => broken.add(client))
  client.on('end', () => broken.add(client))
  try {
    await client.connect()
    // A role or a database may have its own defaults; the keepalives are the server's, so that it lets go of the lock of
    // a hub whose machine is gone within a minute.
    await client.query(`
      set search_path = public;
      set timezone = 'UTC';
      set statement_timeout = 0;
      set idle_in_transaction_session_timeout = 0;
      set tcp_keepalives_idle = 30;
      set tcp_keepalives_interval = 10;
      set tcp_keepalives_count = 3;
      -- Not in a server older than 14, which the open refuses by its version, not by this line.
      select set_config(name, '0', false) from pg_settings where name = 'idle_session_timeout'`)
    return client
  } catch (error) {
    await endQuietly(client)
    throw connectError(error, settings)
  }
}

export async function endQuietly(client: pg.Client): Promise<void> {
  await client.end().catch(() => {})
}

function connectError(error: unknown, settings: ServerSettings): ServerWaitError {
  const code = error instanceof pg.DatabaseError ? error.code : undefined
  // 28xxx — the user or the password, 3D000 — no such database, 42501 — no right to connect to it.
  const refused = code !== undefined && (code.startsWith('28') || code === '3D000' || code === '42501')
  const params = { server: serverName(settings) }
  return new ServerWaitError({ code: refused ? 'storage.serverRefused' : 'storage.serverUnreachable', params } as Notice, { cause: error })
}

/**
 * Whether the error says that the connection died, not that the server refused the SQL. A dying connection rejects its
 * query and reports itself in either order, hence the wait.
 */
export async function connectionLost(client: pg.Client, error: unknown): Promise<boolean> {
  if (error instanceof pg.DatabaseError) return error.severity === 'FATAL' || error.severity === 'PANIC'
  if (broken.has(client)) return true
  await turn()
  return broken.has(client)
}

const BIGINT = 20
const DATE = 1082
const BIGINTS = 1016
const DATES = 1182
const JSON_TYPES = new Set([114, 3802])

const integer = (text: string): number | bigint => {
  const value = Number(text)
  return Number.isSafeInteger(value) ? value : BigInt(text)
}

// `pg` reads a bigint as a string and a date at the local midnight; PGlite gives a number and the UTC midnight.
function parserOf(type: number, format?: 'text' | 'binary'): (text: string) => unknown {
  const standard = pg.types.getTypeParser as (type: number, format?: string) => (text: string) => unknown
  if (type === BIGINT) return integer
  if (type === DATE) return (text) => new Date(text)
  // Arrays of them: `pg`'s own parser of text[] splits the items.
  if (type === BIGINTS) return (text) => (standard(1009)(text) as (string | null)[]).map((item) => (item === null ? null : integer(item)))
  if (type === DATES) return (text) => (standard(1009)(text) as (string | null)[]).map((item) => (item === null ? null : new Date(item)))
  return standard(type, format)
}

const MAX_KNOWN_TEXTS = 500

/** What an answer of either kind of query gives: PGlite's shape. */
export interface Answer<R> {
  rows: R[]
  affectedRows?: number
}

/**
 * Queries over one connection, their parameters as PGlite takes them. Remembers which parameters of a text are json.
 * `sent` is called once the query is on its way, before its answer.
 */
export class ServerSession {
  private readonly json = new Map<string, readonly (boolean | undefined)[]>()

  async query<R>(client: pg.Client, sql: string, params?: unknown[], sent?: () => void): Promise<Answer<R>> {
    const values = params === undefined ? undefined : await this.valuesOf(client, sql, params)
    const result = await queryStats.waiting(sql, () => {
      const answer = client.query(sql, values)
      sent?.()
      return answer
    })
    return { rows: result.rows as R[], affectedRows: result.rowCount ?? 0 }
  }

  async exec(client: pg.Client, sql: string, sent?: () => void): Promise<void> {
    await queryStats.waiting(sql, () => {
      const answer = client.query(sql)
      sent?.()
      return answer
    })
  }

  /**
   * `pg` writes any array as a Postgres array, PGlite by the parameter's type: an array for a json parameter is JSON.
   * Where the text does not tell the type, the server is asked, once per text.
   */
  private async valuesOf(client: pg.Client, sql: string, params: unknown[]): Promise<unknown[]> {
    if (!params.some(Array.isArray)) return params
    let known = this.json.get(sql) ?? params.map((_, index) => jsonByText(sql, index + 1))
    if (params.some((value, index) => Array.isArray(value) && known[index] === undefined)) known = await jsonByServer(client, sql)
    if (this.json.size >= MAX_KNOWN_TEXTS) this.json.clear()
    this.json.set(sql, known)
    return params.map((value, index) => (Array.isArray(value) && known[index] ? JSON.stringify(value) : value))
  }
}

/**
 * Whether the parameter `$number` is json, by the text alone: each of its places casts it or stands in `any(…)`.
 * `undefined` — the text does not tell.
 */
export function jsonByText(sql: string, number: number): boolean | undefined {
  let json: boolean | undefined
  for (const { index, 0: found } of sql.matchAll(new RegExp(`\\$${number}(?!\\d)`, 'g'))) {
    const after = sql.slice(index + found.length)
    const cast = /^\s*::\s*(\w+)(?![\w.])\s*(\[\s*\])?/.exec(after)
    const here =
      cast !== null ? cast[2] === undefined && /^jsonb?$/i.test(cast[1]!)
      : /\b(any|all)\s*\(\s*$/i.test(sql.slice(0, index)) && /^\s*\)/.test(after) ? false
      : undefined
    if (here === undefined || (json !== undefined && json !== here)) return undefined
    json = here
  }
  return json
}

/** The three go out together, so that they cost one turn of the event loop. */
async function jsonByServer(client: pg.Client, sql: string): Promise<boolean[]> {
  const [, { rows }] = await Promise.all([
    client.query(`prepare even_keel_types as ${sql}`),
    client.query<{ types: number[] }>(
      "select coalesce(array(select unnest(parameter_types)::oid::int), '{}') as types from pg_prepared_statements where name = 'even_keel_types'",
    ),
    client.query('deallocate even_keel_types'),
  ])
  return rows[0]!.types.map((type) => JSON_TYPES.has(type))
}
