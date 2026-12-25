import { randomUUID } from 'node:crypto'
import type { TaskLines } from '../git/types.js'
import { inTransaction, type Db } from '../storage/database.js'
import type { Arrival } from './schedule.js'
import { coversDate, isTaskKey } from './find.js'
import type { LimitSample } from './limits.js'
import type { Report, ReportData, ReportKind, ReportList, ReportPage, ReportPageQuery, ReportRow } from './model.js'
import { REPORT_ROWS, reportId } from './model.js'

/** The rows a page of the archive brings. */
const PAGE_ROWS = 40

export interface ClosedRecord {
  project: string
  task: string
  title: string
  closedAt: number
  /** The machine it ran on; `null` — the hub's own. */
  machine: string | null
  lines: TaskLines | null
  /** Its machine is off the link: the lines come once it is back and has cleaned up. */
  pending: boolean
}

export interface LimitWait {
  project: string
  /** `''` — the hub's own. */
  machine: string
  account: string
  from: number
  to: number
}

export type Stretch = [from: number, to: number]

interface ReportRecord {
  id: string
  project_id: string
  kind: ReportKind
  from_ms: number | string
  to_ms: number | string
  zone: string
  made_at: number | string
  data: string
}

const iso = (ms: number | string) => new Date(Number(ms)).toISOString()

const reportOf = (row: ReportRecord): Report => ({
  id: row.id,
  project: row.project_id,
  kind: row.kind,
  from: iso(row.from_ms),
  to: iso(row.to_ms),
  zone: row.zone,
  madeAt: iso(row.made_at),
  data: JSON.parse(row.data) as ReportData,
})

const rowOf = (report: Report): ReportRow => ({
  id: report.id,
  kind: report.kind,
  from: report.from,
  to: report.to,
  zone: report.zone,
  done: report.data.done.length,
  waits: report.data.waits?.length ?? null,
  workedMs: report.data.workedMs,
  ranOut: report.data.ranOut.times,
})

const REPORT = 'id, project_id, kind, from_ms, to_ms, zone, made_at, data'
/** A week that ends with a day stands above it. */
const NEWEST = 'order by to_ms desc, kind desc, id'

/** The reports and what they are made of, in the state database (`docs/reports.md`). */
export class ReportStore {
  constructor(private readonly db: Db) {}

  /**
   * A task the chain closed. One already waiting for its machine keeps the time it was closed at; its lines, once
   * known, are not lost to a repeat of the cleanup that has no branch to count any more.
   */
  async close(record: ClosedRecord): Promise<void> {
    await this.db.query(
      `insert into report_tasks (project_id, task, title, closed_at, machine, lines, pending) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (project_id, task) do update set title = excluded.title,
         closed_at = case when report_tasks.pending then report_tasks.closed_at else excluded.closed_at end,
         machine = excluded.machine, lines = coalesce(excluded.lines, report_tasks.lines), pending = excluded.pending`,
      [record.project, record.task, record.title, record.closedAt, record.machine, record.lines === null ? null : JSON.stringify(record.lines), record.pending],
    )
  }

  async closed(project: string, from: number, to: number): Promise<ClosedRecord[]> {
    const { rows } = await this.db.query<{ task: string; title: string; closed_at: number | string; machine: string | null; lines: string | null; pending: boolean }>(
      'select task, title, closed_at, machine, lines, pending from report_tasks where project_id = $1 and closed_at >= $2 and closed_at < $3 order by closed_at, task',
      [project, from, to],
    )
    return rows.map((row) => ({
      project,
      task: row.task,
      title: row.title,
      closedAt: Number(row.closed_at),
      machine: row.machine,
      lines: row.lines === null ? null : (JSON.parse(row.lines) as TaskLines),
      pending: row.pending,
    }))
  }

  /** Writes the stretch of a task's work from `from`, longer each time. */
  async work(project: string, task: string, [from, to]: Stretch): Promise<void> {
    await this.db.query(
      'insert into work_spans (project_id, task, from_ms, to_ms) values ($1, $2, $3, $4) on conflict (project_id, task, from_ms) do update set to_ms = excluded.to_ms',
      [project, task, from, to],
    )
  }

