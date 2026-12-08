import pg from 'pg'
import { stat } from 'node:fs/promises'
import type { SessionKeySpend } from '../../src/account/spend.js'
import type { StoredWarmPing } from '../../src/sessions/warm-pings.js'
import { tallyVersion } from '../../src/stats/tally-schema.js'
import type { TaskSource } from '../../src/chain/launches.js'
import { backfillActivity, writeActivity } from './db-activity.js'
import { backfillLeakInputs, backfillSessionLoads, type SessionBackfill } from './db-leak-inputs.js'
import { CLOSED_TASK_STATES, MESSAGE_EFFORTS, SESSION_FOLDERS, SESSION_PROMPTS } from './db-backfills.js'
import type { CatalogueModel } from './catalogue.js'
import type { ClosedState } from './closed-tasks.js'
import type { ClassifySettings, DbSettings, Price } from './config.js'
import type { Snapshot } from './limits.js'
import type { FileState, Store } from './load.js'
import { machineAccount, type MachineRows } from './machine-rows.js'
import type { TaskRecord, TimeReport } from './huly.js'
import type { Batch, Launch, MessageRow } from './parse.js'
import type { RuleChange, VersionSource } from './rule-changes.js'
import type { ImportRow } from './rule-imports.js'
import type { RuleRows } from './rule-parse.js'
import type { Sign, SignKind, Span } from './signs.js'
import type { StepRun } from './step-runs.js'
import type { TranscriptEntry } from './stream.js'
import type { Turn } from './turns.js'
import { cleanText } from './compact.js'
import type { HandoffRow } from './handoffs.js'
import { REFRESH_LIMIT_SHARES } from './limit-shares-stored.js'
import { migrate, pgDb, type Migration } from './migrations.js'
import { REPAIR_GLOBAL_RULE_SNAPSHOTS } from './rule-repair.js'
import { TASK_MOVES, type TaskMove } from './task-moves.js'
import { CHAT_SESSIONS, type ChatSession } from './chat-sessions.js'
import { pendingSpans, writeLlmCosts, writeReason, type PendingSpan, type SpanReason } from './db-classify.js'
export type { PendingSpan, SpanReason } from './db-classify.js'

const LEAK_INPUTS_BUDGET_MS = 60_000

export interface SignState {
  sessionId: string
  lastAt: string | null
  launchReason: string | null
  signedAt: string | null
  key: string | null
}

export interface SnapshotFile {
  path: string
  key: string
  size: number
  mtime: string
  hash: string | null
}

export interface KeyVersion {
  key: string
  hash: string | null
  at: string
  source?: VersionSource
}

export interface StoredChange extends RuleChange {
  id: string
  added: number
  removed: number
}

export { CLOSED_TASK_STATES, MESSAGE_EFFORTS, SESSION_FOLDERS } from './db-backfills.js'
const LOCK_KEY = 'tally-collector'

export class TallyDb implements Store {
  private constructor(private readonly client: pg.Client) {}

  static async connect(settings: DbSettings): Promise<TallyDb> {
    const client = new pg.Client({ ...settings, connectionTimeoutMillis: 15_000 })
    await client.connect()
    return new TallyDb(client)
  }

  async lock(): Promise<boolean> {
    const result = await this.client.query<{ locked: boolean }>('select pg_try_advisory_lock(hashtext($1)) as locked', [LOCK_KEY])
    return result.rows[0]?.locked === true
  }

  migrate(): Promise<Migration> {
    return migrate(pgDb(this.client))
  }

  /** The schema version the database is at; 0 — none yet. */
  version(): Promise<number> {
    return tallyVersion(this.client)
  }

  async files(): Promise<Map<string, FileState>> {
    const result = await this.client.query(
      `select path, account, read_to, size, mtime, ino, head, head_len from files`,
    )
    return new Map(
      result.rows.map((row) => [
        row.path,
        {
          path: row.path,
          account: row.account,
          offset: Number(row.read_to),
          size: Number(row.size),
          mtime: (row.mtime as Date).toISOString(),
          ino: row.ino,
          head: row.head,
          headLen: row.head_len,
        },
      ]),
    )
  }

  async write(batch: Batch, file: FileState): Promise<void> {
    await this.transaction(async () => {
      await this.writeRows(batch)
      await this.writeRuleRows(batch)
      await this.client.query(
        `insert into files (path, account, read_to, size, mtime, ino, head, head_len, read_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now())
         on conflict (path) do update set
           account = excluded.account, read_to = excluded.read_to, size = excluded.size, mtime = excluded.mtime,
           ino = excluded.ino, head = excluded.head, head_len = excluded.head_len, read_at = excluded.read_at`,
        [file.path, file.account, file.offset, file.size, file.mtime, file.ino, file.head, file.headLen],
      )
    })
  }

