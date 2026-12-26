import { Fold } from '../ui/Fold.js'
import { useState } from 'react'
import { Link } from 'react-router'
import type { LaunchDay } from '../../../src/chain/launches.js'
import { localized, t } from '../i18n/index.js'
import { projectPath } from '../state.js'
import { Card } from '../ui/blocks.js'
import { ProjectLabel, useProjectLabel } from '../ui/ProjectLabel.js'
import { seriesStyle } from '../ui/series.js'
import { launchSeries } from './launchSeries.js'

const DAY = localized((language) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', weekday: 'short' }))
const MONTH = localized((language) => new Intl.DateTimeFormat(language, { month: 'short' }))

export function localDate(day: string): Date {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year!, month! - 1, date)
}

/**
 * The busiest projects in their colours, the others in one grey; no launches — no chart. `slots` — the projects of the
 * config in its order, each with its slot (`projectSlots`).
 */
export function LaunchChart({ days, slots }: { days: LaunchDay[]; slots: Record<string, number | null> }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const label = useProjectLabel()
  const { top, rest } = launchSeries(days, slots)
  const series = [
    ...top.map((each) => ({ ...each, id: each.project, name: label(each.project) })),
    ...(rest === null ? [] : [{ id: 'rest', project: null, name: t.launches.more(rest.projects.length), slot: null, total: rest.total, counts: rest.counts }]),
  ]
  const total = series.reduce((sum, each) => sum + each.total, 0)
  if (total === 0) return null
  const totals = days.map((_, index) => series.reduce((sum, each) => sum + each.counts[index]!, 0))
  const max = Math.max(...totals)

  return (
    <Card
      className="chart"
      title={t.launches.title(days.length)}
      titleId="launch-chart-title"
      actions={<span className="chart__total">{t.launches.count(total)}</span>}
    >
      <ul className="chart__legend">
        {series.map((each) => (
          <li key={each.id} className="chart__key" style={seriesStyle(each.slot)}>
            <span className="chart__swatch" aria-hidden="true" />
            {each.project === null ? (
              <span title={rest!.projects.map(label).join('\n')}>{each.name}</span>
            ) : (
              <Link to={projectPath(each.project)} className="chart__key-link">
                <ProjectLabel project={each.project} />
              </Link>
            )}
            <span className="chart__key-count">{each.total}</span>
          </li>
        ))}
      </ul>

      <div className="chart__plot" onMouseLeave={() => setHovered(null)}>
        <div className="chart__axis" aria-hidden="true">
          <span>{max}</span>
          <span>0</span>
        </div>
        <div className="chart__columns">
          {days.map((day, index) => {
            const date = localDate(day.day)
            const sum = totals[index]!
            const stack = series.filter((each) => each.counts[index]! > 0)
            return (
              <div
                key={day.day}
                className="chart__column"
                tabIndex={0}
                aria-label={`${DAY().format(date)}: ${t.launches.count(sum)}`}
                onMouseEnter={() => setHovered(index)}
                onFocus={() => setHovered(index)}
                onBlur={() => setHovered(null)}
                onClick={() => setHovered(index)}
              >
                <div className="chart__track">
                  <div className="chart__stack" style={{ height: `${(sum / max) * 100}%` }}>
                    {stack.map((each) => (
                      <span key={each.id} className="chart__segment" style={{ ...seriesStyle(each.slot), flexGrow: each.counts[index] }} />
                    ))}
                  </div>
                </div>
                <span className="chart__day">
                  {date.getDate()}
                  {(index === 0 || date.getDate() === 1) && (
                    <span className="chart__month">{MONTH().format(date).replace('.', '')}</span>
                  )}
                </span>
                {hovered === index && (
                  <div className={`chart__tip chart__tip--${index < days.length / 2 ? 'right' : 'left'}`} role="tooltip">
                    <strong>{DAY().format(date)}</strong>
                    {stack.length === 0 ? (
                      <span className="chart__tip-row">{t.launches.noneOnDay}</span>
                    ) : (
                      [...stack].reverse().map((each) => (
                        <span key={each.id} className="chart__tip-row" style={seriesStyle(each.slot)}>
                          <span className="chart__swatch" aria-hidden="true" />
                          {each.name}
                          <span className="chart__tip-count">{each.counts[index]}</span>
                        </span>
                      ))
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <Fold className="chart__table" summary={<>{t.launches.table}</>}>
        {() => (
          <div className="chart__table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t.launches.day}</th>
                  {series.map((each) => (
                    <th key={each.id} scope="col">
                      {each.name}
                    </th>
                  ))}
                  <th scope="col">{t.common.total}</th>
                </tr>
              </thead>
              <tbody>
                {days.map((day, index) => (
                  <tr key={day.day}>
                    <th scope="row">{DAY().format(localDate(day.day))}</th>
                    {series.map((each) => (
                      <td key={each.id}>{each.counts[index]}</td>
                    ))}
                    <td>{totals[index]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Fold>
    </Card>
  )
}
