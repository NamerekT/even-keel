// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { replyTarget, SelectionReply } from './SelectionReply.js'

const MENU = { width: 60, height: 36 }
/** The feed of a 390×844 phone: the header over it, the message field under it. */
const FEED = new DOMRect(0, 60, 390, 640)

let root: Root
let feed: HTMLElement
let finger: boolean
let selected: DOMRect[]
let resized: () => void

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  finger = true
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: finger && query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('innerWidth', 390)
  vi.stubGlobal('innerHeight', 844)
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 0))
  vi.stubGlobal('ResizeObserver', class {
    constructor(run: () => void) {
      resized = run
    }
    observe() {}
    disconnect() {}
  })
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => selected as unknown as DOMRectList)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(MENU.width)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(MENU.height)
  // Not `Object.assign`: another file of a shared worker may have left these read-only, and assigning to one throws.
  Object.defineProperties(HTMLElement.prototype, {
    showPopover: { configurable: true, writable: true, value() {} },
    hidePopover: { configurable: true, writable: true, value() {} },
  })
  feed = document.body.appendChild(document.createElement('div'))
  feed.textContent = 'Run the tests first'
  feed.getBoundingClientRect = () => FEED
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
  Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The menu at a selection whose lines stand at these boxes. */
async function menuAt(...lines: DOMRect[]) {
  selected = lines
  await act(async () => root.render(createElement(SelectionReply, { root: { current: feed }, target: () => () => undefined })))
  return selectAgain()
}

async function selectAgain() {
  await act(async () => {
    const range = document.createRange()
    range.selectNodeContents(feed.firstChild!)
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    await vi.advanceTimersByTimeAsync(300)
  })
  return document.querySelector<HTMLElement>('.selection-reply')!
}

const place = (menu: HTMLElement) => ({ left: menu.style.left, top: menu.style.top, hidden: menu.style.visibility === 'hidden' })
/** Centred in the feed, 12 px over its end: right above the field. */
const OVER_FIELD = { left: '165px', top: '652px', hidden: false }
const UNDER_HEADER = { left: '165px', top: '72px', hidden: false }

it('stands over the field under a finger, wherever in the feed the selection is', async () => {
  expect(place(await menuAt(new DOMRect(20, 300, 300, 22), new DOMRect(20, 322, 120, 22)))).toEqual(OVER_FIELD)
  expect(place(await menuAt(new DOMRect(200, 80, 100, 22)))).toEqual(OVER_FIELD)
})

it('stands under the header when the system menu under the selection could reach the field', async () => {
  expect(place(await menuAt(new DOMRect(20, 300, 300, 22), new DOMRect(20, 600, 120, 22)))).toEqual(UNDER_HEADER)
  expect(place(await menuAt(new DOMRect(20, 300, 300, 22), new DOMRect(20, 900, 120, 22)))).toEqual(UNDER_HEADER)
})

it('stays under a finger while the feed has scrolled the selection away', async () => {
  expect(place(await menuAt(new DOMRect(20, -300, 300, 22)))).toEqual(OVER_FIELD)
})

it('follows the field as the keyboard folds and the feed grows', async () => {
  const menu = await menuAt(new DOMRect(20, 100, 300, 22))
  feed.getBoundingClientRect = () => new DOMRect(0, 60, 390, 340)
  act(() => resized())
  expect(place(menu)).toEqual({ ...OVER_FIELD, top: '352px' })
})

it('stands over the first line with a mouse, and under the end when the feed has no room above', async () => {
  finger = false
  expect(place(await menuAt(new DOMRect(100, 300, 200, 22), new DOMRect(20, 322, 120, 22)))).toEqual({ left: '170px', top: '258px', hidden: false })
  expect(place(await menuAt(new DOMRect(100, 70, 200, 22), new DOMRect(20, 92, 120, 22)))).toEqual({ left: '110px', top: '120px', hidden: false })
})

it('hides with a mouse while the feed has scrolled the selection away', async () => {
  finger = false
  expect(place(await menuAt(new DOMRect(100, 10, 200, 22))).hidden).toBe(true)
})

it('has no menu for a selection that runs from the feed into the panel beside it (BTN-2385)', async () => {
  const panel = document.body.appendChild(document.createElement('div'))
  panel.textContent = 'const a = 1'
  selected = [new DOMRect(20, 300, 300, 22)]
  await act(async () => root.render(createElement(SelectionReply, { root: { current: feed }, target: () => () => undefined })))
  const select = (from: Node, to: Node) => act(async () => {
    document.getSelection()!.setBaseAndExtent(from, 0, to, 5)
    document.dispatchEvent(new Event('selectionchange'))
    await vi.advanceTimersByTimeAsync(300)
  })
  await select(feed.firstChild!, panel.firstChild!)
  expect(document.querySelector('.selection-reply')!.textContent).toBe('')
  await select(feed.firstChild!, feed.firstChild!)
  expect(document.querySelector('.selection-reply')!.textContent).not.toBe('')
})

it('puts whose words they are over a finger\'s quote (BTN-2385)', () => {
  const quote = vi.fn()
  feed.innerHTML = '<ol><li data-at="2026-12-22T10:00:00.000Z" data-by="agent"><p>Run the tests</p></li></ol>'
  const range = document.createRange()
  range.selectNodeContents(feed.querySelector('p')!.firstChild!)
  replyTarget({ quote }, feed)!({ text: 'Run the tests', range })
  expect(quote.mock.calls[0]![0]).toMatch(/^Agent, .+:\n> Run the tests$/)
})

it('gives a mouse\'s selection to the reply\'s window and a finger\'s to the field as a quote', () => {
  const quote = vi.fn()
  const reply = vi.fn()
  const selection = { text: 'Run\n\nthe tests', range: document.createRange() }
  replyTarget({ quote, reply })!(selection)
  expect(quote.mock.calls).toEqual([['> Run\n>\n> the tests']])
  expect(reply).not.toHaveBeenCalled()
  finger = false
  replyTarget({ quote, reply })!(selection)
  expect(reply.mock.calls).toEqual([[selection]])
  expect(quote).toHaveBeenCalledOnce()
  expect(replyTarget({})).toBeUndefined()
})

it('reads a selection Firefox gives no text for after a field of the window had the focus, and tries that once', async () => {
  const selection = document.getSelection()!
  let healed = false
  vi.spyOn(selection, 'toString').mockImplementation(() => (healed ? 'Run the tests first' : ''))
  const set = selection.setBaseAndExtent.bind(selection)
  let heals = true
  const again = vi.spyOn(selection, 'setBaseAndExtent').mockImplementation((...ends) => {
    set(...ends)
    healed = heals
  })
  expect((await menuAt(new DOMRect(20, 300, 300, 22))).textContent).not.toBe('')
  healed = false
  heals = false
  again.mockClear()
  await act(async () => {
    selection.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
  })
  expect((await menuAt(new DOMRect(20, 300, 300, 22))).textContent).toBe('')
  await act(async () => {
    document.dispatchEvent(new Event('selectionchange'))
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(again).toHaveBeenCalledOnce()
})

it('shows at a selection made from the keyboard after selected text was dragged with the mouse', async () => {
  finger = false
  await menuAt(new DOMRect(100, 300, 200, 22))
  await act(async () => {
    feed.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))
    feed.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'mouse' }))
    document.getSelection()!.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
  })
  expect((await selectAgain()).textContent).not.toBe('')
})
