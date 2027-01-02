import type { Notice } from '../notice/notice.js'
import { inTransaction, type Db, type Queryable } from '../storage/database.js'
import type { TaskMoved, TaskRef } from '../tracker/card.js'
import type { ExportLog, ExportPlan, ExportRow, ExportStage, ExportTargetFields } from '../tracker/export.js'
import type { WriteLog } from '../tracker/pace.js'
import type { TransferCheck } from '../tracker/transfer-check.js'
import { parseTaskId } from '../tracker/model.js'
import type { FoundTask } from '../tracker/search.js'
import { builtinStatus } from './model.js'

export type { ExportTargetFields }

export interface ExportHeader extends ExportTargetFields {
  startedAt: string
  /** `null` — not finished. */
  finishedAt: string | null
  /** The project's key when the copy began. */
  sourceKey: string | null
  /** The plan as the person saw it at the start (BTN-1291); `null` — a copy begun before it was kept. */
  plan: ExportPlan | null
  /** The check after the last run; `null` — none yet. */
  checked: TransferCheck | null
  /** Why the last run stopped (step 73); `null` — it did not: an unfinished copy goes on at the service's start. */
  failed: Notice | null
}

/** The copy of each built-in project in the state database (step 49): its target and each task's progress. */
export class ExportRecords {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async header(project: string): Promise<ExportHeader | null> {
    const { rows } = await this.db.query<{
      profile: string
      place: string
      key: string
      started_at: string
      finished_at: string | null
      history_summary: boolean | null
      closed_tasks: boolean | null
      source_key: string | null
      plan: string | null
      checked: string | null
      failed: string | null
    }>('select profile, place, key, started_at, finished_at, history_summary, closed_tasks, source_key, plan, checked, failed from tracker_exports where project_id = $1', [project])
    const row = rows[0]
    if (row === undefined) return null
    return {
      profile: row.profile,
      place: row.place,
      key: row.key,
      history: row.history_summary === true,
      closed: row.closed_tasks === true,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      sourceKey: row.source_key,
      plan: row.plan === null ? null : (JSON.parse(row.plan) as ExportPlan),
      checked: row.checked === null ? null : (JSON.parse(row.checked) as TransferCheck),
      failed: row.failed === null ? null : (JSON.parse(row.failed) as Notice),
    }
  }

  /** The copies' writes into the tracker of a profile (step 112), whichever project made them: the limit is the token's. */
  writeLog(profile: string): WriteLog {
    return {
      after: async (since) => {
        const { rows } = await this.db.query<{ at: string | number }>('select at from tracker_writes where profile = $1 and at > $2 order by at', [profile, since])
        return rows.map((row) => Number(row.at))
      },
      add: async (at, since) => {
        await this.db.query('with gone as (delete from tracker_writes where profile = $1 and at <= $3) insert into tracker_writes (profile, at) values ($1, $2)', [profile, at, since])
      },
    }
  }

  /** The projects whose copy is not finished and did not stop on a failure: a restart broke them off. */
  async unfinished(): Promise<string[]> {
    const { rows } = await this.db.query<{ project_id: string }>(
      'select project_id from tracker_exports where finished_at is null and failed is null order by started_at',
    )
    return rows.map((row) => row.project_id)
  }

  /** `null` — the run goes on or ended well. */
  async saveFailed(project: string, failed: Notice | null): Promise<void> {
    await this.db.query('update tracker_exports set failed = $2 where project_id = $1', [project, failed === null ? null : JSON.stringify(failed)])
  }

  async savePlan(project: string, plan: ExportPlan): Promise<void> {
    await this.db.query('update tracker_exports set plan = $2 where project_id = $1', [project, JSON.stringify(plan)])
  }

  /** `null` — the last count failed: no check to switch by. */
  async saveCheck(project: string, check: TransferCheck | null): Promise<void> {
    await this.db.query('update tracker_exports set checked = $2 where project_id = $1', [project, check === null ? null : JSON.stringify(check)])
  }

  /**
   * Starts the copy to `target`, dropping the progress of an earlier target: the caller refuses that once a task was
   * created. The project's key now is kept as `source_key`, the prefix of its old ids once the switch rekeys it.
   */
  begin(project: string, target: ExportTargetFields): Promise<void> {
    return inTransaction(this.db, async (tx) => {
      await tx.query('delete from tracker_export_tasks where project_id = $1', [project])
      await tx.query(
        `insert into tracker_exports (project_id, profile, place, key, started_at, finished_at, source_key, history_summary, closed_tasks)
           values ($1, $2, $3, $4, $5, null, (select key from projects where id = $1), $6, $7)
           on conflict (project_id) do update set profile = excluded.profile, place = excluded.place, key = excluded.key,
             started_at = excluded.started_at, finished_at = null, source_key = excluded.source_key, history_summary = excluded.history_summary,
             closed_tasks = excluded.closed_tasks, plan = null, checked = null, failed = null`,
        [project, target.profile, target.place, target.key, this.now().toISOString(), target.history ?? false, target.closed ?? false],
      )
    })
  }

