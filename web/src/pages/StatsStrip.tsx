import { Fragment, useMemo, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { ProjectColor } from '../../../src/projects/colors.js'
import type { PeriodQuery, StatsFilter, StatsHistory } from '../../../src/stats/model.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { AnswerNotice, loadedData, useStatsAnswer, type Loaded } from '../stats/common.js'
import { formatDuration, formatShare, formatUsd, weeklyLimit } from '../stats/format.js'
import { chartData, knownLimit } from '../stats/history.js'
import { ownRow, type OwnRow } from '../stats/ownRows.js'
import { formatDay, formatRange, localDay, resolvePeriod } from '../stats/period.js'
import { ClockIcon } from '../ui/icons.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { seriesStyle } from '../ui/series.js'
import { Tipped } from '../ui/Tipped.js'
import { keptTasks, stripTasks, type StripMemory, type StripTasks } from './stripTasks.js'
import '../stats/stats.css'

const DAYS = 30
/** For the page's whole life, so a project opened again shows its strip at once. */
const STRIP_MEMORY: StripMemory = new Map()
let historyMemory: Loaded<StatsHistory> | null = null

export type StripData = ReturnType<typeof useStrip>

/** The history of every project and the last 30 days in it, read once for all the pages that show some of it. */
function useMonth() {
  const { statsHistory } = useLive()
  const filter: StatsFilter = useMemo(() => ({ scope: 'all', account: null, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, includeTests: true }), [])
  const historyKey = JSON.stringify(filter)
  const fetched = useStatsAnswer(historyKey, () => statsHistory(filter))
  if (fetched !== null) historyMemory = fetched
  // The history has every project: the last answer stands in until this page's own read comes.
  const loaded = fetched ?? (historyMemory?.key === historyKey ? historyMemory : null)
  return { filter, loaded, history: loadedData(loaded), range: resolvePeriod({ preset: '30d' }, localDay(new Date()), null) }
}

/** What a project cost over the last 30 days, in dollars, by its key in the stats; `null` — not read yet. */
export function useMonthCosts(): (key: string) => number | null {
  const { history, range } = useMonth()
  return (key) => (history === null ? null : monthCells(history, key, range).reduce((sum, cell) => sum + cell[2], 0))
}

function monthCells(history: StatsHistory, project: string, range: { from: string; to: string }) {
  const index = history.projects.indexOf(project)
  return history.cells.filter(([day, at]) => at === index && history.days[day]! >= range.from && history.days[day]! <= range.to)
}

/**
 * The project's last 30 days from the stats, drawn in its `slot`; the page reads it once for the strip and the idle panel.
 * The tasks use the period query the strip's link opens, including test projects on this project's own page.
 */
export function useStrip(project: string, slot: ProjectColor | null) {
  const { statsPeriod } = useLive()
  const { filter, loaded, history, range } = useMonth()
  const query: PeriodQuery = { ...filter, ...range, projects: [project] }
  const key = JSON.stringify(query)
  const periodLoaded = useStatsAnswer(key, () => statsPeriod(query))
  const period = loadedData(periodLoaded)
  const fresh = useMemo(() => (period === null || periodLoaded === null ? null : { key: periodLoaded.key, tasks: stripTasks(period.tasks) }), [periodLoaded])
  const tasks = keptTasks(STRIP_MEMORY, project, key, fresh)

  const summary = useMemo(() => {
    if (history === null) return null
    const cells = monthCells(history, project, range)
    const sum = (column: 2 | 3) => cells.reduce((total, cell) => total + cell[column], 0)
    const cost = sum(2)
    return {
      cost,
      sessions: sum(3),
      limit: weeklyLimit(knownLimit(cells), cost, range, history.limits),
      days: chartData(history, range, 'day', 'cost', [project], new Map([[project, slot]])).buckets.map((each) => each.total ?? 0),
      slot,
    }
  }, [history, project, slot, range.from])

  return { loaded, summary, range, tasks }
}

export function StatsStrip({ project, strip: { loaded, summary, range, tasks }, onCard }: { project: string; strip: StripData; onCard: (task: string) => void }) {
  const to = `/stats?projects=${encodeURIComponent(project)}&tests=1`
  return (
    <section {...pressBlock} className="strip" aria-label={t.strip.label(project, DAYS)}>
      <Link {...pressKey} className="strip__open" to={to} aria-label={t.strip.open} />
      {loaded === null ? (
        <StripSkeleton />
      ) : summary === null ? (
        <AnswerNotice loaded={loaded} />
      ) : (
        <>
          <dl className="strip__facts">
            <div>
              <dt>{t.strip.cost}</dt>
              <dd>{formatUsd(summary.cost)}</dd>
            </div>
            <div>
              <dt>{t.strip.limit}</dt>
              <dd title={summary.limit.share === null ? t.strip.noLimit : undefined}>
                {summary.limit.share === null ? '—' : `${summary.limit.perWeek ? '≈ ' : ''}${formatShare(summary.limit.share)}`}
                {summary.limit.from !== null && <span className="strip__since">{t.strip.since(formatDay(summary.limit.from, false))}</span>}
              </dd>
            </div>
            <div>
              <dt>{t.strip.sessions}</dt>
              <dd>{summary.sessions}</dd>
            </div>
          </dl>
          <Sparkline values={summary.days} slot={summary.slot} label={formatRange(range)} />
          {tasks !== null && <TaskFacts tasks={tasks} onCard={onCard} />}
        </>
      )}
    </section>
  )
}

/** The middle finished task and the costliest ones; a narrow screen hides them, the strip keeps its spend. */
function TaskFacts({ tasks: { median, top }, onCard }: { tasks: StripTasks; onCard: (task: string) => void }) {
  const { state } = useLive()
  if (median === null && top.length === 0) return null
  return (
    <dl className="strip__facts strip__tasks">
      {median !== null && (
        <div>
          <dt>{t.strip.median}</dt>
          <dd>
            <Tipped tip={t.strip.medianTip(median.count, DAYS)} inline>
              {formatUsd(median.cost)}
              {median.activeS !== null && (
                <span className="strip__since strip__time">
                  <ClockIcon />
                  {formatDuration(median.activeS)}
                </span>
              )}
            </Tipped>
          </dd>
        </div>
      )}
      {top.length > 0 && (
        <div>
          <dt>{t.strip.top}</dt>
          <dd className="strip__top">
            {top.map((row) => {
              // A fix or a carry has no task card (BTN-1955): its key is plain, its facts are in the tip.
              const own = ownRow(state, row.task)
              return <span key={row.task} className="strip__task">
                {own === null ? (
                  <Tipped tip={row.title ?? row.task} inline>
                    <button type="button" className="strip__key" onClick={() => onCard(row.task)}>
                      {row.task}
                    </button>
                  </Tipped>
                ) : (
                  <Tipped tip={ownTip(own)} inline focusable>
                    <span className="strip__key strip__key--own">{row.task}</span>
                  </Tipped>
                )}
                <span className="strip__since">{formatUsd(row.cost)}</span>
              </span>
            })}
          </dd>
        </div>
      )}
    </dl>
  )
}

function ownTip(own: OwnRow): ReactNode {
  return (
    <>
      {own.title}
      {own.status !== null && (
        <>
          <br />
          {t.stats.tasks.own.outcome}: {own.status}
        </>
      )}
      {/* The title names the red commit already. */}
      {own.facts.filter((fact) => !own.title.includes(fact.value)).map((fact) => (
        <Fragment key={fact.label}>
          <br />
          {fact.label}: {fact.value}
        </Fragment>
      ))}
    </>
  )
}

/** Widths of each fact's label and value while reading, close to the loaded ones so nothing shifts when the numbers come. */
const BONES = [
  [28, 52],
  [88, 44],
  [48, 24],
]

/** The strip while the stats are read: the loaded strip's facts and sparkline, shimmering, at its height. */
function StripSkeleton() {
  return (
    <>
      <div className="strip__facts strip__facts--reading" role="status" aria-label={t.stats.reading}>
        {BONES.map(([label, value], index) => (
          <div key={index}>
            <span className="skeleton__block strip__bone--label" style={{ width: label }} />
            <span className="skeleton__block strip__bone--value" style={{ width: value }} />
          </div>
        ))}
      </div>
      <div className="strip__spark" aria-hidden="true">
        <div className="skeleton__block" />
      </div>
    </>
  )
}

function Sparkline({ values, slot, label }: { values: number[]; slot: ProjectColor | null; label: string }) {
  const max = Math.max(0, ...values)
  return (
    <div className="strip__spark" style={seriesStyle(slot)} title={t.strip.spark(label)} aria-hidden="true">
      {values.map((value, index) => (
        <span key={index} style={{ height: max === 0 ? 0 : `${Math.max(4, (value / max) * 100)}%`, opacity: value === 0 ? 0 : 1 }} />
      ))}
    </div>
  )
}
