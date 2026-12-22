// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANSWER_ROOM, glidePlace, stopAt } from './feedFollow.js'
import { useFeedPin } from './feedPin.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

describe('stopAt', () => {
  it('stops at the first answer taller than the view, with room above it', () => {
    const arrivals = [
      { answer: false, top: 1000, height: 900 },
      { answer: true, top: 1900, height: 80 },
      { answer: true, top: 1980, height: 700 },
      { answer: true, top: 2680, height: 900 },
    ]
    expect(stopAt(arrivals, 500)).toBe(1980 - ANSWER_ROOM)
  })

  it('goes to the end when every answer fits', () => {
    expect(stopAt([{ answer: true, top: 1000, height: 400 }], 500)).toBeNull()
  })
})

describe('glidePlace', () => {
  it('eases out from its start to its end', () => {
    expect(glidePlace(100, 300, 0, 200)).toBe(100)
    expect(glidePlace(100, 300, 100, 200)).toBeGreaterThan(200)
    expect(glidePlace(100, 300, 200, 200)).toBe(300)
    expect(glidePlace(100, 300, 900, 200)).toBe(300)
  })
})

interface Item {
  id: number
  height: number
  answer?: boolean
}

const BOX = 500
/** The feed's box now: the chat's foot takes its height from it. */
let view = BOX
let wide = 800
const APPEAR = 200
let host: HTMLElement
let root: Root
let feed: ReturnType<typeof useFeedPin>
let items: Item[]
let clock = 0
let frames = new Map<number, FrameRequestCallback>()
let frameId = 0
let still = false
let hidden = false

function Feed({ list }: { list: Item[] }) {
  const ref = useRef<HTMLDivElement>(null)
  feed = useFeedPin(ref, '.lines')
  useLayoutEffect(feed.follow, [list])
  const lines = list.map((item) => createElement('li', { key: item.id, 'data-height': item.height, 'data-answer': item.answer === true ? '' : undefined }))
  return createElement('div', { ref, className: 'list', ...feed.handlers },
    createElement('button', { type: 'button', className: 'fold', 'aria-expanded': 'true' }),
    createElement('ol', { className: 'lines' }, lines))
}

const list = () => host.querySelector<HTMLElement>('.list')!
const lis = () => [...host.querySelectorAll<HTMLElement>('.lines > li')]
const heightOf = (element: HTMLElement) => Number(element.dataset.height ?? 0)
const contentHeight = () => lis().reduce((sum, each) => sum + heightOf(each), 0)
const end = () => contentHeight() - view

/** Lays the feed out as a browser would: its entries stacked, its scroll position clamped to its content. */
function layOut(box: HTMLElement) {
  let top = 0
  const clamp = (value: number) => Math.max(0, Math.min(value, end()))
  Object.defineProperty(box, 'scrollHeight', { get: contentHeight, configurable: true })
  Object.defineProperty(box, 'clientHeight', { get: () => view, configurable: true })
  Object.defineProperty(box, 'clientWidth', { get: () => wide, configurable: true })
  Object.defineProperty(box, 'scrollTop', { get: () => (top = clamp(top)), set: (value: number) => (top = clamp(value)), configurable: true })
  box.getBoundingClientRect = () => new DOMRect(0, 0, wide, view)
  box.scrollTo = (() => {}) as never
}

function itemTop(element: HTMLElement) {
  let top = 0
  for (const each of lis()) {
    if (each === element) return top
    top += heightOf(each)
  }
  return top
}

async function show(next: Item[]) {
  items = next
  await act(async () => root.render(createElement(Feed, { list: items })))
}

let nextId = 0
const line = (height = 60, answer = false): Item => ({ id: nextId++, height, ...(answer && { answer }) })
const add = (...more: Item[]) => show([...items, ...more])

/** Moves the clock by `ms`, running the frames as a browser draws them, every 16 ms. */
async function run(ms: number) {
  const until = clock + ms
  await act(async () => {
    while (clock < until) {
      clock = Math.min(until, clock + 16)
      const due = [...frames.values()]
      frames = new Map()
      for (const callback of due) callback(clock)
    }
  })
}

const wheelTo = (top: number) =>
  act(async () => {
    list().dispatchEvent(new Event('wheel', { bubbles: true }))
    list().scrollTop = top
    list().dispatchEvent(new Event('scroll', { bubbles: true }))
  })

beforeEach(async () => {
  clock = 0
  frames = new Map()
  still = false
  hidden = false
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: still }) as MediaQueryList)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'))
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { get() { return heightOf(this as HTMLElement) }, configurable: true })
  HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return new DOMRect(0, itemTop(this) - list().scrollTop, wide, heightOf(this))
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  // The chat opens on a feed already read: its lines come at once, at its end.
  await show(Array.from({ length: 30 }, () => line(100)))
  view = BOX
  layOut(list())
  await act(async () => feed.pin())
  // The reader has the feed on view for a while: the late layout of its first lines is over.
  clock = 5000
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