  /**
   * The rows a machine elsewhere sent of one chunk (BTN-1280), marked with its id and its accounts made its own. Its
   * read marks stay on the machine; a chunk sent again writes the same rows, by their keys.
   */
  async writeMachine(machine: string, rows: MachineRows): Promise<void> {
    const marked = <T extends { account: string }>(row: T) => ({ ...row, account: machineAccount(row.account, machine), machine })
    await this.transaction(() =>
      this.writeRows({ ...rows, messages: rows.messages.map(marked), sessions: rows.sessions.map(marked) }),
    )
  }

  /** `machine` is a column of the row: empty on the hub's own rows, which never carry it. */
  private async writeRows(batch: Pick<Batch, 'lines' | 'messages' | 'calls' | 'results' | 'sessions'> | MachineRows): Promise<void> {
    const lines = [...batch.lines.values()]
    if (lines.length > 0) {
      const inserted = await this.client.query<{ uuid: string }>(
        // The raw row goes into its own table (BTN-1471), only for a row `lines` took: its trigger reads `lines`.
        `with x as (select * from jsonb_to_recordset($1::jsonb) as x(uuid text, session_id text, agent_id text, type text, at timestamptz, raw jsonb)),
       narrow as (insert into lines (uuid, session_id, agent_id, type, at) select uuid, session_id, agent_id, type, at from x
         on conflict (uuid) do nothing returning uuid),
       wide as (insert into line_raws (uuid, raw) select x.uuid, x.raw from x join narrow using (uuid))
       select uuid from narrow`,
        [JSON.stringify(lines.map(snake))],
      )
      const accepted = new Set(inserted.rows.map((row) => row.uuid))
      await writeActivity(this.client, lines.filter((line) => accepted.has(line.uuid)))
    }
    await this.upsert(
      `insert into messages (message_id, session_id, agent_id, account, project, project_dir, task, branch, entrypoint, model, speed, at,
         input, cache_write_5m, cache_write_1h, cache_read, output, effort, provider, machine)
       select * from jsonb_to_recordset($1::jsonb) as x(
         message_id text, session_id text, agent_id text, account text, project text, project_dir text, task text,
         branch text, entrypoint text, model text, speed text, at timestamptz,
         input bigint, cache_write_5m bigint, cache_write_1h bigint, cache_read bigint, output bigint, effort text, provider text, machine text)
       on conflict (message_id) do update set
         provider = coalesce(excluded.provider, messages.provider),
         at = least(messages.at, excluded.at),
         input = greatest(messages.input, excluded.input),
         cache_write_5m = greatest(messages.cache_write_5m, excluded.cache_write_5m),
         cache_write_1h = greatest(messages.cache_write_1h, excluded.cache_write_1h),
         cache_read = greatest(messages.cache_read, excluded.cache_read),
         output = greatest(messages.output, excluded.output),
         speed = coalesce(excluded.speed, messages.speed),
         effort = coalesce(excluded.effort, messages.effort)`,
      batch.messages,
    )
    await this.upsert(
      `insert into tool_calls (tool_use_id, session_id, message_id, task, name, input_hash, brief, command, at)
       select * from jsonb_to_recordset($1::jsonb) as x(
         tool_use_id text, session_id text, message_id text, task text, name text, input_hash text, brief text, command text, at timestamptz)
       on conflict (tool_use_id) do update set
         session_id = coalesce(tool_calls.session_id, excluded.session_id),
         message_id = coalesce(tool_calls.message_id, excluded.message_id),
         task = coalesce(tool_calls.task, excluded.task),
         name = excluded.name, input_hash = excluded.input_hash, brief = excluded.brief,
         command = coalesce(excluded.command, tool_calls.command),
         at = least(tool_calls.at, excluded.at)`,
      batch.calls,
    )
    await this.upsert(
      `insert into tool_calls (tool_use_id, result_at, result_chars, is_error, error_kind, error_text)
       select * from jsonb_to_recordset($1::jsonb) as x(
         tool_use_id text, result_at timestamptz, result_chars integer, is_error boolean, error_kind text, error_text text)
       on conflict (tool_use_id) do update set
         result_at = excluded.result_at, is_error = excluded.is_error,
         result_chars = coalesce(excluded.result_chars, tool_calls.result_chars),
         error_kind = excluded.error_kind, error_text = excluded.error_text`,
      batch.results,
    )
    await this.upsert(
      `insert into sessions (session_id, account, project, custom_title, ai_title, launch_task, launch_reason, first_at, last_at, machine)
       select * from jsonb_to_recordset($1::jsonb) as x(
         session_id text, account text, project text, custom_title text, ai_title text,
         launch_task text, launch_reason text, first_at timestamptz, last_at timestamptz, machine text)
       on conflict (session_id) do update set
         project = coalesce(sessions.project, excluded.project),
         custom_title = coalesce(excluded.custom_title, sessions.custom_title),
         ai_title = coalesce(excluded.ai_title, sessions.ai_title),
         launch_task = coalesce(excluded.launch_task, sessions.launch_task),
         launch_reason = coalesce(excluded.launch_reason, sessions.launch_reason),
         first_at = least(sessions.first_at, excluded.first_at),
         last_at = greatest(sessions.last_at, excluded.last_at)`,
      batch.sessions,
    )
  }

