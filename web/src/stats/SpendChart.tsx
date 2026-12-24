import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { Card } from '../ui/blocks.js'
import { seriesStyle } from '../ui/series.js'
import { columnAt } from './chartGeometry.js'
import { ChartTip } from './ChartTip.js'
import { Segmented } from './common.js'
import { HelpTip } from '../pages/settingsParts.js'
import { formatShare, formatUsd } from './format.js'
import type { ChartData, Metric } from './history.js'
import { markKey, markTitle, type MarkPlace } from './marks.js'
import { MarkTip } from './MarkTip.js'
import { addDays, formatBucket, formatDay, formatOuterRange, nextBucket, type DayRange, type Step } from './period.js'

const METRICS: Metric[] = ['cost', 'limit', 'sessions']
const STEPS: Step[] = ['day', 'week', 'month']
const MAX_LABELS = 16
const LABEL_WIDTH = 64

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (element === null) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

export function formatMetric(value: number | null, metric: Metric): string {
  if (value === null) return '—'
  if (metric === 'cost') return formatUsd(value)
  if (metric === 'limit') return value === 0 ? '0 %' : formatShare(value)
  return String(Math.round(value))
}

function bucketTitle(bucket: string, step: Step, range: DayRange): string {
  if (step === 'day') return formatDay(bucket)
  const last = addDays(nextBucket(bucket, step), -1)
  const from = bucket < range.from ? range.from : bucket
  const to = last > range.to ? range.to : last
  return from === to ? formatDay(from) : `${formatDay(from, false)} — ${formatDay(to)}`
}

