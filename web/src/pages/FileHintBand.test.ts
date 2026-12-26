// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail, notice, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, PackageCell, PackagesView } from '../../../src/state.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import type { ChatTab } from './chatTabs.js'
import { fileRef } from './feedFiles.js'
import { FileTab } from './FileTab.js'
import { dropOpening } from './fileOpening.js'
import { TabHost, tabWays, type TabHostState } from './liveTabs.js'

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
const HTML = '<h1>Report</h1><img src="chart.png">'
const read = vi.fn<typeof fetch>()
const source = { sharedUrl: () => '/api/shared/report', subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)), snapshot: () => snapshot, command } as unknown as LiveSource
const setPackages = (next: Record<string, boolean>) => {
  on = next
  snapshot = { state: { packages: packages(on) } as EvenKeelState, link: 'live' }
}

const browser = vi.spyOn(tabWays, 'open')
const install = vi.spyOn(tabWays, 'install')
const close = vi.spyOn(tabWays, 'close')
/** The live tab that took the place of the file's. */
const opened = vi.fn<(tab: ChatTab) => void>()
let host: HTMLElement
let root: Root
let chats = 0

const noEngine = (cause?: Notice) => browser.mockImplementation(async () => { throw fail('browser.noEngine', {}, cause === undefined ? {} : { cause }) })
/** In steps: a timer that a render sets starts only once the render is done. */
const pass = async (ms: number) => {
  const step = Math.max(50, ms / 40)
  for (let gone = 0; gone < ms; gone += step) await act(async () => vi.advanceTimersByTimeAsync(Math.min(step, ms - gone)))
}
/** Each project is asked by a session of its own: what a session's machine refused is remembered. */
const show = async (project = 'ABC', session = `s-${++chats}`) => {
  const ref = fileRef({ session, tool: 'call-1', index: 0, name: 'report.html' })
  const at: TabHostState = { session, chat: `${project}/${project}-1`, project, onHub: true }
  const tab: ChatTab = { kind: 'file', ref, title: 'report.html', file: { ref, path: '/srv/repo/report.html' } }
  root = createRoot(host)
  await act(async () =>
    root.render(createElement(LiveProvider, { source, children: createElement(TabHost.Provider, { value: at }, createElement(FileTab, { tab, onClose: () => {}, onSwap: opened })) })),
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
  for (const mock of [command, opened]) mock.mockClear()
  close.mockReset().mockResolvedValue({})
  read.mockReset().mockImplementation(async () => new Response(HTML))
  vi.stubGlobal('fetch', read)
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

/** A browser that answers `ms` after it is asked: with a tab, or with why it did not start. */
const starts = (ms: number, why?: Error) =>
  browser.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    if (why !== undefined) throw why
    return 'report'
  })
const notOpened = () => fail('browser.notOpened', { file: 'report.html' })
const frame = () => host.querySelector('iframe')
const loader = () => host.querySelector('.ui-loader')
const actButton = () => host.querySelector<HTMLButtonElement>('.file-band__act')
/** What the button of the line says now; its other words only hold its width. */
const says = () => actButton()?.querySelector('span:not([aria-hidden])')?.textContent
const go = async () => {
  await act(async () => actButton()!.click())
  await pass(200)
}

