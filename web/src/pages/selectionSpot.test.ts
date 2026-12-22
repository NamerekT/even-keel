// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { windowSpot } from './selectionSpot.js'

const VIEW = new DOMRect(0, 60, 1000, 600)
const FIELD = new DOMRect(100, 700, 800, 50)
/** 80 px of the window round its text, 20 px a line: 160 px hold four lines. */
const SIZE = { width: 330, frame: 80, line: 20 }
const line = (top: number) => new DOMRect(100, top, 200, 20)
const spot = (...rects: DOMRect[]) => windowSpot(rects, SIZE, VIEW, FIELD)

describe('windowSpot', () => {
  it('hangs over the quote by its lower edge, with as many lines as the room above has', () => {
    expect(spot(line(400))).toEqual({ left: 35, side: 'above', edge: 394, rows: 8 })
    expect(spot(line(266))).toEqual({ left: 35, side: 'above', edge: 260, rows: 6 })
    expect(spot(line(245))).toEqual({ left: 35, side: 'above', edge: 239, rows: 4 })
  })

  it('goes under the quote when four lines do not fit over it', () => {
    expect(spot(line(225))).toEqual({ left: 35, side: 'below', edge: 251, rows: 8 })
    expect(spot(line(100), line(125))).toMatchObject({ side: 'below', edge: 151 })
  })

  it('takes the side with more room when neither has four lines', () => {
    expect(spot(line(200), line(490))).toMatchObject({ side: 'below', edge: 516, rows: 3 })
    expect(spot(line(220), line(530))).toMatchObject({ side: 'above', edge: 214, rows: 3 })
  })

  it('stands at the edge of the feed the quote is scrolled past', () => {
    expect(spot(line(900))).toMatchObject({ side: 'above', edge: 660, rows: 8 })
    expect(spot(line(-300))).toMatchObject({ side: 'below', edge: 60, rows: 8 })
  })

  it('stands at the lower edge of the feed a quote fills', () => {
    expect(spot(line(-100), line(900))).toMatchObject({ side: 'above', edge: 660, rows: 8 })
    expect(spot(line(100), line(620))).toMatchObject({ side: 'above', edge: 660 })
  })

  it('stands over the message field without a quote', () => {
    expect(spot()).toEqual({ left: 100, side: 'above', edge: 694, rows: 8 })
    expect(windowSpot([], SIZE, VIEW, new DOMRect(100, 60, 800, 50))).toMatchObject({ edge: 54, rows: 1 })
  })
})
