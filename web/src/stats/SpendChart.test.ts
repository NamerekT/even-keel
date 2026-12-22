import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { t } from '../i18n/index.js'
import type { DayRange } from './period.js'
import { SpendChart } from './SpendChart.js'

const nothing = () => {}

function chart(zoomedFrom: DayRange | null): string {
  return renderToStaticMarkup(
    createElement(SpendChart, {
      data: { buckets: [], series: [] }, range: { from: '2026-12-03', to: '2026-12-04' }, step: 'day', metric: 'cost', onStep: nothing, onMetric: nothing,
      onZoom: nothing, zoomedFrom, onZoomOut: nothing, marks: new Map(), picked: [], onPick: nothing,
    }),
  )
}

describe('the button back from a zoom (BTN-2273)', () => {
  it('names the period it brings back', () => {
    const html = chart({ from: '2026-11-23', to: '2026-12-22' })
    expect(html).toContain('← 23 Nov — 22 Dec</button>')
    expect(html).toContain(`aria-label="${t.stats.spend.back('23 Nov — 22 Dec')}"`)
  })

  it('names the years only of a period longer than a year, so a month over the New Year stays short enough for a phone', () => {
    expect(chart({ from: '2025-12-23', to: '2026-01-22' })).toContain('← 23 Dec — 22 Jan</button>')
    expect(chart({ from: '2025-11-23', to: '2026-12-22' })).toContain('← 23 Nov 2025 — 22 Dec 2026</button>')
  })

  it('is not there without a zoom', () => {
    expect(chart(null)).not.toContain('←')
  })
})
