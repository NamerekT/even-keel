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

// The responses whose project may have changed since the last refresh (BTN-2152, Tally step 30): $1 those queued, $2
// the sessions whose folder changed, $3 every session queued, whose temp folder (`job` in `BASE`'s `folders`) lends
// the responses run there its folder and task.
const AFFECTED = `
create temp table attribution_affected on commit drop as
with parents as (
  select distinct left(s, 8) as job from unnest($3::text[]) s
), jobs as (
  select d.project_dir
  from (
    select distinct project_dir from messages where project_dir is not null
    union select project_dir from sessions where project_dir is not null
  ) d
  where substring(lower(replace(d.project_dir, '\\', '/')) from '/jobs/([0-9a-f]{8})/tmp(?:/|$)') in (select job from parents)
)
select message_id from unnest($1::text[]) as q(message_id)
union select m.message_id from messages m where m.session_id = any($2::text[])
union select m.message_id from messages m join jobs j on j.project_dir = m.project_dir
union select m.message_id from messages m join sessions s on s.session_id = m.session_id join jobs j on j.project_dir = s.project_dir`

const SCOPED = 'and ($5::text is null or c.account = $5::text)'
if (!BASE.includes(SCOPED)) throw new Error('attribution: BASE lost its account filter')
const SOME_BASE = BASE.replace(SCOPED, () => `${SCOPED} and c.message_id in (select message_id from attribution_affected)`)

// Every message, whatever its scope and account, or only the affected ones; `$3` (the time zone) is named only to give
// it a type. Responses gone lose their rows, changed ones are rewritten, the rest are left as they are.
const attribute = (some: boolean) => `${some ? SOME_BASE : BASE}, fresh as materialized (
  select message_id, task, project from project_base
), gone as (
  delete from message_projects m ${some ? 'using attribution_affected a where a.message_id = m.message_id and' : 'where'}
    not exists (select 1 from fresh f where f.message_id = m.message_id)
  returning 1
), put as (
  insert into message_projects (message_id, task, project)
  select message_id, task, project from fresh
  on conflict (message_id) do update set task = excluded.task, project = excluded.project
  where (message_projects.task, message_projects.project) is distinct from (excluded.task, excluded.project)
  returning 1
)
select (select count(*) from gone) + (select count(*) from put) as changed, $3::text as zone`

const ATTRIBUTE = attribute(false)
const ATTRIBUTE_SOME = attribute(true)

const STORED_MARK = `select value from tally_meta where name = $1`

const MARK = `insert into tally_meta (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value`

/** The writers of one database take turns: two hubs on one server, or a run's refresh and a machine's. */
const LOCK = `select pg_advisory_xact_lock(hashtext('even-keel attribution'))`

interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params?: unknown[]): Promise<pg.QueryResult<R>>
}

export interface AttributionRefreshed {
  /** Every response gone over: the stored mark was of other inputs, or none. */
  whole: boolean
  /** Rows written or deleted. */
  changed: number
}

/**
 * Rewrites the stored attribution by `inputs` and marks it, in one transaction: only the responses queued since the
 * last refresh while the mark is of the same inputs, every one otherwise.
 */
export async function refreshAttribution(client: Queryable, inputs: AttributionInputs): Promise<AttributionRefreshed> {
  const params = [inputs.keys, inputs.dirs, 'UTC', 'all', null, inputs.folders, inputs.labels]
  await client.query('begin')
  try {
    await client.query(LOCK)
    const key = attributionKey(inputs)
    const whole = (await client.query<{ value: string }>(STORED_MARK, [ATTRIBUTION_MARK])).rows[0]?.value !== key
    const messages = (await client.query<{ message_id: string }>('delete from stale_project_messages returning message_id')).rows
    const sessions = (await client.query<{ session_id: string; whole: boolean }>('delete from stale_project_sessions returning session_id, whole')).rows
    let changed = 0
    if (whole) {
      const { rows } = await client.query<{ changed: string | number }>(ATTRIBUTE, params)
      await client.query(MARK, [ATTRIBUTION_MARK, key])
      changed = Number(rows[0]?.changed ?? 0)
    } else if (messages.length > 0 || sessions.length > 0) {
      await client.query(AFFECTED, [
        messages.map((row) => row.message_id),
        sessions.filter((row) => row.whole).map((row) => row.session_id),
        sessions.map((row) => row.session_id),
      ])
      // A temp table has no statistics: without them the planner guesses its size and may pass over every response.
      await client.query('analyze attribution_affected')
      const { rows } = await client.query<{ changed: string | number }>(ATTRIBUTE_SOME, params)
      await client.query('drop table attribution_affected')
      changed = Number(rows[0]?.changed ?? 0)
    }
    await client.query('commit')
    // The planner's estimate of a filter by project is the point of the table: without autovacuum (PGlite) nothing
    // else gathers its statistics.
    if (changed > 0) await client.query('analyze message_projects')
    return { whole, changed }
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

/** The refresh, one at a time: calls during one ask for one more after it, not one each. */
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