  async writeRules(rows: RuleRows): Promise<void> {
    await this.transaction(() => this.writeRuleRows(rows))
  }

  private async writeRuleRows(rows: RuleRows): Promise<void> {
    await this.upsert(
      `insert into rule_texts select * from jsonb_to_recordset($1::jsonb) as x(hash text, content text, lines int)
       on conflict (hash) do nothing`,
      rows.ruleTexts,
    )
    await this.upsert(
      `insert into rule_files select * from jsonb_to_recordset($1::jsonb) as x(key text, display text, kind text, scope text)
       on conflict (key) do nothing`,
      rows.ruleFiles,
    )
    await this.upsert(
      `insert into rule_seen select * from jsonb_to_recordset($1::jsonb) as x(session_id text, key text, hash text, at timestamptz)
       on conflict (session_id, key, hash) do update set at = least(rule_seen.at, excluded.at)`,
      rows.ruleSeen,
    )
    await this.upsert(
      `insert into rule_edits select * from jsonb_to_recordset($1::jsonb) as x(
         tool_use_id text, session_id text, agent_id text, key text, at timestamptz, tool text, added int, removed int)
       on conflict (tool_use_id) do nothing`,
      rows.ruleEdits,
    )
    await this.upsert(
      `insert into rule_versions select * from jsonb_to_recordset($1::jsonb) as x(key text, at timestamptz, hash text, source text, ref text)
       on conflict do nothing`,
      rows.ruleVersions,
    )
  }

  // rule_files goes too, so git is read again from the start: it re-adds its files on the same run, as backups do.
  async forgetTranscriptRules(): Promise<void> {
    await this.transaction(async () => {
      await this.client.query('truncate rule_seen, rule_edits, rule_files, rule_changes')
      await this.client.query(`delete from rule_versions where source = 'file-history'`)
      await this.client.query(`delete from tally_meta where name like 'rules_git:%'`)
    })
  }

  async meta(name: string): Promise<string | null> {
    const result = await this.client.query<{ value: string }>('select value from tally_meta where name = $1', [name])
    return result.rows[0]?.value ?? null
  }

  async setMeta(name: string, value: string): Promise<void> {
    await this.client.query(
      'insert into tally_meta (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value',
      [name, value],
    )
  }

  async snapshotFiles(): Promise<Map<string, SnapshotFile>> {
    const result = await this.client.query('select path, key, size, mtime, hash from rule_snapshot_files')
    return new Map(result.rows.map((row) => [row.path, { path: row.path, key: row.key, size: Number(row.size), mtime: row.mtime, hash: row.hash }]))
  }

  async lastSnapshots(): Promise<Map<string, string | null>> {
    const result = await this.client.query('select distinct on (key) key, hash from rule_snapshots order by key, at desc')
    return new Map(result.rows.map((row) => [row.key, row.hash]))
  }

  async repairGlobalRuleSnapshots(): Promise<number> {
    const result = await this.client.query<{ value: string }>(REPAIR_GLOBAL_RULE_SNAPSHOTS)
    return Number(result.rows[0]?.value ?? 0)
  }

  async writeSnapshots(rows: RuleRows, files: SnapshotFile[], snapshots: { key: string; at: string; hash: string | null }[]): Promise<void> {
    await this.transaction(async () => {
      await this.writeRuleRows(rows)
      await this.client.query('delete from rule_snapshot_files')
      await this.upsert(
        `insert into rule_snapshot_files select * from jsonb_to_recordset($1::jsonb) as x(path text, key text, size bigint, mtime text, hash text)`,
        files,
      )
      await this.upsert(
        `insert into rule_snapshots select * from jsonb_to_recordset($1::jsonb) as x(key text, at timestamptz, hash text)
         on conflict do nothing`,
        snapshots,
      )
    })
  }

  // A version found in several places counts from its earliest sighting, with that place as its source.
  async ruleVersions(): Promise<{ seen: KeyVersion[]; snapshots: KeyVersion[] }> {
    const [seen, snapshots] = await Promise.all([
      this.client.query(
        `select distinct on (key, hash) key, hash, at, source from (
           select key, hash, at, null as source from rule_seen
           union all select key, hash, at, source from rule_versions
         ) v order by key, hash, at, source nulls first`,
      ),
      this.client.query('select key, hash, at from rule_snapshots'),
    ])
    const map = (row: Record<string, unknown>): KeyVersion => ({
      key: row.key as string,
      hash: row.hash as string | null,
      at: (row.at as Date).toISOString(),
      ...(row.source ? { source: row.source as VersionSource } : {}),
    })
    return { seen: seen.rows.map(map), snapshots: snapshots.rows.map(map) }
  }

  async ruleChangeIds(): Promise<Set<string>> {
    const result = await this.client.query<{ id: string }>('select id from rule_changes')
    return new Set(result.rows.map((row) => row.id))
  }

  async ruleTextsOf(hashes: string[]): Promise<Map<string, string>> {
    const result = await this.client.query<{ hash: string; content: string }>('select hash, content from rule_texts where hash = any($1::text[])', [hashes])
    return new Map(result.rows.map((row) => [row.hash, row.content]))
  }

