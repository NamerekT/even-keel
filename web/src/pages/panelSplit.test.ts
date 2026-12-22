import { describe, expect, it } from 'vitest'
import { CHAT_MIN, chatWidthAt, DEFAULT_PLACE, keyedWidth, PANEL_MIN, readPlace, shareOf, SPLIT_WIDTH, writePlace } from './panelSplit.js'

const FRAME = 1500
const most = FRAME - PANEL_MIN - SPLIT_WIDTH

describe('the edge between the chat and the panel', () => {
  it('goes with the pointer, from the side the chat stands at', () => {
    const frame = { left: 50, right: 50 + FRAME, width: FRAME }
    expect(chatWidthAt(650, frame, 'right')).toBe(600)
    expect(chatWidthAt(650, frame, 'left')).toBe(900)
  })

  it('stops where the chat or the panel would get too narrow', () => {
    expect(shareOf(10, FRAME) * FRAME).toBeCloseTo(CHAT_MIN)
    expect(shareOf(FRAME, FRAME) * FRAME).toBeCloseTo(most)
    expect(shareOf(700, FRAME) * FRAME).toBeCloseTo(700)
  })

  it('in a window too small for both the chat keeps its least width', () => {
    expect(shareOf(600, 500) * 500).toBeCloseTo(CHAT_MIN)
  })

  it('an arrow moves it the way it points, at either side', () => {
    expect(keyedWidth('ArrowRight', 600, FRAME, 'right')).toBeGreaterThan(600)
    expect(keyedWidth('ArrowRight', 600, FRAME, 'left')).toBeLessThan(600)
    expect(keyedWidth('ArrowLeft', 600, FRAME, 'left')).toBeGreaterThan(600)
  })

  it('Home and End take it to its left and right ends, Enter to the middle, other keys nowhere', () => {
    expect(keyedWidth('Home', 600, FRAME, 'right')).toBe(0)
    expect(keyedWidth('End', 600, FRAME, 'right')).toBe(FRAME)
    expect(keyedWidth('Home', 600, FRAME, 'left')).toBe(FRAME)
    expect(keyedWidth('Enter', 600, FRAME, 'right')).toBe(FRAME / 2)
    expect(keyedWidth('a', 600, FRAME, 'right')).toBeNull()
  })
})

describe('the place kept in the browser', () => {
  const kept = new Map<string, string>()
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }

  it('the side, the width and the corner come back', () => {
    expect(readPlace(storage)).toEqual(DEFAULT_PLACE)
    writePlace(storage, { side: 'left', share: 0.5, corner: 'top-left' })
    expect(readPlace(storage)).toEqual({ side: 'left', share: 0.5, corner: 'top-left' })
  })

  it('a record made before the corners has the usual one', () => {
    expect(readPlace({ getItem: () => '{"side":"left","share":0.5}' })).toEqual({ side: 'left', share: 0.5, corner: 'bottom-right' })
  })

  it('a broken record is the default', () => {
    for (const text of ['no', 'null', '{"side":"top","share":7}']) expect(readPlace({ getItem: () => text })).toEqual(DEFAULT_PLACE)
    expect(readPlace({ getItem: () => { throw new Error('blocked') } })).toEqual(DEFAULT_PLACE)
  })
})
