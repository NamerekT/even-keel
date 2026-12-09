import { createHash } from 'node:crypto'
import pg from 'pg'
import { BASE } from './base-sql.js'
import type { ReaderSettings } from './model.js'
import { TALLY_SCHEMA_VERSION, tallyVersion } from './tally-schema.js'

// The stored project of each response (BTN-2039, Tally step 28, `docs/tally/schema.md`): the hub's service writes
// `BASE`'s attribution of every message into `message_projects` and marks the config it used; a reader whose own
// config gives the same mark reads the table (`ATTRIBUTED_BASE`), any other computes the project itself.

/** The name of the mark in `tally_meta`. */
export const ATTRIBUTION_MARK = 'attribution'

/** What `BASE` attributes by: its `$1`, `$2`, `$6` and `$7`. */
export interface AttributionInputs {
  keys: string[]
  dirs: string[]
  folders: string[]
  labels: string[]
}

export function attributionKey(inputs: AttributionInputs): string {
  return createHash('sha1').update(JSON.stringify([inputs.keys, inputs.dirs, inputs.folders, inputs.labels])).digest('hex')
}

// Every message, whatever its scope and account; `$3` (the time zone) is named only to give it a type. Responses gone
// lose their rows, changed ones are rewritten, the rest are left as they are.
const ATTRIBUTE = `${BASE}, fresh as materialized (
  select message_id, task, project from project_base
), gone as (
  delete from message_projects m where not exists (select 1 from fresh f where f.message_id = m.message_id)
  returning 1
), put as (
  insert into message_projects (message_id, task, project)
  select message_id, task, project from fresh
  on conflict (message_id) do update set task = excluded.task, project = excluded.project
  where (message_projects.task, message_projects.project) is distinct from (excluded.task, excluded.project)
  returning 1
)
select (select count(*) from gone) + (select count(*) from put) as changed, $3::text as zone`

const MARK = `insert into tally_meta (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value`

/** The writers of one database take turns: two hubs on one server, or a run's refresh and a machine's. */
const LOCK = `select pg_advisory_xact_lock(hashtext('even-keel attribution'))`

interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params?: unknown[]): Promise<pg.QueryResult<R>>
}

/** Rewrites the stored attribution by `inputs` and marks it, in one transaction; the rows changed. */
export async function refreshAttribution(client: Queryable, inputs: AttributionInputs): Promise<number> {
  await client.query('begin')
  try {
    await client.query(LOCK)
    const { rows } = await client.query<{ changed: string | number }>(ATTRIBUTE, [inputs.keys, inputs.dirs, 'UTC', 'all', null, inputs.folders, inputs.labels])
    await client.query(MARK, [ATTRIBUTION_MARK, attributionKey(inputs)])
    await client.query('commit')
    const changed = Number(rows[0]?.changed ?? 0)
    // The planner's estimate of a filter by project is the point of the table: without autovacuum (PGlite) nothing
    // else gathers its statistics.
    if (changed > 0) await client.query('analyze message_projects')
    return changed
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  }
}

export interface AttributionOptions {
  /** The database the hub collects into, as its writer; `null` — it collects nothing now. */
  writer: () => Promise<ReaderSettings | null>
  /** The inputs as the reader sees them now; `null` — no database to read. */
  inputs: () => Promise<AttributionInputs | null>
  /** The mark written. */
  done: (key: string) => void
  log: (line: string) => void
}

/**
 * The refresh, one at a time: calls during one ask for one more after it, not one each, as the limit shares after a
 * machine's posts (`MachineTally`).
 */
export class Attribution {
  private stale = false
  private running: Promise<void> | undefined

  constructor(private readonly options: AttributionOptions) {}

  soon(): void {
    this.stale = true
    this.running ??= this.whileStale()
  }

  /**
   * A read found the mark not its own: a refresh going already takes the inputs of now or is followed by a read that
   * finds the mark stale again, so it asks for none more.
   */
  unlessRunning(): void {
    if (this.running === undefined) this.soon()
  }

  /** Resolves once the refreshes asked for so far are over. */
  async settled(): Promise<void> {
    await this.running
  }

  private async whileStale(): Promise<void> {
    while (this.stale) {
      this.stale = false
      await this.once()
    }
    this.running = undefined
  }

  private async once(): Promise<void> {
    let client: pg.Client | undefined
    try {
      const settings = await this.options.writer()
      if (settings === null) return
      const inputs = await this.options.inputs()
      if (inputs === null) return
      client = new pg.Client({ ...settings, connectionTimeoutMillis: 15_000 })
      await client.connect()
      // The hub's own run migrates first: an older database has no table, a newer one is not this build's to write.
      if ((await tallyVersion(client)) !== TALLY_SCHEMA_VERSION) return
      await refreshAttribution(client, inputs)
      this.options.done(attributionKey(inputs))
    } catch (error) {
      this.options.log(`tally: the stored project attribution was not refreshed: ${(error as Error).message}`)
    } finally {
      await client?.end().catch(() => {})
    }
  }
}
