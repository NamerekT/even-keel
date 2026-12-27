// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHeldHeight } from './useHeldHeight.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLDivElement
let height = 0
let width = 600
let resized: () => void
let hold: () => void

function List() {
  const held = useHeldHeight<HTMLDivElement>()
  hold = held.hold
  return createElement('div', { ref: held.ref })
}

const held = () => (host.firstElementChild as HTMLElement).style.minHeight

beforeEach(async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => width)
  width = 600
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(List)))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('useHeldHeight (BTN-2639)', () => {
  it('keeps the height of the page turned from, at once, before the next page is drawn', () => {
    height = 500
    hold()
    expect(held()).toBe('500px')
  })

  it('lets the height go when the width changes, and not when only the height does', () => {
    height = 500
    hold()
    resized()
    expect(held()).toBe('500px')
    width = 320
    resized()
    expect(held()).toBe('')
  })

  it('puts a short page by the pager only when the top of the list is scrolled away: its rows would be out of sight', () => {
    const box = host.firstElementChild as HTMLElement
    const top = vi.spyOn(box, 'getBoundingClientRect')
    top.mockReturnValue({ top: 40 } as DOMRect)
    height = 500
    hold()
    expect(box.hasAttribute('data-held-end')).toBe(false)
    top.mockReturnValue({ top: -300 } as DOMRect)
    hold()
    expect(box.hasAttribute('data-held-end')).toBe(true)
    width = 320
    resized()
    expect(box.hasAttribute('data-held-end')).toBe(false)
  })
})
