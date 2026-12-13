// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { opensBlock, ownControl, pressBlock, pressKey, pressOwn } from './press.js'
import { Tipped } from './Tipped.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

let root: Root
let host: HTMLElement
let pressed: MouseEvent[]

const button = (className: string, disabled = false) => createElement('button', { type: 'button', className, disabled }, createElement('i', { className: `${className}-icon` }))

function block(key: ReactNode = createElement('a', { ...pressKey, className: 'key', href: '#opened' }, 'Project')) {
  return createElement(
    'div',
    { ...pressBlock, className: 'row' },
    key,
    createElement('span', { className: 'bar' }, 'a bar'),
    createElement(Tipped, { tip: 'what it is', focusable: true, className: 'tip-holder', children: createElement('span', { className: 'mark' }, 'mark') }),
    button('start'),
    button('off', true),
    createElement('a', { className: 'elsewhere', href: '#elsewhere' }, 'another task'),
    createElement('span', { ...pressOwn, className: 'counter' }, '3'),
    createPortal(createElement('dialog', { className: 'dialog' }, createElement('p', { className: 'dialog-text' }, 'Sure?')), document.body),
  )
}

async function render(node: ReactNode = block()) {
  await act(async () => root.render(node))
  pressed = []
  for (const type of ['click', 'auxclick']) {
    find('.key').addEventListener(type, (event) => {
      pressed.push(event as MouseEvent)
      event.preventDefault()
    })
  }
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector)!

async function press(target: Element, init: MouseEventInit = {}, type = 'click') {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  await act(async () => target.dispatchEvent(event))
  return event
}

const place = (element: HTMLElement) => {
  element.getBoundingClientRect = () => ({ left: 10, top: 10, right: 32, bottom: 32, width: 22, height: 22, x: 10, y: 10, toJSON() {} })
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

describe('a press on a pressable block (BTN-2110)', () => {
  it.each([
    ['a passive part', '.bar'],
    ['the empty room', '.row'],
    ['a part with a tip', '.mark'],
    ['a focusable tip itself', '.tip-holder'],
  ])('on %s presses the key', async (_name, selector) => {
    await render()
    await press(find(selector))
    expect(pressed).toHaveLength(1)
  })

  it('on the key is not doubled', async () => {
    await render()
    await press(find('.key'))
    expect(pressed).toHaveLength(1)
  })

  it.each([
    ['a button', '.start'],
    ["a button's icon", '.start-icon'],
    ['a link elsewhere', '.elsewhere'],
    ['a counter with its own press', '.counter'],
    ['a disabled button', '.off'],
    ['the icon of a disabled button', '.off-icon'],
    ['a dialog portalled out of the block', '.dialog-text'],
  ])('on %s leaves the key alone', async (_name, selector) => {
    await render()
    await press(find(selector))
    expect(pressed).toHaveLength(0)
  })

  it('delivered to the block from the place of a disabled button opens nothing', async () => {
    await render()
    place(find('.off'))
    await press(find('.row'), { clientX: 20, clientY: 20 })
    expect(pressed).toHaveLength(0)
    await press(find('.row'), { clientX: 200, clientY: 20 })
    expect(pressed).toHaveLength(1)
  })

  it('that ends a text selection in the block opens nothing', async () => {
    await render()
    const text = find('.bar').firstChild!
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 3)
    window.getSelection()!.addRange(range)
    await press(find('.bar'))
    expect(pressed).toHaveLength(0)
  })

  it('that slipped off a picture and left a selection without text still opens', async () => {
    await render(block([createElement('a', { ...pressKey, key: 'key', className: 'key', href: '#opened' }), createElement('i', { key: 'dot', className: 'dot' }), '\n']))
    const range = document.createRange()
    range.setStart(find('.row'), 1)
    range.setEnd(find('.row'), 3)
    window.getSelection()!.addRange(range)
    expect(window.getSelection()!.isCollapsed).toBe(false)
    await press(find('.dot'))
    expect(pressed).toHaveLength(1)
  })

  it.each([
    ['a slip of the mouse over letters opens', 12, 1, 1],
    ['a longer way is a selection', 13, 1, 0],
    ['a double click selects the word', 0, 2, 0],
  ])('with text selected: %s', async (_name, way, detail, opened) => {
    await render()
    const range = document.createRange()
    range.selectNodeContents(find('.bar'))
    await press(find('.bar'), { clientX: 100, clientY: 50, detail }, 'mousedown')
    window.getSelection()!.addRange(range)
    await press(find('.bar'), { clientX: 100 + way, clientY: 50, detail })
    expect(pressed).toHaveLength(opened)
  })

  it('taken back by sliding off a button opens nothing', async () => {
    await render()
    await press(find('.start'), {}, 'mousedown')
    await press(find('.row'))
    expect(pressed).toHaveLength(0)
    await press(find('.row'), {}, 'mousedown')
    await press(find('.row'))
    expect(pressed).toHaveLength(1)
  })

  it('with Ctrl, Cmd or the middle button opens the link in a new tab, the page staying and no autoscroll starting', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await render()
    await press(find('.bar'), { ctrlKey: true })
    await press(find('.bar'), { metaKey: true })
    const down = await press(find('.bar'), { button: 1 }, 'mousedown')
    await press(find('.bar'), { button: 1 }, 'auxclick')
    const { href } = find('.key') as HTMLAnchorElement
    expect(open.mock.calls).toEqual(Array(3).fill([href, '_blank', 'noopener']))
    expect(down.defaultPrevented).toBe(true)
    expect(pressed).toHaveLength(0)
    open.mockRestore()
  })

  it('keeps its other modifiers on the way to the key, and Ctrl on the way to a button', async () => {
    await render()
    await press(find('.bar'), { shiftKey: true })
    expect(pressed.map(({ type, shiftKey }) => ({ type, shiftKey }))).toEqual([{ type: 'click', shiftKey: true }])
    await render(block(createElement('button', { ...pressKey, type: 'button', className: 'key' }, 'Open')))
    await press(find('.bar'), { ctrlKey: true })
    expect(pressed.map(({ type, ctrlKey }) => ({ type, ctrlKey }))).toEqual([{ type: 'click', ctrlKey: true }])
  })

  it('of the middle button does nothing where the key is a button, and the right one nowhere', async () => {
    await render()
    await press(find('.bar'), { button: 2 }, 'auxclick')
    expect(pressed).toHaveLength(0)
    await render(block(createElement('button', { ...pressKey, type: 'button', className: 'key' }, 'Open')))
    const down = await press(find('.bar'), { button: 1 }, 'mousedown')
    await press(find('.bar'), { button: 1 }, 'auxclick')
    expect(down.defaultPrevented).toBe(false)
    expect(pressed).toHaveLength(0)
    await press(find('.bar'))
    expect(pressed).toHaveLength(1)
  })

  it('does nothing while the key is disabled', async () => {
    await render(block(createElement('button', { ...pressKey, type: 'button', className: 'key', disabled: true }, 'Open')))
    await press(find('.bar'))
    expect(pressed).toHaveLength(0)
  })

  it('keeps the key from being dragged by a slip of the mouse', async () => {
    await render()
    expect(find('.key').getAttribute('draggable')).toBe('false')
  })
})

