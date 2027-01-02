import { useLateContent } from '../ui/unfold.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import type { TrackerUrls } from '../../../src/state.js'
import { Fragment, useRef, type CSSProperties, type ReactNode } from 'react'
import type { StatsChatRow, StatsTaskDetail, StatsTaskRow } from '../../../src/stats/model.js'
import { formatMoment, formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { tallyPlace } from '../accountName.js'
import { useLive } from '../live/context.js'
import { AccountTag } from '../ui/AccountTag.js'
import { Fact, FactList } from '../ui/blocks.js'
import { seriesStyle } from '../ui/series.js'
import { HelpTip } from '../pages/settingsParts.js'
import { useDataTable, type DataColumn, type RowKey } from '../ui/DataTable.js'
import { pressKey } from '../ui/press.js'
import { Tipped } from '../ui/Tipped.js'
import { ChatSpend } from './ChatSpend.js'
import { AnswerNotice, Section, TaskKey, loadedData, useStatsAnswer, type FoldControl } from './common.js'
import { formatDuration, formatRatio, formatSeconds, formatShare, formatUsd, kindLabel, launchLabel, modelLabel, reasonLabel } from './format.js'
import { ownRow, type OwnSource } from './ownRows.js'
import { tasksRemark, type TasksRemark } from './remarks.js'
import { compacts, detailColumns, handoffs, shownColumns, sortValue, type Column, type TaskColumn } from './taskColumns.js'
import './taskList.css'

function remarkText(remark: TasksRemark | null): string | null {
  if (remark === null) return null
  return remark.kind === 'whale'
    ? t.stats.remarks.whale(remark.task, formatShare(remark.share))
    : t.stats.remarks.stubborn(remark.task, remark.sessions)
}

/**
 * The tip of a cost: the estimate by price where it was paid on a key, the keep-warm pings' part (BTN-1413) and the
 * agents' requests that wrote their context again, which keep-warm does not warm (BTN-1530).
 */
function costTip(spend: Pick<StatsTaskRow, 'priceEstimate' | 'warmCost' | 'warmPings' | 'agentMisses' | 'agentMissCost'>): ReactNode | null {
  const lines = [
    spend.priceEstimate === null ? null : t.stats.tasks.priceEstimate(formatUsd(spend.priceEstimate)),
    spend.warmCost === null ? null : t.stats.tasks.warm(formatUsd(spend.warmCost), spend.warmPings),
    spend.agentMisses === 0 ? null : t.stats.tasks.agentMisses(spend.agentMissCost === null ? null : formatUsd(spend.agentMissCost), spend.agentMisses),
  ].filter((line) => line !== null)
  if (lines.length === 0) return null
  return lines.map((line, index) => (
    <Fragment key={line}>
      {index > 0 && <br />}
      {line}
    </Fragment>
  ))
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

/** The cost's part of the costliest task's, drawn behind it. */
const shareStyle = (row: StatsTaskRow, top: number) => ({ '--share': top > 0 ? row.cost / top : 0 }) as CSSProperties

/** The figure of a numeric column; empty where the task has none. */
function figure(row: StatsTaskRow, column: Column): string {
  switch (column) {
    case 'limit':
      return row.limit === null ? '' : formatShare(row.limit)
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

/** How one of the shown columns is headed, sorted and drawn; `top` — the costliest task's cost. */
function dataColumn({ key, numeric }: TaskColumn, state: OwnSource | null, trackerUrls: TrackerUrls, top: number): DataColumn<StatsTaskRow> {
  const [label, tip] = t.stats.tasks.columns[key]!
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
    case 'cost':
      return {
        ...column,
        pick: t.stats.tasks.cost,
        cellClass: () => 'tasks__cost',
        cellStyle: (row) => shareStyle(row, top),
        width: (row) => formatUsd(row.cost),
        cell: (row) => {
          const notes = costTip(row)
          return notes === null ? (
            formatUsd(row.cost)
          ) : (
            <Tipped tip={notes} inline>
              {formatUsd(row.cost)}
            </Tipped>
          )
        },
      }
    case 'active':
      return { ...column, cellTitle: timeTitle }
    case 'handoffs':
      return { ...column, cellTitle: handoffTitle }
    case 'compacts':
      return {
        ...column,
        width: (row) => figure(row, key),
        cell: (row) =>
          compacts(row) > 0 && (
            <Tipped tip={t.stats.tasks.compacts(row.compactsAuto, row.compactsManual)} inline>
              {figure(row, key)}
            </Tipped>
          ),
      }
    case 'spans':
      return { ...column, cellClass: (row) => (row.spans > 0 ? 'tasks__num--warn' : undefined) }
    default:
      return column
  }
}

export function TaskTable({ tasks, chats, trackerUrls, fold }: { tasks: StatsTaskRow[]; chats: StatsChatRow[]; trackerUrls: TrackerUrls; fold: FoldControl }) {
  const { state } = useLive()
  const shown = shownColumns(tasks)
  const top = Math.max(0, ...tasks.map((row) => row.cost))
  const several = shown.some((column) => column.key === 'project')
  const { search, table } = useDataTable({
    rows: tasks,
    columns: shown.map((column) => dataColumn(column, state, trackerUrls, top)),
    rowKey: (row) => row.task,
    initial: { column: 'cost', down: true },
    searchText: (row) => {
      const { title, status } = faceOf(state, row)
      return `${row.task} ${title ?? ''} ${row.project} ${status ?? ''}`
    },
    detail: (row, narrow) => <TaskDetail task={row.task} row={narrow ? row : undefined} />,
    line: (row, key) => <TaskLine row={row} top={top} project={several} trackerUrls={trackerUrls} at={key} />,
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
      {tasks.length === 0 ? <p className="placeholder">{t.stats.tasks.empty}</p> : table}
      <ChatSpend chats={chats} several={new Set([...tasks, ...chats].map((row) => row.project)).size > 1} />
    </Section>
  )
}

/** A task on a narrow screen: its name over the project, status, time and cost; the other columns are in its expanded part. */
function TaskLine({ row, top, project, trackerUrls, at }: { row: StatsTaskRow; top: number; project: boolean; trackerUrls: TrackerUrls; at: RowKey }) {
  const { state } = useLive()
  const { title, status, done } = faceOf(state, row)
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
        <span className="task-list__time">{figure(row, 'active')}</span>
        <span className="tasks__cost task-list__cost" style={shareStyle(row, top)}>
          {formatUsd(row.cost)}
        </span>
      </span>
    </>
  )
}

/** The columns a narrow row leaves out, as facts. */
function RowFacts({ row }: { row: StatsTaskRow }) {
  const tips: Partial<Record<Column, string>> = {
    handoffs: handoffTitle(row),
    compacts: t.stats.tasks.compacts(row.compactsAuto, row.compactsManual),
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

const tokens = (count: number | null) => (count === null ? '?' : formatTokens(count))

/** `row` — on a narrow screen: the figures and the cost's notes its two lines have no room for. */
function TaskDetail({ task, row }: { task: string; row?: StatsTaskRow }) {
  const { statsTask, state } = useLive()
  const loaded = useStatsAnswer(`task:${task}`, () => statsTask(task), false)
  const detail = loadedData(loaded)
  const facts = ownRow(state, task)?.facts ?? []
  const costNotes = row === undefined ? null : costTip(row)
  const frame = useRef<HTMLDivElement>(null)
  useHeightGlide(frame, loaded === null)
  useLateContent(loaded === null)
  return (
    <div ref={frame} className="task-detail">
      {costNotes !== null && <p className="task-detail__cost">{costNotes}</p>}
      {(facts.length > 0 || row !== undefined) && (
        <FactList className="tasks__own">
          {facts.map((fact) => (
            <Fact key={fact.label} label={fact.label}>
              <dd>{fact.value}</dd>
            </Fact>
          ))}
          {row !== undefined && <RowFacts row={row} />}
        </FactList>
      )}
      {detail === null ? <AnswerNotice loaded={loaded} /> : <Timeline detail={detail} />}
    </div>
  )
}

function Timeline({ detail }: { detail: StatsTaskDetail }) {
  const { state } = useLive()
  const now = new Date()
  const times = [...detail.sessions.flatMap((each) => [each.firstAt, each.lastAt]), ...detail.spans.flatMap((each) => [each.fromAt, each.toAt])].map(Date.parse)
  if (times.length === 0) return <p className="placeholder">{t.stats.tasks.noSessions}</p>
  const start = Math.min(...times)
  const length = Math.max(Math.max(...times) - start, 60_000)
  const at = (moment: string) => `${((Date.parse(moment) - start) / length) * 100}%`
  const width = (from: string, to: string) => `max(3px, ${((Date.parse(to) - Date.parse(from)) / length) * 100}%)`

  return (
    <div className="timeline">
      <div className="timeline__axis">
        <span>{formatMoment(new Date(start).toISOString(), now)}</span>
        <span>{formatMoment(new Date(start + length).toISOString(), now)}</span>
      </div>
      <ul className="timeline__rows">
        {detail.sessions.map((session, index) => (
          <li key={session.sessionId} className="timeline__row">
            <span className="timeline__label">
              <Tipped className="timeline__name" tip={session.title ?? session.sessionId} align="start" inline>
                {launchLabel(session.reason)}
              </Tipped>
              <span className="timeline__meta">
                {session.model !== null && <span className="tag">{modelLabel(session.model.replace(/^claude-([a-z]+).*$/, '$1'))}</span>}
                {costTip(session) === null ? (
                  <span>{formatUsd(session.cost)}</span>
                ) : (
                  <Tipped tip={costTip(session)} align="start" inline>
                    {formatUsd(session.cost)}
                  </Tipped>
                )}
              </span>
              {session.account !== null && <AccountTag account={session.account} agent={state?.sessions.find((each) => each.sessionId === session.sessionId)?.agent} folder={tallyPlace(state, session.account)} />}
            </span>
            <span className="timeline__track">
              <span className="timeline__bar" style={{ ...seriesStyle((index % 8) + 1), left: at(session.firstAt), width: width(session.firstAt, session.lastAt) }} />
              {detail.spans
                .filter((span) => span.sessionId === session.sessionId)
                .map((span) => (
                  <span
                    key={span.id}
                    className="timeline__span"
                    style={{ left: at(span.fromAt), width: width(span.fromAt, span.toAt) }}
                    title={`${reasonLabel(span.reason)}: ${span.kinds.map(kindLabel).join(', ')}`}
                  />
                ))}
              {detail.compactions
                .filter((compaction) => compaction.sessionId === session.sessionId)
                .map((compaction) => (
                  <span key={compaction.at} className="timeline__compact" style={{ left: at(compaction.at) }}>
                    <Tipped
                      className="timeline__compact-hit"
                      tip={t.stats.tasks.compaction(compaction.trigger, tokens(compaction.preTokens), tokens(compaction.postTokens))}
                      align="start"
                      inline
                      focusable
                    >
                      <span className="timeline__compact-tick" />
                    </Tipped>
                  </span>
                ))}
            </span>
          </li>
        ))}
      </ul>
      {detail.spans.length > 0 && (
        <ul className="stuck-list">
          {detail.spans.map((span) => (
            <li key={span.id} className="stuck-list__item">
              <span className="stuck-list__head">
                <span className="stuck-list__when">{formatMoment(span.toAt, now)}</span>
                <span className="stuck-list__kinds">{span.kinds.map(kindLabel).join(', ')}</span>
              </span>
              <span className="stuck-list__facts">
                <strong>{reasonLabel(span.reason)}</strong>
                {span.note !== null && span.note !== '' && ` — ${span.note}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {detail.steps.length > 0 && (
        <p className="task-steps">
          {t.stats.tasks.steps}<HelpTip text={t.stats.tasks.stepsNote} />{' '}
          {detail.steps.map((step) => (
            <span key={step.step} className="task-steps__step" title={`${t.stats.tasks.launches(step.runs)}, ${formatSeconds(step.seconds)}`}>
              <code>{step.step}</code> {step.share === null ? formatSeconds(step.seconds) : formatShare(step.share * 100)}
            </span>
          ))}
        </p>
      )}
    </div>
  )
}
