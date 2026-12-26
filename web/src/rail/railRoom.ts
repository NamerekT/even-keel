import { useSyncExternalStore } from 'react'

/** The rail's width, open and folded to tiles. */
export const RAIL_OPEN = 246
export const RAIL_FOLDED = 72

/** The widths of the page its styles and components turn at (`[data-under~='900']`). */
const STEPS = [1200, 1140, 1000, 900, 640] as const
type Step = (typeof STEPS)[number]

/** The page's room from which the project page keeps its side column (`[data-room='wide']`). */
const WIDE = 1100

export interface RoomMarks {
  under: Step[]
  wide: boolean
}

/** What the page's room — the window without the rail — is under; `within(px)` — the window is at most `px` wide. */
export function roomMarks(rail: number, within: (px: number) => boolean): RoomMarks {
  return { under: STEPS.filter((step) => within(step + rail)), wide: !within(WIDE + rail - 1) }
}

let rail = 0
let marks: RoomMarks = { under: [], wide: true }
const listeners = new Set<() => void>()

/** A media query rather than `innerWidth`: a phone's pinch changes the latter. */
const windowWithin = (px: number) => window.matchMedia(`(max-width: ${px}px)`).matches

function measure(): void {
  const next = roomMarks(rail, windowWithin)
  const root = document.documentElement
  root.dataset.under = next.under.join(' ')
  root.dataset.room = next.wide ? 'wide' : 'close'
  root.style.setProperty('--rail', `${rail}px`)
  root.toggleAttribute('data-rail', rail > 0)
  if (next.wide === marks.wide && next.under.length === marks.under.length) return
  marks = next
  for (const each of listeners) each()
}

if (typeof document !== 'undefined' && typeof window.matchMedia === 'function') {
  measure()
  window.addEventListener('resize', measure)
}

/** The rail stands at `width` px, 0 — there is none: the page's layout follows at once, before the frame is painted. */
export function setRailWidth(width: number): void {
  if (rail === width) return
  rail = width
  measure()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRoomUnder(step: Step): boolean {
  return useSyncExternalStore(subscribe, () => marks.under.includes(step))
}

/** Whether the project page keeps the side column (`.project` in `project.css`). */
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => marks.wide)
}
