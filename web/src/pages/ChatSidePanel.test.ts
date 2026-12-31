// @vitest-environment happy-dom
import { act, createElement, useEffect, type DialogHTMLAttributes, type SyntheticEvent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ask } from '../../../src/sessions/ask.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { escapeFull, FoldChat, waitsIn, type ChatNews, type ChatWaits } from './ChatMini.js'
import { ChatFrame, PanelToggle, TabFrame, watchSize, type TabStatus } from './ChatSidePanel.js'
import { tabId, type ChatTab } from './chatTabs.js'
import { TabHost, tabWays, takeRefusal, type TabHostState } from './liveTabs.js'
import { useTaskPanelOpen, type TaskPanelOpen } from './ChatTaskPanel.js'
import { tabViews, useChatPanel, type ChatPanelState } from './useChatPanel.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const APPEAR = 200
const PAGE: ChatTab = { kind: 'page', ref: 'http://localhost:4761', title: 'Shop' }
const FILE: ChatTab = { kind: 'file', ref: 'src/order.ts', title: 'order.ts' }

let host: HTMLElement
let root: Root
let panel: ChatPanelState
let still = false
let observed: (() => void)[] = []

const onClose = vi.fn()

const snapshot = { state: null, link: 'live' }
const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource

function Window({ chat, narrow, news, starts = false }: { chat: string; narrow: boolean; news?: ChatNews; starts?: boolean }) {
  panel = useChatPanel(chat, narrow, starts)
  const head = createElement('header', { className: 'panel__head' }, createElement('button', { className: 'title' }), createElement(PanelToggle, { panel, narrow }), panel.full && createElement(FoldChat, { panel }))
  const field = createElement('div', { className: 'chat__row' }, createElement('textarea'))
  const frame = createElement(ChatFrame, { panel, narrow, news, onClose, children: createElement('div', { className: 'session-window__body' }, head, field) })
  const dialog = createElement('dialog', { open: true, onKeyDown: (event) => escapeFull(event, panel), onCancel: (event: SyntheticEvent<HTMLElement>) => escapeFull(event, panel) } as DialogHTMLAttributes<HTMLElement>, frame)
  return createElement(LiveProvider, { source, children: dialog })
}

