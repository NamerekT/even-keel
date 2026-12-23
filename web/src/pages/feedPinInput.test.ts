// @vitest-environment happy-dom
import { act, createElement, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFeedPin, watchFeed } from './feedPin.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const START = 2568
const BOX = 500
let height = START
let host: HTMLElement
let root: Root
let feed: ReturnType<typeof useFeedPin>

function Window() {
  const ref = useRef<HTMLDivElement>(null)
  feed = useFeedPin(ref)
  return createElement('dialog', null,
    createElement('div', { ref, className: 'list', ...feed.handlers },
      createElement('button', { type: 'button', className: 'fold', 'aria-expanded': 'false' }),
      createElement('button', { type: 'button', className: 'menu', 'aria-expanded': 'false', 'aria-haspopup': 'menu' }),
      createElement('button', { type: 'button', className: 'all', 'data-unfolds': '' })),
    createElement('textarea'))
}

/** A box with a content height the test sets and a scrollTop the browser clamps, as layout does. */
function scrollBox(list: HTMLElement) {
  let top = 0
  const clamp = (value: number) => Math.max(0, Math.min(value, height - BOX))
  Object.defineProperty(list, 'scrollHeight', { get: () => height })
  Object.defineProperty(list, 'clientHeight', { get: () => BOX })
  Object.defineProperty(list, 'scrollTop', { get: () => (top = clamp(top)), set: (value: number) => (top = clamp(value)) })
}

const end = START - BOX
const list = () => host.querySelector<HTMLElement>('.list')!
const typeIn = (field: HTMLElement) => field.dispatchEvent(new Event('input', { bubbles: true }))
const fold = () => host.querySelector<HTMLButtonElement>('.fold')!
const scrolled = () => list().dispatchEvent(new Event('scroll', { bubbles: true }))

/** The reader opens or closes the fold; the browser then lays the feed out `by` px taller and the observer calls `pin`. */
function toggle(button: HTMLElement, by: number) {
  const opening = button.getAttribute('aria-expanded') === 'false'
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  window.dispatchEvent(new PointerEvent('pointerup'))
  button.click()
  button.setAttribute('aria-expanded', String(opening))
  grow(by)
}

/** Content changes size; a clamped position raises a scroll event, and the observer calls `pin`. */
function grow(by: number) {
  const before = list().scrollTop
  height += by
  if (list().scrollTop !== before) scrolled()
  feed.pin()
}

/** Time moves past the reader's last input. */
function later() {
  const now = performance.now() + 5000
  vi.spyOn(performance, 'now').mockReturnValue(now)
}

beforeEach(async () => {
  height = START
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(Window)))
  scrollBox(list())
  feed.pin()
})

afterEach(async () => {
  vi.restoreAllMocks()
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
    expect(smooth).toHaveBeenLastCalledWith({ top: START, behavior: 'smooth' })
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
    scrolled()
    expect(feed.pinned.current).toBe(false)
    typeIn(host.querySelector('textarea')!)
    expect(list().scrollTop).toBe(1000)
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

describe('useFeedPin on a slow scroll (EKR-253)', () => {
  const wheel = (deltaY: number) => list().dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY }))
  const finger = (type: string, clientY: number) =>
    list().dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches: [{ clientY }] }))
  const move = (by: number) => {
    list().scrollTop += by
    scrolled()
  }

  it.each([0.34, 1, 2])('goes up with the wheel by %f px a step, new lines or not', (step) => {
    for (let i = 0; i < 10; i++) {
      wheel(-step)
      move(-step)
      if (i % 3 === 0) grow(40)
    }
    expect(list().scrollTop).toBeCloseTo(end - step * 10)
    expect(feed.pinned.current).toBe(false)
  })

  it.each([0.34, 1, 2])('goes up with a finger by %f px a step', (step) => {
    list().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    finger('touchstart', 300)
    for (let i = 1; i <= 10; i++) {
      finger('touchmove', 300 + i * step)
      // The browser takes the press over as its own scroll.
      if (i === 1) window.dispatchEvent(new PointerEvent('pointercancel'))
      move(-step)
    }
    grow(40)
    expect(list().scrollTop).toBeCloseTo(end - step * 10)
  })

  it('stays free when the finger trembles a pixel back on its way up', () => {
    finger('touchstart', 300)
    finger('touchmove', 308)
    move(-8)
    finger('touchmove', 307)
    move(1)
    grow(40)
    expect(list().scrollTop).toBe(end - 7)
  })

  it('goes up by a key and by the scrollbar a pixel at a time', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))
    move(-1)
    expect(feed.pinned.current).toBe(false)
    feed.pinned.current = true
    feed.pin()
    list().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    move(-1)
    expect(feed.pinned.current).toBe(false)
  })

  it('pins again once the reader leads it down to its end', () => {
    wheel(-6)
    move(-6)
    for (let i = 0; i < 6; i++) {
      wheel(1)
      move(1)
    }
    grow(40)
    expect(list().scrollTop).toBe(height - BOX)
  })

  it('goes up at once after a scroll down to the end', () => {
    wheel(30)
    wheel(-1)
    move(-1)
    expect(feed.pinned.current).toBe(false)
  })
})

