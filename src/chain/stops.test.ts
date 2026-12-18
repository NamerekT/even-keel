import { describe, expect, it } from 'vitest'
import { firstStop, reanchored, stopIndex, type ChainStop } from './stops.js'

const milestones: Record<string, string | null> = { 'ABC-1': 'v1', 'ABC-2': 'v1', 'ABC-3': 'v2', 'ABC-4': 'v2', 'ABC-5': null }
const milestoneOf = (id: string) => milestones[id] ?? null
const stop = (before: string | null, milestone: string | null, id = 's1'): ChainStop => ({ id, before, milestone })

describe('stopIndex (BTN-980)', () => {
  it('stands right above its task', () => {
    expect(stopIndex(stop('ABC-3', 'v1'), ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4'], milestoneOf)).toBe(2)
  })

  it('without its task stands after the last task of its milestone', () => {
    expect(stopIndex(stop(null, 'v1'), ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4'], milestoneOf)).toBe(2)
    expect(stopIndex(stop('ABC-9', 'v2'), ['ABC-1', 'ABC-3', 'ABC-4', 'ABC-5'], milestoneOf)).toBe(3)
  })

  it('goes to the top once no task of its milestone is left: the chain has come to it', () => {
    expect(stopIndex(stop(null, 'v1'), ['ABC-3', 'ABC-4'], milestoneOf)).toBe(0)
  })

  it('at the end of tasks without a milestone stands at the end of the chain', () => {
    expect(stopIndex(stop(null, null), ['ABC-1', 'ABC-5'], milestoneOf)).toBe(2)
  })
})

describe('firstStop', () => {
  it('is the highest of the stops, none without stops', () => {
    const order = ['ABC-1', 'ABC-2', 'ABC-3']
    expect(firstStop([stop('ABC-3', 'v2', 'a'), stop('ABC-2', 'v1', 'b')], order, milestoneOf)).toEqual({ stop: stop('ABC-2', 'v1', 'b'), index: 1 })
    expect(firstStop([], order, milestoneOf)).toBeUndefined()
  })

  it('takes the end of a milestone before the top of the next one, whichever was put first', () => {
    const order = ['ABC-1', 'ABC-2', 'ABC-3']
    expect(firstStop([stop('ABC-3', 'v2', 'top'), stop(null, 'v1', 'end')], order, milestoneOf)?.stop.id).toBe('end')
    expect(firstStop([stop(null, 'v1', 'end'), stop('ABC-3', 'v2', 'top')], order, milestoneOf)?.stop.id).toBe('end')
  })
})

describe('reanchored', () => {
  it('moves a stop whose task left the chain onto the next task of its milestone', () => {
    const stops = [stop('ABC-3', 'v2')]
    expect(reanchored(stops, ['ABC-1', 'ABC-3', 'ABC-4'], ['ABC-1', 'ABC-4'], milestoneOf)).toEqual([stop('ABC-4', 'v2')])
  })

  it('puts it at the end of its milestone when the next task is of another one', () => {
    const stops = [stop('ABC-2', 'v1')]
    expect(reanchored(stops, ['ABC-1', 'ABC-2', 'ABC-3'], ['ABC-1', 'ABC-3'], milestoneOf)).toEqual([stop(null, 'v1')])
  })

  it('leaves the stops whose task stays, and gives the same list when nothing moves', () => {
    const stops = [stop('ABC-3', 'v2')]
    expect(reanchored(stops, ['ABC-1', 'ABC-3'], ['ABC-3'], milestoneOf)).toBe(stops)
  })
})