  async writeRuleChanges(added: StoredChange[], removed: string[]): Promise<void> {
    await this.transaction(async () => {
      if (removed.length > 0) await this.client.query('delete from rule_changes where id = any($1::text[])', [removed])
      await this.upsert(
        `insert into rule_changes select * from jsonb_to_recordset($1::jsonb) as x(
           id text, key text, at timestamptz, old_hash text, new_hash text, source text, added int, removed int)
         on conflict (id) do nothing`,
        added,
      )
    })
  }

  // The import file is the truth: lines gone from it leave the table.
  async syncImports(rows: ImportRow[]): Promise<{ added: number; removed: number }> {
    let added = 0
    let removed = 0
    await this.transaction(async () => {
      const gone = await this.client.query('delete from rule_imports where not (hash = any($1::text[]))', [rows.map((row) => row.hash)])
      removed = gone.rowCount ?? 0
      const list = rows.map(snake)
      if (list.length === 0) return
      const result = await this.client.query(
        `insert into rule_imports select * from jsonb_to_recordset($1::jsonb) as x(
           hash text, id text, at timestamptz, until timestamptz, precision text, sessions text[], files jsonb,
           purpose text[], reason text, task text, source text)
         on conflict (hash) do nothing`,
        [JSON.stringify(list)],
      )
      added = result.rowCount ?? 0
    })
    return { added, removed }
  }

  async forgetFilesExcept(paths: string[]): Promise<number> {
    const candidates = await this.client.query<{ path: string }>('select path from files where not (path = any($1::text[]))', [paths])
    const missing: string[] = []
    for (const { path } of candidates.rows) {
      try {
        await stat(path)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT' || code === 'ENOTDIR') missing.push(path)
      }
    }
    if (missing.length === 0) return 0
    const result = await this.client.query('delete from files where path = any($1::text[])', [missing])
    return result.rowCount ?? 0
  }

  async syncLaunches(launches: ReadonlyMap<string, Launch>): Promise<number> {
    const rows = [...launches].map(([session_id, launch]) => ({ session_id, task: launch.task, reason: launch.reason }))
    const result = await this.client.query(
      `update sessions s set launch_task = x.task, launch_reason = x.reason
       from jsonb_to_recordset($1::jsonb) as x(session_id text, task text, reason text)
       where s.session_id = x.session_id
         and (s.launch_task is distinct from x.task or s.launch_reason is distinct from x.reason)`,
      [JSON.stringify(rows)],
    )
    return result.rowCount ?? 0
  }

  /**
   * A task's profile and link from Even Keel's launch log (BTN-66), and its title while no tracker gave one: a task of
   * another tracker than Huly is never asked. A new row is stale at once, so Huly is asked for its own tasks.
   */
  async syncTaskSources(sources: TaskSource[]): Promise<number> {
    const result = await this.client.query(
      `insert into tasks (task, title, profile_id, url, fetched_at)
       select task, title, profile, url, 'epoch' from jsonb_to_recordset($1::jsonb) as x(task text, title text, profile text, url text)
       on conflict (task) do update set
         profile_id = coalesce(excluded.profile_id, tasks.profile_id), url = coalesce(excluded.url, tasks.url),
         title = case when coalesce(tasks.title, '') = '' then excluded.title else tasks.title end
       where tasks.profile_id is distinct from coalesce(excluded.profile_id, tasks.profile_id)
         or tasks.url is distinct from coalesce(excluded.url, tasks.url)
         or (coalesce(tasks.title, '') = '' and excluded.title is not null)`,
      [JSON.stringify(sources)],
    )
    return result.rowCount ?? 0
  }

  /**
   * The tasks the built-in tracker holds (`taskHomes`, BTN-1497) lose the profile a launch read them through and take the
   * link of their card, `null` without one: an older run's value from the launch log goes, which `syncTaskSources`
   * never clears. Only rows already there: a task without sessions needs none.
   */
  async syncOwnedTasks(owned: ReadonlyMap<string, string | null>): Promise<number> {
    if (owned.size === 0) return 0
    const result = await this.client.query(
      `update tasks t set profile_id = null, url = x.url
       from jsonb_to_recordset($1::jsonb) as x(task text, url text)
       where t.task = x.task and (t.profile_id is not null or t.url is distinct from x.url)`,
      [JSON.stringify([...owned].map(([task, url]) => ({ task, url })))],
    )
    return result.rowCount ?? 0
  }

  /** The status and the done mark of tasks of other trackers than Huly, from Even Keel's archive (`closedStates`). */
  async syncClosedTasks(states: ClosedState[]): Promise<number> {
    const result = await this.client.query(CLOSED_TASK_STATES, [JSON.stringify(states)])
    return result.rowCount ?? 0
  }

  /** The links of the old ids of built-in tasks to their copies (`TASK_MOVES`, BTN-1076). */
  async syncTaskMoves(moves: TaskMove[]): Promise<void> {
    if (moves.length > 0) await this.client.query(TASK_MOVES, [JSON.stringify(moves)])
  }

