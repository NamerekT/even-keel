import { asNotice, type Notice } from '../notice/notice.js'
import { insertList, inTransaction, replaceRows, type Db, type Queryable } from '../storage/database.js'
import { isRecord } from '../storage/projects.js'
import { PRIORITIES, type TaskMilestone, type TaskPriority } from '../tracker/model.js'
import type { PostedQuestion } from '../tracker/questions.js'
import { emptyChainState, type ActiveChain, type ChainState, type CurrentTask, type LaunchEntry, type Leftover } from './dispatcher.js'

/** The database names a project by its id, as the running service does (BTN-271). */
export async function loadChainState(db: Queryable): Promise<ChainState> {
  return chainStateOf(await readChainRecord(db), 'the chain state')
}

/**
 * The chain state of a stored record — the database's, or a `state/chain.json` of v0.1 being imported. `where` names
 * the record in the error of a damaged one.
 */
export function chainStateOf(parsed: unknown, where: string): ChainState {
  const { version: _, ...stored } = isRecord(parsed) ? parsed : {}
  const state = stored as Omit<Partial<ChainState>, 'active'> & { active?: unknown }
  const chains = activeOf(state.active)
  const valid = chains !== undefined && Array.isArray(state.queue) && typeof state.orders === 'object' && state.orders !== null
  if (!valid) throw new Error(`chain: ${where} is damaged; fix or delete it`)
  const active = chains.map((chain) => ({ ...chain, current: settled(chain.current), error: noticeOrNull(chain.error) }))
  return {
    active,
    queue: state.queue!,
    orders: state.orders!,
    skipped: state.skipped ?? {},
    leftovers: leftoversOf(state.leftovers),
    released: state.released ?? {},
    shelved: state.shelved ?? {},
    unattended: state.unattended === true,
    trimTools: state.trimTools !== false,
    ci: state.ci ?? {},
    reviews: state.reviews ?? {},
    landings: state.landings ?? {},
    stops: state.stops ?? {},
    branchChecks: state.branchChecks ?? {},
  }
}

// Before BTN-67 one chain ran at a time and `active` was that chain or null.
function activeOf(raw: unknown): ActiveChain[] | undefined {
  const chains = raw === null ? [] : Array.isArray(raw) ? raw : [raw]
  const valid = chains.every((chain) => typeof chain === 'object' && chain !== null && typeof (chain as ActiveChain).project === 'string')
  return valid ? (chains as ActiveChain[]) : undefined
}

// A start cut short by a service restart is not running any more; a move of a running session is kept for the
// chain to see through (`Handovers.recover`).
function settled(current: CurrentTask | null | undefined): CurrentTask | null {
  if (current == null) return null
  if (current.sessionId !== null && current.move !== undefined) return current
  const { starting: _, answering: __, move: ___, reply: ____, ask: _____, ...rest } = current
  return rest
}

// Before BTN-62 the pause reason and the leftovers were English strings; they are kept and shown as they are.
function noticeOrNull(value: unknown): Notice | null {
  return value === null || value === undefined ? null : asNotice(value)
}

function leftoversOf(stored: Record<string, unknown[]> | undefined): Record<string, Leftover[]> {
  const result: Record<string, Leftover[]> = {}
  for (const [project, list] of Object.entries(stored ?? {})) {
    result[project] = list.map((entry) => {
      const { task, at, notice, text } = entry as Partial<Leftover> & { text?: unknown }
      return { task: String(task), at: String(at), notice: asNotice(notice ?? text) }
    })
  }
  return result
}

/** Starts its write at the call: see `Writes`. */
export function saveChainState(db: Db, state: ChainState): Promise<void> {
  return writeChainRecord(db, state)
}

const LISTS = ['orders', 'skipped', 'leftovers', 'released', 'shelved', 'ci', 'reviews', 'landings', 'stops', 'branchChecks'] as const

/**
 * The chain state as stored, projects by id. The switches are Even Keel's setting rows since BTN-199, written by the
 * settings' writer, not by `writeChainRecord`; they are read here for the v0.1 `chain.json` of the export.
 */