const show = (chat = 'ABC/ABC-5', narrow = false, news?: ChatNews) => act(async () => root.render(createElement(Window, { chat, narrow, news })))
const does = (step: () => void) => act(async () => step())
const pass = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)
const names = () => [...host.querySelectorAll('[role=tab]')].map((each) => each.textContent)
const picked = () => find('[role=tab][aria-selected=true]')?.textContent
const press = (key: string) => does(() => find('[role=tab][aria-selected=true]')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
const mount = () => {
  root = createRoot(host)
}
/** The page is loaded anew: nothing is left but the browser's storage. */
const reload = async () => {
  await act(async () => root.unmount())
  mount()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  still = false
  observed = []
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: still && query.includes('reduced-motion'), addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList)
  vi.stubGlobal('ResizeObserver', class {
    constructor(changed: () => void) {
      observed.push(changed)
    }
    observe() {}
    disconnect() {}
  })
  tabViews.page = ({ tab }) => createElement('p', { className: 'view' }, tab.ref)
  tabViews.file = ({ tab }) => createElement('p', { className: 'view' }, tab.ref)
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  host = document.createElement('div')
  document.body.append(host)
  mount()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete tabViews.page
  delete tabViews.file
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the side panel of a chat (BTN-2219)', () => {
  it('has no button and no panel while a chat only read has nothing to show', async () => {
    await show()
    expect(find('.chat__panel-toggle')).toBeNull()
    expect(find('.side-panel')).toBeNull()
  })

  it('takes no tab of a kind nothing draws', async () => {
    delete tabViews.file
    await show()
    await does(() => panel.open(FILE))
    expect(find('.chat__panel-toggle')).toBeNull()
  })

  it('goes to the tab already open instead of a second one', async () => {
    await show()
    await does(() => panel.open(PAGE))
    await does(() => panel.open(FILE))
    await does(() => panel.open({ ...PAGE, title: 'Cart' }))
    expect(names()).toEqual(['Cart', 'order.ts'])
    expect(picked()).toBe('Cart')
    expect(find('.view')?.textContent).toBe(PAGE.ref)
  })

  it('has its tabs, the one on view and its side after a reload', async () => {
    await show()
    await does(() => panel.open(PAGE))
    await does(() => panel.open(FILE))
    await does(() => panel.pick('page:http://localhost:4761'))
    await does(() => find<HTMLButtonElement>('.side-panel__swap button')!.click())
    await reload()
    await show()
    expect(names()).toEqual(['Shop', 'order.ts'])
    expect(picked()).toBe('Shop')
    expect(find('.transcript__frame')?.dataset.side).toBe('left')
  })

  it("keeps another chat's tabs apart", async () => {
    await show()
    await does(() => panel.open(PAGE))
    await show('chat:1')
    expect(find('.chat__panel-toggle')).toBeNull()
    await show()
    expect(names()).toEqual(['Shop'])
  })

  it('shows the neighbour of a closed tab, and goes out as it was with the last one', async () => {
    await show()
    await does(() => panel.open(PAGE))
    await does(() => panel.open(FILE))
    await press('Delete')
    expect(names()).toEqual(['Shop'])
    expect(picked()).toBe('Shop')
    await press('Delete')
    expect(find('.side-panel')?.inert).toBe(true)
    expect(find('.view')?.textContent).toBe(PAGE.ref)
    await pass(APPEAR)
    expect(find('.side-panel')).toBeNull()
    expect(find('.chat__panel-toggle')).toBeNull()
  })

  it('goes at once with reduced motion', async () => {
    still = true
    await show()
    await does(() => panel.open(PAGE))
    await does(() => panel.show(false))
    expect(find('.side-panel')).toBeNull()
    expect(find('.chat__panel-toggle')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('goes along the tabs by the arrows, round their ends', async () => {
    await show()
    await does(() => panel.open(PAGE))
    await does(() => panel.open(FILE))
    await press('ArrowRight')
    expect(picked()).toBe('Shop')
    expect(document.activeElement?.textContent).toBe('Shop')
    await press('ArrowLeft')
    expect(picked()).toBe('order.ts')
  })

  it('covers a phone on demand alone and leaves the chat mounted under it', async () => {
    await show()
    await does(() => panel.open(PAGE))
    await reload()
    await show('ABC/ABC-5', true)
    expect(find('.side-panel')).toBeNull()
    const field = find<HTMLTextAreaElement>('textarea')!
    field.value = 'a draft'
    await does(() => find<HTMLButtonElement>('.chat__panel-toggle')!.click())
    expect(find('.transcript__chat')?.inert).toBe(true)
    expect(document.activeElement).toBe(find('.side-panel__back'))
    expect(find('.side-edge')).toBeNull()
    await does(() => find<HTMLButtonElement>('.side-panel__back')!.click())
    expect(find('.side-panel')).toBeNull()
    expect(find('.transcript__chat')?.inert).toBe(false)
    expect(find('textarea')).toBe(field)
    expect(document.activeElement).toBe(find('.chat__panel-toggle'))
  })
})

describe('the strip as a title grows (BTN-2394)', () => {
  const CHAR = 10
  const STRIP = 190
  const LONG = 'Cart of the shop'
  const SHOP = tabId(PAGE)
  const widthOf = (tab: Element) => (tab.querySelector('[role=tab]')?.textContent?.length ?? 0) * CHAR
  const strip = () => find('.side-panel__tabs')!
  const scrollTo = (left: number) =>
    does(() => {
      strip().scrollLeft = left
      strip().dispatchEvent(new Event('scroll'))
    })

  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(STRIP)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return widthOf(this)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      const all = [...(this.parentElement?.children ?? [])]
      return all.slice(0, all.indexOf(this)).reduce((sum, each) => sum + widthOf(each), 0)
    })
    await show()
    await does(() => panel.open(FILE))
    await does(() => panel.open(PAGE))
  })

  it('has the active tab whole again', async () => {
    expect(strip().scrollLeft).toBe(0)
    await does(() => panel.tell(SHOP, { title: LONG }))
    expect(strip().scrollLeft).toBe((FILE.title.length + LONG.length) * CHAR - STRIP)
  })

  it('has it whole when the title before it grows', async () => {
    await does(() => panel.tell(tabId(FILE), { title: LONG }))
    expect(strip().scrollLeft).toBe((LONG.length + PAGE.title.length) * CHAR - STRIP)
  })

  it('stays where the person scrolled it, until the active tab is in view again', async () => {
    await does(() => panel.tell(SHOP, { title: LONG }))
    const whole = strip().scrollLeft
    await scrollTo(0)
    await does(() => panel.tell(SHOP, { title: `${LONG} 1` }))
    expect(strip().scrollLeft).toBe(0)
    await scrollTo(whole + CHAR * 2)
    await does(() => panel.tell(SHOP, { title: `${LONG} 12` }))
    expect(strip().scrollLeft).toBe(whole + CHAR * 3)
  })
})