describe('whose press it is', () => {
  it('tells the own controls of a block from its parts', async () => {
    await render()
    const row = find('.row')
    expect(['.start-icon', '.off', '.elsewhere', '.counter'].map((each) => ownControl(row, find(each)))).toEqual([true, true, true, true])
    expect(['.bar', '.mark', '.tip-holder', '.key', '.row'].map((each) => ownControl(row, find(each)))).toEqual([false, false, false, false, false])
  })

  it('tells a press that opens a block from one outside any or on a control', async () => {
    await render()
    expect(opensBlock(find('.mark'))).toBe(true)
    expect(opensBlock(find('.start'))).toBe(false)
    expect(opensBlock(host)).toBe(false)
  })
})

describe('a tip inside a pressable block', () => {
  const tip = () => document.querySelector('.tip')

  it('stays shut on a press, which opens the block', async () => {
    await render()
    await press(find('.mark'))
    expect(tip()).toBeNull()
    expect(pressed).toHaveLength(1)
  })

  it('opens on a press outside a block and on an own control', async () => {
    await act(async () => root.render(createElement(Tipped, { tip: 'what it is', className: 'alone', children: 'mark' })))
    await press(find('.alone'))
    expect(tip()).not.toBeNull()
  })

  it('does not open from the pointing a tap sends before its press', async () => {
    vi.useFakeTimers()
    try {
      await render()
      // React reads mouseenter from mouseover.
      await act(async () => find('.tip-holder').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
      await press(find('.mark'))
      await act(async () => vi.advanceTimersByTime(2_000))
      expect(tip()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens on the focus of the keyboard, not on that of a press', async () => {
    await render()
    const holder = find('.tip-holder')
    const matches = holder.matches.bind(holder)
    let keyboard = false
    holder.matches = (selector: string) => (selector === ':focus-visible' ? keyboard : matches(selector))
    await act(async () => holder.focus())
    expect(tip()).toBeNull()
    await act(async () => holder.blur())
    keyboard = true
    await act(async () => holder.focus())
    expect(tip()).not.toBeNull()
  })
})