  /** The sessions of project chats, no task's (`CHAT_SESSIONS`, BTN-1233). */
  async syncChatSessions(chats: ChatSession[]): Promise<void> {
    if (chats.length > 0) await this.client.query(CHAT_SESSIONS, [JSON.stringify(chats)])
  }

  async fillEfforts(): Promise<number> {
    const result = await this.client.query(MESSAGE_EFFORTS)
    return result.rowCount ?? 0
  }

  async backfillActivity(): Promise<void> {
    if (await this.meta('session_activity') !== null) return
    await this.transaction(async () => {
      await backfillActivity(this.client)
      await this.setMeta('session_activity', new Date().toISOString())
    })
  }

  /**
   * Fills the rows loaded before step 26 for up to `budgetMs`, then resumes at the next run (`leak_inputs_cursor`):
   * 'done' when this run finished it, 'more' when it ran out of time, null when it was over before.
   */
  async backfillLeakInputs(budgetMs = LEAK_INPUTS_BUDGET_MS): Promise<'done' | 'more' | null> {
    return this.backfillSessions('leak_inputs', backfillLeakInputs, budgetMs)
  }

  /** The same for step 27's `session_loads` (BTN-2032), with its own marks `session_loads` and `session_loads_cursor`. */
  async backfillSessionLoads(budgetMs = LEAK_INPUTS_BUDGET_MS): Promise<'done' | 'more' | null> {
    return this.backfillSessions('session_loads', backfillSessionLoads, budgetMs)
  }

  private async backfillSessions(mark: string, step: SessionBackfill, budgetMs: number): Promise<'done' | 'more' | null> {
    if (await this.meta(mark) !== null) return null
    const deadline = Date.now() + budgetMs
    let cursor = await this.meta(`${mark}_cursor`) ?? ''
    for (;;) {
      const batch = { next: null as string | null }
      await this.transaction(async () => {
        batch.next = await step(this.client, cursor)
        if (batch.next === null) await this.setMeta(mark, new Date().toISOString())
        else await this.setMeta(`${mark}_cursor`, batch.next)
      })
      if (batch.next === null) return 'done'
      cursor = batch.next
      if (Date.now() >= deadline) return 'more'
    }
  }

  async fillSessionFolders(): Promise<number> {
    const result = await this.client.query(SESSION_FOLDERS)
    return result.rowCount ?? 0
  }

  async handoffSources(): Promise<Map<string, string>> {
    const result = await this.client.query<{ session_id: string; source: string }>('select session_id, source from handoffs')
    return new Map(result.rows.map((row) => [row.session_id, row.source]))
  }

  /** A snapshot replaces a row rebuilt from transcripts, never the other way round. */
  async addHandoffs(rows: HandoffRow[]): Promise<number> {
    const result = await this.client.query(
      `insert into handoffs (session_id, previous, task, reason, at, source, prompt, note_path, note)
       select x."sessionId", x.previous, x.task, x.reason, nullif(x.at, '')::timestamptz, x.source, x.prompt, x."notePath", x.note
       from jsonb_to_recordset($1::jsonb) as x(
         "sessionId" text, previous text, task text, reason text, at text, source text, prompt text, "notePath" text, note text)
       on conflict (session_id) do update set
         previous = excluded.previous, task = excluded.task, reason = excluded.reason, at = excluded.at, source = excluded.source,
         prompt = excluded.prompt, note_path = excluded.note_path, note = excluded.note
       where handoffs.source <> 'even-keel'`,
      [JSON.stringify(rows.map((row) => ({ ...row, prompt: cleanText(row.prompt), note: row.note === null ? null : cleanText(row.note) })))],
    )
    return result.rowCount ?? 0
  }

  /** The first prompt of sessions without one; a session that has none a day after its last row gets '' and is not read again. */
  async fillPrompts(): Promise<number> {
    const updated = await this.client.query(SESSION_PROMPTS)
    return updated.rowCount ?? 0
  }

  /** The config's prices, by model prefix; the catalogue's rows are left to `syncCataloguePrices`. */
  async syncPrices(prices: Price[]): Promise<void> {
    await this.transaction(async () => {
      await this.client.query(`delete from model_prices where source = 'config' and not (model = any($1::text[]))`, [prices.map((price) => price.model)])
      await this.insertPrices(prices, 'config')
    })
  }

  /** Even Keel's real spends of sessions on their keys (BTN-860): they replace the earlier rows whole. */
  async syncKeySpends(spends: SessionKeySpend[]): Promise<void> {
    await this.transaction(async () => {
      await this.client.query('delete from key_spends')
      await this.client.query(
        `insert into key_spends (session_id, account, usd, shared, first_at, last_at)
         select session_id, account, usd, shared, first_at, last_at
         from jsonb_to_recordset($1::jsonb) as x(session_id text, account text, usd double precision, shared boolean, first_at timestamptz, last_at timestamptz)`,
        [JSON.stringify(spends.map((spend) => ({ session_id: spend.sessionId, account: spend.account, usd: spend.usd, shared: spend.shared, first_at: spend.firstAt, last_at: spend.lastAt })))],
      )
    })
  }

