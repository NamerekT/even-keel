import { useRef, type CSSProperties } from 'react'
import type { CheckpointThreshold } from '../../../src/stats/checkpoint.js'
import type { StatsPeriod, StatsShare } from '../../../src/stats/model.js'
import { folderAccount, folderLabel, tallyPlace } from '../accountName.js'
import { formatTokens } from '../format.js'
import { useLive } from '../live/context.js'
import { language, t } from '../i18n/index.js'
import { Tile, TileGrid } from '../ui/blocks.js'
import { useDataTable, type DataColumn } from '../ui/DataTable.js'
import { Fold, FoldSlot } from '../ui/Fold.js'
import { Tipped } from '../ui/Tipped.js'
import { TONES, toneStyle } from '../ui/series.js'
import { useHeightGlide } from '../ui/useHeightGlide.js'
import { Section, type FoldControl } from './common.js'
import {
  costChange,
  entrypointLabel,
  formatRatio,
  formatShare,
  formatUsd,
  limitAccounts,
  modelLabel,
  weeklyLimit,
  type AccountWindows,
  type WeeklyLimit,
} from './format.js'
import { dayCount, formatDay, formatRange, previousRange, type DayRange } from './period.js'
import { sourcesRemark, stampOf, type Stamp } from './remarks.js'

/** The days an answer is about: until the next one comes the page's own range is ahead of the numbers shown. */
const rangeOf = (period: StatsPeriod): DayRange => ({ from: period.query.from, to: period.query.to })

/** A note that takes one more line in another period glides what stands under the tiles. */
export function Tiles({ period }: { period: StatsPeriod }) {
  const frame = useRef<HTMLDivElement>(null)
  useHeightGlide(frame, period)
  return (
    <div ref={frame} className="stats-tiles">
      <PeriodTiles period={period} />
    </div>
  )
}

function PeriodTiles({ period }: { period: StatsPeriod }) {
  const { current, previous } = period
  const range = rangeOf(period)
  const change = costChange(current.cost, previous.cost)
  const days = dayCount(range)
  const limit = weeklyLimit(current.limit, current.cost, range, period.limits)
  const share = (part: number) => (current.cost > 0 ? (part / current.cost) * 100 : null)
  const stamp = stampOf(current, previous)

  return (
    <TileGrid className="stats-tiles--stamped">
      {stamp !== null && <StampMark key={`${stamp.kind}:${period.query.from}:${period.query.to}`} stamp={stamp} />}
      <Tile
        label={t.stats.summary.cost}
        value={formatUsd(current.cost)}
        note={
          <>
            {change === null ? (
              t.stats.summary.noPrevious
            ) : (
              <span title={formatRange(previousRange(range))}>{t.stats.summary.change(change, days)}</span>
            )}
            {current.unpriced > 0 && <span className="stats-tile__line">{t.stats.summary.unpriced(current.unpriced)}</span>}
          </>
        }
      />
      <Tile
        label={t.stats.summary.limit}
        value={limit.share === null ? '—' : `${limit.perWeek ? '≈ ' : ''}${formatShare(limit.share)}`}
        note={limitNote(limit)}
      />
      <Tile
        label={t.stats.summary.tasks}
        value={`${current.tasks} / ${current.sessions}`}
        note={`${current.messages.toLocaleString(language)} ${t.stats.summary.answers(current.messages)}`}
      />
      <Tile
        label={t.stats.summary.stuck}
        value={<>{formatUsd(current.stuckCost)}<span className="stats-tile__share">{formatShare(share(current.stuckCost))}</span></>}
        note={t.stats.summary.stuckNote}
      />
      <Tile
        label={t.stats.summary.own}
        value={<>{formatUsd(current.ownCost)}<span className="stats-tile__share">{formatShare(share(current.ownCost))}</span></>}
        note={t.stats.summary.ownNote(current.fixes, current.carries)}
      />
    </TileGrid>
  )
}

