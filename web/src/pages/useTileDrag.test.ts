// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { ChatFrame } from './ChatSidePanel.js'
import type { ChatTab } from './chatTabs.js'
import { ChatFiles, type ChatFile, type ChatFilesState } from './feedFiles.js'
import type { Media } from './MediaViewer.js'
import { Thumb } from './Thumbs.js'
import { tabViews, useChatPanel, type ChatPanelState } from './useChatPanel.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const PAGE: ChatTab = { kind: 'page', ref: 'shop', title: 'Shop' }
const NOTES: ChatTab = { kind: 'file', ref: 'notes', title: 'notes.md' }
const item: Media = { kind: 'image', name: 'after.png', url: '/after.png', tab: { ref: 's-1/share:call/0', from: 'shared/s-1/call/0/after.png' } }
const words = t.session.chat.beside.drop

/** Where things stand on a window of 1000 by 600: the chat, or the chat's half and the panel's. */
const BOXES: [string, [left: number, top: number, right: number, bottom: number]][] = [
  ['.transcript__frame', [0, 0, 1000, 600]],
  ['.side-panel__head', [500, 0, 1000, 45]],
  ['.side-panel', [500, 0, 1000, 600]],
  ['.panel-tab:nth-child(1)', [510, 5, 610, 35]],
  ['.panel-tab:nth-child(2)', [614, 5, 714, 35]],
  ['.thumb', [200, 200, 296, 264]],
]

let host: HTMLElement
let root: Root
let panel: ChatPanelState
const onOpen = vi.fn()
const onClose = vi.fn()

function Window({ narrow, item }: { narrow: boolean; item: Media }) {
  panel = useChatPanel('ABC/ABC-5', narrow)
  return createElement(ChatFrame, { panel, narrow, onClose, children: createElement(Thumb, { item, onOpen }) })
}

const draw = (narrow = false, shown: Media = item) =>
  act(async () => root.render(createElement(ChatFiles.Provider, { value: { open: async () => {} } as unknown as ChatFilesState }, createElement(Window, { narrow, item: shown }))))
const find = (selector: string) => host.querySelector<HTMLElement>(selector)
const tile = () => find('.thumb:not(.tile-ghost *, .tile-ghost)')!
const fire = (type: string, x: number, y: number, more: PointerEventInit = {}, at: EventTarget = window) =>
  act(async () => at.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: 1, button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse', ...more })))
const take = (more: PointerEventInit = {}) => fire('pointerdown', 220, 220, more, tile())
const go = (x: number, y: number) => fire('pointermove', x, y)
const drop = (x: number, y: number) => fire('pointerup', x, y, { buttons: 0 })
const zones = () => [...host.querySelectorAll('.drop-zone')].map((each) => each.textContent)
const over = () => find('.drop-zone--over')?.textContent
/** A tab's text has its hidden tip too. */
const title = (tab: Element | null) => tab?.querySelector('.panel-tab__title')?.textContent
const names = () => [...host.querySelectorAll('.panel-tab')].map(title)
const does = (step: () => void) => act(async () => step())
const pressed = (more: MouseEventInit = {}) => does(() => tile().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...more })))

beforeEach(() => {
  localStorage.clear()
  onOpen.mockReset()
  onClose.mockReset()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const [left, top, right, bottom] = BOXES.find(([selector]) => this.matches(selector))?.[1] ?? [0, 0, 0, 0]
    return { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top } as DOMRect
  })
  // No motion: a tile is back at once.
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList)
  HTMLElement.prototype.setPointerCapture = () => {}
  for (const kind of ['page', 'file', 'media'] as const) tabViews[kind] = ({ tab }) => createElement('p', { className: kind === 'media' ? 'media-tab' : 'view', tabIndex: 0 }, tab.ref)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  for (const kind of ['page', 'file', 'media'] as const) delete tabViews[kind]
  vi.restoreAllMocks()
})