describe('a feed that follows new lines (BTN-2148)', () => {
  it('opens at its end at once, with nothing fading in', () => {
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    expect(host.querySelector('[data-fresh]')).toBeNull()
  })

  it('glides a short answer in and stays at the end', async () => {
    const before = list().scrollTop
    await add(line(80, true))
    expect(list().scrollTop).toBe(before)
    expect(lis().at(-1)!.dataset.fresh).toBe('')
    await run(APPEAR / 2)
    expect(list().scrollTop).toBeGreaterThan(before)
    expect(list().scrollTop).toBeLessThan(end())
    await run(APPEAR)
    expect(list().scrollTop).toBe(end())
    expect(feed.pinned.current).toBe(true)
    expect(feed.away).toBe(false)
  })

  it('stops at the first line of a long answer and lets go of the end', async () => {
    await add(line(40), line(900, true))
    const answer = lis().at(-1)!
    await run(APPEAR + 50)
    expect(list().scrollTop).toBe(itemTop(answer) - ANSWER_ROOM)
    expect(feed.pinned.current).toBe(false)
    expect(feed.away).toBe(true)
  })

  it('leaves the feed still for the lines after a long answer', async () => {
    await add(line(900, true))
    await run(APPEAR + 50)
    const stopped = list().scrollTop
    await add(line(60), line(60))
    await run(APPEAR + 50)
    expect(list().scrollTop).toBe(stopped)
  })

  it('takes a tall call group to the end: only an answer stops the feed', async () => {
    await add(line(900))
    await run(APPEAR + 50)
    expect(list().scrollTop).toBe(end())
  })

  it('glides a batch of lines in one movement', async () => {
    const before = list().scrollTop
    await add(line(60), line(80, true), line(60))
    let last = before
    for (let at = 0; at < APPEAR; at += 16) {
      await run(16)
      expect(frames.size).toBeLessThanOrEqual(1)
      expect(list().scrollTop).toBeGreaterThanOrEqual(last)
      last = list().scrollTop
    }
    await run(16)
    expect(list().scrollTop).toBe(end())
    expect(lis().slice(-3).every((each) => each.dataset.fresh === '')).toBe(true)
  })

  it('goes on to the new end from where it is when more lines come mid-glide', async () => {
    await add(line(60))
    await run(APPEAR / 2)
    const midway = list().scrollTop
    await add(line(60))
    await run(16)
    expect(list().scrollTop).toBeGreaterThanOrEqual(midway)
    await run(APPEAR)
    expect(list().scrollTop).toBe(end())
  })

  it('stops the glide at the reader\'s scroll', async () => {
    await add(line(200))
    await run(APPEAR / 4)
    const midway = list().scrollTop
    await wheelTo(midway - 300)
    expect(frames.size).toBe(0)
    await run(APPEAR)
    expect(list().scrollTop).toBe(midway - 300)
    expect(feed.pinned.current).toBe(false)
  })

  it('jumps with reduced motion, with nothing fading in, and still stops at a long answer', async () => {
    still = true
    await add(line(60))
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    expect(lis().at(-1)!.dataset.fresh).toBeUndefined()
    await add(line(900, true))
    expect(list().scrollTop).toBe(itemTop(lis().at(-1)!) - ANSWER_ROOM)
    expect(feed.pinned.current).toBe(false)
  })

  it('shows a new session\'s first lines at once after a handoff', async () => {
    await act(async () => feed.refill())
    await show(Array.from({ length: 12 }, () => line(100)))
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    expect(host.querySelector('[data-fresh]')).toBeNull()
  })

  it('shows the lines a read catches up on at once', async () => {
    await act(async () => feed.hush())
    await add(line(60), line(60))
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    expect(host.querySelector('[data-fresh]')).toBeNull()
    clock += 2000
    await add(line(60))
    expect(frames.size).toBe(1)
  })

  it('shows the lines read in the background at once on coming back to the tab', async () => {
    hidden = true
    await add(line(60))
    expect(list().scrollTop).toBe(end())
    hidden = false
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    await add(line(60))
    expect(list().scrollTop).toBe(end())
    expect(host.querySelector('[data-fresh]')).toBeNull()
  })

  it('ends a glide at its place when the tab goes to the background', async () => {
    await add(line(60))
    await run(16)
    hidden = true
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    expect(feed.pinned.current).toBe(true)
  })

  /** An entry's height changes by itself, or the foot takes `foot` px more of the window: the resize observer calls `pin`. */
  const resize = (entry: HTMLElement | null | undefined, by: number) => act(async () => {
    if (entry == null) view -= by
    else entry.dataset.height = String(heightOf(entry) + by)
    feed.pin()
  })
  const onScreen = (entry: HTMLElement) => itemTop(entry) - list().scrollTop

  it('glides when an entry on view grows by itself', async () => {
    const before = list().scrollTop
    await resize(lis().at(-1)!, 60)
    expect(list().scrollTop).toBe(before)
    await run(APPEAR / 2)
    expect(list().scrollTop).toBeGreaterThan(before)
    expect(list().scrollTop).toBeLessThan(end())
    await run(APPEAR)
    expect(list().scrollTop).toBe(end())
  })

  it('moves with the foot at once, as one with it', async () => {
    await resize(null, 30)
    expect(list().scrollTop).toBe(end())
    await resize(null, -30)
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
  })

  /** The window or a panel beside takes `by` px of the width, and every line wraps into more rows. */
  const narrow = (by: number) => act(async () => {
    wide -= by
    for (const each of lis()) each.dataset.height = String(heightOf(each) + 10)
    feed.pin()
  })

  it('keeps to its end at once while the feed gets narrower: a dragged edge would outrun a glide', async () => {
    await narrow(40)
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    await narrow(-40)
    expect(list().scrollTop).toBe(end())
  })

  it('ends a glide at the end when the width changes on its way', async () => {
    await add(line(100))
    await run(APPEAR / 4)
    await narrow(40)
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
    expect(feed.pinned.current).toBe(true)
  })

  it('does not take a feed the reader took up to its end when its width changes', async () => {
    await wheelTo(400)
    await narrow(40)
    expect(list().scrollTop).toBe(440)
  })

  it('keeps the lines on view in place when one above the view changes its height', async () => {
    const last = lis().at(-1)!
    const before = onScreen(last)
    await resize(lis()[2], 50)
    expect(onScreen(last)).toBe(before)
    await resize(lis()[2], -80)
    expect(onScreen(last)).toBe(before)
    expect(frames.size).toBe(0)
  })

  it('takes the foot and the lines above along in the middle of a glide', async () => {
    await add(line(100))
    await run(APPEAR / 4)
    const last = lis().at(-1)!
    const before = onScreen(last)
    await resize(lis()[2], 50)
    expect(onScreen(last)).toBeCloseTo(before)
    await resize(null, 30)
    expect(onScreen(last)).toBeCloseTo(before - 30)
    await run(APPEAR * 2)
    expect(list().scrollTop).toBe(end())
  })

  it('makes no jump when the end moves away at the last moment of a glide', async () => {
    await add(line(60))
    await run(APPEAR - 16)
    const before = list().scrollTop
    await resize(lis().at(-1)!, 200)
    await run(16)
    expect(list().scrollTop - before).toBeLessThan(80)
    await run(APPEAR + 50)
    expect(list().scrollTop).toBe(end())
  })

  it('glides on from where it is after a frame that came late: a heavy line took it to draw', async () => {
    const before = list().scrollTop
    await add(line(200))
    clock += 400
    await run(16)
    expect(list().scrollTop).toBeGreaterThan(before)
    expect(list().scrollTop).toBeLessThan(end() - 50)
    await run(APPEAR + 50)
    expect(list().scrollTop).toBe(end())
  })

  it('takes late layout of the first lines at once', async () => {
    await act(async () => feed.refill())
    await show(Array.from({ length: 12 }, () => line(100)))
    await resize(lis().at(-1)!, 60)
    expect(list().scrollTop).toBe(end())
    expect(frames.size).toBe(0)
  })

  it('does not go back to the end while a fold the reader closes still shrinks', async () => {
    const folded = lis().at(-2)!
    await wheelTo(end() - 60)
    const before = list().scrollTop
    await act(async () => host.querySelector<HTMLButtonElement>('.fold')!.click())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    for (let shrunk = 0; shrunk < 50; shrunk += 10) {
      await resize(folded, -10)
      await run(16)
      expect(list().scrollTop).toBe(before)
    }
    // It stopped 10 px short of the end: within the slack, so the feed goes there once the fold is still.
    await act(async () => vi.advanceTimersByTime(200))
    await run(APPEAR + 50)
    vi.useRealTimers()
    expect(feed.pinned.current).toBe(true)
    expect(list().scrollTop).toBe(end())
  })

  it('fades in a message sent from here once, not again when its transcript line takes its place', async () => {
    const sent = line(60)
    await add(sent)
    await run(APPEAR + 50)
    const element = lis().at(-1)!
    element.dispatchEvent(new Event('animationend'))
    expect(element.dataset.fresh).toBeUndefined()
    await show([...items.slice(0, -1), { ...sent, height: 64 }])
    expect(lis().at(-1)).toBe(element)
    expect(element.dataset.fresh).toBeUndefined()
  })

  /** Asks for the entry as the reply blocks ask for their quote. */
  const reveal = (entry: HTMLElement) => act(async () => feed.reveal(() => new DOMRect(0, onScreen(entry), 100, heightOf(entry))))

  it('glides a place out of view to the middle and leaves the feed there (BTN-2218)', async () => {
    const entry = lis()[10]!
    await reveal(entry)
    expect(list().scrollTop).toBe(end())
    await run(APPEAR / 2)
    expect(list().scrollTop).toBeGreaterThan(itemTop(entry))
    await run(APPEAR)
    expect(onScreen(entry)).toBe((BOX - 100) / 2)
    expect(feed.pinned.current).toBe(false)
    expect(feed.away).toBe(true)
    await add(line(60))
    await run(APPEAR + 50)
    expect(onScreen(entry)).toBe((BOX - 100) / 2)
  })

  it('does not move for a place on view', async () => {
    await reveal(lis().at(-2)!)
    await run(APPEAR)
    expect(list().scrollTop).toBe(end())
    expect(feed.pinned.current).toBe(true)
  })

  it('shows a place at once with reduced motion, and one at the very start as high as the feed goes', async () => {
    still = true
    await reveal(lis()[10]!)
    expect(onScreen(lis()[10]!)).toBe((BOX - 100) / 2)
    expect(frames.size).toBe(0)
    expect(feed.pinned.current).toBe(false)
    await reveal(lis()[0]!)
    expect(list().scrollTop).toBe(0)
  })

  it('shows a place taller than the view from its first line', async () => {
    const tall = lis()[10]!
    await wheelTo(0)
    tall.dataset.height = '900'
    await reveal(tall)
    await run(APPEAR + 50)
    expect(onScreen(tall)).toBeGreaterThan(0)
    expect(onScreen(tall)).toBeLessThan(BOX / 4)
  })
})