  /** A finished copy goes on to the same target, for the tasks filed since: its rows stay. */
  async reopen(project: string): Promise<void> {
    await this.db.query('update tracker_exports set finished_at = null where project_id = $1', [project])
  }

  async finish(project: string): Promise<void> {
    await this.db.query('update tracker_exports set finished_at = $2 where project_id = $1', [project, this.now().toISOString()])
  }

  rows(project: string): Promise<ExportRow[]> {
    return exportRows(this.db, project)
  }

  log(project: string): ExportLog {
    return {
      rows: () => this.rows(project),
      save: async (row) => {
        await this.db.query(
          `insert into tracker_export_tasks (project_id, task_id, number, new_key, url, stage, marker, done, at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             on conflict (project_id, task_id) do update set number = excluded.number, new_key = excluded.new_key, url = excluded.url,
               stage = excluded.stage, marker = excluded.marker, done = excluded.done, at = excluded.at`,
          [project, row.ref, row.number, row.key, row.url, row.stage, row.marker, row.done, this.now().toISOString()],
        )
      },
    }
  }
}

/**
 * The copied tasks of the projects by `<project> <number>`: the new task of each one whose copy is through (BTN-1075),
 * for the page's search and a card's links, which still show the old task.
 */
export async function movedTasks(db: Queryable, projects: readonly string[]): Promise<Map<string, TaskMoved>> {
  if (projects.length === 0) return new Map()
  const { rows } = await db.query<{ project_id: string; number: number; new_key: string; url: string | null }>(
    `select project_id, number, new_key, url from tracker_export_tasks where project_id = any($1) and stage = 'marked' and new_key is not null`,
    [[...projects]],
  )
  return new Map(rows.map((row) => [movedName(row.project_id, row.number), { key: row.new_key, url: row.url }]))
}

export const movedName = (project: string, number: number): string => `${project} ${number}`

export function withMoved(ref: TaskRef, moved: TaskMoved | undefined): TaskRef {
  return moved === undefined ? ref : { ...ref, moved }
}

/**
 * The copied task whose old id `text` is, in the projects of `keys` (project → its key), whatever tracker the project is
 * on now (BTN-2085): the search bar finds it by the old id and shows the new one.
 */
export async function movedByOldId(db: Queryable, text: string, keys: Readonly<Record<string, string>>): Promise<FoundTask[]> {
  const parsed = parseTaskId(text.trim().toUpperCase())
  if (parsed === null) return []
  const projects = Object.entries(keys).flatMap(([project, key]) => (key === parsed.project ? [project] : []))
  if (projects.length === 0) return []
  const { rows } = await db.query<{ project_id: string; new_key: string; url: string | null; title: string; status: string; milestone: string | null }>(
    `select e.project_id, e.new_key, e.url, t.title, t.status, m.name as milestone from tracker_export_tasks e
       join builtin_tasks t on t.project_id = e.project_id and t.number = e.number
       left join builtin_milestones m on m.id = t.milestone_id
       where e.project_id = any($1) and e.number = $2 and e.stage = 'marked' and e.new_key is not null`,
    [projects, parsed.number],
  )
  return rows.map((row) => ({
    project: row.project_id,
    id: `${parsed.project}-${parsed.number}`,
    title: row.title,
    status: builtinStatus(row.status) ?? { name: row.status, category: 'ToDo' },
    milestone: row.milestone,
    moved: { key: row.new_key, url: row.url },
  }))
}

/** The project's copied tasks by number: the old task's new key, for the switch (#2) and Tally (#4). */
export async function exportRows(db: Queryable, project: string): Promise<ExportRow[]> {
  const { rows } = await db.query<{ task_id: string; number: number; new_key: string | null; url: string | null; stage: ExportStage; marker: string | null; done: number }>(
    'select task_id, number, new_key, url, stage, marker, done from tracker_export_tasks where project_id = $1 order by number',
    [project],
  )
  return rows.map((row) => ({ ref: row.task_id, number: row.number, key: row.new_key, url: row.url, stage: row.stage, marker: row.marker, done: row.done }))
}
