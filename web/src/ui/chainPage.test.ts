import { describe, expect, it } from 'vitest'
import type { ChainBlock } from '../state.js'
import { droppedOrder, milestonePage, staysInView, stepsTo } from './chainPage.js'

interface Row {
  id: string
  keep?: boolean
  ghost?: boolean
}

const rows = (count: number, from = 1): Row[] => Array.from({ length: count }, (_, index) => ({ id: `T-${from + index}` }))
const ids = (list: Row[]) => list.map((row) => row.id)
const keeps = (row: Row) => row.keep === true
const counts = (row: Row) => row.ghost !== true

describe('milestonePage', () => {
  const SIZE = 16
  const rules = { keeps, size: SIZE }

  it('shows a milestone of one portion whole, with nothing under it', () => {
    const page = milestonePage(rows(SIZE), 0, rules)
    expect(page.head).toHaveLength(SIZE)
    expect([page.kept, page.hidden, page.next, page.collapsible]).toEqual([[], 0, 0, false])
  })

  it('cuts a long milestone at one portion and adds one a press', () => {
    const blocks = rows(SIZE + 40)
    const first = milestonePage(blocks, 0, rules)
    expect(ids(first.head)).toEqual(ids(blocks.slice(0, SIZE)))
    expect([first.hidden, first.next, first.collapsible]).toEqual([40, SIZE, false])
    const second = milestonePage(blocks, 1, rules)
    expect(second.head).toHaveLength(2 * SIZE)
    expect([second.hidden, second.next, second.collapsible]).toEqual([24, SIZE, true])
    const third = milestonePage(blocks, 2, rules)
    expect([third.hidden, third.next]).toEqual([8, 8])
    const all = milestonePage(blocks, 3, rules)
    expect([all.hidden, all.next, all.collapsible]).toEqual([0, 0, true])
  })

  it("cuts by the person's portion", () => {
    const page = milestonePage(rows(120), 1, { keeps, size: 32 })
    expect(page.head).toHaveLength(64)
    expect(page.next).toBe(32)
  })

  it('keeps a row that must stay in view past the cut, out of the hidden count', () => {
    const blocks = rows(SIZE + 30)
    blocks[SIZE + 10] = { id: 'LIVE-1', keep: true }
    const page = milestonePage(blocks, 0, rules)
    expect(ids(page.kept)).toEqual(['LIVE-1'])
    expect(page.hidden).toBe(29)
    expect(page.head).toHaveLength(SIZE)
  })

  it('takes a kept row into the head once a press reaches it', () => {
    const blocks = rows(SIZE + 30)
    blocks[SIZE + 3] = { id: 'LIVE-1', keep: true }
    const page = milestonePage(blocks, 1, rules)
    expect(page.kept).toEqual([])
    expect(page.head.map((row) => row.id)).toContain('LIVE-1')
  })

  it('has nothing to press or collapse when only kept rows stand past the first portion', () => {
    const blocks = [...rows(SIZE), { id: 'LIVE-1', keep: true }]
    const page = milestonePage(blocks, 0, rules)
    expect(ids(page.head)).toEqual(ids(blocks))
    expect([page.kept, page.hidden, page.collapsible]).toEqual([[], 0, false])
    expect(milestonePage(blocks, 1, rules).collapsible).toBe(false)
  })

  it('opens as many steps as the focused row needs', () => {
    const blocks = rows(SIZE + 40)
    const page = milestonePage(blocks, 0, { ...rules, focus: `T-${SIZE + 20}` })
    expect(page.head).toHaveLength(3 * SIZE)
    // The next press counts from what shows, not from the presses made: it must not be a press that changes nothing.
    expect(page.steps).toBe(2)
    expect(page.collapsible).toBe(true)
    expect(milestonePage(blocks, 0, { ...rules, focus: `T-${SIZE + 1}` }).head).toHaveLength(2 * SIZE)
  })

  it('says how many presses show a row, so the page stays open once the row is no longer pointed at', () => {
    const blocks = rows(SIZE + 40)
    expect([1, SIZE, SIZE + 1, 2 * SIZE + 1].map((at) => stepsTo(blocks, `T-${at}`, SIZE))).toEqual([0, 0, 1, 2])
    expect(stepsTo(blocks, 'T-999', SIZE)).toBe(0)
  })

  it('does not count an uncounted row toward the page and hides it past the cut', () => {
    const inside = rows(SIZE + 5).toSpliced(10, 0, { id: 'GHOST', ghost: true })
    const page = milestonePage(inside, 0, { ...rules, counts })
    expect(page.head).toHaveLength(SIZE + 1)
    expect(page.hidden).toBe(5)
    const past = rows(SIZE + 5).toSpliced(SIZE + 2, 0, { id: 'GHOST', ghost: true })
    const hidden = milestonePage(past, 0, { ...rules, counts })
    expect(ids(hidden.head)).not.toContain('GHOST')
    expect(hidden.hidden).toBe(5)
  })
})

describe('staysInView', () => {
  const plain = { current: false, question: false, lamp: 'ahead' as const, session: null }
  const session = (lamp: 'working' | 'finished') => ({ lamp }) as NonNullable<ChainBlock['session']>

  it('keeps the current task, a question, an error and a live session', () => {
    expect(staysInView(plain)).toBe(false)
    expect(staysInView({ ...plain, current: true })).toBe(true)
    expect(staysInView({ ...plain, question: true })).toBe(true)
    expect(staysInView({ ...plain, lamp: 'error' })).toBe(true)
    expect(staysInView({ ...plain, session: session('working') })).toBe(true)
    expect(staysInView({ ...plain, session: session('finished') })).toBe(false)
  })
})

describe('droppedOrder', () => {
  const moveItem = (list: string[], from: number, to: number) => {
    const next = list.toSpliced(from, 1)
    next.splice(to, 0, list[from]!)
    return next
  }

  it('equals the dropped order followed by the rest when only a tail is out of view', () => {
    const visible = ['A', 'B', 'C', 'D']
    const tail = ['E', 'F']
    const dropped = moveItem(visible, 0, 3)
    expect(droppedOrder([...visible, ...tail], dropped, 'A')).toEqual([...dropped, ...tail])
  })

  it('puts a task dropped under the last visible row right after it, ahead of the hidden ones', () => {
    const full = ['A', 'B', 'C', 'h1', 'h2', 'K', 'h3', 'N']
    const dropped = ['B', 'C', 'A', 'K', 'N']
    expect(droppedOrder(full, dropped, 'A')).toEqual(['B', 'C', 'A', 'h1', 'h2', 'K', 'h3', 'N'])
  })

  it('puts a task dropped under a kept row right after that row', () => {
    const full = ['A', 'B', 'C', 'h1', 'K', 'h2', 'N']
    expect(droppedOrder(full, ['B', 'C', 'K', 'A', 'N'], 'A')).toEqual(['B', 'C', 'h1', 'K', 'A', 'h2', 'N'])
  })

  it('puts a task dropped on top before the first visible row', () => {
    const full = ['A', 'B', 'h1', 'C']
    expect(droppedOrder(full, ['C', 'A', 'B'], 'C')).toEqual(['C', 'A', 'B', 'h1'])
  })

  it('leaves the order as it was when the moved task is not in it', () => {
    expect(droppedOrder(['A', 'B'], ['A', 'B'], 'Z')).toEqual(['A', 'B'])
  })
})
