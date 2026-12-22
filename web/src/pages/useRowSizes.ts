import { useLayoutEffect, useRef, type RefObject } from 'react'
import { stillMotion } from '../ui/landing.js'
import { STEP_MS } from '../ui/motion.js'
import { restingTop } from '../ui/slide.js'

const SIZE = 'row-size'
/** What a row's tier and its place in the running group change; the rest of its height comes from what it holds. */
const BOX = ['minHeight', 'paddingTop', 'paddingBottom', 'marginTop'] as const
const TITLE = ['fontSize', 'fontWeight'] as const

type Values = Record<string, string>

interface Painted {
  box: Values
  title: Values
  background: string
  height: number
  /** The room the row takes in the list: its height and the margin under it. */
  room: number
}

interface Shown {
  view: string
  width: number
  rows: Map<string, Painted>
}

/**
 * The one owner of the rows' sizes: a row that changes its tier, its title's lines or its chips goes from the size it
 * was painted with to the new one in a step, and the rows under it with it.
 *
 * A CSS transition cannot do it: a row React moves in the DOM loses its transitions, and a taken row's one starts before
 * the render that brings its beat. Call it before `useChainMotion`, whose layout effect measures the rows' places.
 */
export function useRowSizes(listRef: RefObject<HTMLElement | null>, view: string): void {
  const shown = useRef<Shown | null>(null)
  /** No commit since the last frame: the page is what the user sees. */
  const fresh = useRef(true)
  /** The sizes on their way that started in this frame: the frame's next render may bring their beat. */
  const started = useRef<{ row: HTMLElement; animation: Animation }[]>([])
  /** The rows marked as taken by the last render: the mark stays for longer than the fill's step. */
  const takes = useRef<ReadonlySet<HTMLElement>>(new Set())
  const running = useRef(new WeakMap<HTMLElement, Animation[]>())

  const committed = useRef(view)

  if (fresh.current && listRef.current !== null) shown.current = read(listRef.current, committed.current)

  useLayoutEffect(() => {
    committed.current = view
    const list = listRef.current
    if (list === null) return
    if (fresh.current) {
      fresh.current = false
      requestAnimationFrame(() => {
        fresh.current = true
        started.current = []
      })
    }
    measure(list, shown.current)
    const from = shown.current
    if (from === null) return
    if (from.view !== view || from.width !== list.offsetWidth || document.hidden || stillMotion()) {
      // What changed is shown as it is: the frame's next render starts from it.
      shown.current = read(list, view)
      return
    }

    const play = (row: HTMLElement, node: HTMLElement, values: Values) => {
      // The offset is a must: a lone keyframe without one is the end, not the start.
      const animation = node.animate([{ ...values, offset: 0 }], { duration: STEP_MS, delay: beatOf(row), easing: 'ease-out', fill: 'backwards' })
      animation.id = SIZE
      running.current.set(row, [...(running.current.get(row) ?? []), animation])
      started.current.push({ row, animation })
    }

    for (const { row, animation } of started.current) (animation.effect as KeyframeEffect).updateTiming({ delay: beatOf(row) })

    const changed = rowsOf(list).flatMap((row) => {
      const before = from.rows.get(row.dataset.block!)
      return before === undefined || row.classList.contains('block--enter') || same(before, paintedOf(row)) ? [] : [{ row, before }]
    })
    for (const { row } of changed) {
      for (const animation of running.current.get(row) ?? []) animation.cancel()
      running.current.delete(row)
    }
    const natural = changed.map((each) => ({ ...each, now: paintedOf(each.row) }))
    for (const { row, before, now } of natural) {
      const box = changedOf(before.box, now.box)
      if (box !== null) play(row, row, box)
      const title = titleOf(row)
      const text = changedOf(before.title, now.title)
      if (title !== null && text !== null) play(row, title, text)
    }
    const left = natural.map(({ row, before }) => ({ row, margin: Number.parseFloat(getComputedStyle(row).marginBottom) || 0, off: before.room - paintedOf(row).room }))
    for (const { row, margin, off } of left) if (Math.abs(off) > 1) play(row, row, { marginBottom: `${margin + off}px` })

    // A taken row takes the lead's fill on its beat too.
    const taken = new Set(list.querySelectorAll<HTMLElement>('li.block--take[data-block]'))
    for (const row of taken) {
      const before = from.rows.get(row.dataset.block!)
      if (before === undefined || takes.current.has(row) || before.background === getComputedStyle(row).backgroundColor) continue
      play(row, row, { backgroundColor: before.background })
    }
    takes.current = taken
  })
}

function rowsOf(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>('li[data-block]:not(.block--ghost)')]
}

function titleOf(row: HTMLElement): HTMLElement | null {
  return row.querySelector<HTMLElement>(':scope > .block__title')
}

function read(list: HTMLElement, view: string): Shown {
  return { view, width: list.offsetWidth, rows: new Map(rowsOf(list).map((row) => [row.dataset.block!, paintedOf(row)])) }
}

function paintedOf(row: HTMLElement): Painted {
  const style = getComputedStyle(row)
  const title = titleOf(row)
  const height = row.offsetHeight
  return {
    box: { ...pick(style, BOX), marginTop: restingTop(row) ?? style.marginTop },
    title: title === null ? {} : pick(getComputedStyle(title), TITLE),
    background: style.backgroundColor,
    height,
    room: height + (Number.parseFloat(style.marginBottom) || 0),
  }
}

function pick(style: CSSStyleDeclaration, names: readonly (typeof BOX | typeof TITLE)[number][]): Values {
  return Object.fromEntries(names.map((name) => [name, style[name]]))
}

function same(a: Painted, b: Painted): boolean {
  return changedOf(a.box, b.box) === null && changedOf(a.title, b.title) === null && Math.abs(a.room - b.room) <= 1
}

function changedOf(before: Values, now: Values): Values | null {
  const names = Object.keys(before).filter((name) => before[name] !== now[name])
  return names.length === 0 ? null : Object.fromEntries(names.map((name) => [name, before[name]!]))
}

/** The beat a row grows on: the one it is taken on, or moves into the running group on. */
function beatOf(row: HTMLElement): number {
  return Number.parseFloat(row.style.getPropertyValue('--beat-take') || row.style.getPropertyValue('--beat-join')) || 0
}

/**
 * `--row-height` of the rows that come in and of the copies going out: Firefox animates no height to `auto` or from it.
 * A copy starts as high as its task's row was painted, whose action and size it does not have.
 */
function measure(list: HTMLElement, shown: Shown | null): void {
  for (const row of list.querySelectorAll<HTMLElement>('li[data-block]')) {
    const has = row.style.getPropertyValue('--row-height') !== ''
    if (!row.classList.contains('block--enter')) {
      if (has) row.style.removeProperty('--row-height')
      continue
    }
    if (has) continue
    row.style.animation = 'none'
    const height = row.offsetHeight
    row.style.animation = ''
    row.style.setProperty('--row-height', `${height}px`)
  }
  for (const copy of list.querySelectorAll<HTMLElement>('li[data-copy]')) {
    const height = shown?.rows.get(copy.dataset.copy!)?.height
    if (height !== undefined && copy.style.getPropertyValue('--row-height') === '') copy.style.setProperty('--row-height', `${height}px`)
  }
}
