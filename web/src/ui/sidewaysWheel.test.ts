// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sidewaysWheel } from './sidewaysWheel.js'

let box: HTMLElement
let frames: FrameRequestCallback[]
let clock: number
let still: boolean
let stop: () => void

const wheel = (init: WheelEventInit) => {
  const event = new WheelEvent('wheel', { cancelable: true, ...init })
  // happy-dom's wheel event has no modifier keys.
  Object.defineProperty(event, 'ctrlKey', { value: init.ctrlKey ?? false })
  box.dispatchEvent(event)
  return event
}
const run = (count: number) => {
  for (let i = 0; i < count; i++) {
    clock += 16
    frames.splice(0).forEach((frame) => frame(clock))
  }
}

beforeEach(() => {
  frames = []
  clock = 0
  still = false
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []))
  vi.stubGlobal('matchMedia', () => ({ matches: still }))
  box = document.createElement('div')
  let left = 0
  Object.defineProperties(box, {
    scrollWidth: { value: 1000, configurable: true },
    clientWidth: { value: 400, configurable: true },
    scrollLeft: { get: () => left, set: (value: number) => (left = Math.max(0, Math.min(Math.round(value), 600))) },
  })
  stop = sidewaysWheel(box)
})

afterEach(() => {
  stop()
  vi.unstubAllGlobals()
})

describe('sidewaysWheel', () => {
  it('glides one notch sideways over several frames, and arrives', () => {
    expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(true)
    run(2)
    expect(box.scrollLeft).toBeGreaterThan(0)
    expect(box.scrollLeft).toBeLessThan(60)
    run(40)
    expect(box.scrollLeft).toBe(100)
    expect(frames).toHaveLength(0)
  })

  it('adds the notches that come mid-glide, and turns back at once', () => {
    wheel({ deltaY: 100 })
    run(2)
    wheel({ deltaY: 100 })
    run(40)
    expect(box.scrollLeft).toBe(200)
    wheel({ deltaY: 100 })
    run(3)
    wheel({ deltaY: -100 })
    run(40)
    expect(box.scrollLeft).toBeLessThan(200)
  })

  it('does not wind up past the ends', () => {
    for (let i = 0; i < 20; i++) wheel({ deltaY: 100 })
    run(60)
    expect(box.scrollLeft).toBe(600)
    wheel({ deltaY: -100 })
    run(40)
    expect(box.scrollLeft).toBe(500)
  })

  it('goes at once with reduced motion', () => {
    still = true
    wheel({ deltaY: 100 })
    expect(box.scrollLeft).toBe(100)
  })

  it('leaves a sideways gesture, a zoom and a strip that fits to the browser', () => {
    expect(wheel({ deltaX: 40, deltaY: 5 }).defaultPrevented).toBe(false)
    expect(wheel({ deltaY: 100, ctrlKey: true }).defaultPrevented).toBe(false)
    Object.defineProperty(box, 'scrollWidth', { value: 400 })
    expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(false)
  })

  it('counts a wheel that speaks in lines, as Firefox may', () => {
    wheel({ deltaY: 3, deltaMode: 1 })
    run(40)
    expect(box.scrollLeft).toBe(120)
  })
})
