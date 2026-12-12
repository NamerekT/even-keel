import type { Queryable } from '../storage/database.js'
import { taskRun, type StoredRun } from './runs.js'

interface RunRow {
  project_id: string
  task: string
  profile: string | null
  provider: string | null
  model: string | null
  effort: string | null
  context_window: number | null
  prompt: string | null
  account_provider: string | null
  account: string | null
  machines: string | null
}

export async function loadTaskRuns(db: Queryable): Promise<StoredRun[]> {
  const { rows } = await db.query<RunRow>(
    'select project_id, task, profile, provider, model, effort, context_window, prompt, account_provider, account, machines from task_runs order by project_id, task',
  )
  return rows.map((row) => {
    const machines = row.machines === null ? [] : (JSON.parse(row.machines) as string[])
    const { profile, provider, model, effort, prompt } = row
    const account = row.account_provider === null || row.account === null ? null : { provider: row.account_provider, key: row.account }
    return { project: row.project_id, task: row.task, ...taskRun({ profile, provider, model, effort, window: row.context_window, prompt, account }), ...(machines.length > 0 && { machines }) }
  })
}

/** Starts its write at the call: see `Writes`. */
export async function saveTaskRun(db: Queryable, run: StoredRun): Promise<void> {
  const machines = run.machines === undefined || run.machines.length === 0 ? null : JSON.stringify(run.machines)
  await db.query(
    `insert into task_runs (project_id, task, profile, provider, model, effort, context_window, prompt, account_provider, account, machines)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (project_id, task) do update set profile = excluded.profile, provider = excluded.provider, model = excluded.model,
         effort = excluded.effort, context_window = excluded.context_window, prompt = excluded.prompt,
         account_provider = excluded.account_provider, account = excluded.account, machines = excluded.machines`,
    [run.project, run.task, run.profile, run.provider, run.model, run.effort, run.window, run.prompt, run.account?.provider ?? null, run.account?.key ?? null, machines],
  )
}

export async function dropTaskRun(db: Queryable, project: string, task: string): Promise<void> {
  await db.query('delete from task_runs where project_id = $1 and task = $2', [project, task])
}

/** The projects whose run labels are still to be moved into runs. */
export async function loadRunImports(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ project_id: string }>('select project_id from run_label_imports order by project_id')
  return rows.map((row) => row.project_id)
}

export async function dropRunImport(db: Queryable, project: string): Promise<void> {
  await db.query('delete from run_label_imports where project_id = $1', [project])
}
