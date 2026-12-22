import { describe, expect, it } from 'vitest'
import type { DayRange, PeriodChoice } from './period.js'
import { zoomInto, zoomedFrom, type Zoom } from './zoom.js'

const month: PeriodChoice = { preset: '30d' }
const week: DayRange = { from: '2026-12-01', to: '2026-12-07' }
const days: DayRange = { from: '2026-12-03', to: '2026-12-04' }
const other: DayRange = { from: '2026-12-10', to: '2026-12-12' }

describe('the way back from a zoomed chart (BTN-2273)', () => {
  it('is none before a zoom', () => {
    expect(zoomedFrom([], month)).toBeNull()
    expect(zoomedFrom([], week)).toBeNull()
  })

  it('is the period the shown one was picked from, a step at a time', () => {
    const trail = zoomInto(zoomInto([], month, week), week, days)
    expect(zoomedFrom(trail, days)).toEqual(week)
    expect(zoomedFrom(trail, week)).toEqual(month)
    expect(zoomedFrom(trail, month)).toBeNull()
  })

  it('follows the browser: its Back leaves no button to the period already shown, its Forward brings the button again', () => {
    const trail = zoomInto([], week, days)
    expect(zoomedFrom(trail, week)).toBeNull()
    expect(zoomedFrom(trail, { ...days })).toEqual(week)
  })

  it('forgets the zooms left behind once another stretch is picked', () => {
    const trail: Zoom[] = zoomInto(zoomInto([], month, week), month, other)
    expect(trail).toEqual([{ from: month, to: other }])
    expect(zoomedFrom(trail, week)).toBeNull()
  })
})
