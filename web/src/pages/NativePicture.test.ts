// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppTabCover, AppTabNews, AppTabs } from '../desktop/bridge.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { ChatPlaces, ChatPlacesLink, type PlacesField } from './chatPlaces.js'
import { LiveTab } from './LiveTab.js'
import { TabHost, tabWays } from './liveTabs.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const ID = 'agent:p-1/ABC-5/tab'
const PAGE = { url: 'https://example.com/', title: 'Example', label: null, back: false, forward: false, loading: false, driver: null, waits: false, cursor: null, selection: '', failed: null, picker: null, under: null, spots: [], tabs: [] }

let host: HTMLElement
let root: Root
let did: [string, ...unknown[]][]
let news: (id: string, news: AppTabNews) => void
/** Where the page has the tab, in place of a layout. */
let box: DOMRect
const onClose = vi.fn()
const watch = vi.fn()
const real = { ...tabWays }

const does = (step: () => unknown) => act(async () => void (await step()))
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)
const calls = (name: string) => did.filter(([each]) => each === name).map(([, ...args]) => args)
const tell = (what: AppTabNews) => does(() => news(ID, what))
const page = (more: Partial<typeof PAGE> = {}) => tell({ kind: 'page', page: { ...PAGE, ...more }, size: { width: 800, height: 600 } })
const cover = () => calls('cover').at(-1)?.[0] as AppTabCover | undefined
const looked = () => does(() => vi.advanceTimersByTime(600))
/** The loader goes out before the site stands in its place. */
const settled = async () => {
  for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
}

const snapshot = { state: null, link: 'live' }
const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource
const places = new ChatPlaces()
const show = () =>
  act(async () =>
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(LiveProvider, {
          source,
          children: createElement(
            ChatPlacesLink,
            { value: places },
            createElement(TabHost.Provider, { value: { session: 's-1', chat: 'p-1/ABC-5', onHub: true, project: 'p-1' } }, createElement(LiveTab, { tab: { kind: 'page', ref: 'tab', app: true, title: 'New tab', url: 'https://example.com/' }, onClose })),
          ),
        }),
      ),
    ),
  )

beforeEach(async () => {
  vi.useFakeTimers()
  did = []
  box = new DOMRect(500, 100, 800, 600)
  const note = (name: string) => (...args: unknown[]) => void did.push([name, ...args])
  const tabs: AppTabs = { open: note('open'), input: note('input'), place: note('place'), cover: note('cover'), draw: note('draw'), close: note('close'), keys: note('keys'), sites: async () => [], signOutSites: async () => {}, onNews: (listener) => (news = listener) }
  const agentTabs = { id: 'app-1', chats() {}, onList: (told: (ids: readonly string[]) => void) => told([ID]) }
  window.evenKeelApp = { version: '1', can: ['tabs', 'agentTabs', 'tabKeys'], device: { endpoint: '', id: '' }, notify() {}, clear() {}, onAnswer() {}, tabs, agentTabs }
  tabWays.watch = watch
  tabWays.open = async () => 'tab'
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('native-picture') ? box : new DOMRect(0, 0, 0, 0)
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await show()
  await settled()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  delete window.evenKeelApp
  Object.assign(tabWays, real)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.restoreAllMocks()
  onClose.mockReset()
  watch.mockReset()
})

it('is watched through the app, never through the browser of the session', async () => {
  expect(calls('open')).toEqual([[{ id: ID, project: 'p-1', url: '' }]])
  await page()
  expect(watch).not.toHaveBeenCalled()
  expect(find<HTMLInputElement>('.live-tools__address input')?.value).toBe('https://example.com/')
})

it('tells where the site stands, each time it moves', async () => {
  await page()
  expect(calls('place').at(-1)).toEqual([ID, { x: 500, y: 100, width: 800, height: 600 }])
  box = new DOMRect(400, 100, 900, 600)
  await does(() => window.dispatchEvent(new Event('resize')))
  await looked()
  expect(calls('place').at(-1)).toEqual([ID, { x: 400, y: 100, width: 900, height: 600 }])
})

it('takes the site off view when it goes itself, and leaves the tab open', async () => {
  await page()
  await act(async () => root.render(null))
  expect(calls('place').at(-1)).toEqual([ID, null])
  expect(calls('close')).toEqual([])
})

it('keeps no place for a tab with no address yet', async () => {
  await page({ url: '' })
  expect(calls('place').at(-1)?.[1] ?? null).toBeNull()
})

it('leaves the strip when the site closes its own window, and stays to say of a crash', async () => {
  await page()
  await tell({ kind: 'gone', why: 'crashed' })
  expect(onClose).not.toHaveBeenCalled()
  await tell({ kind: 'gone', why: 'closed' })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('offers the window of sign-ins in the menu of rare actions, saying an app without the list is to be updated (BTN-2704)', async () => {
  await page()
  await does(() => find('[aria-haspopup="menu"]')!.click())
  const item = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) => each.textContent === 'Site sign-ins…')!
  await does(() => item.click())
  expect(document.querySelector('.site-logins [role="alert"]')?.textContent).toContain('update the app')
})

it('tells the app which keys are ours, and switches the mode on a press of one in the site (BTN-2701)', async () => {
  const field: PlacesField = { marks: [], quotes: [], active: null, start() {}, open() {}, point() {}, quote() {}, attach() {} }
  await does(() => places.setField(field))
  await page()
  expect(calls('keys').at(-1)).toEqual([ID, { element: 'Alt+E', area: 'Alt+A' }])
  const on = () => [...host.querySelectorAll<HTMLElement>('.live-tools__mode[aria-pressed="true"]')].map((each) => each.getAttribute('aria-label'))
  await tell({ kind: 'pick', mode: 'element' })
  expect(on()).toEqual(['Element'])
  await tell({ kind: 'pick', mode: 'area' })
  expect(on()).toEqual(['Area'])
  await tell({ kind: 'pick', mode: 'area' })
  expect(on()).toEqual([])
})

it('comes over the site while a place is pointed at, and back after', async () => {
  const field: PlacesField = { marks: [], quotes: [], active: null, start() {}, open() {}, point() {}, quote() {}, attach() {} }
  await does(() => places.setField(field))
  await page()
  const mode = () => find('.live-tools__mode')!
  await does(() => mode().click())
  await looked()
  expect(cover()).toEqual({ boxes: null })
  // The tab moves at the very moment the mode ends: the place it reported must not reach React as a cleanup.
  box = new DOMRect(400, 100, 900, 600)
  await does(() => mode().click())
  await looked()
  expect(cover()).toBeNull()
  box = new DOMRect(300, 100, 900, 600)
  await does(() => mode().click())
  expect(find('.native-picture')).not.toBeNull()
})