const STAMP_TONE: Record<Stamp['kind'], 'good' | 'bad'> = { calm: 'good', overspend: 'bad', aground: 'bad', bargain: 'good', evenKeel: 'good' }

function StampMark({ stamp }: { stamp: Stamp }) {
  const { stamps } = t.stats
  const [word, caption] =
    stamp.kind === 'overspend'
      ? stamps.overspend(formatRatio(stamp.times))
      : stamp.kind === 'aground'
        ? stamps.aground(formatShare(stamp.share))
        : stamps[stamp.kind]
  return (
    <span className={`stats-stamp stats-stamp--${STAMP_TONE[stamp.kind]}`}>
      <span className="stats-stamp__word">{word}</span>
      <span className="stats-stamp__caption">{caption}</span>
    </span>
  )
}

function limitNote(limit: WeeklyLimit): string {
  if (limit.share === null) return t.stats.summary.noLimit
  const span = [limit.from && t.stats.summary.from(formatDay(limit.from, false)), limit.to && t.stats.summary.to(formatDay(limit.to, false))]
    .filter(Boolean)
    .join(' ')
  return limit.perWeek ? t.stats.summary.perWeek(span) : t.stats.summary.sum(span)
}

function LimitAccounts({ rows }: { rows: AccountWindows[] }) {
  const { state } = useLive()
  const { summary } = t.stats
  const closed = rows.some((each) => each.closed.length > 0)
  const open = rows.some((each) => each.open.length > 0)
  const nameOf = ({ account }: AccountWindows) => {
    const place = tallyPlace(state, account)
    return place === undefined ? folderLabel(state?.account, account) : `${folderAccount(state, place).name} ${state!.machineNames![place.machine]}`
  }
  const name = ({ account }: AccountWindows) => {
    const place = tallyPlace(state, account)
    return (
      <span className="limit-accounts__name" title={place?.account ?? account}>
        {place === undefined ? folderLabel(state?.account, account) : <>{folderAccount(state, place).name} <span className="tag">{state!.machineNames![place.machine]}</span></>}
      </span>
    )
  }
  // A column of windows sorts by its fullest one.
  const peaks = (key: 'closed' | 'open', label: string, said?: string): DataColumn<AccountWindows> => ({
    key,
    label,
    lead: true,
    numeric: true,
    value: (row) => (row[key].length === 0 ? null : Math.max(...row[key])),
    cell: (row) => (
      <span className={key === 'open' ? 'limit-accounts__peaks limit-accounts__peaks--open' : 'limit-accounts__peaks'}>
        {row[key].map((peak, index) => (
          <span
            key={index}
            className="limit-accounts__peak"
            style={{ '--peak': `${Math.min(100, peak)}%` } as CSSProperties}
            aria-label={said && `${formatShare(peak)} ${said}`}
          >
            {formatShare(peak)}
          </span>
        ))}
      </span>
    ),
  })
  const { search, table } = useDataTable({
    rows,
    columns: [
      { key: 'account', label: summary.account, name: true, value: nameOf, cell: name },
      ...(closed ? [peaks('closed', summary.closed)] : []),
      ...(open ? [peaks('open', summary.open, summary.open)] : []),
    ],
    rowKey: (row) => row.account,
    initial: { column: 'closed', down: true },
    searchText: nameOf,
  })
  return (
    <div className="limit-accounts">
      {search}
      {table}
    </div>
  )
}

export function Sources({ period }: { period: StatsPeriod }) {
  const mono = sourcesRemark(period.models)
  return (
    <FoldSlot>
      {period.current.cost > 0 && (
        <Section title={t.stats.summary.sources} remark={mono && t.stats.remarks.mono(modelLabel(mono.model))}>
          <div className="sources">
            <ShareBar title={t.stats.summary.model} shares={period.models} label={modelLabel} />
            <ShareBar title={t.stats.summary.entrypoint} shares={period.entrypoints} label={entrypointLabel} />
          </div>
        </Section>
      )}
    </FoldSlot>
  )
}

