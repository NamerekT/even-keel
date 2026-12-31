// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ease, goalOf, land, scrollMs } from './jump.js'

describe('the landing of a search result (BTN-2087)', () => {
  it('puts the target in the middle of the box under the header, as far as the end lets it', () => {
    // A 40 px field 1000 px down, a box of 600 px under a 60 px header: its middle meets the box's middle.
    expect(goalOf({ top: 1000, height: 40 }, { top: 60, height: 600 }, 5000)).toBe(1000 - 60 - 280)
    expect(goalOf({ top: 1000, height: 40 }, { top: 60, height: 600 }, 300)).toBe(300)
    expect(goalOf({ top: 100, height: 40 }, { top: 60, height: 600 }, 5000)).toBe(0)
  })

  it('shows the start of a target taller than the box', () => {
    expect(goalOf({ top: 1000, height: 900 }, { top: 60, height: 600 }, 5000)).toBe(1000 - 60)
  })

  it('scrolls 300 ms for a short way and at most 600 ms for a long one, soft at both ends', () => {
    expect(scrollMs(0)).toBe(300)
    expect(scrollMs(1000)).toBe(450)
    expect(scrollMs(10_000)).toBe(600)
    expect(ease(0)).toBe(0)
    expect(ease(1)).toBe(1)
    expect(ease(0.5)).toBe(0.5)
    expect(ease(0.1)).toBeLessThan(0.1)
    expect(ease(0.9)).toBeGreaterThan(0.9)
  })
})

describe('the wink (BTN-2087)', () => {
  let target: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    document.body.innerHTML = '<div id="field">Field</div>'
    target = document.getElementById('field')!
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const landed = async () => {
    await land(() => target)
    await vi.advanceTimersByTimeAsync(0)
  }

  it('winks on the found field and stops when the pointer reaches it', async () => {
    await landed()
    expect(target.classList.contains('search-target')).toBe(true)
    target.dispatchEvent(new Event('pointerenter'))
    expect(target.classList.contains('search-target')).toBe(false)
  })

  it('stops by itself after 10 s', async () => {
    await landed()
    await vi.advanceTimersByTimeAsync(9_900)
    expect(target.classList.contains('search-target')).toBe(true)
    await vi.advanceTimersByTimeAsync(200)
    expect(target.classList.contains('search-target')).toBe(false)
  })

  it('starts the page at its top before it lands', async () => {
    document.documentElement.scrollTop = 500
    await landed()
    expect(document.documentElement.scrollTop).toBe(0)
  })
})
