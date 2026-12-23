// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BottomSheet } from './BottomSheet.js'
import { ButtonWithTip } from './ButtonWithTip.js'
import { MoreMenu } from './MoreMenu.js'
import { Select } from './Select.js'
import { SuggestField } from './SuggestField.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const WINDOW = 800
const KEYBOARD = 350
const LIST = 200
const FIELD = 30

class Viewport extends EventTarget {
  height = WINDOW
  offsetTop = 0
  scale = 1
}

let root: Root
let host: HTMLElement
let viewport: Viewport
let fieldTop: number
let height: number

beforeEach(() => {
  vi.useFakeTimers()
  viewport = new Viewport()
  fieldTop = 100
  height = LIST
  vi.stubGlobal('visualViewport', viewport)
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: WINDOW })
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 })
  Object.defineProperties(HTMLElement.prototype, {
    showPopover: { configurable: true, value() {} },
    hidePopover: { configurable: true, value() {} },
    offsetHeight: { configurable: true, get: () => height },
    offsetWidth: { configurable: true, get: () => 200 },
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(10, fieldTop, 200, FIELD))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const fire = async (target: EventTarget, type: string) => act(async () => void target.dispatchEvent(new Event(type)))
const wait = async (ms: number) => act(async () => void vi.advanceTimersByTime(ms))
const render = async (element: ReactElement) => act(async () => root.render(element))
const popup = () => document.querySelector<HTMLElement>('[popover]')!
const top = () => parseFloat(popup().style.top)
/** The keyboard shrinks the visible part, then the browser scrolls the page to the focused field. */
const keyboard = async (to: number) => {
  viewport.height = WINDOW - KEYBOARD
  await fire(viewport, 'resize')
  fieldTop = to
  await fire(document, 'scroll')
}

const help = async () => {
  await render(createElement(ButtonWithTip, { action: null, tip: 'What it does', label: 'Help' }))
  await act(async () => host.querySelector('button')!.click())
}

const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]
const lists = [
  {
    name: 'Select with a search',
    open: async () => {
      await render(createElement(Select, { value: 'a', options, onChange: () => {}, search: { placeholder: 'Find', none: 'None' } }))
      await act(async () => host.querySelector<HTMLButtonElement>('.select')!.click())
    },
    shown: () => document.querySelectorAll('.select__option').length > 0,
  },
  {
    name: 'SuggestField',
    open: async () => {
      await render(createElement(SuggestField, { value: 'main', options: ['main', 'dev'], onChange: () => {} }))
      await act(async () => host.querySelector('input')!.focus())
    },
    shown: () => document.querySelectorAll('.select__option').length > 0,
  },
]

describe.each(lists)('$name', ({ open, shown }) => {
  it('stays open through the resize and the scroll of the keyboard its own focus brings up (EKR-208)', async () => {
    await open()
    expect(shown()).toBe(true)
    await fire(window, 'resize')
    expect(shown()).toBe(true)
    await fire(document, 'scroll')
    expect(shown()).toBe(true)
  })

  it('follows its field as the keyboard scrolls the page to it', async () => {
    await open()
    expect(top()).toBe(100 + FIELD + 4)
    await keyboard(60)
    expect(shown()).toBe(true)
    expect(top()).toBe(60 + FIELD + 4)
  })

  it('stands above the keyboard, not under it', async () => {
    fieldTop = 400
    await open()
    expect(top()).toBe(400 + FIELD + 4)
    await keyboard(400)
    expect(top()).toBe(400 - 4 - LIST)
  })

  it('follows a field moved with no event, as by the chat window of an iPhone', async () => {
    await open()
    fieldTop = 70
    await wait(1000)
    expect(top()).toBe(70 + FIELD + 4)
  })

  it('closes when the user scrolls the page away, even right after it opened', async () => {
    await open()
    await fire(document.body, 'wheel')
    await fire(document, 'scroll')
    expect(shown()).toBe(false)
  })

  it('closes on a scroll by a finger', async () => {
    await open()
    await fire(document.body, 'touchmove')
    await fire(document, 'scroll')
    expect(shown()).toBe(false)
  })

  it('closes on a scroll once the keyboard has settled', async () => {
    await open()
    await wait(1100)
    await fire(document, 'scroll')
    expect(shown()).toBe(false)
  })

  it('closes when the window gets another width', async () => {
    await open()
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700 })
    await fire(window, 'resize')
    expect(shown()).toBe(false)
  })
})

