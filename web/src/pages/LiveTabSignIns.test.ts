// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { downloadWays } from '../live/downloadList.js'
import { signInWays } from '../live/signIns.js'
import type { TabWatchOptions, TabWatchState } from '../live/tab.js'
import { LiveTab } from './LiveTab.js'
import { TabHost, tabWays } from './liveTabs.js'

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
  await act(async () =>
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(LiveProvider, {
          source,
          children: createElement(TabHost.Provider, { value: { session: 's-1', chat: 'ABC/ABC-5', onHub: true } }, createElement(LiveTab, { tab: { kind: 'page', ref: 'main', title: 'Cart', url: 'https://example.com/' }, onClose: () => {} })),
        }),
      ),
    ),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(tabWays, real)
  Object.assign(signInWays, realSignIns)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.restoreAllMocks()
})

it.each<[string, TabWatchState | null, string]>([
  ['loading', null, '.ui-loader'],
  ['closed', { at: 'over', notice: notice('browser.tabClosed', { name: 'main' }) }, '.tab-frame__gone'],
  ['failed', { at: 'over', notice: notice('browser.machineOffline', { name: 'laptop' }) }, '.tab-frame__band'],
])('opens the window of sign-ins at once over a tab that is %s (BTN-2864)', async (_, state, standsIn) => {
  if (state !== null) await does(() => watched.onState(state))
  expect(find(standsIn)).not.toBeNull()
  await does(() => find('[aria-haspopup="menu"]')!.click())
  const item = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) => each.textContent === 'Site sign-ins…')!
  await does(() => item.click())
  for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
  expect(document.querySelector('.site-logins')?.textContent).toContain('example.com')
})
