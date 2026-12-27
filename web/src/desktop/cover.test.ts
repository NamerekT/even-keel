import { describe, expect, it } from 'vitest'
import { coverFrom, holePath } from './cover.js'

const PLACE = { x: 400, y: 100, width: 600, height: 500 }
const tip = { x: 380, y: 90, width: 60, height: 30 }
const beside = { x: 100, y: 100, width: 300, height: 400 }

describe('what of the page lies over the tab', () => {
  it('is nothing when nothing crosses its place', () => {
    expect(coverFrom(PLACE, [], false)).toBeNull()
    expect(coverFrom(PLACE, [{ box: beside, passes: false }, { box: beside, passes: true }], false)).toBeNull()
  })

  it('is the boxes of what lets the mouse go by', () => {
    expect(coverFrom(PLACE, [{ box: tip, passes: true }, { box: beside, passes: true }], false)).toEqual({ boxes: [tip] })
  })

  it('is all of it under a menu or a dialog, and while a place is pointed at', () => {
    expect(coverFrom(PLACE, [{ box: tip, passes: true }, { box: tip, passes: false }], false)).toEqual({ boxes: null })
    expect(coverFrom(PLACE, [], true)).toEqual({ boxes: null })
  })

  it('leaves out what has no size', () => {
    expect(coverFrom(PLACE, [{ box: { x: 500, y: 200, width: 0, height: 0 }, passes: false }], false)).toBeNull()
  })
})

describe('the hole', () => {
  it('is cut in the coordinates of the element it is of', () => {
    expect(holePath(PLACE, { x: 0, y: 0 })).toBe('polygon(evenodd, -9999px -9999px, 99999px -9999px, 99999px 99999px, -9999px 99999px, -9999px -9999px, 400px 100px, 1000px 100px, 1000px 600px, 400px 600px, 400px 100px)')
    expect(holePath(PLACE, { x: 10, y: -200 })).toContain('390px 300px, 990px 300px, 990px 800px, 390px 800px, 390px 300px)')
  })

  it('keeps what of the page lies inside it, and no more of it than lies there', () => {
    const rail = { x: 300, y: 80, width: 246, height: 900 }
    expect(holePath(PLACE, { x: 0, y: 0 }, [rail, beside])).toContain('400px 600px, 400px 100px, 400px 100px, 546px 100px, 546px 600px, 400px 600px, 400px 100px, 400px 100px)')
  })
})