describe('opened over a keyboard that goes away', () => {
  beforeEach(() => {
    viewport.height = WINDOW - KEYBOARD
  })

  it('keeps a Select without a search', async () => {
    await render(createElement(Select, { value: 'a', options, onChange: () => {} }))
    await act(async () => host.querySelector<HTMLButtonElement>('.select')!.click())
    viewport.height = WINDOW
    await fire(document, 'scroll')
    await fire(window, 'resize')
    expect(document.querySelectorAll('.select__option')).toHaveLength(2)
  })

  it('keeps a ⋯ menu', async () => {
    await render(createElement(MoreMenu, { items: [{ label: 'Archive', pick: () => {} }], label: 'More' }))
    await act(async () => host.querySelector('button')!.click())
    viewport.height = WINDOW
    fieldTop = 300
    await fire(document, 'scroll')
    await fire(window, 'resize')
    expect(host.querySelectorAll('.more-menu__item')).toHaveLength(1)
    expect(top()).toBe(300 + FIELD + 4)
  })

  it('keeps a "?" tip (EKR-210)', async () => {
    await help()
    viewport.height = WINDOW
    fieldTop = 300
    await fire(window, 'resize')
    await fire(document, 'scroll')
    expect(popup()).not.toBeNull()
    expect(top()).toBe(300 + FIELD + 6)
  })
})

it('is cut to the room above the keyboard when it fits on neither side', async () => {
  viewport.height = 300
  fieldTop = 150
  await render(createElement(MoreMenu, { items: [{ label: 'Archive', pick: () => {} }], label: 'More' }))
  await act(async () => host.querySelector('button')!.click())
  expect(top()).toBe(8)
  expect(popup().style.maxHeight).toBe(`${150 - 4 - 8}px`)
})

it('leaves a tip whole when it fits on neither side: cut, it could not be scrolled', async () => {
  viewport.height = 300
  await help()
  expect(top()).toBe(300 - 8 - LIST)
  expect(popup().style.maxHeight).toBe('')
})

describe('a sheet from the bottom', () => {
  const sheet = () => document.querySelector<HTMLElement>('dialog')!
  const room = () => [sheet().style.bottom, sheet().style.maxHeight]

  it('stands on the keyboard, cut to the room over it, and goes back down with it', async () => {
    await render(createElement(BottomSheet, { title: 'Pick', onClose: () => {}, children: createElement('input') }))
    expect(room()).toEqual(['', ''])
    viewport.height = WINDOW - KEYBOARD
    await fire(viewport, 'resize')
    expect(room()).toEqual([`${KEYBOARD}px`, `${WINDOW - KEYBOARD - 48}px`])
    viewport.height = WINDOW
    await fire(viewport, 'resize')
    expect(room()).toEqual(['', ''])
  })

  it('follows a page panned by an iPhone with no event after the field took the focus', async () => {
    await render(createElement(BottomSheet, { title: 'Pick', onClose: () => {}, children: createElement('input') }))
    await act(async () => sheet().querySelector('input')!.focus())
    viewport.height = WINDOW - KEYBOARD
    viewport.offsetTop = 100
    await wait(1000)
    expect(room()).toEqual([`${KEYBOARD - 100}px`, `${WINDOW - KEYBOARD - 48}px`])
  })
})

it('shows a tip taller than the window from its top', async () => {
  height = WINDOW
  await help()
  expect(top()).toBe(8)
})
