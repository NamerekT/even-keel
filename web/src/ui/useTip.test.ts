// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ButtonWithTip } from './ButtonWithTip.js'
import { OPEN_DELAY_MS, openDelay, WARM_MS } from './useTip.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

describe('useTip dismissal', () => {
  let root: Root
  let host: HTMLElement

  const shown = () => host.querySelector('[popover]') !== null
  const fire = async (target: EventTarget, type: string) => act(async () => void target.dispatchEvent(new Event(type, { bubbles: type === 'pointerdown' })))
  const press = async () => act(async () => host.querySelector('button')!.click())

  beforeEach(async () => {
    Object.defineProperties(HTMLElement.prototype, {
      showPopover: { configurable: true, value() {} },
      hidePopover: { configurable: true, value() {} },
    })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    const tip = createElement('p', { className: 'inside' }, 'What it does')
    await act(async () => root.render(createElement(ButtonWithTip, { action: null, tip, label: 'Help' })))
    await press()
    expect(shown()).toBe(true)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    document.body.replaceChildren()
  })

  it('closes on a scroll that moves its anchor: of the page or of a box around it', async () => {
    await fire(document, 'scroll')
    expect(shown()).toBe(false)
    await press()
    expect(shown()).toBe(true)
    await fire(host, 'scroll')
    expect(shown()).toBe(false)
  })

  it('keeps the tip open when it, its content or a box elsewhere scrolls', async () => {
    const elsewhere = document.body.appendChild(document.createElement('div'))
    await fire(host.querySelector('[popover]')!, 'scroll')
    await fire(host.querySelector('[popover] .inside')!, 'scroll')
    await fire(elsewhere, 'scroll')
    expect(shown()).toBe(true)
  })

  it('closes when the window gets another width, not another height alone', async () => {
    await fire(window, 'resize')
    expect(shown()).toBe(true)
    const width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width - 100 })
    await fire(window, 'resize')
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    expect(shown()).toBe(false)
  })

  it('closes on a press elsewhere, not on its own anchor', async () => {
    await fire(host.querySelector('button')!, 'pointerdown')
    expect(shown()).toBe(true)
    await fire(document.body, 'pointerdown')
    expect(shown()).toBe(false)
  })

  it('stands anew when its text grows while it is open, so the window does not cut it', async () => {
    let grown = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        grown = callback
      }
      observe() {}
      disconnect() {}
    })
    let height = 40
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, window.innerHeight - 100, 20, 40))
    await press()
    await press()
    const top = () => Number.parseFloat(host.querySelector<HTMLElement>('[popover]')!.style.top)
    expect(top()).toBe(window.innerHeight - 54)
    height = 90
    grown()
    expect(top()).toBe(window.innerHeight - 196)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })
})

describe('openDelay', () => {
  it('waits when no tip was open', () => {
    expect(openDelay(10_000, 0, -Infinity)).toBe(OPEN_DELAY_MS)
  })

  it('opens at once while another tip is still open', () => {
    expect(openDelay(10_000, 1, -Infinity)).toBe(0)
  })

  it('opens at once when a tip closed within the warm window', () => {
    expect(openDelay(10_000, 0, 10_000 - WARM_MS)).toBe(0)
  })

  it('waits again once the warm window has passed', () => {
    expect(openDelay(10_000, 0, 10_000 - WARM_MS - 1)).toBe(OPEN_DELAY_MS)
  })
})
