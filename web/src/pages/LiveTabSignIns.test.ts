// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import type { EvenKeelApp } from '../desktop/bridge.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { downloadWays } from '../live/downloadList.js'
import { signInWays } from '../live/signIns.js'
import type { TabWatchOptions, TabWatchState } from '../live/tab.js'
import type { ChatTab } from './chatTabs.js'
import { LiveTab } from './LiveTab.js'
import { TabHost, tabWays, type TabHostState } from './liveTabs.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root
let watched: TabWatchOptions
const real = { ...tabWays }
const realSignIns = { ...signInWays }

const does = (step: () => unknown) => act(async () => void (await step()))
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)
const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource
const snapshot = { state: null, link: 'live' }

beforeEach(async () => {
  vi.useFakeTimers()
  tabWays.watch = (options) => {
    watched = options
    return { input() {}, retry() {}, close() {}, give: async () => {} } as unknown as ReturnType<typeof tabWays.watch>
  }
  tabWays.mirrors = false
  signInWays.sites = async () => ({ machine: 'bench', sites: [{ site: 'example.com', addresses: ['example.com'], open: false, openedAt: Date.now() }] })
  signInWays.kept = async () => []
  vi.spyOn(downloadWays, 'list').mockReturnValue(new Promise(() => {}))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

const HOST: TabHostState = { session: 's-1', chat: 'ABC/ABC-5', onHub: true, project: 'p-1' }
const PAGE_TAB: ChatTab = { kind: 'page', ref: 'main', title: 'Cart', url: 'https://example.com/' }

const show = (tab: ChatTab = PAGE_TAB) =>
  act(async () =>
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(LiveProvider, {
          source,
          children: createElement(TabHost.Provider, { value: HOST }, createElement(LiveTab, { tab, onClose: () => {} })),
        }),
      ),
    ),
  )

const openSignIns = async () => {
  await does(() => find('[aria-haspopup="menu"]')!.click())
  const item = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) => each.textContent === 'Site sign-ins…')!
  await does(() => item.click())
  for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
  return document.querySelector('.site-logins')?.textContent
}

const closed: TabWatchState = { at: 'over', notice: notice('browser.tabClosed', { name: 'main' }) }
const offline: TabWatchState = { at: 'over', notice: notice('browser.machineOffline', { name: 'laptop' }) }

afterEach(async () => {
  delete window.evenKeelApp
  await act(async () => root.unmount())
  // A window that was closing keeps its copy in the document.
  document.body.replaceChildren()
  Object.assign(tabWays, real)
  Object.assign(signInWays, realSignIns)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.restoreAllMocks()
})

it.each<[string, TabWatchState | null, string]>([
  ['loading', null, '.ui-loader'],
  ['closed', closed, '.tab-frame__gone'],
  ['failed', offline, '.tab-frame__band'],
])('opens the window of sign-ins at once over a tab that is %s (BTN-2864)', async (_, state, standsIn) => {
  await show()
  if (state !== null) await does(() => watched.onState(state))
  expect(find(standsIn)).not.toBeNull()
  expect(await openSignIns()).toContain('example.com')
})

describe('in the desktop app, on a tab that does not stand in it (BTN-2866)', () => {
  beforeEach(() => {
    window.evenKeelApp = {
      can: ['tabs', 'agentTabs', 'sites'],
      agentTabs: { id: 'app-1', chats() {}, onList() {} },
      tabs: { sites: async () => [{ site: 'app.example.org', addresses: ['app.example.org'], open: false, openedAt: Date.now() }], onNews() {} },
    } as unknown as EvenKeelApp
  })

  it.each(['browser.tabClosed', 'browser.noTab', 'browser.tabCrashed'] as const)('lists the sites of the app on a closed tab (%s)', async (code) => {
    await show()
    await does(() => watched.onState({ at: 'over', notice: notice(code, { name: 'main' }) }))
    expect(await openSignIns()).toContain('app.example.org')
  })

  it.each<[string, TabWatchState]>([
    ['open on the machine', { at: 'live' }],
    ['out of reach', offline],
  ])('lists the sites of the machine on a tab that is %s', async (_, state) => {
    await show()
    await does(() => watched.onState(state))
    expect(await openSignIns()).toContain('example.com')
  })

  it('lists the sites of the machine on a closed file of the chat, which opens there again', async () => {
    const url = `http://${'0f'.repeat(16)}.localhost:4000/a.html`
    await show({ ...PAGE_TAB, url, file: { ref: 'f-1', path: 'out/a.html' } })
    await does(() => watched.onState(closed))
    expect(await openSignIns()).toContain('example.com')
  })
})