export function Limits({ period, fold }: { period: StatsPeriod; fold: FoldControl }) {
  const rows = dayCount(rangeOf(period)) > 7 ? limitAccounts(period.windows) : []
  return (
    <FoldSlot>
      {rows.length > 0 && (
        <Section title={t.stats.summary.limitsByAccount} fold={fold} aside={<span className="stats-section__count">{rows.length}</span>}>
          <LimitAccounts rows={rows} />
        </Section>
      )}
    </FoldSlot>
  )
}

export function Checkpoints({ thresholds, projects, fold }: { thresholds: CheckpointThreshold[]; projects: string[] | null; fold: FoldControl }) {
  const shown = thresholds.filter((each) => projects === null || projects.includes(each.project))
  if (shown.length === 0) return null
  const pinned = shown.filter((each) => each.source === 'config')
  const spent = shown.filter((each) => each.source === 'spent')
  return (
    <Section title={t.stats.checkpoint.title} fold={fold} help={t.stats.checkpoint.note} aside={<span className="stats-section__count">{shown.length}</span>}>
      {spent[0] !== undefined && <Tipped focusable inline align="start" tip={spent.map((each) => each.project).join(', ')}>
        <span className="checkpoints__defaults">{t.stats.checkpoint.spent(formatTokens(spent[0].tokens), spent.length)}</span>
      </Tipped>}
      {pinned.length > 0 && <ul className="checkpoints">
        {pinned.map((each) => (
          <li key={each.project}>
            <span className="checkpoints__project">{each.project}</span>
            <span className="checkpoints__first">{formatTokens(each.tokens)}</span>
            <span className="checkpoints__source">{t.stats.checkpoint.pinned}</span>
          </li>
        ))}
      </ul>}
    </Section>
  )
}

function ShareBar({ title, shares, label }: { title: string; shares: StatsShare[]; label: (key: string) => string }) {
  const total = shares.reduce((sum, each) => sum + each.cost, 0)
  const shown = shares.filter((each) => each.cost > 0)
  const major = shown.filter(each => each.cost / total >= 0.01)
  const tail = shown.filter(each => each.cost / total < 0.01)
  const slot = (index: number) => (index < TONES ? index + 1 : null)
  const key = (each: StatsShare) => (
    <li key={each.key} className="sources__key" style={toneStyle(slot(shown.indexOf(each)))}>
      <span className="sources__name">
        <span className="chart__swatch" aria-hidden="true" />
        {label(each.key)}
      </span>
      <span className="sources__sum">{formatUsd(each.cost)}</span>
      <span className="sources__share">{formatShare(total > 0 ? (each.cost / total) * 100 : null)}</span>
    </li>
  )
  // The tail is under 1% each: its tip names each one with its sum, the share would say "< 1%" every line.
  const others = (
    <Tipped inline tip={tail.map((each) => <span key={each.key}>{label(each.key)}: {formatUsd(each.cost)}<br /></span>)}>
      <span className="sources__others">
        {t.stats.others}
        <span className="sources__share">{formatShare((tail.reduce((sum, each) => sum + each.cost, 0) / total) * 100)}</span>
      </span>
    </Tipped>
  )
  return (
    <div className="sources__row">
      <h3 className="sources__title">{title}</h3>
      <div className="sources__bar" aria-hidden="true">
        {shown.map((each, index) => (
          <span key={index} style={{ ...toneStyle(slot(index)), flexGrow: (each.cost / total) * 100 }} />
        ))}
      </div>
      <ul className="sources__legend">{major.map(key)}</ul>
      {tail.length > 0 && <Fold summary={others}>
        <ul className="sources__legend">{tail.map(key)}</ul>
      </Fold>}
    </div>
  )
}