  /** Even Keel's keep-warm pings (BTN-1413): the new ones are added, those Tally holds stay as they are; the count of new ones. */
  async syncWarmPings(pings: StoredWarmPing[]): Promise<number> {
    const result = await this.client.query(
      `insert into warm_pings (session_id, at, machine, account, task, project_id, model, input, cache_write_5m, cache_write_1h, cache_read, output)
       select session_id, at, machine, account, task, project_id, model, input, cache_write_5m, cache_write_1h, cache_read, output
       from jsonb_to_recordset($1::jsonb) as x(session_id text, at timestamptz, machine text, account text, task text, project_id text, model text,
         input bigint, cache_write_5m bigint, cache_write_1h bigint, cache_read bigint, output bigint)
       on conflict (session_id, at) do nothing`,
      [JSON.stringify(pings.map((ping) => ({
        session_id: ping.sessionId, at: ping.at, machine: ping.machine, account: ping.account, task: ping.task, project_id: ping.project, model: ping.model,
        input: ping.input, cache_write_5m: ping.cacheWrite5m, cache_write_1h: ping.cacheWrite1h, cache_read: ping.cacheRead, output: ping.output,
      })))],
    )
    return result.rowCount ?? 0
  }

  /** The stored limit shares computed anew from every row (BTN-1658); reads go on over the previous ones meanwhile. */
  async refreshLimitShares(): Promise<void> {
    await this.client.query(REFRESH_LIMIT_SHARES)
  }

  /** The catalogue's prices, each of one exact `<provider>/<model>`: they replace the catalogue's earlier rows. */
  async syncCataloguePrices(prices: Price[]): Promise<void> {
    await this.transaction(async () => {
      await this.client.query(`delete from model_prices where source = 'catalogue'`)
      await this.insertPrices(prices, 'catalogue')
    })
  }

  /** The models of responses that no config price covers, with their provider, left out of `unpriced` (exact names). */
  async catalogueWanted(unpriced: string[]): Promise<CatalogueModel[]> {
    const result = await this.client.query<CatalogueModel>(
      `select distinct m.provider, m.model from messages m
       where m.provider is not null and m.model is not null and not (m.model = any($1::text[]))
         and not exists (select 1 from model_prices p where p.source = 'config' and starts_with(price_key(m.model), p.model))
       order by m.provider, m.model`,
      [unpriced],
    )
    return result.rows
  }

  private async insertPrices(prices: Price[], source: 'config' | 'catalogue'): Promise<void> {
    await this.upsert(
      `insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h,
         long_over, long_input, long_output, long_cache_read, long_cache_write_5m, long_cache_write_1h, source)
       select * from jsonb_to_recordset($1::jsonb) as x(
         model text, input numeric, output numeric, cache_read numeric, cache_write_5m numeric, cache_write_1h numeric,
         long_over bigint, long_input numeric, long_output numeric, long_cache_read numeric,
         long_cache_write_5m numeric, long_cache_write_1h numeric, source text)
       on conflict (source, model) do update set
         input = excluded.input, output = excluded.output, cache_read = excluded.cache_read,
         cache_write_5m = excluded.cache_write_5m, cache_write_1h = excluded.cache_write_1h,
         long_over = excluded.long_over, long_input = excluded.long_input, long_output = excluded.long_output,
         long_cache_read = excluded.long_cache_read, long_cache_write_5m = excluded.long_cache_write_5m,
         long_cache_write_1h = excluded.long_cache_write_1h`,
      prices.map(({ longPrompt, ...price }) => ({
        ...price,
        longOver: longPrompt?.over ?? null,
        longInput: longPrompt?.input ?? null,
        longOutput: longPrompt?.output ?? null,
        longCacheRead: longPrompt?.cacheRead ?? null,
        longCacheWrite5m: longPrompt?.cacheWrite5m ?? null,
        longCacheWrite1h: longPrompt?.cacheWrite1h ?? null,
        source,
      })),
    )
  }

  async addSnapshots(snapshots: Snapshot[]): Promise<number> {
    const result = await this.client.query(
      `insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source)
       select account, "window", observed_at, used_percentage, resets_at, source
       from jsonb_to_recordset($1::jsonb) as x(
         account text, "window" text, observed_at timestamptz, used_percentage real, resets_at timestamptz, source text)
       on conflict do nothing`,
      [JSON.stringify(snapshots.map(snake))],
    )
    return result.rowCount ?? 0
  }

  async unpricedModels(): Promise<string[]> {
    const result = await this.client.query<{ model: string }>(
      `select distinct model from message_costs where price_model is null and model is not null order by model`,
    )
    return result.rows.map((row) => row.model)
  }

