import { describe, expect, it } from 'vitest'
import type { BlockLamp } from '../state.js'
import { foldLanes, isQuietRow } from './homeRows.js'
import { viewOf } from './useHomeView.js'

const lane = (task: string | null, machine?: string) => ({ project: 'p', current: task === null ? null : { task }, ...(machine !== undefined && { machine }) })

describe('foldLanes', () => {
  const lamps: Record<string, BlockLamp> = { A: 'working', B: 'waiting', C: 'working', D: 'error' }
  const lampOf = (each: ReturnType<typeof lane>) => lamps[each.current!.task]

  it('puts first the lane that waits for the person, the rest in the chain order', () => {
    const folded = foldLanes([lane('A', 'm1'), lane('B', 'm2'), lane('C', 'm3')], lampOf)
    expect(folded?.first.current?.task).toBe('B')
    expect(folded?.rest.map((each) => each.current?.task)).toEqual(['A', 'C'])
  })

  it('keeps the chain order when every lane is calm', () => {
    const folded = foldLanes([lane('A'), lane('C')], lampOf)
    expect(folded?.first.current?.task).toBe('A')
    expect(folded?.rest.map((each) => each.current?.task)).toEqual(['C'])
  })

  it('keeps the order among the lanes that wait too', () => {
    const folded = foldLanes([lane('A'), lane('D'), lane('B')], lampOf)
    expect([folded?.first, ...(folded?.rest ?? [])].map((each) => each?.current?.task)).toEqual(['D', 'B', 'A'])
  })

  it('leaves out lanes without a current task and gives nothing when none has one', () => {
    expect(foldLanes([lane(null), lane('C')], lampOf)).toEqual({ first: lane('C'), rest: [] })
    expect(foldLanes([lane(null)], lampOf)).toBeNull()
    expect(foldLanes([], lampOf)).toBeNull()
  })

  it('takes a lane without a lamp as calm', () => {
    const folded = foldLanes([lane('X'), lane('B')], (each) => (each.current!.task === 'X' ? null : lampOf(each)))
    expect(folded?.first.current?.task).toBe('B')
  })
})

describe('isQuietRow', () => {
  it('is quiet only when the chain idles and the project has no task to show', () => {
    expect(isQuietRow('idle', null)).toBe(true)
    expect(isQuietRow('idle', { id: 'T-1' })).toBe(false)
    expect(isQuietRow('running', null)).toBe(false)
    expect(isQuietRow('paused', null)).toBe(false)
  })
})

describe('viewOf', () => {
  it('takes the address over the stored choice', () => {
    expect(viewOf('?view=table', 'cards')).toBe('table')
    expect(viewOf('?projects=many&view=cards', 'table')).toBe('cards')
  })

  it('falls back to the stored choice, then to the cards', () => {
    expect(viewOf('', 'table')).toBe('table')
    expect(viewOf('?view=list', 'table')).toBe('table')
    expect(viewOf('', null)).toBe('cards')
    expect(viewOf('', 'rows')).toBe('cards')
  })
})
