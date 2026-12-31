import { useRef, useState } from 'react'
import { t } from '../i18n/index.js'
import { NextIcon, PrevIcon } from '../ui/icons.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { formatUsd } from './format.js'
import { heatLevel } from './history.js'
import { addDays, addMonths, formatDay, monthEnd, type DayRange } from './period.js'

type Mode = { kind: 'days'; month: string } | { kind: 'months'; year: number } | { kind: 'years' }

function sorted(a: string, b: string): DayRange {
  return a <= b ? { from: a, to: b } : { from: b, to: a }
}

function monthOf(day: string): string {
  return `${day.slice(0, 7)}-01`
}

interface Props {
  range: DayRange
  today: string
  firstDay: string | null
  heat: Map<string, number>
  onPick: (range: DayRange) => void
}

export function Calendar(props: Props) {
  const latest = addMonths(monthOf(props.today), -1)
  const [mode, setMode] = useState<Mode>({ kind: 'days', month: [addMonths(monthOf(props.range.to), -1), latest].sort()[0]! })
  const frame = useRef<HTMLDivElement>(null)
  useHeightGlide(frame, mode.kind)
  return (
    <div ref={frame} className="calendar__frame">
      <CalendarView {...props} latest={latest} mode={mode} setMode={setMode} />
    </div>
  )
}

function CalendarView({ range, today, firstDay, heat, onPick, latest, mode, setMode }: Props & { latest: string; mode: Mode; setMode: (mode: Mode) => void }) {
  const [anchor, setAnchor] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const shown = anchor === null ? range : sorted(anchor, hover ?? anchor)
  const dayMax = Math.max(0, ...heat.values())

  const pick = (day: string) => {
    if (anchor === null) return setAnchor(day)
    setAnchor(null)
    onPick(sorted(anchor, day))
  }

  if (mode.kind === 'years') {
    const first = Number((firstDay ?? today).slice(0, 4))
    const last = Number(today.slice(0, 4))
    const years = Array.from({ length: last - first + 1 }, (_, index) => first + index)
    const costs = years.map((year) => sumWhere(heat, (day) => day.startsWith(`${year}-`)))
    const max = Math.max(0, ...costs)
    return (
      <div className="calendar">
        {/* No arrows here, but quick presses that began on the month's title end on this one. */}
        <div className="calendar__head turn-strip">
          <span className="calendar__title calendar__title--static">{t.stats.period.years}</span>
        </div>
        <div className="calendar__grid calendar__grid--wide">
          {years.map((year, index) => (
            <button
              key={year}
              type="button"
              className={`calendar__cell calendar__cell--wide heat-${heatLevel(costs[index]!, max)}`}
              title={formatUsd(costs[index]!)}
              onClick={() => setMode({ kind: 'months', year })}
            >
              {year}
            </button>
          ))}
        </div>
      </div>
    )
  }

  if (mode.kind === 'months') {
    const costs = t.stats.period.monthsShort.map((_, index) => sumWhere(heat, (day) => day.startsWith(`${mode.year}-${String(index + 1).padStart(2, '0')}-`)))
    const max = Math.max(0, ...costs)
    return (
      <div className="calendar">
        <div className="calendar__head turn-strip">
          <button type="button" className="calendar__nav" aria-label={t.stats.period.previousYear} onClick={() => setMode({ kind: 'months', year: mode.year - 1 })}>
            <PrevIcon />
          </button>
          <button type="button" className="calendar__title" onClick={() => setMode({ kind: 'years' })}>
            {mode.year}
          </button>
          <button
            type="button"
            className="calendar__nav"
            aria-label={t.stats.period.nextYear}
            disabled={mode.year >= Number(today.slice(0, 4))}
            onClick={() => setMode({ kind: 'months', year: mode.year + 1 })}
          >
            <NextIcon />
          </button>
        </div>
        <div className="calendar__grid calendar__grid--wide">
          {t.stats.period.monthsShort.map((name, index) => {
            const month = `${mode.year}-${String(index + 1).padStart(2, '0')}-01`
            return (
              <button
                key={month}
                type="button"
                className={`calendar__cell calendar__cell--wide heat-${heatLevel(costs[index]!, max)}`}
                disabled={month > today}
                title={formatUsd(costs[index]!)}
                onClick={() => setMode({ kind: 'days', month: month > latest ? latest : month })}
              >
                {name}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  const months = [mode.month, addMonths(mode.month, 1)]
  return (
    <div className="calendar calendar--days" onMouseLeave={() => setHover(null)}>
      {months.map((month, index) => (
        // By place: the arrow just pressed stays the same button and keeps the focus.
        <div key={index} className="calendar__month">
          <div className="calendar__head turn-strip">
            {index === 0 ? (
              <button type="button" className="calendar__nav" aria-label={t.stats.period.previousMonth} onClick={() => setMode({ kind: 'days', month: addMonths(mode.month, -1) })}>
                <PrevIcon />
              </button>
            ) : (
              <span className="calendar__nav-gap" />
            )}
            <button type="button" className="calendar__title" onClick={() => setMode({ kind: 'months', year: Number(month.slice(0, 4)) })}>
              {t.stats.period.months[Number(month.slice(5, 7)) - 1]} {month.slice(0, 4)}
            </button>
            {index === 1 ? (
              <button
                type="button"
                className="calendar__nav"
                aria-label={t.stats.period.nextMonth}
                disabled={mode.month >= latest}
                onClick={() => setMode({ kind: 'days', month: addMonths(mode.month, 1) })}
              >
                <NextIcon />
              </button>
            ) : (
              <span className="calendar__nav-gap" />
            )}
          </div>
          <div className="calendar__grid">
            {t.stats.period.weekdays.map((name, weekday) => (
              <span key={weekday} className="calendar__weekday">
                {name}
              </span>
            ))}
            {monthDays(month).map((day, cell) => {
              if (day === null) return <span key={`gap-${cell}`} />
              const cost = heat.get(day) ?? 0
              const classes = ['calendar__cell', `heat-${heatLevel(cost, dayMax)}`]
              if (day >= shown.from && day <= shown.to) classes.push('calendar__cell--in')
              if (day === shown.from) classes.push('calendar__cell--from')
              if (day === shown.to) classes.push('calendar__cell--to')
              if (day === today) classes.push('calendar__cell--today')
              return (
                <button
                  key={day}
                  type="button"
                  className={classes.join(' ')}
                  disabled={day > today}
                  title={`${formatDay(day)}: ${formatUsd(cost)}`}
                  onMouseEnter={() => setHover(day)}
                  onFocus={() => setHover(day)}
                  onClick={() => pick(day)}
                >
                  {Number(day.slice(8))}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <p className="calendar__state">{anchor === null ? t.stats.period.pickStart : t.stats.period.pickEnd(formatDay(anchor))}</p>
    </div>
  )
}

function monthDays(month: string): (string | null)[] {
  const weekday = (new Date(`${month}T00:00:00Z`).getUTCDay() + 6) % 7
  const days: (string | null)[] = Array.from({ length: weekday }, () => null)
  for (let day = month; day <= monthEnd(month); day = addDays(day, 1)) days.push(day)
  return days
}

function sumWhere(heat: Map<string, number>, test: (day: string) => boolean): number {
  let sum = 0
  for (const [day, cost] of heat) if (test(day)) sum += cost
  return sum
}
