import { Fragment, type ReactNode } from 'react'
import type { StatsSpend } from '../../../src/stats/model.js'
import { t } from '../i18n/index.js'
import { Fact } from '../ui/blocks.js'
import type { DataColumn } from '../ui/DataTable.js'
import { LimitCells } from '../ui/LimitCells.js'
import { limitFill } from '../ui/limitFill.js'
import { Tipped } from '../ui/Tipped.js'
import { formatShare, formatUsd } from './format.js'
import { compacts, type LimitMode } from './taskColumns.js'

/** The columns the tables of tasks and of chats share (BTN-2791). */

/** Lines of a tip or a note, one fact a line; `null` — nothing to say. */
function lines(texts: (string | null)[]): ReactNode | null {
  const said = texts.filter((text) => text !== null)
  if (said.length === 0) return null
  return said.map((text, index) => (
    <Fragment key={text}>
      {index > 0 && <br />}
      {text}
    </Fragment>
  ))
}

/**
 * The tip of a cost: the estimate by price where it was paid on a key, the keep-warm pings' part (BTN-1413) and the
 * agents' requests that wrote their context again, which keep-warm does not warm (BTN-1530).
 */
export function costTip(spend: Pick<StatsSpend, 'priceEstimate' | 'warmCost' | 'warmPings' | 'agentMisses' | 'agentMissCost'>): ReactNode | null {
  return lines([
    spend.priceEstimate === null ? null : t.stats.tasks.priceEstimate(formatUsd(spend.priceEstimate)),
    spend.warmCost === null ? null : t.stats.tasks.warm(formatUsd(spend.warmCost), spend.warmPings),
    spend.agentMisses === 0 ? null : t.stats.tasks.agentMisses(spend.agentMissCost === null ? null : formatUsd(spend.agentMissCost), spend.agentMisses),
  ])
}

export function costColumn<Row extends StatsSpend>(): DataColumn<Row> {
  const [label, tip] = t.stats.tasks.columns.cost!
  return {
    key: 'cost',
    label,
    tip,
    pick: t.stats.tasks.cost,
    numeric: true,
    value: (row) => row.cost,
    cellClass: () => 'tasks__cost',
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
}

/** What the limit column needs of a row: a report's rows have no more of a table's (BTN-2793). */
type RowShares = Pick<StatsSpend, 'limit' | 'limit5h'>

/** The share a row shows in a table of this mode. */
export const limitOf = (row: RowShares, mode: LimitMode) => (mode === '5h' ? row.limit5h : row.limit)

const weekShare = (limit: number) => t.stats.rowLimit.week(limit > 0 && limit < 1 ? t.stats.rowLimit.lessThanOne : formatShare(limit))

/** What the figure leaves out: the week beside the windows, or why there is no figure. */
function limitNote(row: RowShares, mode: LimitMode): ReactNode | null {
  if (mode === '5h') {
    const week = row.limit === null ? null : weekShare(row.limit)
    if (row.limit5h !== null) return week
    return week === null ? t.stats.rowLimit.noLimit : lines([t.stats.rowLimit.noWindow, week])
  }
  return row.limit === null ? t.stats.rowLimit.noLimit : null
}

export function limitColumn<Row extends RowShares>(mode: LimitMode): DataColumn<Row> {
  const [label, tip] = mode === '5h' ? t.stats.rowLimit.limit5h : t.stats.rowLimit.limit7d
  // A cell is a 5-hour window: a share of the week has none.
  const cells = (row: Row) => (mode === '5h' ? row.limit5h : null)
  const figure = (row: Row) => {
    const windows = cells(row)
    return (
      <span className="limit-figure">
        <span className="limit-figure__number">{formatShare(limitOf(row, mode))}</span>
        {windows !== null && <LimitCells share={windows} />}
      </span>
    )
  }
  return {
    key: 'limit',
    label,
    tip,
    numeric: true,
    lead: true,
    value: (row) => limitOf(row, mode),
    width: figure,
    widthKey: (row) => {
      const windows = cells(row)
      return `${formatShare(limitOf(row, mode))} ${windows === null ? 0 : limitFill(windows).length}`
    },
    cell: (row) => {
      const note = limitNote(row, mode)
      return note === null ? (
        figure(row)
      ) : (
        <Tipped tip={note} align="start" inline>
          {figure(row)}
        </Tipped>
      )
    },
  }
}

/** The week's share where a narrow row shows the windows and has no tip to hold it. */
export function WeekFact({ row, mode }: { row: StatsSpend; mode: LimitMode | null }) {
  if (mode !== '5h' || row.limit === null) return null
  return (
    <Fact label={t.stats.rowLimit.limit7d[0]}>
      <dd>{row.limit > 0 && row.limit < 1 ? t.stats.rowLimit.lessThanOne : formatShare(row.limit)}</dd>
    </Fact>
  )
}

export const compactsTip = (row: StatsSpend) => t.stats.tasks.compacts(row.compactsAuto, row.compactsManual)

export function compactsColumn<Row extends StatsSpend>(tip: string | undefined): DataColumn<Row> {
  const figure = (row: Row) => String(compacts(row) || '')
  return {
    key: 'compacts',
    label: t.stats.tasks.columns.compacts![0],
    tip,
    numeric: true,
    value: (row) => compacts(row) || null,
    width: figure,
    cell: (row) =>
      compacts(row) > 0 && (
        <Tipped tip={compactsTip(row)} inline>
          {figure(row)}
        </Tipped>
      ),
  }
}
