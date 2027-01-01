import { describe, expect, it } from 'vitest'
import { differences, lookOf, steady, type Look } from './mirror-look.js'

const look = (grid: Look['grid'], more: Partial<Look> = {}): Look => ({ doc: 'd1', width: 400, height: 400, grid, layer: [], ...more })
/** A grid of 100 points, the first `count` of them on element `id`, the rest on the page's background. */
const grid = (id: number, count: number) => Array.from({ length: 100 }, (_, at) => (at < count ? id : 3))

describe('differences', () => {
  it('finds nothing between two views alike', () => {
    expect(differences(look(grid(7, 20)), look(grid(7, 20)))).toEqual([])
  })

  it('finds an element on top in the page that is on top nowhere in the mirror', () => {
    const page = look(grid(7, 20), { names: { 7: 'div in shadow' } })
    expect(differences(page, look(grid(3, 0)))).toEqual([{ kind: 'lost', id: 7, what: 'div in shadow', points: 20 }])
  })

  it('leaves alone what only moved by a line', () => {
    const mirror = look(grid(7, 20).map((id, at) => (at === 19 ? 3 : at === 20 ? 7 : id)))
    expect(differences(look(grid(7, 20)), mirror)).toEqual([])
  })

  it("leaves alone what the mirror has between the grid's rows", () => {
    expect(differences(look(grid(7, 20)), look(grid(3, 0), { between: [7] }))).toEqual([])
  })

  it('leaves alone one point and a share of 1%', () => {
    expect(differences(look(grid(7, 1)), look(grid(3, 0)))).toEqual([])
  })

  it('counts no point that either side is unsure of', () => {
    const mirror = look(grid(3, 0).map((id, at) => (at < 20 ? null : id)))
    expect(differences(look(grid(7, 20)), mirror)).toEqual([])
  })

  it('finds an element open in the top layer on one side only', () => {
    const open = { id: 9, kind: 'dialog' as const, what: 'dialog' }
    expect(differences(look([], { layer: [open] }), look([]))).toEqual([{ kind: 'layer', id: 9, what: 'dialog', layer: 'dialog', side: 'page' }])
    expect(differences(look([]), look([], { layer: [open] }))).toEqual([{ kind: 'layer', id: 9, what: 'dialog', layer: 'dialog', side: 'mirror' }])
  })
})

describe('steady', () => {
  it('keeps only what two looks agree on', () => {
    const open = { id: 9, kind: 'popover' as const, what: 'div' }
    const first = look([1, 2, 3], { layer: [open] })
    const second = look([1, 5, null])
    expect(steady(first, second)).toMatchObject({ grid: [1, null, null], layer: [] })
  })

  it('is no look of two documents', () => {
    expect(steady(look([1]), look([1], { doc: 'd2' }))).toBeUndefined()
  })
})

describe('lookOf', () => {
  it('takes a look as the frame sends it', () => {
    expect(lookOf(look([1, null, 0], { layer: [{ id: 2, kind: 'popover', what: 'div' }] }))).toEqual(look([1, null, 0], { layer: [{ id: 2, kind: 'popover', what: 'div' }] }))
  })

  it('keeps what is between the rows', () => {
    expect(lookOf(look([1], { between: [4, 5] }))?.between).toEqual([4, 5])
  })

  it('refuses what is no look', () => {
    for (const raw of [null, {}, look(['a' as unknown as number]), look([], { between: [null as unknown as number] }), look([], { layer: [{ id: 1, kind: 'x' as 'popover', what: '' }] }), look(new Array(5_000).fill(1))]) expect(lookOf(raw)).toBeUndefined()
  })
})