  async signStates(): Promise<SignState[]> {
    const result = await this.client.query(
      `select s.session_id, s.last_at, s.launch_reason, g.last_at as signed_at, g.key
       from sessions s left join sign_sessions g on g.session_id = s.session_id`,
    )
    return result.rows.map((row) => ({
      sessionId: row.session_id,
      lastAt: (row.last_at as Date | null)?.toISOString() ?? null,
      launchReason: row.launch_reason,
      signedAt: (row.signed_at as Date | null)?.toISOString() ?? null,
      key: row.key,
    }))
  }

  async sessionEntries(sessionId: string): Promise<TranscriptEntry[]> {
    const result = await this.client.query<{ uuid: string; event: TranscriptEntry }>(
      'select uuid, event from session_activity where session_id = $1 order by at, uuid',
      [sessionId],
    )
    return result.rows.map(({ uuid, event }) => ({ ...event, uuid }))
  }

  async writeSigns(sessionId: string, lastAt: string | null, key: string, signs: Sign[], spans: Span[]): Promise<void> {
    await this.transaction(async () => {
      await this.client.query('delete from signs where session_id = $1', [sessionId])
      await this.client.query('delete from spans where session_id = $1', [sessionId])
      await this.upsert(
        `insert into signs
         select * from jsonb_to_recordset($1::jsonb) as x(
           session_id text, agent_id text, kind text, from_uuid text, to_uuid text,
           from_at timestamptz, to_at timestamptz, count int, detail text)
         on conflict do nothing`,
        signs.map((sign) => ({ sessionId, ...sign, agentId: sign.agentId ?? '' })),
      )
      await this.upsert(
        `insert into spans
         select id, session_id, agent_id, from_uuid, to_uuid, from_at, to_at,
           array(select jsonb_array_elements_text(kinds))
         from jsonb_to_recordset($1::jsonb) as x(
           id text, session_id text, agent_id text, from_uuid text, to_uuid text,
           from_at timestamptz, to_at timestamptz, kinds jsonb)
         on conflict (id) do nothing`,
        spans.map((span) => ({ ...span, agentId: span.agentId ?? '' })),
      )
      await this.client.query(
        `insert into sign_sessions (session_id, last_at, key) values ($1, $2, $3)
         on conflict (session_id) do update set last_at = excluded.last_at, key = excluded.key`,
        [sessionId, lastAt, key],
      )
    })
  }

  async turnStates(): Promise<SignState[]> {
    const result = await this.client.query(
      `select s.session_id, s.last_at, s.launch_reason, g.last_at as signed_at, g.key
       from sessions s left join turn_sessions g on g.session_id = s.session_id`,
    )
    return result.rows.map((row) => ({
      sessionId: row.session_id,
      lastAt: (row.last_at as Date | null)?.toISOString() ?? null,
      launchReason: row.launch_reason,
      signedAt: (row.signed_at as Date | null)?.toISOString() ?? null,
      key: row.key,
    }))
  }

  async writeTurns(sessionId: string, lastAt: string | null, key: string, turns: Turn[]): Promise<void> {
    await this.transaction(async () => {
      await this.client.query('delete from turns where session_id = $1', [sessionId])
      await this.upsert(
        `insert into turns (session_id, start_uuid, start, started_at, ended_at, replies, ask_s, limited, cli_s)
         select session_id, start_uuid, start, started_at, ended_at, replies, ask_seconds, limited, cli_seconds
         from jsonb_to_recordset($1::jsonb) as x(
           session_id text, start_uuid text, start text, started_at timestamptz, ended_at timestamptz,
           replies int, ask_seconds numeric, limited boolean, cli_seconds numeric)
         on conflict do nothing`,
        turns.map((turn) => ({ sessionId, ...turn })),
      )
      await this.client.query(
        `insert into turn_sessions (session_id, last_at, key) values ($1, $2, $3)
         on conflict (session_id) do update set last_at = excluded.last_at, key = excluded.key`,
        [sessionId, lastAt, key],
      )
    })
  }

  async stepStates(): Promise<(SignState & { project: string | null })[]> {
    const result = await this.client.query(
      `select s.session_id, s.last_at, s.launch_reason, s.project, g.last_at as signed_at, g.key
       from sessions s left join step_sessions g on g.session_id = s.session_id`,
    )
    return result.rows.map((row) => ({
      sessionId: row.session_id,
      lastAt: (row.last_at as Date | null)?.toISOString() ?? null,
      launchReason: row.launch_reason,
      project: row.project,
      signedAt: (row.signed_at as Date | null)?.toISOString() ?? null,
      key: row.key,
    }))
  }

  async writeSteps(sessionId: string, lastAt: string | null, key: string, runs: StepRun[]): Promise<void> {
    await this.transaction(async () => {
      await this.client.query('delete from step_runs where session_id = $1', [sessionId])
      await this.upsert(
        `insert into step_runs (tool_use_id, session_id, agent_id, step, signature, command, started_at, ended_at, seconds,
           mode, end_by, outcome, place, polls)
         select tool_use_id, session_id, agent_id, step, signature, command, started_at, ended_at, seconds,
           mode, end_by, outcome, place, polls
         from jsonb_to_recordset($1::jsonb) as x(
           tool_use_id text, session_id text, agent_id text, step text, signature text, command text,
           started_at timestamptz, ended_at timestamptz, seconds numeric, mode text, end_by text, outcome text,
           place text, polls int)
         on conflict (tool_use_id) do nothing`,
        runs.map((run) => ({ sessionId, ...run, agentId: run.agentId ?? '' })),
      )
      await this.client.query(
        `insert into step_sessions (session_id, last_at, key) values ($1, $2, $3)
         on conflict (session_id) do update set last_at = excluded.last_at, key = excluded.key`,
        [sessionId, lastAt, key],
      )
    })
  }

