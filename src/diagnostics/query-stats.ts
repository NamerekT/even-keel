import { AsyncLocalStorage } from 'node:async_hooks'
import type { PGlite } from '@electric-sql/pglite'

const LABEL_LENGTH = 160
const TOP = 8
const OTHER = '(outside a query)'
const TRANSACTION = '(begin, commit, rollback)'
const QUERY_MESSAGE = 0x51 // 'Q'
const PARSE_MESSAGE = 0x50 // 'P'

interface Cost {
  calls: number
  ms: number
  rows: number
  bytes: number
}

/** A query text as the log shows it: one line, cut. */
export function queryLabel(sql: string): string {
  const line = sql.replace(/\s+/g, ' ').trim()
  return line.length > LABEL_LENGTH ? `${line.slice(0, LABEL_LENGTH - 1)}…` : line
}

/** The SQL a frontend message of the wire protocol carries: a simple query or a parse; nothing for the rest. */
export function messageSql(message: Uint8Array): string | undefined {
  const type = message[0]
  if (type !== QUERY_MESSAGE && type !== PARSE_MESSAGE) return undefined
  let at = 5
  if (type === PARSE_MESSAGE) {
    while (at < message.length && message[at] !== 0) at++
    at++
  }
  const end = message.indexOf(0, at)
  return new TextDecoder().decode(message.subarray(at, end < 0 ? message.length : end))
}

/** Characters of the strings in a result plus 8 per other value: about the size of its decoded rows. */
export function approximateSize(value: unknown, depth = 0): number {
  if (typeof value === 'string') return value.length
  if (value === null || typeof value !== 'object') return 8
  if (value instanceof Uint8Array) return value.length
  if (depth > 4) return 8
  let size = 0
  for (const each of Array.isArray(value) ? value : Object.values(value)) size += approximateSize(each, depth + 1)
  return size
}

type RowsResult = { rows?: unknown[] }

const rowsOf = (result: unknown): unknown[][] =>
  (Array.isArray(result) ? result : [result]).map((each) => (each as RowsResult | undefined)?.rows ?? [])

/**
 * Counts the state database's queries by their text (BTN-2159): calls, the main thread's time inside PGlite's
 * synchronous protocol call — the wasm run and the decoding of the answer's messages — and the rows and size of the
 * answer. A query of this process is followed through its awaits by an `AsyncLocalStorage`; a reader's message through
 * the socket goes to the last query text that reader path parsed. Off, it adds one environment read per call.
 */
export class QueryStats {
  private readonly current = new AsyncLocalStorage<string>()
  private costs = new Map<string, Cost>()
  private socketLabel = OTHER
  private where = 'inside PGlite'
  private since: number

  constructor(private readonly enabled: () => boolean, private readonly now: () => number = () => performance.now()) {
    this.since = now()
  }

  /** Wraps the database's own entry points; the instance is patched in place so that every caller is counted. */
  watch(db: PGlite): void {
    const query = db.query.bind(db)
    const exec = db.exec.bind(db)
    const transaction = db.transaction.bind(db)
    const rawSync = db.execProtocolRawSync.bind(db)
    db.query = ((sql: string, params?: unknown[], options?: object) => this.call(sql, () => query(sql, params, options))) as PGlite['query']
    db.exec = ((sql: string, options?: object) => this.call(sql, () => exec(sql, options))) as PGlite['exec']
    db.transaction = (<T>(body: Parameters<PGlite['transaction']>[0]) =>
      this.labelled(TRANSACTION, () =>
        transaction((tx) => {
          const txQuery = tx.query.bind(tx)
          const txExec = tx.exec.bind(tx)
          tx.query = ((sql: string, params?: unknown[], options?: object) => this.call(sql, () => txQuery(sql, params, options))) as typeof tx.query
          tx.exec = ((sql: string, options?: object) => this.call(sql, () => txExec(sql, options))) as typeof tx.exec
          return body(tx) as Promise<T>
        }),
      )) as PGlite['transaction']
    db.execProtocolRawSync = (message: Uint8Array) => {
      if (!this.enabled()) return rawSync(message)
      const started = this.now()
      try {
        return rawSync(message)
      } finally {
        this.costOf(this.current.getStore() ?? OTHER).ms += this.now() - started
      }
    }
  }

  /** A reader's message through the socket: what `execProtocolRawStream` gets there. */
  socket<T>(message: Uint8Array, run: (counted: (bytes: Uint8Array) => void) => Promise<T>): Promise<T> {
    if (!this.enabled()) return run(() => {})
    const sql = messageSql(message)
    if (sql !== undefined) {
      this.socketLabel = `socket: ${queryLabel(sql)}`
      this.costOf(this.socketLabel).calls++
    }
    const cost = this.costOf(this.socketLabel)
    return this.current.run(this.socketLabel, () => run((bytes) => (cost.bytes += bytes.length)))
  }

  /**
   * A query sent to the Postgres of the state database (BTN-2161): its time is the wait for the answer, network and
   * server together, and for a read sent behind others (BTN-2287) their answers too; the main thread is free meanwhile.
   */
  async waiting<T>(sql: string, run: () => Promise<T>): Promise<T> {
    if (!this.enabled()) return run()
    this.where = 'waiting for Postgres'
    const cost = this.costOf(queryLabel(sql))
    const started = this.now()
    try {
      return await this.call(sql, run)
    } finally {
      cost.ms += this.now() - started
    }
  }

  /** The window's most expensive query texts as log lines, then a new window; nothing when no query was counted. */
  report(): string[] {
    const seconds = Math.round((this.now() - this.since) / 1000)
    const costs = [...this.costs.entries()]
    this.costs = new Map()
    this.since = this.now()
    if (costs.length === 0) return []
    const total = costs.reduce((sum, [, cost]) => ({ calls: sum.calls + cost.calls, ms: sum.ms + cost.ms }), { calls: 0, ms: 0 })
    const kb = (bytes: number) => (bytes >= 10_240 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024).toFixed(1)} KB`)
    const top = costs.sort(([, a], [, b]) => b.ms - a.ms).slice(0, TOP)
    return [
      `query stats: ${total.calls} queries in the last ${seconds} s, ${Math.round(total.ms)} ms ${this.where}; the most expensive:`,
      ...top.map(([label, cost]) => `query stats:   ${Math.round(cost.ms)} ms, ${cost.calls}×, ${cost.rows} rows, ≈${kb(cost.bytes)}: ${label}`),
    ]
  }

  private call<T>(sql: string, run: () => Promise<T>): Promise<T> {
    if (!this.enabled()) return run()
    const label = queryLabel(sql)
    const cost = this.costOf(label)
    cost.calls++
    return this.current.run(label, async () => {
      const result = await run()
      for (const rows of rowsOf(result)) {
        cost.rows += rows.length
        cost.bytes += approximateSize(rows)
      }
      return result
    })
  }

  private labelled<T>(label: string, run: () => Promise<T>): Promise<T> {
    return this.enabled() ? this.current.run(label, run) : run()
  }

  private costOf(label: string): Cost {
    let cost = this.costs.get(label)
    if (cost === undefined) {
      cost = { calls: 0, ms: 0, rows: 0, bytes: 0 }
      this.costs.set(label, cost)
    }
    return cost
  }
}

/** `EVEN_KEEL_QUERY_STATS=1` in `.env`, read on every call, so a change applies live. */
export const queryStats = new QueryStats(() => process.env.EVEN_KEEL_QUERY_STATS === '1')
