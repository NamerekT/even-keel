// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFeedPin } from './feedPin.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const HEIGHT = 2568
const BOX = 500
let host: HTMLElement
let root: Root
let feed: ReturnType<typeof useFeedPin>

function Window() {
  const ref = useRef<HTMLDivElement>(null)
  feed = useFeedPin(ref)
  return createElement('dialog', null, createElement('div', { ref, className: 'list', ...feed.handlers }), createElement('textarea'))
}

/** A box with a fixed content height whose scrollTop the browser clamps, as layout does. */
function scrollBox(list: HTMLElement) {
  let top = 0
  Object.defineProperty(list, 'scrollHeight', { get: () => HEIGHT })
  Object.defineProperty(list, 'clientHeight', { get: () => BOX })
  Object.defineProperty(list, 'scrollTop', { get: () => top, set: (value: number) => (top = Math.max(0, Math.min(value, HEIGHT - BOX))) })
}

const end = HEIGHT - BOX
const list = () => host.querySelector<HTMLElement>('.list')!
const typeIn = (field: HTMLElement) => field.dispatchEvent(new Event('input', { bubbles: true }))

beforeEach(async () => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(Window)))
  scrollBox(list())
  feed.pin()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const step = (run: () => void) => act(async () => run())
/** The reader's wheel takes the feed to `top`. */
const wheelTo = (top: number) => step(() => {
  list().dispatchEvent(new Event('wheel', { bubbles: true }))
  list().scrollTop = top
  list().dispatchEvent(new Event('scroll', { bubbles: true }))
})
/** The browser's own scroll, a step of a smooth one. */
const glideTo = (top: number) => step(() => {
  list().scrollTop = top
  list().dispatchEvent(new Event('scroll', { bubbles: true }))
})

describe('useFeedPin away from the end (BTN-2147)', () => {
  let still = false
  let smooth: ReturnType<typeof vi.fn>
  beforeEach(() => {
    still = false
    vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: still }) as MediaQueryList)
    smooth = vi.fn()
    list().scrollTo = smooth as never
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('is away only once the last line has left the view, and no more at the end', async () => {
    expect(feed.away).toBe(false)
    await wheelTo(end - 40)
    expect(feed.away).toBe(false)
    await wheelTo(1000)
    expect(feed.away).toBe(true)
    await wheelTo(end)
    expect(feed.away).toBe(false)
  })

  it('goes to the end in a glide and holds it there', async () => {
    await wheelTo(1000)
    await step(feed.toEnd)
    expect(smooth).toHaveBeenLastCalledWith({ top: HEIGHT, behavior: 'smooth' })
    expect(list().scrollTop).toBe(1000)
    // Near the end the glide is left to finish, not cut by a jump.
    await glideTo(end - 10)
    expect(list().scrollTop).toBe(end - 10)
    await glideTo(end)
    expect(feed.away).toBe(false)
    expect(feed.pinned.current).toBe(true)
  })

  it('goes on to the new end when content comes mid-glide', async () => {
    await wheelTo(1000)
    await step(feed.toEnd)
    await step(feed.pin)
    expect(smooth).toHaveBeenCalledTimes(2)
  })

  it('jumps to the end at once with reduced motion', async () => {
    await wheelTo(1000)
    still = true
    await step(feed.toEnd)
    expect(smooth).not.toHaveBeenCalled()
    expect(list().scrollTop).toBe(end)
    expect(feed.away).toBe(false)
  })

  it('takes the end by itself when the glide stops short', async () => {
    await wheelTo(1000)
    vi.useFakeTimers()
    await step(feed.toEnd)
    await act(async () => vi.advanceTimersByTime(1000))
    expect(list().scrollTop).toBe(end)
    expect(feed.pinned.current).toBe(true)
  })

  it('leaves the feed to the reader who scrolls mid-glide', async () => {
    await wheelTo(1000)
    vi.useFakeTimers()
    await step(feed.toEnd)
    await wheelTo(1200)
    await act(async () => vi.advanceTimersByTime(1000))
    expect(list().scrollTop).toBe(1200)
    expect(feed.away).toBe(true)
  })

  it('drops the glide when something else takes the feed', async () => {
    await wheelTo(1000)
    vi.useFakeTimers()
    await step(feed.toEnd)
    await step(feed.release)
    await act(async () => vi.advanceTimersByTime(1000))
    expect(list().scrollTop).toBe(1000)
  })
})

describe('useFeedPin on the field\'s input', () => {
  it('puts a pinned feed the browser moved up back at its end at once, with no scroll event', () => {
    // Chrome lays the field out one line short during a delete and clamps the feed 21 px up (BTN-1967).
    list().scrollTop = end - 21
    typeIn(host.querySelector('textarea')!)
    expect(list().scrollTop).toBe(end)
  })

  it('leaves a feed the reader took up alone', () => {
    const now = performance.now()
    vi.spyOn(performance, 'now').mockReturnValue(now)
    list().dispatchEvent(new Event('wheel', { bubbles: true }))
    list().scrollTop = 1000
    list().dispatchEvent(new Event('scroll', { bubbles: true }))
    expect(feed.pinned.current).toBe(false)
    typeIn(host.querySelector('textarea')!)
    expect(list().scrollTop).toBe(1000)
    vi.restoreAllMocks()
  })

  it('leaves the feed alone on input in another window', () => {
    const other = document.createElement('dialog')
    const field = document.createElement('textarea')
    other.append(field)
    document.body.append(other)
    list().scrollTop = end - 21
    typeIn(field)
    expect(list().scrollTop).toBe(end - 21)
    other.remove()
  })
})