  async staleTasks(maxAgeMinutes: number): Promise<string[]> {
    const result = await this.client.query<{ task: string }>(
      `select distinct st.task from session_tasks st left join tasks t on t.task = st.task
       where st.task is not null
         and (t.task is null or t.fetched_at < now() - make_interval(mins => $1) or (t.title is not null and t.priority is null))
       order by st.task`,
      [maxAgeMinutes],
    )
    return result.rows.map((row) => row.task)
  }

  async writeTasks(asked: string[], records: TaskRecord[]): Promise<void> {
    const found = new Set(records.map((record) => record.task))
    const missing = asked
      .filter((task) => !found.has(task))
      .map((task) => ({
        task, title: null, status: null, labels: [], related: [], priority: null, estimateH: null, component: null, milestone: null, done: null, createdAt: null,
      }))
    await this.upsert(
      `insert into tasks (task, title, status, labels, related, priority, estimate_h, component, milestone, done, created_at, fetched_at)
       select task, title, status, array(select jsonb_array_elements_text(labels)), array(select jsonb_array_elements_text(related)),
         priority, estimate_h, component, milestone, done, created_at, now()
       from jsonb_to_recordset($1::jsonb) as x(
         task text, title text, status text, labels jsonb, related jsonb, priority text, estimate_h numeric, component text, milestone text, done boolean,
         created_at timestamptz)
       on conflict (task) do update set
         title = coalesce(excluded.title, tasks.title), status = coalesce(excluded.status, tasks.status),
         labels = case when excluded.title is null then tasks.labels else excluded.labels end,
         related = case when excluded.title is null then tasks.related else excluded.related end,
         priority = case when excluded.title is null then tasks.priority else excluded.priority end,
         estimate_h = case when excluded.title is null then tasks.estimate_h else excluded.estimate_h end,
         component = case when excluded.title is null then tasks.component else excluded.component end,
         milestone = case when excluded.title is null then tasks.milestone else excluded.milestone end,
         done = case when excluded.title is null then tasks.done else excluded.done end,
         created_at = coalesce(excluded.created_at, tasks.created_at),
         fetched_at = excluded.fetched_at`,
      [...records, ...missing],
    )
  }

  async pendingReports(since: string, idleMinutes: number): Promise<TimeReport[]> {
    const result = await this.client.query(
      `select t.task, round(tt.active_s / 3600, 2) as hours, tt.last_at
       from tasks t join task_times tt on tt.task = t.task
       where t.done and t.reported_at is null and tt.active_s >= 60
         and tt.first_at >= $1::date and tt.last_at < now() - make_interval(mins => $2)
       order by tt.last_at`,
      [since, idleMinutes],
    )
    return result.rows.map((row) => ({ task: row.task, hours: Number(row.hours), date: (row.last_at as Date).toISOString() }))
  }

  /** Hours `null` — the tracker refuses time for the task: it needs no report and is not asked for again. */
  async markReported(reported: ReadonlyMap<string, number | null>): Promise<void> {
    if (reported.size === 0) return
    await this.client.query(
      `update tasks t set reported_h = x.hours, reported_at = now()
       from jsonb_to_recordset($1::jsonb) as x(task text, hours numeric)
       where t.task = x.task`,
      [JSON.stringify([...reported].map(([task, hours]) => ({ task, hours })))],
    )
  }

  pendingSpans(settings: ClassifySettings): Promise<PendingSpan[]> {
    return pendingSpans(this.client, settings)
  }

  writeReason(span: PendingSpan, reason: SpanReason, costs: MessageRow[]): Promise<void> {
    return writeReason(this.client, (work) => this.transaction(work), span, reason, costs)
  }

  writeLlmCosts(costs: MessageRow[]): Promise<void> {
    return writeLlmCosts(this.client, costs)
  }

  async close(): Promise<void> {
    await this.client.end()
  }

  private async upsert(sql: string, rows: Map<string, object> | object[]): Promise<void> {
    const list = Array.isArray(rows) ? rows : [...rows.values()]
    if (list.length === 0) return
    await this.client.query(sql, [JSON.stringify(list.map(snake))])
  }

  private async transaction(work: () => Promise<void>): Promise<void> {
    await this.client.query('begin')
    try {
      await work()
      await this.client.query('commit')
    } catch (error) {
      await this.client.query('rollback')
      throw error
    }
  }
}

function snake(row: object): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    result[key.replace(/([a-z])([A-Z0-9])/g, '$1_$2').toLowerCase()] = value
  }
  return result
}
