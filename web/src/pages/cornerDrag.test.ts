import { describe, expect, it } from 'vitest'
import { cornerAt, seenAfter, shiftWithin } from './cornerDrag.js'

const ROOM = { left: 16, top: 24, width: 1500, height: 900 }
const at = (left: number, top: number) => ({ left, top, width: 380, height: 560 })

describe('the corner a small chat is let go into', () => {
  it('is the nearest to its middle', () => {
    expect(cornerAt(at(30, 30), ROOM)).toBe('top-left')
    expect(cornerAt(at(1100, 30), ROOM)).toBe('top-right')
    expect(cornerAt(at(30, 300), ROOM)).toBe('bottom-left')
    expect(cornerAt(at(1100, 300), ROOM)).toBe('bottom-right')
  })

  it('counts from the window, not from the screen', () => {
    const middle = ROOM.left + ROOM.width / 2 - 190
    expect(cornerAt(at(middle - 1, 300), ROOM)).toBe('bottom-left')
    expect(cornerAt(at(middle + 1, 300), ROOM)).toBe('bottom-right')
  })
})

describe('a small chat being dragged', () => {
  it('goes with the pointer and stops at the edges of the window', () => {
    expect(shiftWithin(at(1100, 300), ROOM, -200, -50)).toEqual({ x: -200, y: -50 })
    expect(shiftWithin(at(1100, 300), ROOM, 900, 900)).toEqual({ x: 36, y: 64 })
    expect(shiftWithin(at(1100, 300), ROOM, -5000, -5000)).toEqual({ x: -1084, y: -276 })
  })

  it('keeps its head in view in a window lower than itself', () => {
    expect(shiftWithin(at(100, 24), { ...ROOM, height: 400 }, 0, 50).y).toBe(0)
  })
})

describe('the messages seen', () => {
  it('are all of them while the chat is on view, and stay as they were once it is hidden', () => {
    expect(seenAfter(3, 5, false)).toBe(5)
    expect(seenAfter(5, 7, true)).toBe(5)
    expect(seenAfter(5, 7, false)).toBe(7)
  })

  it('a feed read for the first time brings no news, folded or not', () => {
    expect(seenAfter(null, undefined, true)).toBeNull()
    expect(seenAfter(null, 40, true)).toBe(40)
  })

  it("another session's feed is all news", () => {
    expect(seenAfter(40, undefined, true)).toBe(0)
    expect(seenAfter(0, 2, true)).toBe(0)
  })

  it('never outnumber the messages there are', () => {
    expect(seenAfter(9, 4, true)).toBe(4)
  })
})