describe('the order of the tabs (BTN-2720)', () => {
  const NOTES: ChatTab = { kind: 'file', ref: 'docs/notes.md', title: 'notes.md' }
  const WIDTH = 100
  const STEP = 104
  const HOLD = 350
  const strip = () => find('.side-panel__tabs')!
  const tab = (name: string) => [...host.querySelectorAll<HTMLElement>('.panel-tab')].find((each) => each.querySelector('.panel-tab__title')?.textContent === name)!
  const button = (name: string) => tab(name).querySelector<HTMLButtonElement>('[role=tab]')!
  const middle = (place: number) => place * STEP + WIDTH / 2
  const point = (at: Element, type: string, clientX: number, more: PointerEventInit = {}) =>
    does(() => at.dispatchEvent(new PointerEvent(type, { clientX, clientY: 10, pointerId: 1, button: 0, buttons: 1, isPrimary: true, pointerType: 'mouse', bubbles: true, ...more })))
  /** The press, the way and the release, with the click a browser sends after them. */
  const carry = async (name: string, to: number, more: PointerEventInit = {}) => {
    const held = button(name)
    const from = middle(names().indexOf(name))
    await point(held, 'pointerdown', from, more)
    await point(held, 'pointermove', from + 6, more)
    await point(held, 'pointermove', to, more)
    await point(held, 'pointerup', to, more)
    await does(() => held.click())
    await pass(0)
  }
  const escape = () => does(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  const key = (name: string, arrow: string) => does(() => button(name).dispatchEvent(new KeyboardEvent('keydown', { key: arrow, ctrlKey: true, shiftKey: true, bubbles: true })))

  beforeEach(async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(WIDTH)
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return [...(this.parentElement?.children ?? [])].indexOf(this) * STEP
    })
    HTMLElement.prototype.setPointerCapture = () => {}
    await show()
    await does(() => panel.open(FILE))
    await does(() => panel.open(NOTES))
    await does(() => panel.open(PAGE))
    strip().getBoundingClientRect = () => new DOMRect(0, 0, 2000, 30)
  })

  it('is changed by dragging a tab, without going to it, and is kept', async () => {
    await carry('order.ts', middle(2))
    expect(names()).toEqual(['notes.md', 'Shop', 'order.ts'])
    expect(picked()).toBe('Shop')
    await reload()
    await show()
    expect(names()).toEqual(['notes.md', 'Shop', 'order.ts'])
  })

  it('makes room while the tab is held, which stays within the strip', async () => {
    await point(button('order.ts'), 'pointerdown', middle(0))
    await point(button('order.ts'), 'pointermove', middle(1))
    expect([tab('order.ts').style.translate, tab('notes.md').style.translate]).toEqual([`${STEP}px`, `${-STEP}px`])
    await point(button('order.ts'), 'pointermove', middle(9))
    expect(tab('order.ts').style.translate).toBe(`${2 * STEP}px`)
    await point(button('order.ts'), 'pointermove', -500)
    expect(tab('order.ts').style.translate).toBe('0px')
  })

  it('takes a press that strayed a few pixels for a press', async () => {
    const held = button('order.ts')
    await point(held, 'pointerdown', middle(0))
    await point(held, 'pointermove', middle(0) + 3)
    await point(held, 'pointerup', middle(0) + 3)
    await does(() => held.click())
    expect(picked()).toBe('order.ts')
  })

  it('is as it was after Escape, and the release that follows picks nothing', async () => {
    const held = button('order.ts')
    await point(held, 'pointerdown', middle(0))
    await point(held, 'pointermove', middle(2))
    await escape()
    expect(tab('order.ts').style.translate).toBe('')
    await point(held, 'pointerup', middle(2))
    await does(() => held.click())
    expect(names()).toEqual(['order.ts', 'notes.md', 'Shop'])
    expect(picked()).toBe('Shop')
  })

  it('leaves a finger that moves to the scroll, and lifts the tab under one that holds', async () => {
    const touch = { pointerType: 'touch' }
    await carry('order.ts', middle(2), touch)
    expect(names()).toEqual(['order.ts', 'notes.md', 'Shop'])
    await point(button('order.ts'), 'pointerdown', middle(0), touch)
    await pass(HOLD)
    await point(button('order.ts'), 'pointermove', middle(2), touch)
    await point(button('order.ts'), 'pointerup', middle(2), touch)
    expect(names()).toEqual(['notes.md', 'Shop', 'order.ts'])
  })

  it('takes nothing from the cross and from another button of the mouse', async () => {
    for (const [at, more] of [[tab('order.ts').querySelector('.panel-tab__close')!, {}], [button('order.ts'), { button: 1 }]] as const) {
      await point(at, 'pointerdown', middle(0), more)
      await point(at, 'pointermove', middle(2), more)
      await point(at, 'pointerup', middle(2), more)
    }
    expect(names()).toEqual(['order.ts', 'notes.md', 'Shop'])
  })

  it('moves the tab in focus by Ctrl+Shift and an arrow, not round the ends', async () => {
    button('notes.md').focus()
    await key('notes.md', 'ArrowRight')
    expect(names()).toEqual(['order.ts', 'Shop', 'notes.md'])
    expect(picked()).toBe('Shop')
    expect(document.activeElement).toBe(button('notes.md'))
    await key('notes.md', 'ArrowRight')
    expect(names()).toEqual(['order.ts', 'Shop', 'notes.md'])
    await key('notes.md', 'ArrowLeft')
    expect(names()).toEqual(['order.ts', 'notes.md', 'Shop'])
  })

  describe('as tabs are closed by the cross', () => {
    const cross = async (name: string, pointerType = 'mouse') => {
      const close = tab(name).querySelector<HTMLButtonElement>('.panel-tab__close')!
      await point(close, 'pointerdown', 0, { pointerType })
      await does(() => close.click())
    }
    const held = () => strip().style.getPropertyValue('--tab-held')
    const leave = () => does(() => find('.side-panel__strip')!.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })))

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 150, 30))
    })

    it('holds the width of the others until the mouse leaves the strip', async () => {
      await cross('order.ts')
      expect(held()).toBe('150px')
      await cross('notes.md')
      expect(held()).toBe('150px')
      await leave()
      expect(held()).toBe('')
    })

    it('holds nothing for a finger, and lets go when a tab comes', async () => {
      await cross('order.ts', 'touch')
      expect(held()).toBe('')
      await cross('notes.md')
      await does(() => panel.open(FILE))
      expect(held()).toBe('')
    })
  })
})

