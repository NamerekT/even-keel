import { DbBase, snake } from './db-base.js'
import type { RuleChange, VersionSource } from './rule-changes.js'
import type { ImportRow } from './rule-imports.js'
import type { RuleRows } from './rule-parse.js'
import { REPAIR_GLOBAL_RULE_SNAPSHOTS } from './rule-repair.js'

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

/** The rule versions' part of `TallyDb`: rule texts, sightings, snapshots, changes and imports. */
export abstract class RuleStore extends DbBase {
  async writeRules(rows: RuleRows): Promise<void> {
    await this.transaction(() => this.writeRuleRows(rows))
  }

  protected async writeRuleRows(rows: RuleRows): Promise<void> {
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
       -- A shell edit is stored before its result: its size may come with a later chunk.
       on conflict (tool_use_id) do update set added = excluded.added, removed = excluded.removed
       where rule_edits.removed is null and excluded.removed is not null`,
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
}