async function readChainRecord(db: Queryable): Promise<Record<string, unknown>> {
  const { rows: flags } = await db.query<{ key: string; value: string }>(
    "select key, value from setting_values where key in ('unattended', 'trimTools') and project_id is null and qualifier = ''",
  )
  const record: Record<string, unknown> = Object.fromEntries(flags.map(({ key, value }) => [key, JSON.parse(value)]))
  const { rows: chains } = await db.query<{ project_id: string; chain: string }>('select project_id, chain from chains order by position')
  record.active = chains.map(({ project_id, chain }) => ({ project: project_id, ...(JSON.parse(chain) as object) }))
  record.queue = (await db.query<{ project_id: string }>('select project_id from chain_queue order by position')).rows.map((row) => row.project_id)
  for (const list of LISTS) record[list] = {}
  const { rows } = await db.query<{ project_id: string; list: (typeof LISTS)[number]; value: string }>('select project_id, list, value from chain_lists order by list, project_id')
  for (const { project_id, list, value } of rows) (record[list] as Record<string, unknown>)[project_id] = JSON.parse(value)
  return record
}

/**
 * Writes the whole chain state but its switches (`readChainRecord`), projects by id, in place of the stored one;
 * only the rows that differ from the stored ones are rewritten (`replaceRows`).
 */
export function writeChainRecord(db: Db, state: ChainState): Promise<void> {
  return inTransaction(db, async (tx) => {
    await replaceRows(tx, 'chains', ['position'], ['project_id', 'chain'], state.active.map(({ project, ...rest }, position) => ({ position, project_id: project, chain: JSON.stringify(rest) })))
    await replaceRows(tx, 'chain_queue', ['position'], ['project_id'], state.queue.map((project, position) => ({ position, project_id: project })))
    await replaceRows(
      tx,
      'chain_lists',
      ['project_id', 'list'],
      ['value'],
      LISTS.flatMap((list) => Object.entries(state[list] as Record<string, unknown>).map(([project, value]) => ({ project_id: project, list, value: JSON.stringify(value) }))),
    )
  })
}

export async function appendLaunch(db: Db, entry: LaunchEntry): Promise<void> {
  const { at, project, task, sessionId, reason, ...extra } = entry
  await db.query('insert into launches (at, project_id, task, session_id, reason, extra) values ($1, $2, $3, $4, $5, $6)', [
    at,
    project,
    task,
    sessionId,
    reason ?? null,
    JSON.stringify(extra),
  ])
}

/** Deletes what the chain kept of a project gone without a trace (the demo's, BTN-776): launches, closed tasks, merge marks, task runs, exports, machines, handoff notes, memory, chats, leak choices, asked secrets, the hint of a local site, the sites kept signed in, people's roles, reports. */
export function forgetProjectRows(db: Db, project: string): Promise<void> {
  return inTransaction(db, async (tx) => {
    for (const table of ['launches', 'closed_tasks', 'merge_closes', 'task_runs', 'run_label_imports', 'tracker_exports', 'tracker_export_tasks', 'tracker_transfers', 'tracker_imports', 'tracker_import_tasks', 'project_machines', 'machine_tasks', 'task_moves', 'handoff_notes', 'memory_records', 'chats', 'chat_choices', 'leak_choices', 'asked_secrets', 'builtin_former_names', 'site_offers', 'browser_kept_sites', 'project_roles', 'report_tasks', 'work_spans', 'limit_waits', 'reports', 'report_marks']) {
      await tx.query(`delete from ${table} where project_id = $1`, [project])
    }
  })
}

export async function readLaunches(db: Queryable): Promise<LaunchEntry[]> {
  const { rows } = await db.query<{
    at: string
    project_id: string
    task: string
    session_id: string
    reason: string | null
    extra: string
  }>('select at, project_id, task, session_id, reason, extra from launches order by id')
  return rows.map((row) => ({
    at: row.at,
    project: row.project_id,
    task: row.task,
    sessionId: row.session_id,
    ...(row.reason === null ? {} : { reason: row.reason as LaunchEntry['reason'] }),
    ...(JSON.parse(row.extra) as Partial<LaunchEntry>),
  }))
}

