import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { stillMotion } from '../ui/landing.js'

/** The rows that call the person and stand past the list's edges, by whether their middle is out of sight. */
function callsPast(list: HTMLElement): { up: HTMLElement[]; down: HTMLElement[] } {
  const box = list.getBoundingClientRect()
  const rows = [...list.querySelectorAll<HTMLElement>('[data-calls]')].map((row) => ({ row, at: row.getBoundingClientRect() })).filter(({ at }) => at.height > 0)
  const middle = (at: DOMRect) => (at.top + at.bottom) / 2
  return {
    up: rows.filter(({ at }) => middle(at) < box.top).map(({ row }) => row),
    down: rows.filter(({ at }) => middle(at) > box.bottom).map(({ row }) => row),
  }
}

/** "↓ 2 wait for you" over an edge of the list; a press scrolls to the nearest of them. `watch` changes with the rows. */
export function RailEdges({ list, folded, watch }: { list: RefObject<HTMLElement | null>; folded: boolean; watch: string }) {
  const [past, setPast] = useState({ up: 0, down: 0 })
  const count = () => {
    if (list.current === null) return
    const { up, down } = callsPast(list.current)
    setPast((was) => (was.up === up.length && was.down === down.length ? was : { up: up.length, down: down.length }))
  }
  useLayoutEffect(count, [watch, folded])
  useEffect(() => {
    const box = list.current!
    const resized = new ResizeObserver(count)
    resized.observe(box)
    box.addEventListener('scroll', count, { passive: true })
    // A part of the list has finished unfolding.
    box.addEventListener('transitionend', count)
    return () => {
      resized.disconnect()
      box.removeEventListener('scroll', count)
      box.removeEventListener('transitionend', count)
    }
  }, [])

  const show = (side: 'up' | 'down') => {
    const rows = callsPast(list.current!)
    const row = side === 'up' ? rows.up.at(-1) : rows.down[0]
    row?.scrollIntoView({ block: 'center', behavior: stillMotion() ? 'auto' : 'smooth' })
  }
  return (['up', 'down'] as const).map(
    (side) =>
      past[side] > 0 && (
        <button key={side} type="button" className={`rail__past rail__past--${side}`} aria-label={t.rail.waits(past[side])} title={folded ? t.rail.waits(past[side]) : undefined} onClick={() => show(side)}>
          {side === 'up' ? '↑' : '↓'} {folded ? past[side] : t.rail.waits(past[side])}
        </button>
      ),
  )
}
