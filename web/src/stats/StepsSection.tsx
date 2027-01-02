import type { ReactNode } from 'react'
import { factsLine, useDataTable, type DataColumn } from '../ui/DataTable.js'
import { Fold } from '../ui/Fold.js'
import type { StatsStep, StatsSteps, StatsStepWeek, StatsUnknownStep } from '../../../src/stats/steps.js'
import { t } from '../i18n/index.js'
import { AnswerNotice, Section, loadedData, type FoldControl, type Loaded } from './common.js'
import { formatSeconds, formatShare } from './format.js'

function buckets(): string[] {
  const { second, minute } = t.units
  return [`< 3 ${second}`, `3–10 ${second}`, `10–30 ${second}`, `30–60 ${second}`, `1–2 ${minute}`, `2–5 ${minute}`, `5–10 ${minute}`, `10+ ${minute}`]
}

const WEEKS_SHOWN = 8

const percent = (part: number, whole: number): string => formatShare(whole > 0 ? (part / whole) * 100 : null)
const shortDay = (day: string): string => `${day.slice(8, 10)}.${day.slice(5, 7)}`

export function StepsSection({ loaded, busy, fold }: { loaded: Loaded<StatsSteps> | null; busy: boolean; fold: FoldControl }) {
  const steps = loadedData(loaded)
  if (steps === null) {
    return (
      <Section title={t.stats.steps.title} fold={fold} busy={busy}>
        <AnswerNotice loaded={loaded} />
      </Section>
    )
  }
  if (steps.steps.length === 0 && steps.unknown.length === 0) return null
  const growth = steps.steps.flatMap((step) => step.growth.map((each) => ({ step: step.step, ...each })))

  return (
    <Section
      title={t.stats.steps.title}
      fold={fold}
      busy={busy}
      help={t.stats.steps.note(steps.tasks)}
      aside={
        <>
          <span className="stats-section__count">{steps.steps.length}</span>
        </>
      }
    >
      {growth.length > 0 && (
        <ul className="steps-growth">
          {growth.map((each) => (
            <li key={`${each.step}|${each.week}`}>
              {t.stats.steps.grew(each.quantile)} <code>{each.step}</code>
              {t.stats.steps.grewFrom(formatSeconds(each.from), formatSeconds(each.to))}
              <span className="steps-growth__week">{t.stats.steps.week(shortDay(each.week))}</span>
            </li>
          ))}
        </ul>
      )}
      {steps.steps.length > 0 && <StepsTable steps={steps.steps} slowSeconds={steps.settings.slowSeconds} />}
      {steps.unknown.length > 0 && <UnknownSteps unknown={steps.unknown} />}
    </Section>
  )
}

function StepsTable({ steps, slowSeconds }: { steps: StatsStep[]; slowSeconds: number }) {
  const words = t.stats.steps
  const figure = (key: string, label: string, value: (step: StatsStep) => number | null, cell: (step: StatsStep) => ReactNode, tip?: string): DataColumn<StatsStep> => ({
    key,
    label,
    tip,
    numeric: true,
    value,
    cell,
  })
  const failed = ({ outcomes, n }: StatsStep) => (n > 0 ? (outcomes.fail + outcomes.timeout) / n : null)
  const columns: DataColumn<StatsStep>[] = [
    { key: 'step', label: words.step, name: true, value: (step) => step.step, cell: (step) => <code>{step.step}</code> },
    figure('runs', words.runs, (step) => step.n, (step) => step.n),
    figure('p50', 'p50', (step) => step.p50, (step) => formatSeconds(step.p50)),
    figure('p90', 'p90', (step) => step.p90, (step) => formatSeconds(step.p90)),
    figure('max', t.common.max, (step) => step.max, (step) => formatSeconds(step.max)),
    figure('slow', `> ${formatSeconds(slowSeconds)}`, (step) => step.slow, (step) => formatShare(step.slow * 100), words.slow(formatSeconds(slowSeconds))),
    {
      ...figure('spread', words.spread, meanBucket, (step) => <Buckets counts={step.buckets} />, buckets().join('\n')),
      lead: true,
      widthKey: () => 'buckets',
    },
    figure('cold', words.cold, (step) => step.cold.p50, (step) => <Starts spread={step.cold} />, words.coldTitle),
    figure('warm', words.warm, (step) => step.warm.p50, (step) => <Starts spread={step.warm} />, words.warmTitle),
    {
      ...figure('failed', words.failed, failed, (step) => percent(step.outcomes.fail + step.outcomes.timeout, step.n), words.failedTitle),
      cellTitle: ({ outcomes }) => words.outcomes(outcomes.fail, outcomes.timeout, outcomes.killed, outcomes.unknown),
    },
    figure('share', words.share, (step) => step.share, (step) => (step.share === null ? '—' : formatShare(step.share * 100)), words.shareTitle),
    {
      ...figure('weekly', words.weekly, (step) => step.weeks.at(-1)?.p90 ?? null, (step) => <Weeks weeks={step.weeks} />, words.weeklyTitle),
      lead: true,
      widthKey: (step) => String(Math.min(step.weeks.length, WEEKS_SHOWN)),
    },
  ]
  const { search, table } = useDataTable({
    rows: steps,
    columns,
    rowKey: (step) => step.step,
    initial: { column: 'runs', down: true },
    searchText: (step) => step.step,
    line: factsLine(columns),
  })
  return (
    <div className="steps">
      {search}
      {table}
    </div>
  )
}

