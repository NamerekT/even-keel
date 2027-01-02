import type { TrackerUrls } from '../../../src/state.js'
import type { StatsTaskRow } from '../../../src/stats/model.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { Fact } from '../ui/blocks.js'
import { useDataTable, type DataColumn, type RowKey } from '../ui/DataTable.js'
import { pressKey } from '../ui/press.js'
import { Tipped } from '../ui/Tipped.js'
import { Section, TaskKey, type FoldControl } from './common.js'
import { formatDuration, formatRatio, formatShare, formatUsd } from './format.js'
import { ownRow, type OwnSource } from './ownRows.js'
import { tasksRemark, type TasksRemark } from './remarks.js'
import { SessionsDetail } from './SessionsDetail.js'
import { WeekFact, compactsColumn, compactsTip, costColumn, costTip, limitColumn, limitOf } from './spendColumns.js'
import { compacts, detailColumns, handoffs, limitMode, shownColumns, sortValue, type Column, type LimitMode, type TaskColumn } from './taskColumns.js'
import './taskList.css'
import './taskTable.css'

function remarkText(remark: TasksRemark | null): string | null {
  if (remark === null) return null
  return remark.kind === 'whale'
    ? t.stats.remarks.whale(remark.task, formatShare(remark.share))
    : t.stats.remarks.stubborn(remark.task, remark.sessions)
}

/** A fix's or a carry's title and status come from the live state (BTN-1955), a tracker task's from Tally. */
function faceOf(state: OwnSource | null, row: StatsTaskRow): { title: string | null; status: string | null; done: boolean } {
  const own = ownRow(state, row.task)
  const title = own?.title ?? row.title
  return { title: title === '' ? null : title, status: own === null ? row.status : own.status, done: own === null ? row.done === true : own.done }
}

function StatusChip({ status, done }: { status: string | null; done: boolean }) {
  return status !== null && <span className={done ? 'chip tasks__status tasks__status--done' : 'chip tasks__status'}>{status}</span>
}

/** The figure of a numeric column; empty where the task has none. */
function figure(row: StatsTaskRow, column: Column): string {
  switch (column) {
    case 'estimate':
      return row.estimateH === null ? '' : formatDuration(row.estimateH * 3600)
    case 'active':
      return row.activeS === null ? '' : formatDuration(row.activeS)
    case 'wait':
      return row.waitS ? formatDuration(row.waitS) : ''
    case 'sessions':
      return String(row.sessions)
    case 'handoffs':
      return String(handoffs(row) || '')
    case 'compacts':
      return String(compacts(row) || '')
    case 'spans':
      return String(row.spans || '')
    default:
      return ''
  }
}

/** How one of the shown columns is headed, sorted and drawn; `mode` — what the limit column shows, when it is shown. */
function dataColumn({ key, numeric }: TaskColumn, state: OwnSource | null, trackerUrls: TrackerUrls, mode: LimitMode | null): DataColumn<StatsTaskRow> {
  if (key === 'cost') return costColumn()
  if (key === 'limit') return limitColumn(mode!)
  const [label, tip] = t.stats.tasks.columns[key]!
  if (key === 'compacts') return compactsColumn(tip)
  const column: DataColumn<StatsTaskRow> = {
    key,
    label: label!,
    tip,
    numeric,
    value: (row) => sortValue(row, key),
    cell: (row) => figure(row, key),
  }
  switch (key) {
    case 'task':
      return {
        ...column,
        name: true,
        cell: (row) => {
          const { title } = faceOf(state, row)
          return (
            <span className="tasks__task">
              <TaskKey id={row.task} trackerUrls={trackerUrls} url={row.url} />
              {title !== null && (
                <span className="data-table__clamp" title={title}>
                  {title}
                </span>
              )}
            </span>
          )
        },
      }
    case 'project':
      return { ...column, cell: (row) => row.project, cellClass: () => 'tasks__project' }
    case 'status':
      return {
        ...column,
        value: (row) => faceOf(state, row).status || null,
        cell: (row) => <StatusChip {...faceOf(state, row)} />,
        widthKey: (row) => {
          const { status, done } = faceOf(state, row)
          return `${done} ${status}`
        },
      }
    case 'active':
      return { ...column, cellTitle: timeTitle }
    case 'handoffs':
      return { ...column, cellTitle: handoffTitle }
    case 'spans':
      return { ...column, cellClass: (row) => (row.spans > 0 ? 'tasks__num--warn' : undefined) }
    default:
      return column
  }
}