/** The questions Even Keel posted to the tracker. */
export async function loadQuestions(db: Queryable): Promise<PostedQuestion[]> {
  const { rows } = await db.query<{
    task: string
    session_id: string
    ask: string
    comment: string
    done: boolean
  }>('select task, session_id, ask, comment, done from questions order by position')
  return rows.map((row) => ({ task: row.task, sessionId: row.session_id, ask: row.ask, comment: row.comment, ...(row.done ? { done: true } : {}) }))
}

export function saveQuestions(db: Db, questions: PostedQuestion[]): Promise<void> {
  return inTransaction(db, async (tx) => {
    await tx.query('delete from questions')
    await insertList(
      tx,
      'questions',
      questions.map((question, position) => ({ position, task: question.task, session_id: question.sessionId, ask: question.ask, comment: question.comment, done: question.done === true })),
    )
  })
}

/** A task of the tracker the chain ran and saw closed: kept after the tracker forgets it or the project goes. */
export interface ClosedTask {
  project: string
  task: string
  tracker: string
  title: string
  url: string | null
  closedAt: string
  /** The tracker profile the task was read through (BTN-66); `null` — none, or archived before profiles were kept. */
  profile: string | null
  /** The name of the status the tracker last gave; `null` — archived before statuses were kept. */
  status: string | null
  /**
   * The milestone, priority and labels the tracker last gave (BTN-1588): the page groups the task by them once the read
   * no longer gives it. `null` — archived before they were kept: no milestone, no priority, no labels.
   */
  milestone: TaskMilestone | null
  priority: TaskPriority | null
  labels: string[] | null
}

/** A task closed again after a reopen keeps the latest title and time. */
export async function saveClosedTask(db: Db, closed: ClosedTask): Promise<void> {
  await db.query(
    `insert into closed_tasks (project_id, task, tracker, title, url, closed_at, profile_id, status, milestone, priority, labels)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (project_id, task) do update set tracker = excluded.tracker, title = excluded.title, url = excluded.url, closed_at = excluded.closed_at,
       profile_id = excluded.profile_id, status = excluded.status, milestone = excluded.milestone, priority = excluded.priority, labels = excluded.labels`,
    [
      closed.project, closed.task, closed.tracker, closed.title, closed.url, closed.closedAt, closed.profile, closed.status,
      closed.milestone === null ? null : JSON.stringify(closed.milestone), closed.priority, closed.labels === null ? null : JSON.stringify(closed.labels),
    ],
  )
}

/** Every column by `*`: the frozen samples of versions before step 85 (BTN-1588) are read through it too, without its three. */
export async function closedTasks(db: Queryable): Promise<ClosedTask[]> {
  const { rows } = await db.query<{
    project_id: string
    task: string
    tracker: string
    title: string
    url: string | null
    closed_at: string
    profile_id: string | null
    status: string | null
    milestone?: string | null
    priority?: string | null
    labels?: string | null
  }>('select * from closed_tasks order by closed_at, project_id, task')
  return rows.map((row) => ({
    project: row.project_id,
    task: row.task,
    tracker: row.tracker,
    title: row.title,
    url: row.url,
    closedAt: row.closed_at,
    profile: row.profile_id,
    status: row.status,
    milestone: milestoneOf(row.milestone ?? null),
    priority: PRIORITIES.find((each) => each === row.priority) ?? null,
    labels: labelsOf(row.labels ?? null),
  }))
}

function milestoneOf(text: string | null): TaskMilestone | null {
  const value: unknown = text === null ? null : JSON.parse(text)
  if (!isRecord(value) || typeof value.label !== 'string') return null
  const order = value.trackerOrder
  return {
    label: value.label,
    targetDate: typeof value.targetDate === 'number' ? value.targetDate : null,
    ...(isRecord(order) && typeof order.source === 'string' && typeof order.value === 'number' ? { trackerOrder: { source: order.source, value: order.value } } : {}),
  }
}

function labelsOf(text: string | null): string[] | null {
  const value: unknown = text === null ? null : JSON.parse(text)
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : null
}