  /** The stretches of the project's tasks that lasted until `since` or later. */
  async openWork(project: string, since: number): Promise<{ task: string; stretch: Stretch }[]> {
    const { rows } = await this.db.query<{ task: string; from_ms: number | string; to_ms: number | string }>('select task, from_ms, to_ms from work_spans where project_id = $1 and to_ms >= $2 order by from_ms', [project, since])
    return rows.map((row) => ({ task: row.task, stretch: [Number(row.from_ms), Number(row.to_ms)] }))
  }

  /** The stretches the project's sessions worked that touch the period. */
  async worked(project: string, from: number, to: number): Promise<Stretch[]> {
    const { rows } = await this.db.query<{ from_ms: number | string; to_ms: number | string }>('select from_ms, to_ms from work_spans where project_id = $1 and to_ms > $2 and from_ms < $3', [project, from, to])
    return rows.map((row) => [Number(row.from_ms), Number(row.to_ms)])
  }

  /** How long the sessions of each task worked, of all time. */
  async workOf(project: string, tasks: string[]): Promise<Record<string, number>> {
    const { rows } = await this.db.query<{ task: string; ms: number | string }>('select task, sum(to_ms - from_ms) as ms from work_spans where project_id = $1 and task = any($2::text[]) group by task', [project, tasks])
    return Object.fromEntries(rows.map((row) => [row.task, Number(row.ms)]))
  }

  async sample({ account, window, at, used, size, unit, resetsAt }: LimitSample): Promise<void> {
    await this.db.query(
      `insert into limit_samples (account, limit_window, at, used, size, unit, resets_at) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (account, limit_window, at) do update set used = excluded.used, size = excluded.size, unit = excluded.unit, resets_at = excluded.resets_at`,
      [account, window, at, used, size, unit, resetsAt],
    )
  }

  /** The last sample of every window. */
  lastSamples(): Promise<LimitSample[]> {
    return this.samplesBy('where not exists (select 1 from limit_samples n where n.account = s.account and n.limit_window = s.limit_window and n.at > s.at)', [])
  }

  /** The samples of the period, each window's last one before it first. */
  samples(from: number, to: number): Promise<LimitSample[]> {
    return this.samplesBy(
      `where s.at < $2 and not exists (select 1 from limit_samples n where n.account = s.account and n.limit_window = s.limit_window and n.at > s.at and n.at < $1)`,
      [from, to],
    )
  }

  private async samplesBy(where: string, params: unknown[]): Promise<LimitSample[]> {
    const { rows } = await this.db.query<{ account: string; limit_window: string; at: number | string; used: number; size: number | null; unit: string; resets_at: number | string | null }>(
      `select account, limit_window, at, used, size, unit, resets_at from limit_samples s ${where} order by account, limit_window, at`,
      params,
    )
    return rows.map((row) => ({
      account: row.account,
      window: row.limit_window,
      at: Number(row.at),
      used: Number(row.used),
      size: row.size === null ? null : Number(row.size),
      unit: row.unit,
      resetsAt: row.resets_at === null ? null : Number(row.resets_at),
    }))
  }

  async wait({ project, machine, account, from, to }: LimitWait): Promise<void> {
    await this.db.query(
      `insert into limit_waits (project_id, machine, from_ms, to_ms, account) values ($1, $2, $3, $4, $5)
       on conflict (project_id, machine, from_ms) do update set to_ms = excluded.to_ms, account = excluded.account`,
      [project, machine, from, to, account],
    )
  }

  /** The waits of every project that touch the period. */
  async waits(from: number, to: number): Promise<LimitWait[]> {
    const { rows } = await this.db.query<{ project_id: string; machine: string; from_ms: number | string; to_ms: number | string; account: string }>(
      'select project_id, machine, from_ms, to_ms, account from limit_waits where to_ms > $1 and from_ms < $2 order by from_ms',
      [from, to],
    )
    return rows.map((row) => ({ project: row.project_id, machine: row.machine, account: row.account, from: Number(row.from_ms), to: Number(row.to_ms) }))
  }

  /** Up to which moment the project's reports of the kind are made; `null` — they were off. */
  async mark(project: string, kind: ReportKind): Promise<number | null> {
    const { rows } = await this.db.query<{ upto: number | string }>('select upto from report_marks where project_id = $1 and kind = $2', [project, kind])
    return rows[0] === undefined ? null : Number(rows[0].upto)
  }