describe('a feed scrolled up while its width changes (BTN-2219)', () => {
  const onScreen = (entry: Element) => itemTop(entry as HTMLElement) - list().scrollTop
  /** Every entry wraps to `by` times its height, as at another width; the observer calls `pin` before the paint. */
  const rewrap = (to: number, by: number) =>
    act(async () => {
      wide = to
      for (const each of lis()) each.dataset.height = String(heightOf(each) * by)
      feed.pin()
    })
  const settles = (entry: HTMLElement, height: number) =>
    act(async () => {
      entry.dataset.height = String(height)
      feed.pin()
    })

  afterEach(() => {
    wide = 800
  })

  it('keeps the first line on view where it stands', async () => {
    await wheelTo(1000)
    await rewrap(500, 2)
    expect(onScreen(lis()[10]!)).toBe(0)
    expect(feed.pinned.current).toBe(false)
    await rewrap(800, 0.5)
    expect(list().scrollTop).toBe(1000)
  })

  it('keeps the same part of an entry cut by the top edge', async () => {
    await wheelTo(1050)
    await rewrap(500, 2)
    expect(onScreen(lis()[10]!)).toBe(-100)
  })

  it('goes on keeping it while the entries above get their real heights, but not for long', async () => {
    await wheelTo(1000)
    await rewrap(500, 2)
    await settles(lis()[3]!, 320)
    expect(onScreen(lis()[10]!)).toBe(0)
    clock += 2000
    const before = list().scrollTop
    await settles(lis()[3]!, 200)
    expect(list().scrollTop).toBe(before)
  })

  it('lets the reader scroll on at once', async () => {
    await wheelTo(1000)
    await rewrap(500, 2)
    await wheelTo(2600)
    await settles(lis()[20]!, 320)
    expect(list().scrollTop).toBe(2600)
    await rewrap(800, 0.5)
    expect(onScreen(lis()[13]!)).toBe(0)
  })

  it('comes back to its place from a width at which the feed was short enough to end there', async () => {
    await wheelTo(2300)
    await rewrap(1600, 0.5)
    expect(list().scrollTop).toBe(end())
    await act(async () => list().dispatchEvent(new Event('scroll', { bubbles: true })))
    expect(feed.pinned.current).toBe(false)
    await rewrap(800, 2)
    expect(list().scrollTop).toBe(2300)
  })

  it('stays at its end when it was there', async () => {
    await rewrap(500, 2)
    expect(list().scrollTop).toBe(end())
    expect(feed.pinned.current).toBe(true)
  })
})
