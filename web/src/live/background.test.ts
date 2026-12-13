// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { every, followView, later } from './background.js'

let phone: boolean
let shown: boolean
const stops: (() => void)[] = []

function show(next: boolean): void {
  shown = next
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  phone = true
  shown = true
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (shown ? 'visible' : 'hidden'))
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query === '(pointer: coarse)' && phone }) as MediaQueryList)
})

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('followView', () => {
  const link = { leave: vi.fn(), wake: vi.fn() }
  beforeEach(() => void vi.clearAllMocks())

  it('tells the link of a phone leaving and coming back', () => {
    stops.push(followView(link))
    expect(link.leave).not.toHaveBeenCalled()
    show(false)
    expect(link.leave).toHaveBeenCalledOnce()
    expect(link.wake).not.toHaveBeenCalled()
    show(true)
    expect(link.wake).toHaveBeenCalledOnce()
  })

  it('counts a page loaded in the background as gone', () => {
    shown = false
    stops.push(followView(link))
    expect(link.leave).toHaveBeenCalledOnce()
  })

  it('leaves a computer connected in the background and only wakes it', () => {
    phone = false
    stops.push(followView(link))
    show(false)
    expect(link.leave).not.toHaveBeenCalled()
    show(true)
    expect(link.wake).toHaveBeenCalledOnce()
  })
})

describe('later and every', () => {
  it('waits for the return of a phone and then runs at once, one time', () => {
    const run = vi.fn()
    stops.push(later(run, 5_000))
    show(false)
    vi.advanceTimersByTime(60_000)
    expect(run).not.toHaveBeenCalled()
    show(true)
    expect(run).toHaveBeenCalledOnce()
    show(false)
    show(true)
    vi.advanceTimersByTime(60_000)
    expect(run).toHaveBeenCalledOnce()
  })

  it('keeps its time through an absence shorter than the pause', () => {
    const run = vi.fn()
    stops.push(later(run, 5_000))
    show(false)
    vi.advanceTimersByTime(2_000)
    show(true)
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3_000)
    expect(run).toHaveBeenCalledOnce()
  })

  it('polls on after the return', () => {
    const run = vi.fn()
    stops.push(every(run, 5_000))
    vi.advanceTimersByTime(10_000)
    expect(run).toHaveBeenCalledTimes(2)
    show(false)
    vi.advanceTimersByTime(60_000)
    expect(run).toHaveBeenCalledTimes(2)
    show(true)
    expect(run).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(5_000)
    expect(run).toHaveBeenCalledTimes(4)
  })

  it('does not run once stopped, on the return either', () => {
    const run = vi.fn()
    const stop = every(run, 5_000)
    show(false)
    vi.advanceTimersByTime(6_000)
    stop()
    show(true)
    vi.advanceTimersByTime(60_000)
    expect(run).not.toHaveBeenCalled()
  })

  it('polls on in the background of a computer', () => {
    phone = false
    const run = vi.fn()
    stops.push(every(run, 5_000))
    show(false)
    vi.advanceTimersByTime(15_000)
    expect(run).toHaveBeenCalledTimes(3)
  })
})
