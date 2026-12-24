import { describe, expect, it } from 'vitest'
import type { ChainBlock } from '../state.js'
import { inOrder, withOrder } from './chainOrder.js'
import { isTaskRow, placeAfter, placeAt, regrouped, stopGaps, stopMoves, taskNumbers, withStops } from './chainStops.js'

const block = (id: string, milestone: string | null = 'v1', extra: Partial<ChainBlock> = {}): ChainBlock =>
  ({ id, open: true, locked: false, blockedBy: [], after: [], current: false, milestone, ...extra }) as ChainBlock

const rows = (blocks: ChainBlock[]) => blocks.map((each) => `${each.id}@${each.milestone ?? '-'}`)
const milestones: Record<string, string | null> = { 'A-1': 'v1', 'A-2': 'v1', 'A-3': 'v2', 'A-4': 'v2', 'A-5': 'v1' }
const milestoneOf = (task: string) => milestones[task] ?? null

describe('withStops', () => {
  const chain = [block('A-0', 'v1', { open: false }), block('A-1'), block('A-2'), block('A-3', 'v2'), block('A-4', 'v2')]

  it('puts a stop right above its task, in that task’s milestone', () => {
    const stops = [{ id: 's1', before: 'A-2', milestone: 'v1' }, { id: 's2', before: 'A-4', milestone: 'v2', until: '2026-12-19T08:00:00.000Z', reached: '2026-12-18T20:00:00.000Z' }]
    const shown = withStops(chain, stops)
    expect(rows(shown)).toEqual(['A-0@v1', 'A-1@v1', 'stop:s1@v1', 'A-2@v1', 'A-3@v2', 'stop:s2@v2', 'A-4@v2'])
    expect(shown[5]!.stop).toEqual({ until: '2026-12-19T08:00:00.000Z', held: true })
    expect(shown[2]!.stop).toEqual({ until: null, held: false })
  })

  it('keeps a stop at the end of its milestone in that milestone’s group, and one at the end of the chain last', () => {
    const stops = [{ id: 's1', before: 'A-3', milestone: 'v1' }, { id: 's2', before: null, milestone: 'v2' }]
    expect(rows(withStops(chain, stops))).toEqual(['A-0@v1', 'A-1@v1', 'A-2@v1', 'stop:s1@v1', 'A-3@v2', 'A-4@v2', 'stop:s2@v2'])
  })

  it('keeps the end of one milestone above a stop at the top of the next, whichever was put first', () => {
    const top = { id: 'top', before: 'A-3', milestone: 'v2' }
    const end = { id: 'end', before: 'A-3', milestone: 'v1' }
    const shown = ['A-0@v1', 'A-1@v1', 'A-2@v1', 'stop:end@v1', 'stop:top@v2', 'A-3@v2', 'A-4@v2']
    expect(rows(withStops(chain, [top, end]))).toEqual(shown)
    expect(rows(withStops(chain, [end, top]))).toEqual(shown)
  })

  it('is no task: it is in the order the drag moves, but no number or count takes it', () => {
    const shown = withStops(chain, [{ id: 's1', before: 'A-2', milestone: 'v1' }])
    expect(shown.filter(inOrder).map((each) => each.id)).toEqual(['A-1', 'stop:s1', 'A-2', 'A-3', 'A-4'])
    expect(shown.filter(isTaskRow).map((each) => each.id)).toEqual(['A-1', 'A-2', 'A-3', 'A-4'])
  })

  it('numbers the open tasks through the whole chain, past closed rows, stops and locked blockers', () => {
    const shown = withStops([...chain, block('B-9', 'v2', { open: false, locked: true }), block('A-5', 'v2')], [{ id: 's1', before: 'A-2', milestone: 'v1' }])
    expect([...taskNumbers(shown)]).toEqual([['A-1', 1], ['A-2', 2], ['A-3', 3], ['A-4', 4], ['A-5', 5]])
  })

  it('lays out with the order of a drop, the stop moved among the tasks', () => {
    const shown = withStops(chain, [{ id: 's1', before: 'A-2', milestone: 'v1' }])
    expect(withOrder(shown, ['A-1', 'A-2', 'A-3', 'stop:s1', 'A-4']).map((each) => each.id)).toEqual(['A-0', 'A-1', 'A-2', 'A-3', 'stop:s1', 'A-4'])
  })
})

describe('withStops beside rows that are no tasks', () => {
  it('stands above the locked blockers in front of its task', () => {
    const chain = [block('A-1'), block('B-9', 'v1', { open: false, locked: true }), block('A-2')]
    expect(rows(withStops(chain, [{ id: 's1', before: 'A-2', milestone: 'v1' }]))).toEqual(['A-1@v1', 'stop:s1@v1', 'B-9@v1', 'A-2@v1'])
  })

  it('stands under the closed rows when no task is left', () => {
    const chain = [block('A-1', 'v1', { open: false }), block('A-2', 'v1', { open: false })]
    expect(rows(withStops(chain, [{ id: 's1', before: null, milestone: 'v1' }]))).toEqual(['A-1@v1', 'A-2@v1', 'stop:s1@v1'])
  })
})