describe('useFeedPin beside a controlled field (BTN-2249)', () => {
  it('keeps the typed letter when a render of new lines is waiting', async () => {
    let redraw = () => {}
    function Chat() {
      const ref = useRef<HTMLDivElement>(null)
      const [text, setText] = useState('the laz')
      const [, setLines] = useState(0)
      redraw = () => setLines((now) => now + 1)
      useFeedPin(ref)
      return createElement('dialog', null,
        createElement('div', { ref }),
        createElement('textarea', { value: text, onChange: (event: { target: HTMLTextAreaElement }) => setText(event.target.value) }))
    }
    await act(async () => root.render(createElement(Chat)))
    const field = host.querySelector('textarea')!
    // The browser runs waiting microtasks, React's renders among them, after each listener; a dispatched event does not.
    let renders = 0
    Object.defineProperty(host.querySelector('dialog > div')!, 'scrollHeight', {
      get: () => {
        if (renders++ === 0) flushSync(redraw)
        return height
      },
    })
    await step(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'the lazy')
      typeIn(field)
    })
    expect(renders).toBeGreaterThan(0)
    expect(field.value).toBe('the lazy')
  })
})

describe('useFeedPin on a fold the reader opens (EKR-217)', () => {
  it('keeps the feed where it was while the fold opens and new lines come', () => {
    toggle(fold(), 66)
    later()
    grow(103)
    grow(40)
    expect(list().scrollTop).toBe(end)
    expect(feed.pinned.current).toBe(false)
  })

  it('keeps the feed where it was when a cut output is shown whole (BTN-2322)', () => {
    host.querySelector<HTMLButtonElement>('.all')!.click()
    later()
    grow(400)
    expect(list().scrollTop).toBe(end)
    expect(feed.pinned.current).toBe(false)
  })

  it('stays put when the browser clamps the opened feed to its end with no input of the reader', () => {
    toggle(fold(), 66)
    later()
    list().scrollTop = height
    grow(-66)
    grow(80)
    expect(list().scrollTop).toBe(end)
  })

  it('stays put when the opened fold shrinks back right after the press', () => {
    // The press is fresh input, yet no scroll of the reader's: a clamp now must not pin the feed.
    toggle(fold(), 66)
    list().scrollTop = height
    grow(-30)
    grow(80)
    expect(feed.pinned.current).toBe(false)
    expect(list().scrollTop).toBe(height - 80 - BOX)
  })

  it('pins again once the reader scrolls back to the end', () => {
    toggle(fold(), 66)
    later()
    vi.restoreAllMocks()
    list().dispatchEvent(new Event('wheel', { bubbles: true }))
    list().scrollTop = height
    scrolled()
    grow(103)
    expect(list().scrollTop).toBe(height - BOX)
  })

  it('pins again when the reader closes the fold and the feed is at its end', () => {
    toggle(fold(), 66)
    later()
    vi.restoreAllMocks()
    toggle(fold(), -66)
    expect(feed.pinned.current).toBe(true)
    grow(103)
    expect(list().scrollTop).toBe(height - BOX)
  })

  it('pins again when the closed fold leaves the end in view with no scroll', () => {
    list().dispatchEvent(new Event('wheel', { bubbles: true }))
    list().scrollTop = end - 60
    scrolled()
    toggle(fold(), 66)
    later()
    vi.restoreAllMocks()
    // The feed stood 126 px short of its end; closing takes 110 px away and leaves 16, inside the slack.
    toggle(fold(), -110)
    expect(feed.pinned.current).toBe(true)
  })

  it('stays put when the reader opens the fold again right after closing it (BTN-2322)', () => {
    toggle(fold(), 66)
    toggle(fold(), -66)
    toggle(fold(), 10)
    grow(56)
    expect(feed.pinned.current).toBe(false)
    expect(list().scrollTop).toBe(end)
  })

  it('pins again on a send', () => {
    toggle(fold(), 66)
    feed.pinned.current = true
    grow(103)
    expect(list().scrollTop).toBe(height - BOX)
  })

  it('stays pinned when the reader opens a menu in the feed', () => {
    toggle(host.querySelector('.menu')!, 0)
    grow(103)
    expect(list().scrollTop).toBe(height - BOX)
  })
})

describe('watchFeed', () => {
  it('watches the lines of a feed whose top holds the "continued from" block', () => {
    const watched: Element[] = []
    vi.stubGlobal('ResizeObserver', class {
      observe(target: Element) {
        watched.push(target)
      }
      disconnect() {}
    })
    const box = document.createElement('div')
    const top = document.createElement('div')
    const lines = document.createElement('ol')
    box.append(top, lines)
    watchFeed(box, () => {})
    expect(watched).toEqual([box, top, lines])
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })
})
