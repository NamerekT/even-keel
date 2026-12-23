// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fail, notice, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, PackageCell, PackagesView } from '../../../src/state.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import type { ChatTab } from './chatTabs.js'
import { fileRef } from './feedFiles.js'
import { FileHintBand } from './FileHintBand.js'
import { TabHost, tabWays, type TabHostState } from './liveTabs.js'
import { ChatPanelOpen } from './useChatPanel.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))

const PACKAGE = 'browser@even-keel'
const cell = (enabled: boolean): PackageCell => ({ choice: enabled ? 'on' : null, enabled, own: {}, problems: [] })
const packages = (on: Record<string, boolean>): PackagesView =>
  ({
    marketplace: { name: 'even-keel', dir: '/srv/even-keel', known: true },
    packages: [{ name: PACKAGE, removed: false }],
    projects: Object.fromEntries(Object.entries(on).map(([project, enabled]) => [project, { cells: { [PACKAGE]: cell(enabled) }, problems: [], blocked: false }])),
  }) as unknown as PackagesView

let on: Record<string, boolean>
let snapshot: { state: EvenKeelState; link: 'live' }
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((listener) => listener())
const command = vi.fn(async (_name: string, _body?: Record<string, unknown>) => {})
const source = { subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)), snapshot: () => snapshot, command } as unknown as LiveSource
const setPackages = (next: Record<string, boolean>) => {
  on = next
  snapshot = { state: { packages: packages(on) } as EvenKeelState, link: 'live' }
}

const browser = vi.spyOn(tabWays, 'open')
const install = vi.spyOn(tabWays, 'install')
const opened = vi.fn<(tab: ChatTab) => void>()
const closed = vi.fn()
let host: HTMLElement
let root: Root
let chats = 0

const noEngine = (cause?: Notice) => browser.mockImplementation(async () => { throw fail('browser.noEngine', {}, cause === undefined ? {} : { cause }) })
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms))
/** Each project is asked by a session of its own: what a session's machine refused is remembered. */
const show = async (project = 'ABC') => {
  const session = `s-${++chats}`
  const ref = fileRef({ session, tool: 'call-1', index: 0, name: 'report.html' })
  const at: TabHostState = { session, chat: `${project}/${project}-1`, project, onHub: true }
  const tab: ChatTab = { kind: 'file', ref, title: 'report.html', file: { ref, path: '/srv/repo/report.html' } }
  root = createRoot(host)
  await act(async () =>
    root.render(createElement(LiveProvider, { source, children: createElement(TabHost.Provider, { value: at }, createElement(ChatPanelOpen.Provider, { value: opened }, createElement(FileHintBand, { tab, onClose: closed }))) })),
  )
  await pass(1_000)
  return { session, ref }
}
const band = () => host.querySelector('.ui-fold__body--open .file-band')
const button = (name: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === name || each.getAttribute('aria-label') === name)
const press = async (name: string) => {
  await act(async () => button(name)!.click())
  await pass(1_000)
}
const TURN_ON = 'Turn on the browser for this project'