describe('the edge', () => {
  const FRAME = 1000
  const share = () => Number(find('.transcript__frame')!.style.getPropertyValue('--chat-share'))
  const point = (type: string, clientX: number) => does(() => find('.side-edge')!.dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1, button: 0, bubbles: true })))

  beforeEach(async () => {
    await show()
    await does(() => panel.open(PAGE))
    const edge = find('.side-edge')!
    edge.setPointerCapture = () => {}
    find('.transcript__frame')!.getBoundingClientRect = () => new DOMRect(0, 0, FRAME, 800)
    find('.transcript__chat')!.getBoundingClientRect = () => new DOMRect(0, 0, share() * FRAME, 800)
  })

  it('goes with the pointer and is kept once let go', async () => {
    await point('pointerdown', 384)
    await point('pointermove', 504)
    expect(share()).toBe(0.5)
    expect(find('.side-edge')?.getAttribute('aria-valuenow')).toBe('50')
    expect(panel.place.share).toBe(0.38)
    await point('pointerup', 504)
    expect(panel.place.share).toBe(0.5)
    expect(find('.transcript__frame')?.dataset.dragging).toBeUndefined()
    await reload()
    await show()
    expect(share()).toBe(0.5)
  })

  it('stops at the least width of either side', async () => {
    await point('pointerdown', 384)
    await point('pointermove', 10)
    expect(share()).toBe(0.36)
    await point('pointermove', 990)
    expect(share()).toBe(0.591)
  })
})