describe('a tile carried beside the chat (BTN-2387)', () => {
  it('opens on the side of the edge it is dropped at, and the panel stays there', async () => {
    await draw()
    await take()
    await go(300, 240)
    expect(zones()).toEqual([words.left, words.right])
    expect(find('.tile-ghost')).not.toBeNull()
    await go(40, 300)
    expect(over()).toBe(words.left)
    await drop(40, 300)
    expect(names()).toEqual(['after.png'])
    expect(panel.place.side).toBe('left')
    expect(zones()).toEqual([])
    expect(find('.tile-ghost')).toBeNull()
  })

  it('stays a press after a short slip', async () => {
    await draw()
    await take()
    await go(224, 222)
    expect(find('.tile-ghost')).toBeNull()
    await drop(224, 222)
    await pressed()
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('goes between the tabs of an open panel, which alone takes it', async () => {
    await draw()
    await does(() => { panel.open(PAGE); panel.open(NOTES) })
    await take()
    await go(20, 300)
    expect(zones()).toEqual([words.panel])
    expect(over()).toBeUndefined()
    await go(612, 20)
    expect(title(find('.panel-tab--before'))).toBe('notes.md')
    await drop(612, 20)
    expect(names()).toEqual(['Shop', 'after.png', 'notes.md'])
    expect(panel.place.side).toBe('right')
  })

  it('goes last from the panel itself', async () => {
    await draw()
    await does(() => { panel.open(PAGE); panel.open(NOTES) })
    await take()
    await go(700, 300)
    expect(over()).toBe(words.panel)
    expect(find('.panel-tab--before, .panel-tab--after')).toBeNull()
    await drop(700, 300)
    expect(names()).toEqual(['Shop', 'notes.md', 'after.png'])
  })

  it('goes to its tab when it is open already', async () => {
    await draw()
    await pressed({ ctrlKey: true })
    await does(() => panel.open(PAGE))
    await take()
    await go(700, 20)
    expect(title(find('.panel-tab--found'))).toBe('after.png')
    expect(find('.panel-tab--before, .panel-tab--after')).toBeNull()
    expect(over()).toBe(words.there)
    await drop(700, 20)
    expect(names()).toEqual(['after.png', 'Shop'])
    expect(panel.active?.title).toBe('after.png')
  })

  it('goes back by Escape, which closes nothing else, and by a miss', async () => {
    await draw()
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    await take()
    await go(900, 300)
    await go(960, 300)
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await does(() => tile().dispatchEvent(escape))
    window.removeEventListener('keydown', heard)
    expect([escape.defaultPrevented, heard.mock.calls.length]).toEqual([true, 0])
    expect(zones()).toEqual([])
    await drop(960, 300)
    await take()
    await go(500, 300)
    await drop(500, 300)
    expect(names()).toEqual([])
    expect(tile().dataset.lifted).toBeUndefined()
  })

  it('is no press once it was carried, on whatever the button is let go', async () => {
    await draw()
    await take()
    await go(300, 240)
    await go(222, 222)
    // The browser sends the click right after, in the same task.
    await does(() => {
      tile().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 222, clientY: 222, button: 0, pointerId: 1 }))
      tile().click()
    })
    expect(onOpen).not.toHaveBeenCalled()
    await act(async () => new Promise((done) => setTimeout(done, 1)))
    await pressed()
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it.each([['pointercancel', () => fire('pointercancel', 960, 300)], ['a button let go out of the window', () => fire('pointermove', 960, 300, { buttons: 0 })], ['blur', () => does(() => window.dispatchEvent(new Event('blur')))]])('goes back at %s', async (_name, end) => {
    await draw()
    await take()
    await go(960, 300)
    await end()
    expect(find('.tile-ghost')).toBeNull()
    expect(names()).toEqual([])
  })

  it('does not lift by a finger, on a phone, by another button, or with nothing to open again', async () => {
    const lifts = async (more: PointerEventInit = {}) => {
      await take(more)
      await go(400, 300)
      const lifted = find('.tile-ghost') !== null
      await drop(400, 300)
      return lifted
    }
    await draw()
    expect(await lifts({ pointerType: 'touch' })).toBe(false)
    expect(await lifts({ button: 2 })).toBe(false)
    await draw(true)
    expect(await lifts()).toBe(false)
    await draw(false, { ...item, tab: undefined } as unknown as Media)
    expect(await lifts()).toBe(false)
  })
})

describe('a press with Ctrl (BTN-2387)', () => {
  it('opens beside the chat at once, on the side the panel had last', async () => {
    await draw()
    await does(() => panel.setPlace({ ...panel.place, side: 'left' }))
    await pressed({ ctrlKey: true })
    expect(names()).toEqual(['after.png'])
    expect(onOpen).not.toHaveBeenCalled()
    expect(panel.place.side).toBe('left')
  })

  it('is told by the tip of the tile, under its name', async () => {
    await draw()
    expect(tile().title).toBe(`after.png\n${words.hint('Ctrl')}`)
    await draw(true)
    expect(tile().title).toBe('after.png')
  })
})

it('gives a dropped file to the opener of files, with its place', async () => {
  const open = vi.fn(async () => {})
  const file: ChatFile = { ref: 'shared/s-1/call/0/report.md', name: 'report.md', url: '/x', path: '/srv/report.md', sent: false }
  const { useLift } = await import('./useTileDrag.js')
  const Tile = () => createElement('button', { className: 'thumb', ...useLift({ file }, file.name, 'file') })
  const Whole = () => {
    panel = useChatPanel('ABC/ABC-5', false)
    return createElement(ChatFrame, { panel, narrow: false, onClose, children: createElement(Tile) })
  }
  await act(async () => root.render(createElement(ChatFiles.Provider, { value: { open } as unknown as ChatFilesState }, createElement(Whole))))
  await does(() => { panel.open(PAGE); panel.open(NOTES) })
  await take()
  await go(612, 20)
  await drop(612, 20)
  expect(open).toHaveBeenCalledExactlyOnceWith(file, 1)
})
