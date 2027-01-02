import type { ReactNode } from 'react'
import type { StatsTaskRow } from '../../../src/stats/model.js'
import { t } from '../i18n/index.js'
import { Tipped } from '../ui/Tipped.js'
import { accuracy, type AccuracyGroup } from './accuracy.js'
import { Section, type FoldControl } from './common.js'
import { formatDuration, formatRatio, formatShare, modelLabel } from './format.js'
import { Tile, TileGrid } from '../ui/blocks.js'
import { Fold } from '../ui/Fold.js'
import { estimateRemark, type EstimateRemark } from './remarks.js'

type BreakdownKey = 'project' | 'component' | 'model'

const BREAKDOWNS: { key: BreakdownKey; label: (key: string | null) => string }[] = [
  { key: 'project', label: (key) => key ?? '—' },
  { key: 'component', label: (key) => key ?? t.stats.estimate.noComponent },
  { key: 'model', label: (key) => (key === null ? t.stats.estimate.unknown : modelLabel(key)) },
]

export function EstimateSection({ tasks, fold }: { tasks: StatsTaskRow[]; fold: FoldControl }) {
  const result = accuracy(tasks)
  if (result.done === 0 && result.open === 0) return null
  const skipped = [
    result.unestimated > 0 && t.stats.estimate.unestimated(result.unestimated),
    result.open > 0 && t.stats.estimate.open(result.open),
  ].filter((each) => each !== false)
  const within: TileRow[] = [
    ...(result.within2 === null ? [] : [[t.stats.estimate.within2Label, formatShare(result.within2)] satisfies TileRow]),
    [t.stats.estimate.comparedLabel, result.compared],
    ...(skipped.length === 0
      ? []
      : [
          [
            t.stats.estimate.skipped,
            <Tipped focusable inline tip={skipped.map((line) => <span key={line}>{line}<br /></span>)}>
              <span className="tile-rows__tipped">{result.unestimated + result.open}</span>
            </Tipped>,
          ] satisfies TileRow,
        ]),
  ]

  return (
    <Section
      title={t.stats.estimate.title}
      help={t.stats.estimate.note}
      fold={fold}
      remark={remarkText(estimateRemark(result))}
      aside={
        <>
          <span className="stats-section__count">{formatShare(result.within)}</span>
        </>
      }
    >
      <TileGrid>
        <Tile label={t.stats.estimate.median} value={formatDuration(result.medianS)} note={t.stats.estimate.done(result.done)} />
        <Tile label={t.stats.estimate.within} value={formatShare(result.within)}>
          <TileRows rows={within} />
        </Tile>
        {result.baseline && (
          <Tile
            label={t.stats.estimate.baseline}
            value={formatShare(result.baseline.within)}
            note={<span title={t.stats.estimate.baselineTitle}>{t.stats.estimate.baselineNote}</span>}
          >
            <TileRows rows={[[t.stats.estimate.within2Label, formatShare(result.baseline.within2)]]} />
          </Tile>
        )}
        <Tile label={t.stats.estimate.ratio} value={formatRatio(result.ratio)} note={ratioNote(result.ratio)} />
      </TileGrid>
      {result.compared > 0 && (
        <div className="estimates">
          {BREAKDOWNS.map((breakdown) => (
            <Breakdown key={breakdown.key} title={t.stats.estimate[breakdown.key]} groups={result.groups[breakdown.key]} label={breakdown.label} limit={breakdown.key === 'component' ? 10 : undefined} />
          ))}
        </div>
      )}
    </Section>
  )
}

type TileRow = [label: string, value: ReactNode]

/** A tile's secondary figures, a captioned row each under its big number. */
function TileRows({ rows }: { rows: TileRow[] }) {
  return (
    <dl className="tile-rows">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function remarkText(remark: EstimateRemark | null): string | null {
  if (remark === null) return null
  const { remarks } = t.stats
  if (remark.kind === 'optimist' || remark.kind === 'pessimist') return remarks[remark.kind](formatRatio(remark.ratio))
  return remarks[remark.kind]
}

function ratioNote(ratio: number | null): string {
  if (ratio === null) return t.stats.estimate.noEstimates
  if (ratio < 1) return t.stats.estimate.faster
  return ratio > 1 ? t.stats.estimate.slower : t.stats.estimate.exact
}

function Breakdown({ title, groups, label, limit }: { title: string; groups: AccuracyGroup[]; label: (key: string | null) => string; limit?: number }) {
  const ordered = limit === undefined ? groups : [...groups].sort((a, b) => b.tasks - a.tasks)
  const rows = (list: AccuracyGroup[]) => list.map((group) => (
    <tr key={group.key ?? ''}>
      <td>{label(group.key)}</td>
      <td className="data-table__num">{group.tasks}</td>
      <td className="data-table__num">{formatShare(group.within)}</td>
      <td className="data-table__num">{formatShare(group.within2)}</td>
      <td className="data-table__num">{formatShare(group.baseline.within)}</td>
      <td className="data-table__num">{formatRatio(group.ratio)}</td>
    </tr>
  ))
  return (
    <div className="estimates__scroll">
      <table className="data-table estimates__table">
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col" className="data-table__num" title={t.stats.estimate.comparedTitle}>
              {t.stats.estimate.tasks}
            </th>
            <th scope="col" className="data-table__num" title={t.stats.estimate.withinTitle}>
              ×1.5
            </th>
            <th scope="col" className="data-table__num" title={t.stats.estimate.within2Title}>
              ×2
            </th>
            <th scope="col" className="data-table__num" title={t.stats.estimate.baselineTitle}>
              {t.stats.estimate.baselineColumn}
            </th>
            <th scope="col" className="data-table__num" title={t.stats.estimate.medianTitle}>
              {t.stats.estimate.medianColumn}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows(ordered.slice(0, limit))}
        </tbody>
      </table>
      {limit !== undefined && ordered.length > limit && <Fold summary={t.stats.tasks.all(ordered.length)}>
        <table className="data-table estimates__table"><tbody>{rows(ordered.slice(limit))}</tbody></table>
      </Fold>}
    </div>
  )
}