describe('what waits for the person in a folded chat', () => {
  const ask = (permission?: Ask['permission']): Ask => ({ id: 'a-1', questions: [], ...(permission === undefined ? {} : { permission }) })
  const task = { project: 'ABC', task: 'ABC-5', chat: null }
  const chat = { project: 'ABC', task: null, chat: 'c-1' }

  it('tells a question from a permission', () => {
    expect(waitsIn('ABC/ABC-5', ask(), null)).toBe('question')
    expect(waitsIn('ABC/ABC-5', ask({ tool: 'Bash', several: false }), null)).toBe('permission')
    expect(waitsIn('ABC/ABC-5', null, null)).toBeNull()
  })

  it("takes the cards of this chat's own task or project chat only", () => {
    expect(waitsIn('ABC/ABC-5', null, { secretRequests: [task] })).toBe('secret')
    expect(waitsIn('ABC/ABC-5', null, { browserConsents: [task] })).toBe('consent')
    expect(waitsIn('chat:c-1', null, { browserConsents: [chat] })).toBe('consent')
    expect(waitsIn('ABC/ABC-6', null, { secretRequests: [task], browserConsents: [task, chat] })).toBeNull()
    expect(waitsIn('chat:c-2', null, { secretRequests: [chat], browserConsents: [task] })).toBeNull()
  })
})

