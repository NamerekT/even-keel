// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatFrame, PanelToggle, TabFrame, watchSize } from './ChatSidePanel.js'
import type { ChatTab } from './chatTabs.js'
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

function Window({ chat, narrow }: { chat: string; narrow: boolean }) {
  panel = useChatPanel(chat, narrow)
  return createElement(ChatFrame, { panel, narrow, children: createElement('div', null, createElement(PanelToggle, { panel, narrow }), createElement('textarea')) })
}

const show = (chat = 'ABC/ABC-5', narrow = false) => act(async () => root.render(createElement(Window, { chat, narrow })))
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
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: still }) as MediaQueryList)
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
  it('has no button and no panel while there is nothing to show', async () => {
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

  it('offers to close a tab whose content is gone', async () => {
    const onClose = vi.fn()
    await act(async () => root.render(createElement(TabFrame, { status: { is: 'gone' }, onClose, children: 'content' })))
    expect(host.textContent).not.toContain('content')
    await does(() => find<HTMLButtonElement>('.tab-frame__gone button')!.click())
    expect(onClose).toHaveBeenCalledOnce()
  })
})
