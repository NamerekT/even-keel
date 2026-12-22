import { useLayoutEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from '../ui/landing.js'

/** The ids that came over the first one shown before, newest first; none when it is not there to grow from. */
export function newAbove(before: readonly string[], after: readonly string[]): string[] {
  const first = before[0]
  return first === undefined ? [] : after.slice(0, Math.max(0, after.indexOf(first)))
}

/**
 * New entries at the top of the log (BTN-2236): in sight they grow in and the rest glides down; with the page scrolled
 * past them the lines being read stay in place. `ids` are the entries on the page (`data-entry`), newest first; a render
 * with another `view` (the filter) shows another list at once.
 */
export function useLogGrow(ref: RefObject<HTMLElement | null>, ids: readonly string[], view: string): void {
  const last = useRef({ ids, view })
  const holds = useRef(0)

  useLayoutEffect(() => {
    const before = last.current
    last.current = { ids, view }
    const log = ref.current
    if (log === null || before.view !== view) return
    const fresh = new Set(newAbove(before.ids, ids))
    if (fresh.size === 0) return
    const rows = [...log.querySelectorAll<HTMLElement>('[data-entry]')]
    const old = rows.find((row) => row.dataset.entry === before.ids[0])
    if (old === undefined) return
    const grown = grownOf(rows.filter((row) => fresh.has(row.dataset.entry!)), fresh)

    // One owner of the scroll: the browser's anchoring would move it as well, and WebKit has none.
    const hold = ++holds.current
    log.style.overflowAnchor = 'none'
    for (const each of grown) each.style.display = 'none'
    const from = old.getBoundingClientRect().top
    for (const each of grown) each.style.display = ''
    const shift = old.getBoundingClientRect().top - from
    const passed = from < (document.querySelector('.header')?.getBoundingClientRect().bottom ?? 0)
    if (passed) window.scrollBy({ top: shift, behavior: 'instant' })
    const plays = passed || stillMotion() ? [] : grown.map((each) => growIn(each, getComputedStyle(log).rowGap, each.matches('[data-entry]')))
    void Promise.allSettled(plays.map((play) => play.finished)).then(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (holds.current === hold) log.style.overflowAnchor = ''
      })),
    )
  })
}

/** The boxes to grow: a whole day's card when all its entries are new, else the entries themselves. */
function grownOf(rows: HTMLElement[], fresh: ReadonlySet<string>): HTMLElement[] {
  return [...new Set(rows.map((row) => {
    const card = row.closest<HTMLElement>('.ui-card')
    const whole = card !== null && [...card.querySelectorAll<HTMLElement>('[data-entry]')].every((each) => fresh.has(each.dataset.entry!))
    return whole ? card : row
  }))]
}

function growIn(element: HTMLElement, gap: string, row: boolean): Animation {
  const { height, paddingTop, paddingBottom, minHeight } = getComputedStyle(element)
  element.style.overflow = 'clip'
  const play = element.animate(
    [
      { height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: row ? '0px' : `-${gap}`, opacity: 0 },
      { height, minHeight, paddingTop, paddingBottom, marginBottom: '0px', opacity: 1 },
    ],
    { duration: motionMs(element, '--motion-fold', 200), easing: 'ease-out' },
  )
  const clear = () => (element.style.overflow = '')
  play.finished.then(clear, clear)
  return play
}
