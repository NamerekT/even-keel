// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SiteHintView } from '../../../src/browser/site-offers.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { EvenKeelState, PackagesView } from '../../../src/state.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { SiteHintBanner } from './SiteHintBanner.js'
import { lastSite, useSiteHint } from './siteHint.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))

HTMLElement.prototype.showPopover = () => {}
HTMLElement.prototype.hidePopover = () => {}

const PACKAGE = 'browser@even-keel'
const AT = '2026-12-23T10:00:00.000Z'
const said = (text: string): FeedLine => ({ at: AT, kind: 'text', text })
const ran = (sites: string[]): FeedLine => ({ at: AT, kind: 'tool', text: 'Bash npm start', tool: 't1', ended: { failed: false, sites } })
const packages = (enabled: boolean): PackagesView =>
  ({
    marketplace: { name: 'even-keel', dir: '/srv/even-keel', known: true },
    packages: [{ name: PACKAGE, removed: false }],
    projects: Object.fromEntries(['ABC', 'DEMO'].map((project) => [project, { cells: { [PACKAGE]: { choice: null, enabled: enabled && project === 'ABC', own: {}, problems: [] } }, problems: [], blocked: false }])),
  }) as unknown as PackagesView

let state: EvenKeelState
let snapshot: { state: EvenKeelState; link: 'live' }
const listeners = new Set<() => void>()
const put = (part: { on?: boolean; siteHint?: Partial<SiteHintView> }) => {
  state = {
    ...state,
    ...(part.on !== undefined && { packages: packages(part.on) }),
    siteHint: { ports: [4747, 4748], offers: {}, ...state?.siteHint, ...part.siteHint },
  }
  snapshot = { state, link: 'live' }
  listeners.forEach((listener) => listener())
}
/** The service: the first chat that saw the hint has it, a close is for good. */
const command = vi.fn(async (name: string, body: Record<string, unknown> = {}) => {
  const offers = state.siteHint!.offers
  const project = String(body.project)
  if (name === 'siteOffer/see' && offers[project] === undefined) put({ siteHint: { offers: { ...offers, [project]: { place: String(body.place), closed: false } } } })
  if (name === 'siteOffer/close') put({ siteHint: { offers: { ...offers, [project]: { place: null, closed: true } } } })
})
const source = { subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)), snapshot: () => snapshot, command } as unknown as LiveSource

interface ChatProps { project?: string; place?: string; lines?: FeedLine[]; folded?: boolean; waits?: boolean }
const LINES = [said('The site is up: http://localhost:5173/cart')]
function Chat({ project = 'ABC', place = 'ABC/ABC-1', lines = LINES, folded = false, waits = false }: ChatProps) {
  return createElement(SiteHintBanner, { hint: useSiteHint(project, place, lines, folded), waits })
}

let host: HTMLElement
let root: Root
const pass = (ms = 1_000) => act(async () => vi.advanceTimersByTimeAsync(ms))
const show = async (props: ChatProps = {}) => {
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(Chat, { key: `${props.project}${props.place}`, ...props }) })))
  await pass()
}
const words = () => host.querySelector('.ui-fold__body--open .chat-banner')?.textContent ?? null
const press = async (name: string) => {
  const button = [...host.querySelectorAll('button')].find((each) => each.textContent === name || each.getAttribute('aria-label') === name)
  await act(async () => button!.click())
  await pass()
}
const sent = (name: string) => command.mock.calls.filter(([each]) => each === name).map(([, body]) => body)
const look = (value: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  command.mockClear()
  look('visible')
  state = undefined as unknown as EvenKeelState
  put({ on: false })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

it('finds the last site the agent named or its command printed, not the person\'s nor Even Keel\'s own', () => {
  const own = [4747, 4748]
  expect(lastSite([said('http://localhost:3000'), ran(['http://127.0.0.1:8080', 'http://localhost:4748'])], own)).toBe('http://127.0.0.1:8080')
  expect(lastSite([said('http://localhost:3000 and http://localhost:4747/p/ABC')], own)).toBe('http://localhost:3000')
  expect(lastSite([said('http://localhost:4747/p/ABC'), said('https://example.com:3000'), { ...said('http://localhost:3000'), kind: 'prompt' }, { ...said('http://localhost:3000'), kind: 'peer' }], own)).toBeNull()
  // A server the CLI moved to the background has no end yet (BTN-2417).
  const { ended: _, ...server } = ran([])
  expect(lastSite([server], own, [{ tool: 't1', background: 'b1', sites: ['http://localhost:5173'] }])).toBe('http://localhost:5173')
  expect(lastSite([server], own)).toBeNull()
})

it('offers the browser for a site of the session, telling of the download, and says it was seen once', async () => {
  await show()
  expect(words()).toContain('You can watch http://localhost:5173 beside the chat.')
  expect(words()).toContain('downloads Chromium')
  await pass(20_000)
  expect(command.mock.calls).toEqual([['siteOffer/see', { project: 'ABC', place: 'ABC/ABC-1' }]])
  expect(words()).not.toBeNull()
})

it('stays in the chat it was seen in: no other chat of the project shows it, another project does', async () => {
  await show()
  await show({ place: 'chat:2' })
  expect(words()).toBeNull()
  await show({ project: 'DEMO', place: 'chat:3' })
  expect(words()).not.toBeNull()
  await show()
  expect(words()).not.toBeNull()
})

it('is not seen in a folded chat, a hidden tab or behind another banner', async () => {
  await show({ folded: true })
  await show({ waits: true })
  expect(words()).toBeNull()
  look('hidden')
  await show({ place: 'chat:2' })
  expect(sent('siteOffer/see')).toEqual([])
  await act(async () => look('visible'))
  expect(sent('siteOffer/see')).toEqual([{ project: 'ABC', place: 'chat:2' }])
})

it('goes for good at its ✕, in every chat', async () => {
  await show()
  await press('Close')
  expect(sent('siteOffer/close')).toEqual([{ project: 'ABC' }])
  expect(words()).toBeNull()
  await show({ place: 'chat:2' })
  expect(words()).toBeNull()
})

it('turns the package on in this project alone and does not come back when it is turned off', async () => {
  await show()
  await press('Turn on the browser for this project')
  expect(sent('packages/project')).toEqual([{ project: 'ABC', name: PACKAGE, choice: 'on' }])
  await act(async () => put({ on: true }))
  await pass()
  expect(words()).toBeNull()
  await act(async () => put({ on: false }))
  await pass()
  expect(words()).toBeNull()
})

it('says why the package was not turned on and stays', async () => {
  command.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => { throw new Error('no link') })
  await show()
  await press('Turn on the browser for this project')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('no link')
  expect(sent('siteOffer/close')).toEqual([])
})

it('has nothing to offer with the package on, or without a site', async () => {
  put({ on: true })
  await show()
  expect(words()).toBeNull()
  put({ on: false })
  await show({ lines: [said('Done, see https://example.com')] })
  expect(words()).toBeNull()
  expect(command).not.toHaveBeenCalled()
})
