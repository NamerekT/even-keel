import { describe, expect, it } from 'vitest'
import { causes, compare, gridOf, lasting, type Diff } from './mirror-check-compare.js'
import { GRID, type Facts, type Item } from './mirror-check-facts.js'

const item = (id: number, up: number, more: Partial<Item> = {}): Item => ({ id, up, tag: 'div', name: `div#i${id}`, inside: [], x: 0, y: 0, w: 200, h: 100, text: '', state: '', left: 0, top: 0, seen: true, moves: false, ...more })
const facts = (items: Item[], more: Partial<Facts> = {}): Facts => ({ width: 200, height: 120, items, layer: [], grid: [], untold: [], took: [0, 0], ...more })
const kinds = (diffs: Diff[]) => diffs.map(({ kind, id }) => `${kind} ${id}`)

describe('the page and its mirror compared', () => {
  it('are the same within a few pixels', () => {
    expect(compare(facts([item(1, 0), item(2, 1, { x: 10 })]), facts([item(1, 0), item(2, 1, { x: 12, h: 103 })]))).toEqual([])
  })

  it('name the outermost element that is lost, not each one in it', () => {
    expect(kinds(compare(facts([item(1, 0), item(2, 1), item(3, 2), item(4, 3)]), facts([item(1, 0)])))).toEqual(['lost 2'])
  })

  it('name what only the mirror shows', () => {
    expect(kinds(compare(facts([item(1, 0)]), facts([item(1, 0), item(2, 1), item(3, 2)])))).toEqual(['extra 2'])
  })

  it('name the innermost element of another size, and not those it stretched or pushed', () => {
    const page = facts([item(1, 0, { h: 300 }), item(2, 1, { h: 100 }), item(3, 2, { h: 20 }), item(4, 1, { y: 100 })])
    const mirror = facts([item(1, 0, { h: 340 }), item(2, 1, { h: 140 }), item(3, 2, { h: 60 }), item(4, 1, { y: 140 })])
    expect(kinds(compare(page, mirror))).toEqual(['size 3'])
  })

  it('name the outermost element that stands elsewhere when nothing changed its size', () => {
    const page = facts([item(1, 0), item(2, 1, { y: 10 }), item(3, 2, { y: 20 })])
    const mirror = facts([item(1, 0), item(2, 1, { y: 50 }), item(3, 2, { y: 60 })])
    expect(kinds(compare(page, mirror))).toEqual(['place 2'])
  })

  it('take an element that was pushed out of view for a moved one, not for a lost one', () => {
    const page = facts([item(1, 0), item(2, 1, { y: 90 }), item(3, 1, { y: 130, seen: false })])
    expect(kinds(compare(page, facts([item(1, 0), item(2, 1, { y: 130, seen: false }), item(3, 1, { y: 170, seen: false })])))).toEqual(['place 2'])
  })

  it('name the element that moved, not the page it made longer', () => {
    const page = facts([item(1, 0, { tag: 'html', h: 300 }), item(2, 1, { y: 10 })])
    expect(kinds(compare(page, facts([item(1, 0, { tag: 'html', h: 340 }), item(2, 1, { y: 50 })])))).toEqual(['place 2'])
  })

  it('name a block scrolled elsewhere, and nothing of what is in it', () => {
    const page = facts([item(1, 0), item(2, 1, { y: 10 }), item(3, 2, { y: 10 })])
    expect(kinds(compare(page, facts([item(1, 0), item(2, 1, { y: 10, top: 300 }), item(4, 2, { y: 10 })])))).toEqual(['scroll 2'])
  })

  it('name another text, another state and an element the recorder never told', () => {
    const page = facts([item(1, 0, { text: 'new' }), item(2, 1, { state: 'ticked' })], { untold: [item(-1, 1, { name: 'p' })] })
    expect(kinds(compare(page, facts([item(1, 0, { text: 'old' }), item(2, 1, { state: 'not ticked' })])))).toEqual(['text 1', 'state 2', 'untold -1'])
  })

  it('name an element that is in the top layer of one of them only, once', () => {
    const page = facts([item(1, 0), item(2, 1)], { layer: [{ id: 2, kind: 'popover' }] })
    expect(kinds(compare(page, facts([item(1, 0)])))).toEqual(['layer 2'])
    expect(kinds(compare(facts([item(1, 0), item(2, 1)]), facts([item(1, 0), item(2, 1)], { layer: [{ id: 2, kind: 'dialog' }] })))).toEqual(['layer 2'])
  })

  it('name an element covered by another only where no other difference explains it', () => {
    const items = [item(1, 0), item(2, 1), item(3, 1)]
    const [covered] = compare(facts(items, { grid: [2, 2, null, 1] }), facts(items, { grid: [3, 3, 1, 1] }))
    expect(covered).toMatchObject({ kind: 'covered', id: 2, other: 3, box: { x: GRID / 2, y: GRID / 2 } })
    // The one point of a rounded corner is no difference.
    expect(compare(facts(items, { grid: [2, 1] }), facts(items, { grid: [3, 1] }))).toEqual([])
    expect(kinds(compare(facts(items, { grid: [2, 2] }), facts([item(1, 0), item(3, 1)], { grid: [1, 1] })))).toEqual(['lost 2'])
  })

  it('tell by the grid alone an element that is gone from its place from one moved by a line', () => {
    const items = [item(1, 0), item(2, 1), item(3, 1)]
    const shares = (page: Array<number | null>, mirror: Array<number | null>) => gridOf({ page: facts(items, { grid: page }), mirror: facts(items, { grid: mirror }) })
    expect(shares([2, 2, 3, 3], [1, 2, 2, 3])).toEqual({ other: 0.5, hidden: 0 })
    expect(shares([2, 2, 3, null], [1, 1, 3, 1])).toEqual({ other: 2 / 3, hidden: 2 / 3 })
    expect(shares([2, 3, 3], [3, 3, 3])).toEqual({ other: 1 / 3, hidden: 0 })
  })

  it('keep only what is there both times and stood still in between', () => {
    const still = item(2, 1, { x: 10 })
    const looks = (page: Item, mirror: Item) => ({ page: facts([item(1, 0), page]), mirror: facts([item(1, 0), mirror]) })
    const off = { ...still, x: 90 }
    expect(kinds(lasting(looks(still, off), looks(still, off)))).toEqual(['place 2'])
    expect(lasting(looks(still, off), looks(still, { ...off, moves: true }))).toEqual([])
    expect(lasting(looks(still, off), looks(still, still))).toEqual([])
    expect(lasting(looks(still, off), looks({ ...still, x: 40 }, { ...off, x: 120 }))).toEqual([])
  })

  it('put the same thing of several steps and sites under one cause', () => {
    const lost = (id: number, step: string) => ({ site: 'one', step, diff: { kind: 'lost', id, tag: 'dialog', inside: ['shadow'], name: `dialog#d${id}`, page: 'at 0,0 9×9', mirror: 'display: none', box: { x: 0, y: 0, w: 9, h: 9 } } satisfies Diff })
    expect(causes([lost(1, 'press a'), lost(2, 'press b')])).toMatchObject([{ kind: 'lost', what: 'dialog in shadow', found: { length: 2 } }])
  })
})
