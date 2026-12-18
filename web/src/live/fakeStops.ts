import type { ChainStop } from '../../../src/chain/stops.js'
import { fail } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'

const HOUR = 3_600_000

/**
 * Stop blocks in ABC's chain (BTN-980). `stops` — a plain one above ABC-8 and a timed one above ABC-10; `stopHeld` — the
 * chain stands at the timed one with `left` hours to go.
 */
export function withStopsPlaced(state: EvenKeelState, held: boolean, left: number): EvenKeelState {
  const until = new Date(Date.now() + left * HOUR).toISOString()
  if (!held) return withStopsOf(state, 'ABC', [{ id: 'fake-plain', before: 'ABC-8', milestone: milestoneOf(state, 'ABC-8') }, { id: 'fake-timed', before: 'ABC-10', milestone: milestoneOf(state, 'ABC-10'), until }])
  const first = state.chain.projects.ABC?.order?.find((id) => !state.chain.active.some((lane) => lane.current?.task === id)) ?? null
  const idle = { ...state, chain: { ...state.chain, active: state.chain.active.filter((lane) => lane.project !== 'ABC') } }
  return withStopsOf(idle, 'ABC', [{ id: 'fake-held', before: first, milestone: first === null ? null : milestoneOf(state, first), until, reached: new Date().toISOString() }])
}

/** The `chain/stop/*` commands and the stops a `chain/order` moved along; another command — `undefined`. */
export function fakeStopsCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | undefined {
  if (!name.startsWith('chain/stop/')) return undefined
  const project = String(body.project)
  const stops = stopsOf(state, project)
  const until = typeof body.until === 'string' ? body.until : undefined
  if (until !== undefined && Date.parse(until) <= Date.now()) throw fail('chain.stopPast', {})
  if (name === 'chain/stop/add') return withStopsOf(state, project, [...stops, { id: crypto.randomUUID(), ...placeOf(body), ...(until !== undefined && { until }) }])
  if (!stops.some((stop) => stop.id === body.id)) throw fail('chain.stopGone', {})
  if (name === 'chain/stop/remove') return withStopsOf(state, project, stops.filter((stop) => stop.id !== body.id))
  if (name === 'chain/stop/move') return fakeMoveStops(state, project, [body])
  return withStopsOf(state, project, stops.map(({ until: _, ...stop }) => (stop.id === body.id ? { ...stop, ...(until !== undefined && { until }) } : { ...stop, ...(_ !== undefined && { until: _ }) })))
}

export function fakeMoveStops(state: EvenKeelState, project: string, moves: readonly Record<string, unknown>[]): EvenKeelState {
  const places = new Map(moves.map((move) => [move.id, placeOf(move)]))
  return withStopsOf(state, project, stopsOf(state, project).map((stop) => ({ ...stop, ...places.get(stop.id) })))
}

function placeOf(body: Record<string, unknown>): Pick<ChainStop, 'before' | 'milestone'> {
  return { before: body.before as string | null, milestone: body.milestone as string | null }
}

function stopsOf(state: EvenKeelState, project: string): ChainStop[] {
  return state.chain.projects[project]?.stops ?? []
}

function milestoneOf(state: EvenKeelState, task: string): string | null {
  return state.tasks.find((each) => each.id === task)?.milestone?.label ?? null
}

function withStopsOf(state: EvenKeelState, project: string, stops: ChainStop[]): EvenKeelState {
  const order = state.chain.projects[project]
  if (order === undefined) return state
  const { stops: _, ...rest } = order
  // As `ChainStops.views`: a stop at the end of its milestone names the task right below it.
  const ids = order.order ?? []
  const placed = stops.map((stop) => ({ ...stop, before: stop.before ?? ids[ids.findLastIndex((id) => milestoneOf(state, id) === stop.milestone) + 1] ?? null }))
  return { ...state, chain: { ...state.chain, projects: { ...state.chain.projects, [project]: stops.length === 0 ? rest : { ...rest, stops: placed } } } }
}
