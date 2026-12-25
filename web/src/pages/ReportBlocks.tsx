import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import type { ReportAccount, ReportCost, ReportRed, ReportTask, ReportWait } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { reportTexts } from '../i18n/report-texts.js'
import { asksInChat, projectPath } from '../state.js'
import { formatDuration, formatUsd } from '../stats/format.js'
import { Band, Card, SectionLabel } from '../ui/blocks.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { codeOf } from './reportLook.js'
import { openTab, SHARED_SCOPE } from './settingsStore.js'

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
  const navigate = useNavigate()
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
                <button type="button" className="button button--small" onClick={() => navigate({ pathname: projectPath(project), hash: task }, { state: { chat: task } })}>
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

export function LimitsBlock({ accounts }: { accounts: readonly ReportAccount[] }) {
  const text = reportTexts()
  return (
    <Card title={text.limits} actions={<span className="report-scope">{text.limitsScope}</span>}>
      <div className="report-table report-table--limits">
        <div className="report-line report-line--head">
          <span className="report-account">{text.account}</span>
          <span className="report-num">{text.fiveHours}</span>
          <span className="report-num">{text.weekLimit}</span>
          <span className="report-num">{text.monthLimit}</span>
          <span className="report-num">{text.waitedTitle}</span>
        </div>
        <Rows items={accounts} first={5}>
          {({ id, name, agent, plan, fiveHour, week, models, month, ranOut, waitedMs }) => (
            <div key={id} className="report-line">
              <span className="report-account">
                <span className="report-title">{name}</span>
                <small>{[(t.account.agents as Record<string, string>)[agent] ?? agent, plan].filter(Boolean).join(' ')}</small>
              </span>
              <span className="report-num">
                {fiveHour === null ? none : text.windows(fiveHour.spent)}
                {ranOut > 0 && <small className="report-waits">{text.ranOutTimes(ranOut)}</small>}
              </span>
              <span className="report-num">
                {week === null ? none : text.spent(week.spent)}
                {week !== null && <small>{text.now(week.now)}</small>}
                {models.map(({ model, spent, now }) => (
                  <small key={model}>{text.model(model, spent, now)}</small>
                ))}
              </span>
              <span className="report-num">
                <Month month={month} />
              </span>
              <span className="report-num">{waitedMs === 0 ? none : formatDuration(seconds(waitedMs))}</span>
            </div>
          )}
        </Rows>
      </div>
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
  return (
    <Card title={text.done} beside={<span className="count-badge">{text.count(done.length)}</span>}>
      <div className={counted ? 'report-table report-table--done report-table--lines' : 'report-table report-table--done'}>
        <div className="report-line report-line--head">
          <span>{text.task}</span>
          <span />
          <span className="report-num">{text.time}</span>
          {counted && <span className="report-num report-line__wide">{text.lines}</span>}
        </div>
        <Rows items={done} first={8}>
          {(task) => (
            <div {...pressBlock} key={task.task} className="report-line report-line--open">
              <TaskKey task={task.task} onTask={onTask} />
              <span className="report-title">{task.title}</span>
              <span className="report-num">{task.workedMs === null ? none : formatDuration(seconds(task.workedMs))}</span>
              {counted && <span className="report-num report-line__wide">{task.lines === null ? none : <Change {...task.lines} />}</span>}
            </div>
          )}
        </Rows>
      </div>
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

/** `silent` — the stats did not answer when the report was made; without it and without a cost they are off. */
export function CostBlock({ cost, silent }: { cost: ReportCost | null; silent: boolean }) {
  const text = reportTexts()
  if (cost === null) {
    return (
      <Card title={text.cost}>
        {silent ? (
          <Band tone="warn">{text.missingStats}</Band>
        ) : (
          <Band
            tone="note"
            action={
              <Link to="/settings" onClick={() => openTab(SHARED_SCOPE, 'stats')}>
                {text.costOpen}
              </Link>
            }
          >
            {text.costOff}
          </Band>
        )}
      </Card>
    )
  }
  return (
    <Card title={text.cost} actions={<span className="report-sum">{formatUsd(cost.usd)}</span>}>
      <p className="report-text">{text.costLine(formatTokens(cost.tokens))}</p>
    </Card>
  )
}