describe('the opening of an HTML file (BTN-2476)', () => {
  beforeEach(() => setPackages({ ABC: true }))

  it('goes from the loader to the live tab of a browser that is there in time', async () => {
    starts(2_000)
    const { ref } = await show()
    expect([loader() !== null, frame()]).toEqual([true, null])
    await pass(1_500)
    expect(opened).toHaveBeenCalledExactlyOnceWith({ kind: 'page', ref: 'report', title: 'report.html', file: { ref, path: '/srv/repo/report.html' } })
    expect(frame()).toBeNull()
    expect(close).not.toHaveBeenCalled()
  })

  it('shows the source while the browser starts, and goes to the live tab only from the preview', async () => {
    starts(2_000)
    await show()
    await press('Source')
    expect(host.querySelector('.file-view__lines')?.textContent).toBe(HTML)
    await pass(8_000)
    expect(opened).not.toHaveBeenCalled()
    await press('Preview')
    expect(opened).toHaveBeenCalledTimes(1)
    expect(frame()).toBeNull()
  })

  it('shows the file by itself after 3 s, and leaves it there once the browser is ready, till the press', async () => {
    starts(9_000)
    await show()
    await pass(1_800)
    expect(frame()).toBeNull()
    await pass(600)
    expect(frame()).not.toBeNull()
    expect(band()?.textContent).toContain('Shown without the browser: pictures and styles beside the file are not loaded, and the agent does not see this page.')
    expect([says(), actButton()!.disabled]).toEqual(['Browser is starting…', true])
    await pass(6_000)
    expect([says(), actButton()!.disabled]).toEqual(['View with the agent', false])
    expect(opened).not.toHaveBeenCalled()
    await go()
    expect(opened).toHaveBeenCalledTimes(1)
    expect(browser).toHaveBeenCalledTimes(1)
  })

  it('opens the file anew by a press so late that the browser has closed its tab', async () => {
    starts(4_000)
    await show()
    await pass(4_000)
    await pass(20 * 60_000)
    starts(0)
    await go()
    expect(browser).toHaveBeenCalledTimes(2)
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('shows the file as soon as the browser fails, and tries again by a press', async () => {
    starts(500, notOpened())
    await show()
    await pass(200)
    expect(frame()).not.toBeNull()
    expect([says(), actButton()!.disabled]).toEqual(['Did not start, retry', false])
    starts(4_000)
    await go()
    expect(says()).toBe('Browser is starting…')
    await pass(4_000)
    expect(says()).toBe('View with the agent')
    expect(opened).not.toHaveBeenCalled()
  })

  it('says over a file with everything inside that the agent does not see it, and leads to the live tab (BTN-2484)', async () => {
    starts(9_000)
    read.mockImplementation(async () => new Response('<h1>Report</h1>'))
    await show()
    await pass(3_000)
    expect(band()?.querySelector('.ui-band__text')?.textContent).toBe('Shown without the browser: the agent does not see this page.')
    await pass(6_000)
    expect(says()).toBe('View with the agent')
    expect(opened).not.toHaveBeenCalled()
    await go()
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('offers no package over a file with everything inside', async () => {
    setPackages({ ABC: false })
    noEngine()
    read.mockImplementation(async () => new Response('<h1>Report</h1>'))
    await show()
    expect([frame() !== null, band()]).toEqual([true, null])
  })

  it('has no line after its ✕', async () => {
    starts(500, notOpened())
    await show()
    await pass(500)
    await press('Close')
    expect(band()).toBeNull()
  })

  it('is one opening for a tab left and looked at again: what was seen stays, the ✕ too', async () => {
    starts(9_000)
    const { session } = await show()
    await act(async () => root.unmount())
    await pass(3_000)
    await show('ABC', session)
    expect([frame() !== null, says()]).toEqual([true, 'Browser is starting…'])
    await press('Close')
    await act(async () => root.unmount())
    await pass(9_000)
    await show('ABC', session)
    expect([frame() !== null, band(), opened.mock.calls.length, browser.mock.calls.length]).toEqual([true, null, 0, 1])
  })

  it('goes to the live tab at the next look when the browser came while another tab was on view', async () => {
    starts(2_000)
    const { session } = await show()
    await act(async () => root.unmount())
    await pass(9_000)
    expect(opened).not.toHaveBeenCalled()
    await show('ABC', session)
    expect(opened).toHaveBeenCalledTimes(1)
    expect(browser).toHaveBeenCalledTimes(1)
  })

  it('closes the tab in the browser of a file closed before the browser came, unless it was opened again', async () => {
    starts(2_000)
    const { session, ref } = await show()
    await act(async () => root.unmount())
    dropOpening(session, ref)
    await pass(2_000)
    expect(close).toHaveBeenCalledExactlyOnceWith(session, 'report')
    close.mockClear()
    const next = await show()
    await act(async () => root.unmount())
    dropOpening(next.session, next.ref)
    await show('ABC', next.session)
    await pass(500)
    expect(close).not.toHaveBeenCalled()
    expect(opened).toHaveBeenCalledTimes(1)
  })
})