describe('stopGaps', () => {
  const at = (chain: ChainBlock[]) => Object.fromEntries([...stopGaps(chain)].map(([row, place]) => [row, place.before]))

  it('is above each task below the running ones, the first of the chain too', () => {
    expect(at([block('A-0', 'v1', { open: false }), block('A-1'), block('A-2')])).toEqual({ 'A-1': 'A-1', 'A-2': 'A-2' })
    expect(at([block('A-1'), block('A-2', 'v1', { current: true }), block('A-5')])).toEqual({ 'A-5': 'A-5' })
  })

  it('is above the locked blockers in front of a task, not between them', () => {
    expect(at([block('A-1'), block('B-9', 'v1', { open: false, locked: true }), block('A-2')])).toEqual({ 'A-1': 'A-1', 'B-9': 'A-2' })
  })

  it('is not next to a stop', () => {
    const chain = withStops([block('A-1'), block('A-2'), block('A-5')], [{ id: 's1', before: 'A-2', milestone: 'v1' }])
    expect(at(chain)).toEqual({ 'A-1': 'A-1', 'A-5': 'A-5' })
  })
})

describe('placeAfter', () => {
  it('is the end of the milestone', () => {
    expect(placeAfter(['A-1', 'A-2', 'A-3', 'A-4'], 'A-2', milestoneOf)).toEqual({ before: null, milestone: 'v1' })
    expect(placeAfter(['A-1', 'A-2', 'A-3', 'A-4'], 'A-4', milestoneOf)).toEqual({ before: null, milestone: 'v2' })
  })

  it('is above the next group when the milestone goes on below it', () => {
    expect(placeAfter(['A-1', 'A-3', 'A-2'], 'A-1', milestoneOf)).toEqual({ before: 'A-3', milestone: 'v2' })
  })
})

describe('regrouped', () => {
  it('puts a stop dropped into another milestone in its group', () => {
    const shown = withStops([block('A-1'), block('A-2'), block('A-3', 'v2'), block('A-4', 'v2')], [{ id: 's1', before: 'A-2', milestone: 'v1' }])
    const dropped = withOrder(shown, ['A-1', 'A-2', 'A-3', 'stop:s1', 'A-4'])
    expect(rows(regrouped(dropped, milestoneOf))).toEqual(['A-1@v1', 'A-2@v1', 'A-3@v2', 'stop:s1@v2', 'A-4@v2'])
  })
})

describe('placeAt', () => {
  it('anchors a stop to the next task', () => {
    expect(placeAt(['A-1', 'stop:s', 'A-2'], 1, milestoneOf)).toEqual({ before: 'A-2', milestone: 'v1' })
    expect(placeAt(['stop:s', 'A-1'], 0, milestoneOf)).toEqual({ before: 'A-1', milestone: 'v1' })
  })

  it('takes the end of the milestone above between two milestones and at the end of the chain', () => {
    expect(placeAt(['A-1', 'A-2', 'stop:s', 'A-3'], 2, milestoneOf)).toEqual({ before: null, milestone: 'v1' })
    expect(placeAt(['A-1', 'A-3', 'A-4', 'stop:s'], 3, milestoneOf)).toEqual({ before: null, milestone: 'v2' })
  })

  it('keeps a stop of the milestone below at the top of it', () => {
    expect(placeAt(['A-1', 'A-2', 'stop:s', 'A-3'], 2, (row) => (row === 'stop:s' ? 'v2' : milestoneOf(row)))).toEqual({ before: 'A-3', milestone: 'v2' })
  })

  it('looks past another stop for the neighbours', () => {
    expect(placeAt(['A-1', 'stop:t', 'stop:s', 'A-2'], 2, milestoneOf)).toEqual({ before: 'A-2', milestone: 'v1' })
  })
})

describe('stopMoves', () => {
  it('moves the stop that was dragged', () => {
    expect(stopMoves(['A-1', 'stop:s', 'A-2', 'A-3'], ['A-1', 'A-2', 'stop:s', 'A-3'], milestoneOf)).toEqual([{ id: 's', before: null, milestone: 'v1' }])
  })

  it('moves a stop a task was dragged across, so it stays where it is seen', () => {
    expect(stopMoves(['A-1', 'stop:s', 'A-2', 'A-5'], ['A-1', 'stop:s', 'A-5', 'A-2'], milestoneOf)).toEqual([{ id: 's', before: 'A-5', milestone: 'v1' }])
  })

  it('moves a stop at the top of its milestone above the task dropped right under it', () => {
    const own = (row: string) => (row === 'stop:s' ? 'v2' : milestoneOf(row))
    expect(stopMoves(['A-2', 'stop:s', 'A-3', 'A-4'], ['A-2', 'stop:s', 'A-4', 'A-3'], own)).toEqual([{ id: 's', before: 'A-4', milestone: 'v2' }])
  })

  it('leaves the stops whose neighbours stay', () => {
    expect(stopMoves(['A-1', 'A-2', 'stop:s', 'A-3', 'A-4'], ['A-2', 'A-1', 'stop:s', 'A-3', 'A-4'], milestoneOf)).toEqual([])
  })
})
