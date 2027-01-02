import { useState, type ReactNode } from 'react'
import type { ReportAccount, ReportRed, ReportTask, ReportWait } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { reportTexts } from '../i18n/report-texts.js'
import { asksInChat } from '../state.js'
import { formatDuration } from '../stats/format.js'
import { Card, SectionLabel } from '../ui/blocks.js'
import { useDataTable, type DataColumn } from '../ui/DataTable.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { codeOf } from './reportLook.js'
import { useTalk } from './taskChat.js'

/** How many more rows a press on "Show more" brings. */
const STEP = 30

const seconds = (ms: number) => Math.round(ms / 1000)

/** The first rows of a long list and a press for more of them. */
function Rows<T>({ items, first, children }: { items: readonly T[]; first: number; children: (item: T) => ReactNode }) {
  const text = reportTexts()
  const [shown, setShown] = useState(first)
  const left = items.length - shown
  return (
    <>
      {items.slice(0, shown).map(children)}
      {left > 0 && (
        <button type="button" className="button report-more" onClick={() => setShown((count) => count + STEP)}>
          {text.more(Math.min(STEP, left), left)}
        </button>
      )}
    </>
  )
}

/** The part of a row a press anywhere on it goes to: the task's key, which opens its card. */
function TaskKey({ task, onTask }: { task: string; onTask: (task: string) => void }) {
  return (
    <button {...pressKey} type="button" className="report-key" onClick={() => onTask(task)}>
      {task}
    </button>
  )
}

export function WaitsBlock({ state, project, waits, onTask }: { state: EvenKeelState; project: string; waits: readonly ReportWait[]; onTask: (task: string) => void }) {
  const text = reportTexts()
  const talk = useTalk()
  return (
    <Card title={text.waitsTitle} beside={<span className="count-badge">{text.count(waits.length)}</span>}>
      <div className="report-table report-table--waits">
        <Rows items={waits} first={5}>
          {({ task, title, why, text: question, chat }) => (
            <div {...pressBlock} key={task} className="report-line report-line--open">
              <TaskKey task={task} onTask={onTask} />
              <span className="report-wait">
                <span className="report-title">{title}</span>
                <span className="report-title report-quiet">{question ?? text.why[why]}</span>
              </span>
              {/* A question answered since the report came has no chat to answer in. */}
              {chat && asksInChat(state, project, task) && (
                <button type="button" className="button button--small" onClick={() => talk(project, task)}>
                  {text.chat}
                </button>
              )}
            </div>
          )}
        </Rows>
      </div>
    </Card>
  )
}

const none = <span className="report-quiet">—</span>

const agentName = (agent: string) => (t.account.agents as Record<string, string>)[agent] ?? agent

/** What a month sorts by: the share of its plan; a count without a ceiling has none. */
function monthShare(month: ReportAccount['month']): number | null {
  if (month === null) return null
  if ('now' in month) return month.spent
  return month.limit === null || month.limit === 0 ? null : (month.spent / month.limit) * 100
}

export function LimitsBlock({ accounts }: { accounts: readonly ReportAccount[] }) {
  const text = reportTexts()
  const columns: DataColumn<ReportAccount>[] = [
    {
      key: 'account',
      label: text.account,
      name: true,
      value: (row) => row.name,
      cell: ({ name, agent, plan }) => (
        <span className="report-account">
          <span className="report-title">{name}</span>
          <small>{[agentName(agent), plan].filter(Boolean).join(' ')}</small>
        </span>
      ),
    },
    {
      key: 'fiveHour',
      label: text.fiveHours,
      numeric: true,
      value: (row) => row.fiveHour?.spent ?? null,
      cell: ({ fiveHour, ranOut }) => (
        <>
          {fiveHour === null ? none : text.windows(fiveHour.spent)}
          {ranOut > 0 && <small className="report-waits">{text.ranOutTimes(ranOut)}</small>}
        </>
      ),
    },
    {
      key: 'week',
      label: text.weekLimit,
      numeric: true,
      value: (row) => row.week?.spent ?? null,
      cell: ({ week, models }) => (
        <>
          {week === null ? none : text.spent(week.spent)}
          {week !== null && <small>{text.now(week.now)}</small>}
          {models.map(({ model, spent, now }) => (
            <small key={model}>{text.model(model, spent, now)}</small>
          ))}
        </>
      ),
    },
    { key: 'month', label: text.monthLimit, numeric: true, value: (row) => monthShare(row.month), cell: (row) => <Month month={row.month} /> },
    {
      key: 'waited',
      label: text.waitedTitle,
      numeric: true,
      value: (row) => row.waitedMs || null,
      cell: ({ waitedMs }) => (waitedMs === 0 ? none : formatDuration(seconds(waitedMs))),
    },
  ]
  const { search, table } = useDataTable({
    rows: accounts,
    columns,
    rowKey: (row) => row.id,
    initial: { column: 'fiveHour', down: true },
    searchText: (row) => `${row.name} ${agentName(row.agent)} ${row.plan ?? ''}`,
  })
  return (
    <Card
      title={text.limits}
      actions={
        <>
          <span className="report-scope">{text.limitsScope}</span>
          {search}
        </>
      }
    >
      <div className="report-table report-table--limits">{table}</div>
    </Card>
  )
}

