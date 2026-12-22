import { useState } from 'react'
import { PRIORITIES, type Task } from '../../../src/tracker/model.js'
import { reorderShifts, type Row } from '../ui/reorder.js'

/** How the backlog panel orders its tasks; a task's number stands for its age, the trackers give no creation date. */
export type BacklogOrder = 'new' | 'old' | 'priority'

export const BACKLOG_ORDERS: readonly BacklogOrder[] = ['new', 'old', 'priority']

export const parseBacklogOrder = (text: string | null): BacklogOrder => BACKLOG_ORDERS.find((order) => order === text) ?? 'new'

const numeric = new Intl.Collator('en', { numeric: true })
const newer = (a: Task, b: Task) => numeric.compare(b.id, a.id)
const rank = (task: Task) => PRIORITIES.indexOf(task.priority)

const COMPARE: Record<BacklogOrder, (a: Task, b: Task) => number> = {
  new: newer,
  old: (a, b) => numeric.compare(a.id, b.id),
  priority: (a, b) => rank(a) - rank(b) || newer(a, b),
}

export const compareTasks = (order: BacklogOrder): ((a: Task, b: Task) => number) => COMPARE[order]

export const sortBacklog = (tasks: readonly Task[], order: BacklogOrder): Task[] => [...tasks].sort(COMPARE[order])

export interface OrderMove {
  id: string
  /** How far from its place the row starts, px. */
  from: number
  /** It comes from out of sight: it fades in rather than flies over the list. */
  fade: boolean
  /** Drawn over the rows it passes. */
  lifted: boolean
}

const ROW_HEIGHT = 60
const FADE_SHIFT = 16

/**
 * How the rows take another order, by their tops on the screen; `view` is the visible part of the list. A long list's rows
 * go thousands of pixels: gliding them all leaves the view empty half way, so only a row seen before and after glides.
 */
export function orderMoves(before: readonly Row[], after: readonly Row[], view: { top: number; bottom: number }): OrderMove[] {
  const seen = (top: number | undefined) => top !== undefined && top > view.top - ROW_HEIGHT && top < view.bottom
  const tops = new Map(before.map((row) => [row.id, row.top]))
  const shifts = new Map(reorderShifts(before, after, false).map((shift) => [shift.id, shift]))
  return after.flatMap(({ id, top }): OrderMove[] => {
    if (!seen(top)) return []
    const old = tops.get(id)
    if (!seen(old)) return [{ id, from: old !== undefined && old < top ? -FADE_SHIFT : FADE_SHIFT, fade: true, lifted: false }]
    const shift = shifts.get(id)
    return shift === undefined ? [] : [{ id, from: shift.shift, fade: false, lifted: shift.lifted }]
  })
}

const ORDER_KEY ='even-keel.backlog.order'
/** The "Outside the chain" view's own order (BTN-1673), apart from the backlog's. */
export const OUTSIDE_ORDER_KEY = 'even-keel.outside.order'

/** The order kept under `key`, remembered in the browser for every project; the newest first until chosen. */
export function useBacklogOrder(key = ORDER_KEY): [BacklogOrder, (order: BacklogOrder) => void] {
  const [order, setOrder] = useState(() => readOrder(key))
  const choose = (next: BacklogOrder) => {
    setOrder(next)
    try {
      localStorage.setItem(key, next)
    } catch {}
  }
  return [order, choose]
}

function readOrder(key: string): BacklogOrder {
  try {
    return parseBacklogOrder(localStorage.getItem(key))
  } catch {
    return parseBacklogOrder(null)
  }
}
