import type { BlockLamp } from '../state.js'

/** Lamps of a lane that needs nobody: the rest (a question, an error, a limit, a stop) wait for the person. */
const CALM: readonly BlockLamp[] = ['working', 'done', 'ahead', 'backlog']

interface Lane {
  current: { task: string } | null
}

/**
 * A project's lanes as one table row: the first is the one that waits for the person, else the first in the chain's order;
 * the rest fold into the row's pill. Lanes without a current task are left out; `null` — no lane has one.
 */
export function foldLanes<L extends Lane>(lanes: readonly L[], lampOf: (lane: L) => BlockLamp | null | undefined): { first: L; rest: L[] } | null {
  const busy = lanes.filter((lane) => lane.current != null)
  const calm = (lane: L) => CALM.includes(lampOf(lane) ?? 'working')
  const [first, ...rest] = [...busy.filter((lane) => !calm(lane)), ...busy.filter(calm)]
  return first === undefined ? null : { first, rest }
}

/** A row low and dimmed: the chain idles and the project has no task to show. */
export function isQuietRow(status: string, task: object | null): boolean {
  return status === 'idle' && task === null
}