export function TaskTable({ tasks, trackerUrls, fold }: { tasks: StatsTaskRow[]; trackerUrls: TrackerUrls; fold: FoldControl }) {
  const { state } = useLive()
  const shown = shownColumns(tasks)
  const mode = limitMode(tasks)
  const several = shown.some((column) => column.key === 'project')
  const { search, table } = useDataTable({
    rows: tasks,
    columns: shown.map((column) => dataColumn(column, state, trackerUrls, mode)),
    rowKey: (row) => row.task,
    initial: { column: 'cost', down: true },
    searchText: (row) => {
      const { title, status } = faceOf(state, row)
      return `${row.task} ${title ?? ''} ${row.project} ${status ?? ''}`
    },
    detail: (row, narrow) => <TaskDetail task={row.task} row={narrow ? row : undefined} mode={mode} />,
    line: (row, key) => <TaskLine row={row} mode={mode} project={several} trackerUrls={trackerUrls} at={key} />,
    id: 'stats-task',
  })

  return (
    <Section
      title={t.stats.tasks.title}
      fold={fold}
      remark={remarkText(tasksRemark(tasks))}
      aside={
        <>
          <span className="stats-section__count">{tasks.length}</span>
          {fold.open && search}
        </>
      }
    >
      {tasks.length === 0 ? <p className="placeholder">{t.stats.tasks.empty}</p> : <div className="tasks-table">{table}</div>}
    </Section>
  )
}

/** A task on a narrow screen: its name over the project, status, time, limit and cost; the other columns are in its expanded part. */
function TaskLine({ row, mode, project, trackerUrls, at }: { row: StatsTaskRow; mode: LimitMode | null; project: boolean; trackerUrls: TrackerUrls; at: RowKey }) {
  const { state } = useLive()
  const { title, status, done } = faceOf(state, row)
  const limit = mode === null ? null : limitOf(row, mode)
  return (
    <>
      <span className="tasks__task">
        <TaskKey id={row.task} trackerUrls={trackerUrls} url={row.url} />
        <button {...pressKey} type="button" className="task-list__key" aria-expanded={at.open} aria-controls={at.id} aria-label={title ?? row.task} onClick={at.toggle}>
          {title !== null && <span className="data-table__clamp">{title}</span>}
        </button>
      </span>
      <span className="task-list__line">
        {project && <span className="tasks__project">{row.project}</span>}
        <StatusChip status={status} done={done} />
        <span className="task-list__figure">{figure(row, 'active')}</span>
        {limit !== null && <span className="task-list__figure">{formatShare(limit)}</span>}
        <span className="tasks__cost task-list__cost">{formatUsd(row.cost)}</span>
      </span>
    </>
  )
}

/** The columns a narrow row leaves out, as facts. */
function RowFacts({ row }: { row: StatsTaskRow }) {
  const tips: Partial<Record<Column, string>> = {
    handoffs: handoffTitle(row),
    compacts: compactsTip(row),
  }
  return detailColumns(row).map(({ key }) => {
    const tip = tips[key]
    return (
      <Fact key={key} label={t.stats.tasks.columns[key]![0]}>
        <dd className={key === 'spans' ? 'tasks__num--warn' : undefined}>
          {tip === undefined ? (
            figure(row, key)
          ) : (
            <Tipped tip={tip} align="start" inline focusable>
              {figure(row, key)}
            </Tipped>
          )}
        </dd>
      </Fact>
    )
  })
}

function timeTitle(row: StatsTaskRow): string | undefined {
  if (row.activeS === null) return undefined
  const ratio = row.estimateH === null ? '' : t.stats.tasks.ofEstimate(formatRatio(row.activeS / 3600 / row.estimateH))
  return `${t.stats.tasks.total(formatDuration(row.totalS))}${ratio}${row.done === true ? '' : t.stats.tasks.open}`
}

function handoffTitle(row: StatsTaskRow): string {
  return t.stats.tasks.handoffs(row.relays, row.checkpoints, row.restarts)
}

/** `row` — on a narrow screen: the figures and the cost's notes its two lines have no room for. */
function TaskDetail({ task, row, mode }: { task: string; row?: StatsTaskRow; mode: LimitMode | null }) {
  const { state } = useLive()
  const facts = ownRow(state, task)?.facts ?? []
  return (
    <SessionsDetail
      id={task}
      costNotes={row === undefined ? null : costTip(row)}
      facts={
        facts.length === 0 && row === undefined ? null : (
          <>
            {facts.map((fact) => (
              <Fact key={fact.label} label={fact.label}>
                <dd>{fact.value}</dd>
              </Fact>
            ))}
            {row !== undefined && (
              <>
                <RowFacts row={row} />
                <WeekFact row={row} mode={mode} />
              </>
            )}
          </>
        )
      }
      empty={t.stats.tasks.noSessions}
    />
  )
}
