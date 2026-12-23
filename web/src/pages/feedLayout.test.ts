// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { growAtRest, growInPlace } from './feedLayout.js'

const VIEW = 600

let list: HTMLElement
let block: HTMLElement
/** The block's place in the feed's content and its height. */
let top = 0
let height = 0

beforeEach(() => {
  document.body.innerHTML = '<div class="transcript__scroll"><div></div></div>'
  list = document.querySelector('.transcript__scroll')!
  block = list.firstElementChild as HTMLElement
  Object.defineProperty(list, 'clientHeight', { value: VIEW })
  list.getBoundingClientRect = () => new DOMRect(0, 50, 400, VIEW)
  block.getBoundingClientRect = () => new DOMRect(0, 50 + top - list.scrollTop, 400, height)
})

const grow = (to: number) => growInPlace(block, () => { height = to })

it('keeps the lines under a block that grew above the view where they were (EKR-250)', () => {
  top = 100
  height = 40
  list.scrollTop = 1000
  grow(374)
  expect(height).toBe(374)
  expect(list.scrollTop).toBe(1334)
})

it('keeps the lines under a block in the upper half of the view, and the lines over one in the lower half', () => {
  top = 1000
  height = 40
  list.scrollTop = 900
  grow(374)
  expect(list.scrollTop).toBe(1234)

  height = 40
  list.scrollTop = 600
  grow(374)
  expect(list.scrollTop).toBe(600)
})

it('leaves the feed alone when the block is below the view, and only changes a block outside a feed', () => {
  top = 5000
  height = 40
  list.scrollTop = 900
  grow(374)
  expect(list.scrollTop).toBe(900)

  document.body.append(block)
  grow(40)
  expect(height).toBe(40)
  growInPlace(null, () => { height = 7 })
  expect(height).toBe(7)
})

describe('growAtRest (EKR-251)', () => {
  let reader: AbortController
  let late: (change: () => void) => void

  beforeEach(() => {
    vi.useFakeTimers()
    reader = new AbortController()
    late = growAtRest(block, reader.signal)
    top = 100
    height = 40
    list.scrollTop = 1000
  })
  afterEach(() => {
    reader.abort()
    vi.useRealTimers()
  })

  const comes = (to = 374) => late(() => { height = to })
  const touch = (type: string, target: Element = block, touches: unknown[] = []) =>
    target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches }))
  const scrollsTo = (place: number) => {
    list.scrollTop = place
    list.dispatchEvent(new Event('scroll'))
  }
  const flick = () => {
    touch('touchstart')
    scrollsTo(960)
    touch('touchend')
    scrollsTo(900)
  }

  it('makes the change at once in a feed at rest, under the finger and under a wheel', () => {
    comes()
    expect([height, list.scrollTop]).toEqual([374, 1334])

    height = 40
    late = growAtRest(block, reader.signal)
    scrollsTo(1000)
    comes()
    expect([height, list.scrollTop]).toEqual([374, 1334])

    height = 40
    late = growAtRest(block, reader.signal)
    touch('touchstart')
    scrollsTo(960)
    comes()
    expect([height, list.scrollTop]).toEqual([374, 1294])
  })

  it('holds the change while the feed coasts after a flick and makes it in place once the feed ends its scroll', () => {
    flick()
    comes()
    expect([height, list.scrollTop]).toEqual([40, 900])
    scrollsTo(850)
    expect([height, list.scrollTop]).toEqual([40, 850])
    list.dispatchEvent(new Event('scrollend'))
    vi.advanceTimersByTime(150)
    expect([height, list.scrollTop]).toEqual([374, 1184])

    list.dispatchEvent(new Event('scrollend'))
    vi.advanceTimersByTime(1000)
    expect(list.scrollTop).toBe(1184)
  })

  it('does not take the end of a scroll the page made itself for the rest', () => {
    flick()
    comes()
    for (let place = 890; place > 840; place -= 10) {
      list.dispatchEvent(new Event('scrollend'))
      vi.advanceTimersByTime(16)
      scrollsTo(place)
    }
    vi.advanceTimersByTime(600)
    expect(height).toBe(40)
    vi.advanceTimersByTime(600)
    expect([height, list.scrollTop]).toEqual([374, 1184])
  })

  it('takes a silence of the scroll for the rest where the browser has no scrollend', () => {
    flick()
    comes()
    for (let place = 890; place > 840; place -= 10) {
      vi.advanceTimersByTime(600)
      scrollsTo(place)
    }
    expect(height).toBe(40)
    vi.advanceTimersByTime(1000)
    expect([height, list.scrollTop]).toEqual([374, 1184])
  })

  it('makes a held change as soon as its block is under the view, and one that comes there at once', () => {
    flick()
    comes()
    top = 1400
    scrollsTo(810)
    expect(height).toBe(40)
    scrollsTo(790)
    expect([height, list.scrollTop]).toEqual([374, 790])

    late = growAtRest(block, reader.signal)
    flick()
    scrollsTo(700)
    comes(500)
    expect([height, list.scrollTop]).toEqual([500, 700])
  })

  it('hears the finger lifted from a node that left the page meanwhile', () => {
    const line = list.appendChild(document.createElement('p'))
    touch('touchstart', line)
    line.remove()
    touch('touchend', line)
    comes()
    expect(height).toBe(40)
    vi.advanceTimersByTime(1000)
    expect(height).toBe(374)
  })

  it('does not take one of two fingers lifted for a flick', () => {
    touch('touchstart')
    touch('touchend', block, [{}])
    comes()
    expect(height).toBe(374)
  })

  it('drops a held change of a card that left the page', () => {
    flick()
    comes()
    reader.abort()
    list.dispatchEvent(new Event('scrollend'))
    vi.advanceTimersByTime(1000)
    expect([height, list.scrollTop]).toEqual([40, 900])
  })
})