/** Where a step's runs sit on the scale of lengths, as one figure to sort by: the mean of the bars' places. */
function meanBucket({ buckets: counts }: StatsStep): number | null {
  const total = counts.reduce((sum, count) => sum + count, 0)
  return total === 0 ? null : counts.reduce((sum, count, index) => sum + count * index, 0) / total
}

/** The median of the cold or warm starts and how many they were. */
function Starts({ spread }: { spread: StatsStep['cold'] }) {
  return (
    <span title={`${t.stats.steps.launches(spread.n)}, p90 ${formatSeconds(spread.p90)}`}>
      {formatSeconds(spread.p50)} <span className="steps__count">{spread.n}</span>
    </span>
  )
}

function Buckets({ counts }: { counts: number[] }) {
  const top = Math.max(1, ...counts)
  const labels = buckets()
  return (
    <span className="steps-buckets" aria-label={counts.map((count, index) => `${labels[index]}: ${count}`).join(', ')}>
      {counts.map((count, index) => (
        <span key={index} className="steps-buckets__bar" title={`${labels[index]}: ${count}`}>
          <span style={{ height: `${count === 0 ? 0 : Math.max(8, (count / top) * 100)}%` }} />
        </span>
      ))}
    </span>
  )
}

function Weeks({ weeks }: { weeks: StatsStepWeek[] }) {
  const shown = weeks.slice(-WEEKS_SHOWN)
  const top = Math.max(1, ...shown.map((week) => week.p90))
  return (
    <span className="steps-buckets steps-weeks">
      {shown.map((week) => (
        <span
          key={week.week}
          className={`steps-buckets__bar${week.grewP50 || week.grewP90 ? ' steps-weeks__grew' : ''}`}
          title={`${t.stats.steps.week(shortDay(week.week))}: ${t.stats.steps.launches(week.n)}, p50 ${formatSeconds(week.p50)}, p90 ${formatSeconds(week.p90)}`}
        >
          <span style={{ height: `${Math.max(8, (week.p90 / top) * 100)}%` }} />
        </span>
      ))}
    </span>
  )
}

function UnknownSteps({ unknown }: { unknown: StatsUnknownStep[] }) {
  return (
    <Fold className="steps-unknown" summary={<>{t.stats.steps.unruled}</>}>
      {() => <UnknownTable unknown={unknown} />}
    </Fold>
  )
}

function UnknownTable({ unknown }: { unknown: StatsUnknownStep[] }) {
  const figure = (key: string, label: string, value: (each: StatsUnknownStep) => number, format: (value: number) => ReactNode): DataColumn<StatsUnknownStep> => ({
    key,
    label,
    numeric: true,
    value,
    cell: (each) => format(value(each)),
  })
  const { search, table } = useDataTable({
    rows: unknown,
    columns: [
      { key: 'command', label: t.stats.steps.command, name: true, value: (each) => each.signature, cell: (each) => <code>{each.signature}</code>, cellTitle: (each) => each.command },
      figure('runs', t.stats.steps.runs, (each) => each.n, (value) => value),
      figure('total', t.common.total, (each) => each.seconds, formatSeconds),
      figure('max', t.common.max, (each) => each.max, formatSeconds),
    ],
    rowKey: (each) => each.signature,
    initial: { column: 'total', down: true },
    searchText: (each) => `${each.signature} ${each.command}`,
  })
  return (
    <div className="steps">
      {search}
      {table}
    </div>
  )
}
