import { isOwnName } from '../../../src/chain/fix.js'
import type { ChainStop } from '../../../src/chain/stops.js'
import type { ChainBlock } from '../state.js'
import { landingIndex } from './landing.js'

/**
 * The stop blocks of the chain on the page (BTN-980, `docs/chain/stops.md`): each is a row of the list with the id
 * `stop:<id>`, so the drag, the sections and the motion take it as any row; the numbers and counts pass it over.
 */
const PREFIX = 'stop:'

export const isStopName = (id: string): boolean => id.startsWith(PREFIX)
export const stopIdOf = (row: string): string => row.slice(PREFIX.length)

/** Where a stop goes: right above the task `before`, or at the end of `milestone` when `null`. */
export interface StopPlace {
  before: string | null
  milestone: string | null
}

/** The chain's rows with a row for each stop at its place: above its task, or after the last task of its milestone. */
export function withStops(blocks: ChainBlock[], stops: readonly ChainStop[] | undefined): ChainBlock[] {
  if (stops === undefined || stops.length === 0) return blocks
  const rows = [...blocks]
  for (const stop of stops) {
    // Above the locked blockers shown in front of its task: they and the task stay one cluster.
    const anchored = stop.before !== null && rows.some((block) => block.id === stop.before)
    const last = rows.findLast(isTaskRow)
    let at = anchored ? landingIndex(rows, stop.before) : last === undefined ? rows.length : rows.indexOf(last) + 1
    const below = rows[at]
    const above = rows.slice(0, at).findLast(isTaskRow)
    // A stop at the end of its milestone stays in that milestone's group, not atop the next one's.
    const ends = stop.milestone !== null && above?.milestone === stop.milestone && below?.milestone !== stop.milestone
    while (ends && rows[at - 1]?.stop !== undefined && rows[at - 1]!.milestone !== stop.milestone) at--
    rows.splice(at, 0, stopRow(stop, ends ? stop.milestone : (below?.milestone ?? above?.milestone ?? stop.milestone)))
  }
  return rows
}

/** A row of the order that is a task: open, of the chain's order, no stop. */
export function isTaskRow(block: ChainBlock): boolean {
  return block.open && !isOwnName(block.id) && !isStopName(block.id)
}

/** The numbers of the task rows, one run through the whole chain; the rows as the page orders them (`underWayFirst`). */
export function taskNumbers(rows: readonly ChainBlock[]): Map<string, number> {
  return new Map(rows.filter(isTaskRow).map((block, index) => [block.id, index + 1]))
}

/**
 * The place of the row at `at` of `order`, the open rows in their order: above the next task, or at the end of the
 * milestone above when it is the last of it. Between two milestones the row keeps to its own one, as `milestoneOf` gives it.
 */
export function placeAt(order: readonly string[], at: number, milestoneOf: (row: string) => string | null): StopPlace {
  const above = order.slice(0, at).findLast((id) => !isStopName(id))
  const rest = order.slice(at + 1).filter((id) => !isStopName(id))
  const below = rest[0]
  const upper = above === undefined ? null : milestoneOf(above)
  if (below === undefined) return { before: null, milestone: upper }
  const lower = milestoneOf(below)
  const ends = above !== undefined && upper !== lower && milestoneOf(order[at]!) !== lower && !rest.some((id) => milestoneOf(id) === upper)
  return ends ? { before: null, milestone: upper } : { before: below, milestone: lower }
}

const NEW = `${PREFIX}new`

/** The end of the group `milestone` whose last task is `task`: where its "Add action" puts a stop. */
export function placeAfter(order: readonly string[], task: string, milestoneOf: (row: string) => string | null): StopPlace {
  const at = order.indexOf(task) + 1
  return placeAt(order.toSpliced(at, 0, NEW), at, (row) => milestoneOf(row === NEW ? task : row))
}

/** The rows after a drop, each stop in the group of the place it was let go at. */
export function regrouped(rows: ChainBlock[], milestoneOf: (row: string) => string | null): ChainBlock[] {
  const order = rows.filter((block) => isTaskRow(block) || block.stop !== undefined).map((block) => block.id)
  return rows.map((block) => (block.stop === undefined ? block : { ...block, milestone: placeAt(order, order.indexOf(block.id), milestoneOf).milestone }))
}

/**
 * The gaps a stop can be put into, by the row right below each: above any task below the running ones, above the locked
 * blockers in front of it, and not next to a stop already there.
 */
export function stopGaps(rows: readonly ChainBlock[]): Map<string, StopPlace> {
  const pinned = rows.findLastIndex((block) => block.current || block.interrupted === true)
  const gaps = new Map<string, StopPlace>()
  for (const [index, block] of rows.entries()) {
    if (index <= pinned || !isTaskRow(block)) continue
    const at = landingIndex([...rows], block.id)
    if (rows[at - 1]?.stop === undefined) gaps.set(rows[at]!.id, { before: block.id, milestone: block.milestone })
  }
  return gaps
}

/**
 * The stops whose place a drop changed, from the open rows before it and after it: a task dragged across a stop moves
 * the stop's anchor, so the stop stays where the person sees it.
 */
export function stopMoves(before: readonly string[], after: readonly string[], milestoneOf: (row: string) => string | null): (StopPlace & { id: string })[] {
  return after.flatMap((row, at) => {
    if (!isStopName(row)) return []
    const was = placeAt(before, before.indexOf(row), milestoneOf)
    const now = placeAt(after, at, milestoneOf)
    return was.before === now.before && was.milestone === now.milestone ? [] : [{ id: stopIdOf(row), ...now }]
  })
}

function stopRow(stop: ChainStop, milestone: string | null): ChainBlock {
  return {
    id: PREFIX + stop.id,
    title: null,
    status: null,
    stage: null,
    lamp: 'ahead',
    open: true,
    locked: false,
    blockedBy: [],
    milestone,
    after: [],
    current: false,
    skipped: false,
    question: false,
    priority: 'none',
    estimate: null,
    parent: null,
    labels: [],
    run: null,
    session: null,
    sessions: [],
    limit: null,
    start: null,
    stop: { until: stop.until ?? null, held: stop.reached !== undefined },
  }
}
