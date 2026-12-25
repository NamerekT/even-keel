import { Fragment } from 'react'
import type { ReportRow } from '../../../src/reports/model.js'
import { reportTexts } from '../i18n/report-texts.js'
import { formatDuration } from '../stats/format.js'
import { SectionLabel } from '../ui/blocks.js'
import { pressBlock, pressKey } from '../ui/press.js'
import './reports.css'

/** The table of reports, a line each: the last ones on the project's page, all of them in the archive under their `months`. */
export function ReportRows({ rows, months = false, onOpen }: { rows: readonly ReportRow[]; months?: boolean; onOpen: (report: string) => void }) {
  const text = reportTexts()
  // The day a report ends on: one that ends at midnight is of the day before.
  const monthOf = (row: ReportRow) => text.month(new Date(Date.parse(row.to) - 1).toISOString(), row.zone)
  return (
    <div className="report-rows">
      <div className="report-row report-row--head">
        <span>{text.period}</span>
        <span className="report-num">{text.done}</span>
        <span className="report-num">{text.waits}</span>
        <span className="report-num report-row__wide">{text.worked}</span>
        <span className="report-num report-row__wide">{text.ranOut}</span>
      </div>
      {rows.map((row, index) => {
        const month = months ? monthOf(row) : null
        return (
          <Fragment key={row.id}>
            {month !== null && (index === 0 || monthOf(rows[index - 1]!) !== month) && <SectionLabel className="report-rows__month">{month}</SectionLabel>}
            <div {...pressBlock} className="report-row report-row--open">
              <span className="report-row__period">
                <button {...pressKey} type="button" className="report-key report-key--plain" onClick={() => onOpen(row.id)}>
                  {text.label(row)}
                </button>
                {row.kind === 'week' && <span className="tag">{text.week}</span>}
              </span>
              <span className="report-num">{text.count(row.done)}</span>
              <span className={row.waits === null || row.waits === 0 ? 'report-num report-quiet' : 'report-num report-waits'}>{row.waits === null || row.waits === 0 ? '—' : text.count(row.waits)}</span>
              <span className="report-num report-row__wide">{formatDuration(Math.round(row.workedMs / 1000))}</span>
              <span className={row.ranOut === 0 ? 'report-num report-row__wide report-quiet' : 'report-num report-row__wide'}>{row.ranOut === 0 ? '—' : text.count(row.ranOut)}</span>
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}