/** A month in percent of a plan, or in what its provider counts: requests, credits, money. */
function Month({ month }: { month: ReportAccount['month'] }) {
  const text = reportTexts()
  if (month === null) return none
  if ('now' in month) {
    return (
      <>
        {text.spent(month.spent)}
        <small>{text.now(month.now)}</small>
      </>
    )
  }
  const { currency, limit, spent } = month
  const amount = (value: number) => (currency === null ? text.count(value) : text.money(value, currency))
  return limit === null ? amount(spent) : text.of(amount(spent), amount(limit))
}

const Change = ({ added, removed }: { added: number; removed: number }) => {
  const text = reportTexts()
  return (
    <span className="report-change">
      <span className="report-added">{text.signed(added, '+')}</span>
      <span className="report-removed">{text.signed(removed, '−')}</span>
    </span>
  )
}

export function DoneBlock({ done, lines, onTask }: { done: readonly ReportTask[]; lines: boolean; onTask: (task: string) => void }) {
  const text = reportTexts()
  // A project without git has no lines at all: no column of dashes for it.
  const counted = lines && done.some((task) => task.lines !== null)
  const columns: DataColumn<ReportTask>[] = [
    {
      key: 'task',
      label: text.task,
      name: true,
      value: (row) => row.task,
      cell: (row) => (
        <span className="report-name">
          <TaskKey task={row.task} onTask={onTask} />
          <span className="report-title">{row.title}</span>
        </span>
      ),
    },
    {
      key: 'time',
      label: text.time,
      numeric: true,
      value: (row) => row.workedMs,
      cell: (row) => (row.workedMs === null ? none : formatDuration(seconds(row.workedMs))),
    },
  ]
  if (counted)
    columns.push({
      key: 'lines',
      label: text.lines,
      numeric: true,
      value: (row) => (row.lines === null ? null : row.lines.added + row.lines.removed),
      cell: (row) => (row.lines === null ? none : <Change {...row.lines} />),
    })
  const { search, table } = useDataTable({
    rows: done,
    columns,
    rowKey: (row) => row.task,
    initial: { column: 'time', down: true },
    searchText: (row) => `${row.task} ${row.title}`,
    opens: () => true,
  })
  return (
    <Card title={text.done} beside={<span className="count-badge">{text.count(done.length)}</span>} actions={search || undefined}>
      <div className="report-table report-table--done">{table}</div>
    </Card>
  )
}

export function LinesBlock({ done, onTask }: { done: readonly ReportTask[]; onTask: (task: string) => void }) {
  const text = reportTexts()
  const code = codeOf(done)
  if (code === null) return null
  return (
    <Card title={text.code} actions={<Change {...code} />}>
      <p className="report-text">
        {text.tests(code.tests)}
        {code.counted < done.length && ` ${text.counted(code.counted, done.length)}`}
      </p>
      {code.largest.length > 0 && (
        <div className="report-table report-table--code">
          <SectionLabel>{text.largest}</SectionLabel>
          {code.largest.map(({ task, title, lines }) => (
            <div {...pressBlock} key={task} className="report-line report-line--open">
              <TaskKey task={task} onTask={onTask} />
              <span className="report-title">{title}</span>
              <span className="report-num">
                <Change {...lines} />
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

export function RedBlock({ red, zone }: { red: readonly ReportRed[]; zone: string }) {
  const text = reportTexts()
  return (
    <Card title={text.red} beside={red.length > 0 && <span className="count-badge">{text.count(red.length)}</span>}>
      {red.length === 0 ? (
        <p className="report-text">{text.redNone}</p>
      ) : (
        <div className="report-table report-table--red">
          <Rows items={red} first={5}>
            {({ at, commit, end, endedAt }) => (
              <div key={at} className="report-line">
                <span className="report-moment">{text.moment(at, zone)}</span>
                <span className="report-title">{text.redAt(commit)}</span>
                <span className="report-num">{text.redEnd(end, endedAt === null ? '' : formatDuration(seconds(Date.parse(endedAt) - Date.parse(at))))}</span>
              </div>
            )}
          </Rows>
        </div>
      )}
    </Card>
  )
}