beforeEach(() => {
  vi.useFakeTimers()
  for (const mock of [command, opened, closed]) mock.mockClear()
  browser.mockReset()
  install.mockReset().mockResolvedValue({})
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

it('offers the browser where the package is off, saying what is downloaded before the press', async () => {
  setPackages({ ABC: false })
  noEngine()
  await show()
  expect(band()?.textContent).toContain('Pictures and styles beside the file are not loaded here.')
  expect(band()?.textContent).toContain("downloads Chromium to the session's machine")
  expect(button(TURN_ON)).toBeDefined()
  await pass(20_000)
  expect([browser.mock.calls.length, install.mock.calls.length, command.mock.calls.length]).toEqual([1, 0, 0])
})

it('turns the package on in this project alone, then opens the file in the browser that came', async () => {
  setPackages({ ABC: false, DEMO: false })
  noEngine()
  const { session, ref } = await show()
  await press(TURN_ON)
  expect(command).toHaveBeenCalledExactlyOnceWith('packages/project', { project: 'ABC', name: PACKAGE, choice: 'on' })
  setPackages({ ABC: true, DEMO: false })
  await act(async () => tell())
  expect(install).toHaveBeenCalledExactlyOnceWith(session)
  expect(button(TURN_ON)).toBeUndefined()
  expect(band()?.textContent).toContain('being downloaded')
  expect(opened).not.toHaveBeenCalled()
  browser.mockReset().mockResolvedValue('report')
  await pass(5_000)
  expect(opened).toHaveBeenCalledExactlyOnceWith({ kind: 'page', ref: 'report', title: 'report.html', file: { ref, path: '/srv/repo/report.html' } })
  expect(closed).toHaveBeenCalledTimes(1)
})

it.each([
  [notice('browser.installing', {}), 'being downloaded'],
  [notice('browser.offline', {}), 'cdn.playwright.dev'],
  [notice('browser.installFailed', {}), "that machine's log"],
  [notice('browser.noLibraries', { library: 'libnss3.so', command: 'sudo npx playwright-core install-deps' }), 'libnss3.so'],
])('names what keeps the browser of a project that has the package on: $code', async (cause, words) => {
  setPackages({ ABC: true })
  noEngine(cause)
  await show()
  expect(band()?.textContent).toContain(words)
  expect(button(TURN_ON)).toBeUndefined()
  expect(host.querySelector('.ui-command__text')?.textContent ?? '').toContain(cause.code === 'browser.noLibraries' ? 'install-deps' : '')
  expect(install).not.toHaveBeenCalled()
})

it.each([
  notice('browser.offline', {}),
  notice('browser.installFailed', {}),
  notice('browser.noLibraries', { library: 'libnss3.so', command: 'sudo npx playwright-core install-deps' }),
])('tries again at once by a press where the browser did not come: $code', async (cause) => {
  setPackages({ ABC: true })
  noEngine(cause)
  const { session } = await show()
  install.mockImplementation(async () => noEngine(notice('browser.installing', {})))
  await press('Retry')
  expect(install).toHaveBeenCalledExactlyOnceWith(session)
  expect(band()?.textContent).toContain('being downloaded')
  expect(button('Retry')).toBeUndefined()
})

it('says why a press of Retry did not reach the machine, and can be pressed again', async () => {
  setPackages({ ABC: true })
  noEngine(notice('browser.offline', {}))
  await show()
  install.mockRejectedValue(fail('browser.machineOffline', { name: 'laptop' }))
  await press('Retry')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('laptop')
  expect(button('Retry')?.disabled).toBe(false)
})

it('has no line where the machine has a browser: the file moves to it', async () => {
  setPackages({ ABC: false })
  browser.mockResolvedValue('report')
  await show()
  expect(band()).toBeNull()
  expect(opened).toHaveBeenCalledTimes(1)
})

it('has no line where a browser would not help', async () => {
  setPackages({ ABC: false })
  browser.mockImplementation(async () => { throw fail('browser.fileOutside', { file: '/srv/other/report.html' }) })
  await show()
  expect(band()).toBeNull()
})

it('does not bring a closed line back, in this project alone, and a closed offer hides no failure', async () => {
  setPackages({ OPS: false, DEMO: false })
  noEngine(notice('browser.offline', {}))
  await show('OPS')
  await press('Close')
  expect(band()).toBeNull()
  await act(async () => root.unmount())
  await show('OPS')
  expect(band()).toBeNull()
  await act(async () => root.unmount())
  await show('DEMO')
  expect(band()).not.toBeNull()
  await act(async () => root.unmount())
  setPackages({ OPS: true })
  await show('OPS')
  expect(band()?.textContent).toContain('cdn.playwright.dev')
})

it('keeps the line and goes on asking while the service or the machine is away', async () => {
  setPackages({ ABC: true })
  noEngine(notice('browser.installing', {}))
  await show()
  browser.mockImplementation(async () => { throw fail('browser.machineOffline', { name: 'laptop' }) })
  await pass(5_000)
  expect(band()?.textContent).toContain('being downloaded')
  browser.mockReset().mockResolvedValue('report')
  await pass(5_000)
  expect(opened).toHaveBeenCalledTimes(1)
})