describe('the panel over the whole window (BTN-2220)', () => {
  const ROOM = new DOMRect(0, 0, 1500, 900)
  const frame = () => find('.transcript__frame')!
  const click = (selector: string) => does(() => find<HTMLButtonElement>(selector)!.click())
  const escape = () => does(() => (document.activeElement ?? host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  const point = (at: string, type: string, clientX: number, clientY: number) =>
    does(() => find(at)!.dispatchEvent(new PointerEvent(type, { clientX, clientY, pointerId: 1, button: 0, isPrimary: true, bubbles: true })))
  const news = (said: number, waits: ChatWaits | null = null) => show('ABC/ABC-5', false, { said, waits })

  beforeEach(async () => {
    onClose.mockClear()
    await news(3)
    await does(() => panel.open(PAGE))
    frame().getBoundingClientRect = () => ROOM
    const chat = find('.transcript__chat')!
    chat.setPointerCapture = () => {}
    chat.getBoundingClientRect = () => new DOMRect(1108, 328, 380, 560)
    await click('.side-panel__full')
  })

  it('keeps the same chat with its draft, there and back, and its side and width', async () => {
    const field = find<HTMLTextAreaElement>('textarea')!
    field.value = 'a draft'
    expect(frame().classList).toContain('transcript__frame--full')
    expect(find('.side-edge')).toBeNull()
    await click('.chat__fold')
    await click('.chat-bubble__button')
    await click('.side-panel__full')
    expect(frame().classList).not.toContain('transcript__frame--full')
    expect(find('.side-edge')).not.toBeNull()
    expect(find('textarea')).toBe(field)
    expect(field.value).toBe('a draft')
    expect(panel.place).toMatchObject({ side: 'right', share: 0.38 })
  })

  it('goes with the pointer by its head, into the nearest corner, and stands there after a reload', async () => {
    const pressed = vi.fn()
    find('.title')!.addEventListener('click', pressed)
    await point('.title', 'pointerdown', 1200, 340)
    await point('.title', 'pointermove', 1202, 340)
    expect(frame().dataset.moving).toBeUndefined()
    await point('.title', 'pointermove', 200, 300)
    expect(frame().dataset.moving).toBe('')
    expect(find('.transcript__chat')!.style.transform).toBe('translate(-1000px, -40px)')
    find('.transcript__chat')!.getBoundingClientRect = () => new DOMRect(108, 20, 380, 560)
    await point('.title', 'pointerup', 200, 300)
    await does(() => find('.title')!.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })))
    expect(pressed).not.toHaveBeenCalled()
    expect(frame().dataset.moving).toBeUndefined()
    expect(frame().dataset.corner).toBe('top-left')
    expect(find('.transcript__chat')!.style.transform).toBe('')
    await reload()
    await news(3)
    expect(frame().dataset.corner).toBeUndefined()
    await click('.side-panel__full')
    expect(frame().dataset.corner).toBe('top-left')
  })

  it('is not lost by a quick drag, whose first move is already over the page under it', async () => {
    await point('.title', 'pointerdown', 1200, 340)
    await point('.side-panel__tab', 'pointermove', 600, 300)
    expect(find('.transcript__chat')!.style.transform).toBe('translate(-600px, -40px)')
    await point('.side-panel__tab', 'pointerup', 600, 300)
    expect(frame().dataset.moving).toBeUndefined()
    await point('.side-panel__tab', 'pointermove', 700, 300)
    expect(find('.transcript__chat')!.style.transform).toBe('')
  })

  it('is not dragged by its field, nor beside the panel', async () => {
    await point('textarea', 'pointerdown', 1200, 800)
    await point('textarea', 'pointermove', 200, 300)
    expect(frame().dataset.moving).toBeUndefined()
    await click('.side-panel__full')
    await point('.title', 'pointerdown', 1200, 340)
    await point('.title', 'pointermove', 200, 300)
    expect(frame().dataset.moving).toBeUndefined()
  })

  it('counts on the bubble what came since it was folded, and starts over once opened', async () => {
    await click('.chat__fold')
    expect(find('.transcript__chat')?.inert).toBe(true)
    expect(document.activeElement).toBe(find('.chat-bubble__button'))
    expect(find('.chat-bubble__count')).toBeNull()
    await news(5)
    expect(find('.chat-bubble__count')?.textContent).toBe('2')
    await news(300)
    expect(find('.chat-bubble__count')?.textContent).toBe('99+')
    await click('.chat-bubble__button')
    expect(find('.chat-bubble')).toBeNull()
    expect(document.activeElement).toBe(find('textarea'))
    await click('.chat__fold')
    expect(find('.chat-bubble__count')).toBeNull()
  })

  it('shows on the bubble what waits for the person, apart from the count', async () => {
    await click('.chat__fold')
    await news(3, 'question')
    expect(find('.chat-bubble')?.dataset.waits).toBe('question')
    expect(find('.chat-bubble__waits')).not.toBeNull()
    expect(find('.chat-bubble__count')).toBeNull()
    await news(4, 'consent')
    expect(find('.chat-bubble')?.dataset.waits).toBe('consent')
    expect(find('.chat-bubble__count')?.textContent).toBe('1')
    await news(4)
    expect(find('.chat-bubble__waits')).toBeNull()
  })

  it('gives its first Escape to the full width, the next one to the window', async () => {
    find('textarea')!.focus()
    await escape()
    expect(panel.full).toBe(false)
    const cancel = () => new Event('cancel', { cancelable: true })
    const free = cancel()
    await does(() => find('dialog')!.dispatchEvent(free))
    expect(free.defaultPrevented).toBe(false)
    await click('.side-panel__full')
    await click('.chat__fold')
    const taken = cancel()
    await does(() => find('dialog')!.dispatchEvent(taken))
    expect([taken.defaultPrevented, panel.full]).toEqual([true, false])
    expect(document.activeElement).toBe(find('.side-panel__full'))
  })

  it('takes an Escape pressed with the focus nowhere, unless another window is open over it', async () => {
    const stray = async () => {
      const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await does(() => document.body.dispatchEvent(key))
      return key.defaultPrevented
    }
    const above = document.body.appendChild(document.createElement('dialog'))
    above.open = true
    expect([await stray(), panel.full]).toEqual([false, true])
    above.remove()
    expect([await stray(), panel.full]).toEqual([true, false])
    expect(await stray()).toBe(false)
  })

  it('closes the window from its own head, and comes back beside the chat once hidden', async () => {
    await click('.side-panel__close')
    expect(onClose).toHaveBeenCalledOnce()
    await does(() => panel.show(false))
    await does(() => panel.show(true))
    expect(panel.full).toBe(false)
  })
})

