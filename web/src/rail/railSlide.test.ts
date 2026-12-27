import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EDGE_MS, LEAVE_MS, RailSlide, type Hold } from './railSlide.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const loose = () => new RailSlide(false, () => {})
const wait = (ms: number) => vi.advanceTimersByTime(ms)

/** An unlocked list that the pointer has brought out. */
function brought(): RailSlide {
  const slide = loose()
  slide.hold('pointer', true)
  wait(EDGE_MS)
  return slide
}

describe('an unlocked list', () => {
  it('waits away until the pointer has stayed at the edge', () => {
    const slide = loose()
    expect(slide.out).toBe(false)
    slide.hold('pointer', true)
    wait(EDGE_MS - 1)
    expect(slide.out).toBe(false)
    wait(1)
    expect(slide.out).toBe(true)
  })

  it('does not come for a pointer that only passed the edge', () => {
    const slide = loose()
    slide.hold('pointer', true)
    wait(EDGE_MS / 2)
    slide.hold('pointer', false)
    wait(LEAVE_MS * 2)
    expect(slide.out).toBe(false)
  })

  it('goes a while after the pointer left', () => {
    const slide = brought()
    slide.hold('pointer', false)
    wait(LEAVE_MS - 1)
    expect(slide.out).toBe(true)
    wait(1)
    expect(slide.out).toBe(false)
  })

  it('stays when the pointer comes back in time', () => {
    const slide = brought()
    slide.hold('pointer', false)
    wait(LEAVE_MS - 1)
    slide.hold('pointer', true)
    wait(LEAVE_MS * 2)
    expect(slide.out).toBe(true)
  })

  it.each<Hold>(['focus', 'drag', 'keys'])('does not go while %s holds it', (hold) => {
    const slide = brought()
    slide.hold(hold, true)
    slide.hold('pointer', false)
    wait(LEAVE_MS * 2)
    expect(slide.out).toBe(true)
  })

  it.each<Hold>(['focus', 'keys'])('comes at once for %s', (hold) => {
    const slide = loose()
    slide.hold(hold, true)
    expect(slide.out).toBe(true)
  })

  it('goes at once when the held keys are let go', () => {
    const slide = loose()
    slide.hold('keys', true)
    slide.hold('keys', false)
    expect(slide.out).toBe(false)
  })

  it('stays after the keys while the pointer is on it', () => {
    const slide = brought()
    slide.hold('keys', true)
    slide.hold('keys', false)
    wait(LEAVE_MS * 2)
    expect(slide.out).toBe(true)
  })

  it('goes a while after the focus left it', () => {
    const slide = loose()
    slide.hold('focus', true)
    slide.hold('focus', false)
    wait(LEAVE_MS - 1)
    expect(slide.out).toBe(true)
    wait(1)
    expect(slide.out).toBe(false)
  })
})

describe('the lock', () => {
  it('keeps the list out whatever happens', () => {
    const slide = new RailSlide(true, () => {})
    slide.hold('pointer', true)
    slide.hold('pointer', false)
    slide.hold('keys', true)
    slide.hold('keys', false)
    wait(LEAVE_MS * 2)
    expect(slide.out).toBe(true)
  })

  it('opened under the pointer leaves the list until the pointer goes', () => {
    const slide = new RailSlide(true, () => {})
    slide.hold('pointer', true)
    slide.lock(false)
    wait(LEAVE_MS * 2)
    expect(slide.out).toBe(true)
    slide.hold('pointer', false)
    wait(LEAVE_MS)
    expect(slide.out).toBe(false)
  })

  it('closed brings the list back and forgets the wait', () => {
    const slide = loose()
    slide.lock(true)
    expect(slide.out).toBe(true)
  })

  it('tells of every change and of nothing else', () => {
    const tell = vi.fn()
    const slide = new RailSlide(false, tell)
    slide.hold('pointer', true)
    slide.hold('pointer', true)
    expect(tell).not.toHaveBeenCalled()
    wait(EDGE_MS)
    slide.hold('focus', true)
    expect(tell).toHaveBeenCalledTimes(1)
  })
})