export function SpendChart({
  data,
  range,
  step,
  metric,
  onStep,
  onMetric,
  onZoom,
  zoomedFrom,
  onZoomOut,
  marks,
  picked,
  onPick,
}: {
  data: ChartData
  range: DayRange
  step: Step
  metric: Metric
  onStep: (step: Step) => void
  onMetric: (metric: Metric) => void
  onZoom: (range: DayRange) => void
  /** The period the shown one was picked from; null when it was not. */
  zoomedFrom: DayRange | null
  onZoomOut: () => void
  marks: Map<string, MarkPlace[]>
  picked: string[]
  onPick: (key: string, extend: boolean) => void
}) {
  const [hovered, setHovered] = useState<number | null>(null)
  const [hoveredMark, setHoveredMark] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ pointer: number; from: number; to: number } | null>(null)
  const columns = useRef<HTMLDivElement>(null)
  const { buckets, series } = data
  const max = Math.max(0, ...buckets.map((each) => each.total ?? 0))
  const unknown = buckets.some((each) => each.total === null)
  const [plot, width] = useWidth<HTMLDivElement>()
  const labels = width === 0 ? MAX_LABELS : Math.max(2, Math.min(MAX_LABELS, Math.floor(width / LABEL_WIDTH)))
  const every = Math.ceil(buckets.length / labels)
  const back = zoomedFrom === null ? null : formatOuterRange(zoomedFrom)

  // A finger is captured by the column it came down on, so the columns it crosses hear nothing: the end is read from the pointer's place.
  useEffect(() => {
    if (drag === null) return
    const under = (event: PointerEvent) => {
      const box = columns.current!.getBoundingClientRect()
      return columnAt(event.clientX, box.left, box.width, buckets.length)
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== drag.pointer) return
      const to = under(event)
      if (to !== drag.to) setDrag({ ...drag, to })
    }
    const finish = (event: PointerEvent) => {
      if (event.pointerId !== drag.pointer) return
      setDrag(null)
      const from = Math.min(drag.from, buckets.length - 1)
      const to = under(event)
      if (from === to) return
      setHovered(null)
      const first = buckets[Math.min(from, to)]!.bucket
      const last = addDays(nextBucket(buckets[Math.max(from, to)]!.bucket, step), -1)
      onZoom({ from: first < range.from ? range.from : first, to: last > range.to ? range.to : last })
    }
    // The browser took the finger over: it scrolls the page.
    const cancel = (event: PointerEvent) => {
      if (event.pointerId !== drag.pointer) return
      setDrag(null)
      setHovered(null)
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', finish)
    document.addEventListener('pointercancel', cancel)
    return () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', finish)
      document.removeEventListener('pointercancel', cancel)
    }
  }, [drag, buckets, step, range.from, range.to])

  // After a tap no mouse leaves the plot: a press anywhere else puts the tip away.
  useEffect(() => {
    if (hovered === null) return
    const away = (event: PointerEvent) => {
      if (!columns.current?.contains(event.target as Node)) setHovered(null)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [hovered])

  // One column is a press or the start of a scroll, not a stretch yet.
  const dragged = (index: number) =>
    drag !== null && drag.from !== drag.to && index >= Math.min(drag.from, drag.to) && index <= Math.max(drag.from, drag.to)

  return (
    <Card
      className="chart spend"
      title={t.stats.spend.titles[step]}
      titleId="spend-title"
      beside={
        back !== null && (
          <button type="button" className="button button--small spend__back" aria-label={t.stats.spend.back(back)} onClick={onZoomOut}>
            {`← ${back}`}
          </button>
        )
      }
      actions={
        <>
          <HelpTip text={`${t.stats.spend.zoom}${back !== null ? t.stats.spend.zoomOut : ''}.${marks.size > 0 ? t.stats.spend.marks : ''}`} />
          <Segmented
            label={t.stats.spend.metric}
            options={METRICS.map((each) => [each, ...t.stats.spend.metrics[each]])}
            value={metric}
            onChange={onMetric}
          />
          <Segmented label={t.stats.spend.step} options={STEPS.map((each) => [each, ...t.stats.spend.steps[each]])} value={step} onChange={onStep} />
        </>
      }
    >

      <div ref={plot} className="chart__plot" onMouseLeave={() => setHovered(null)} onDoubleClick={onZoomOut}>
        <div className="chart__axis" aria-hidden="true">
          <span>{max > 0 && formatMetric(max, metric)}</span>
          <span>0</span>
        </div>
        <div ref={columns} className="chart__columns spend__columns">
          {max === 0 && <p className="chart__empty">{unknown ? t.stats.summary.noLimit : t.stats.spend.empty}</p>}
          {buckets.map((row, index) => {
            const title = bucketTitle(row.bucket, step, range)
            const side = index < buckets.length / 2 ? 'right' : 'left'
            const places = marks.get(row.bucket) ?? []
            const tipMark = places.find(({ mark }) => markKey(mark) === hoveredMark)?.mark
            return (
              <div
                // By place, not by day: another period turns the same columns into its own, and their heights go over smoothly.
                key={index}
                className={dragged(index) ? 'chart__column spend__column spend__column--picked' : 'chart__column spend__column'}
                tabIndex={0}
                aria-label={`${title}: ${formatMetric(row.total, metric)}`}
                onPointerDown={(event) => {
                  if (event.button !== 0 || !event.isPrimary) return
                  event.preventDefault()
                  setDrag({ pointer: event.pointerId, from: index, to: index })
                }}
                onPointerEnter={() => setHovered(index)}
                onFocus={() => setHovered(index)}
                onBlur={() => setHovered(null)}
              >
                <div className="chart__track">
                  <div className="chart__stack" style={{ '--column': `${max === 0 ? 0 : ((row.total ?? 0) / max) * 100}%` } as CSSProperties}>
                    {series.map((each, at) => {
                      const value = row.values[at] ?? 0
                      return value > 0 ? (
                        // Percents: growth that adds up to less than 1 (a day under a dollar) would leave the column part empty.
                        <span key={each.key} className="chart__segment" style={{ ...seriesStyle(each.slot), flexGrow: (value / row.total!) * 100 }} />
                      ) : null
                    })}
                  </div>
                </div>
                {places.map(({ mark, offset }) => {
                  const key = markKey(mark)
                  const on = picked.includes(key)
                  return (
                    <button
                      key={key}
                      type="button"
                      className={on ? 'spend__mark spend__mark--on' : 'spend__mark'}
                      style={{ left: `${offset * 100}%` }}
                      aria-pressed={on}
                      aria-label={t.stats.spend.mark(markTitle(mark))}
                      onPointerDown={(event) => event.stopPropagation()}
                      onPointerEnter={() => setHoveredMark(key)}
                      onPointerLeave={() => setHoveredMark(null)}
                      onFocus={() => setHoveredMark(key)}
                      onBlur={() => setHoveredMark(null)}
                      onClick={(event) => onPick(key, event.shiftKey || event.ctrlKey || event.metaKey)}
                    />
                  )
                })}
                <span className="chart__day spend__label">{index % every === 0 ? formatBucket(row.bucket, step) : ' '}</span>
                {tipMark !== undefined && drag === null && <MarkTip mark={tipMark} side={side} />}
                {hovered === index && drag === null && tipMark === undefined && (
                  <ChartTip side={side}>
                    <strong>{title}</strong>
                    {series.map((each, at) => ({ each, value: row.values[at]! }))
                      .filter(({ value }) => value === null || value > 0)
                      .reverse()
                      .map(({ each, value }) => (
                        <span key={each.key} className="chart__tip-row" style={seriesStyle(each.slot)}>
                          <span className="chart__swatch" aria-hidden="true" />
                          {each.label}
                          <span className="chart__tip-count">{formatMetric(value, metric)}</span>
                        </span>
                      ))}
                    <span className="chart__tip-row spend__tip-total">
                      {t.common.total}
                      <span className="chart__tip-count">{formatMetric(row.total, metric)}</span>
                    </span>
                  </ChartTip>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {max > 0 && (
        <ul className="chart__legend spend__legend">
          {series.map((each, at) =>
            buckets.some((row) => (row.values[at] ?? 0) > 0) ? (
              <li key={each.key} className="chart__key" style={seriesStyle(each.slot)}>
                <span className="chart__swatch" aria-hidden="true" />
                {each.label}
              </li>
            ) : null,
          )}
        </ul>
      )}
    </Card>
  )
}