describe('the task panel beside it', () => {
  let task: TaskPanelOpen
  function Probe({ over }: { over: boolean }) {
    task = useTaskPanelOpen(over)
    return null
  }
  const stand = (over: boolean) => act(async () => root.render(createElement(Probe, { over })))

  it('makes way for the side panel, opens over the chat unremembered, and comes back', async () => {
    await stand(false)
    await does(() => task.choose(true))
    await stand(true)
    expect([task.open, task.leaving, task.yields]).toEqual([false, true, true])
    await does(() => task.choose(true))
    expect(task.open).toBe(true)
    await does(() => task.choose(false))
    await stand(false)
    expect([task.open, task.leaving]).toEqual([true, false])
  })
})

describe('a tab of the browser in the strip (BTN-2221)', () => {
  const HOST: TabHostState = { session: 's-1', chat: 'ABC/ABC-5', onHub: true }
  const renamed = vi.fn()
  const stand = (host: TabHostState | null = HOST) => act(async () => root.render(createElement(TabHost.Provider, { value: host }, createElement(Window, { chat: 'ABC/ABC-5', narrow: false, starts: host !== null }))))
  /** One more tab by the start screen. */
  const give = async (url: string) => {
    await does(() => find<HTMLButtonElement>('.side-panel__add button')!.click())
    const address = find<HTMLInputElement>('.panel-start__address input')!
    await does(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(address, url)
      address.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await does(() => address.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  }
  const field = () => find<HTMLInputElement>('.panel-tab__field')
  const type = async (name: string, key: string) => {
    await does(() => find('[role=tab][aria-selected=true]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true })))
    field()!.value = name
    await does(() => field()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
  }

  beforeEach(async () => {
    renamed.mockClear()
    tabViews.page = function Page({ tab, onRename }) {
      useEffect(() => {
        onRename?.(renamed)
        return () => onRename?.(null)
      }, [])
      return createElement('p', { className: 'view' }, tab.ref)
    }
    await stand()
    await does(() => panel.open(PAGE))
  })

  it('takes the name written over it: Enter keeps it, Escape does not', async () => {
    await type(' Cart ', 'Enter')
    expect(renamed.mock.calls).toEqual([['Cart']])
    expect(field()).toBeNull()
    await type('Other', 'Escape')
    await type('Shop', 'Enter')
    await type('', 'Enter')
    expect(renamed.mock.calls).toEqual([['Cart'], ['']])
  })

  it('is renamed by a double click too, one that takes no name is not', async () => {
    await does(() => find('[role=tab][aria-selected=true]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    expect(field()?.value).toBe('Shop')
    await does(() => field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await does(() => panel.open(FILE))
    await press('F2')
    expect(field()).toBeNull()
  })

  it('opens anew by the address given after "+", which a transcript only read has not (BTN-2382)', async () => {
    const open = vi.spyOn(tabWays, 'open').mockResolvedValueOnce('tab-2')
    await does(() => find<HTMLButtonElement>('.side-panel__add button')!.click())
    expect([names(), picked(), find('.view')]).toEqual([['Shop'], undefined, null])
    expect(open).not.toHaveBeenCalled()
    await give('example.com')
    expect(open.mock.calls).toEqual([['s-1', { url: 'example.com' }]])
    expect(names()).toEqual(['Shop', 'New tab'])
    expect(find('.view')?.textContent).toBe('tab-2')
    await stand(null)
    expect(find('.side-panel__add')).toBeNull()
  })

  describe('closed (BTN-2390)', () => {
    const closed = vi.fn<typeof tabWays.close>()
    const cross = () => does(() => find<HTMLButtonElement>('.panel-tab--on .panel-tab__close')!.click())
    beforeEach(() => {
      closed.mockReset()
      closed.mockResolvedValue({})
      vi.spyOn(tabWays, 'close').mockImplementation(closed)
    })

    it.each([
      ['its cross', cross],
      ['Delete', () => press('Delete')],
      ['the middle button', () => does(() => find('.panel-tab--on')!.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true })))],
    ])('is closed in the browser too by %s', async (_, close) => {
      await close()
      expect(closed.mock.calls).toEqual([['s-1', PAGE.ref]])
    })

    it('goes from the strip when the browser cannot be reached', async () => {
      closed.mockRejectedValue(new Error('no way'))
      await does(() => panel.open(FILE))
      await does(() => panel.pick(`page:${PAGE.ref}`))
      await cross()
      expect(names()).toEqual(['order.ts'])
    })

    it('asks nothing of the browser for a file, in a transcript only read and before the session', async () => {
      await does(() => panel.open(FILE))
      await cross()
      await stand(null)
      await cross()
      await stand({ ...HOST, session: '' })
      await does(() => panel.open(PAGE))
      await cross()
      expect(closed).not.toHaveBeenCalled()
    })

    it('leaves alone the tab of the browser whose name one that did not open has', async () => {
      vi.spyOn(tabWays, 'open').mockRejectedValueOnce(new Error('no way'))
      await give('example.com')
      expect(find('.view')?.textContent).toBe('tab')
      await cross()
      expect(closed).not.toHaveBeenCalled()
      expect(takeRefusal('s-1', 'tab')).toBeNull()
    })
  })
})

describe("a tab's content", () => {
  it('hears of its size once the edge is let go', async () => {
    const box = document.createElement('div')
    let width = 500
    Object.defineProperty(box, 'clientWidth', { get: () => width })
    Object.defineProperty(box, 'clientHeight', { get: () => 600 })
    host.append(box)
    const told: number[] = []
    const stop = watchSize(box, (size) => told.push(size.width))
    observed.at(-1)!()
    await pass(200)
    host.dataset.dragging = ''
    width = 640
    observed.at(-1)!()
    await pass(1000)
    expect(told).toEqual([500])
    delete host.dataset.dragging
    await pass(200)
    expect(told).toEqual([500, 640])
    stop()
  })

  it('has a line under it in every state, no part of its box', async () => {
    const at = (status: TabStatus) => act(async () => root.render(createElement(TabFrame, { status, foot: createElement('i', { className: 'foot' }), onClose: () => {} })))
    for (const status of [{ is: 'loading' }, { is: 'gone' }, { is: 'ready' }] as const) {
      await at(status)
      expect(find('.foot')?.parentElement?.className).toBe('tab-frame')
    }
  })

  it('offers to close a tab whose content is gone', async () => {
    const onClose = vi.fn()
    await act(async () => root.render(createElement(TabFrame, { status: { is: 'gone' }, onClose, children: 'content' })))
    expect(host.textContent).not.toContain('content')
    await does(() => find<HTMLButtonElement>('.tab-frame__gone button')!.click())
    expect(onClose).toHaveBeenCalledOnce()
  })
})
