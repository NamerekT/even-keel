import { describe, expect, it } from 'vitest'
import { edgeAt, tabPlace, type EdgeWatch } from './tileDrop.js'

const room = { left: 100, top: 50, right: 1100, bottom: 850 }
const watch = (x: number): EdgeWatch => ({ from: x, ready: new Set(), side: null })
/** The side after each move of the pointer along the middle of the window. */
const along = (now: EdgeWatch, ...xs: number[]) => xs.map((x) => (now.side = edgeAt(now, { x, y: 400 }, room)))

describe('the edges of a chat with its panel closed (BTN-2387)', () => {
  it('take a tile brought to them', () => {
    expect(along(watch(600), 600, 200, 180)).toEqual([null, null, 'left'])
    expect(along(watch(600), 1000, 1020)).toEqual([null, 'right'])
  })

  it('hold a tile further than they take it, so the border does not flicker', () => {
    expect(along(watch(600), 180, 260, 280, 260)).toEqual(['left', 'left', null, null])
  })

  it('leave a tile that lies under them, until it is carried out or on towards the edge', () => {
    expect(along(watch(170), 176, 165)).toEqual([null, null])
    expect(along(watch(170), 176, 128)).toEqual([null, 'left'])
    expect(along(watch(170), 200, 180)).toEqual([null, 'left'])
  })

  it('take nothing outside the window', () => {
    const now = watch(600)
    expect(edgeAt(now, { x: 90, y: 400 }, room)).toBeNull()
    expect(edgeAt(now, { x: 120, y: 900 }, room)).toBeNull()
  })
})

describe('the place among the tabs', () => {
  const tabs = [{ left: 0, right: 100 }, { left: 104, right: 204 }]

  it.each([[10, 0], [60, 1], [110, 1], [190, 2], [900, 2]])('a drop at %i goes to place %i', (x, place) => {
    expect(tabPlace(x, tabs)).toBe(place)
  })
})
