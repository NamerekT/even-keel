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