  async setMark(project: string, kind: ReportKind, upto: number): Promise<void> {
    await this.db.query('insert into report_marks (project_id, kind, upto) values ($1, $2, $3) on conflict (project_id, kind) do update set upto = excluded.upto', [project, kind, upto])
  }

  async dropMark(project: string, kind: ReportKind): Promise<void> {
    await this.db.query('delete from report_marks where project_id = $1 and kind = $2', [project, kind])
  }

  /** Keeps a report; one of the same stretch, made before the schedule was changed, stays as it is. */
  async add(project: string, kind: ReportKind, { from, to }: Arrival, zone: string, madeAt: number, data: ReportData): Promise<void> {
    await this.db.query(
      `insert into reports (id, project_id, kind, from_ms, to_ms, zone, made_at, data) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (project_id, kind, from_ms, to_ms) do nothing`,
      [reportId(project, randomUUID()), project, kind, from, to, zone, madeAt, JSON.stringify(data)],
    )
  }

  /** The reports nobody was told of, newest first. */
  async untold(): Promise<Report[]> {
    return this.reports(`where notified_at is null ${NEWEST}`, [])
  }

  /** Before the notification goes: a hub that stops right after must not send it again. */
  async tell(ids: string[], at: number): Promise<void> {
    await this.db.query('update reports set notified_at = $2 where id = any($1::text[]) and notified_at is null', [ids, at])
  }

  /** The reports that still lack somebody's numbers. */
  async incomplete(since: number): Promise<Report[]> {
    return this.reports(`where made_at >= $1 and data not like '%"missing":[]%' ${NEWEST}`, [since])
  }

  async fill(id: string, data: ReportData): Promise<void> {
    await this.db.query('update reports set data = $2 where id = $1', [id, JSON.stringify(data)])
  }

  async get(id: string): Promise<Report | null> {
    return (await this.reports('where id = $1', [id]))[0] ?? null
  }

  async list(project: string): Promise<ReportList> {
    const [rows, count] = await Promise.all([
      this.reports(`where project_id = $1 ${NEWEST} limit ${REPORT_ROWS}`, [project]),
      this.db.query<{ total: number | string }>('select count(*) as total from reports where project_id = $1', [project]),
    ])
    return { rows: rows.map(rowOf), total: Number(count.rows[0]!.total) }
  }

  /** The archive, a page at a time; `after` — the row the last page ended with. */
  async page({ project, find = '', kind = null, after = null }: ReportPageQuery): Promise<ReportPage> {
    // A key is a word of letters, digits and a dash (`isTaskKey`), so nothing in it needs escaping for LIKE.
    const task = isTaskKey(find) ? `%"task":"${find.trim().toUpperCase()}"%` : null
    const { rows } = await this.db.query<Omit<ReportRecord, 'data' | 'made_at' | 'project_id'>>(
      `select id, kind, from_ms, to_ms, zone from reports
       where project_id = $1 and ($2::text is null or kind = $2) and ($3::text is null or upper(data) like upper($3)) ${NEWEST}`,
      [project, kind, task],
    )
    const matching = task !== null ? rows : rows.filter((row) => coversDate({ from: iso(row.from_ms), to: iso(row.to_ms), zone: row.zone }, find))
    const start = after === null ? 0 : matching.findIndex((row) => row.id === after) + 1
    const ids = matching.slice(start, start + PAGE_ROWS).map((row) => row.id)
    const found = await this.reports(`where id = any($1::text[]) ${NEWEST}`, [ids])
    return { rows: found.map(rowOf), next: start + ids.length < matching.length ? (ids.at(-1) ?? null) : null }
  }

  private async reports(where: string, params: unknown[]): Promise<Report[]> {
    const { rows } = await this.db.query<ReportRecord>(`select ${REPORT} from reports ${where}`, params)
    return rows.map(reportOf)
  }

  /** Drops what no report to come needs; of each window the last sample before `before` stays, where its next growth starts. */
  prune(before: number): Promise<void> {
    return inTransaction(this.db, async (tx) => {
      await tx.query('delete from limit_samples s where s.at < $1 and exists (select 1 from limit_samples n where n.account = s.account and n.limit_window = s.limit_window and n.at > s.at and n.at < $1)', [before])
      await tx.query('delete from limit_waits where to_ms < $1', [before])
    })
  }
}
