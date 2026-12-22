import type { DayRange, PeriodChoice } from './period.js'

/** One zoom of the spend chart: the period it was picked from and the stretch it led to. */
export interface Zoom {
  from: PeriodChoice
  to: DayRange
}

function indexOf(trail: Zoom[], shown: PeriodChoice): number {
  if ('preset' in shown) return -1
  return trail.findLastIndex(({ to }) => to.from === shown.from && to.to === shown.to)
}

/** The period the shown one was zoomed from. Looked up by the shown period, not taken from the end: the browser's Back changes the period too. */
export function zoomedFrom(trail: Zoom[], shown: PeriodChoice): PeriodChoice | null {
  return trail[indexOf(trail, shown)]?.from ?? null
}

export function zoomInto(trail: Zoom[], shown: PeriodChoice, to: DayRange): Zoom[] {
  return [...trail.slice(0, indexOf(trail, shown) + 1), { from: shown, to }]
}
