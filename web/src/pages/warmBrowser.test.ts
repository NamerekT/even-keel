// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { TabHost, tabWays } from './liveTabs.js'
import { WarmBrowser } from './warmBrowser.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const MINUTE = 60_000
const warm = vi.spyOn(tabWays, 'warm')
let root: Root
let chats = 0

/** A chat with `tiles` HTML files, of a session of its own; its id. */
const show = async (enabled: boolean, { tiles = 1, reads = false } = {}) => {
  const session = `s-${++chats}`
  const packages = { marketplace: { name: 'even-keel' }, packages: [{ name: 'browser@even-keel', removed: false }], projects: { ABC: { cells: { 'browser@even-keel': { enabled } } } } }
  const snapshot = { state: { packages }, link: 'live' }
  const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource
  const host = reads ? null : { session, chat: 'ABC/ABC-1', project: 'ABC', onHub: true }
  const files = Array.from({ length: tiles }, (_, key) => createElement(WarmBrowser, { key }))
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(TabHost.Provider, { value: host }, files) })))
  return session
}
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  warm.mockReset().mockResolvedValue({})
  root = createRoot(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
})

it('asks once for a chat of many files, and again before the browser closes for being idle', async () => {
  const session = await show(true, { tiles: 3 })
  expect(warm).toHaveBeenCalledExactlyOnceWith(session)
  await pass(9 * MINUTE)
  expect(warm).toHaveBeenCalledTimes(1)
  await pass(2 * MINUTE)
  expect(warm).toHaveBeenCalledTimes(2)
})

it('asks for none with the package off, nor in a chat that is only read', async () => {
  await show(false)
  await show(true, { reads: true })
  await pass(20 * MINUTE)
  expect(warm).not.toHaveBeenCalled()
})

it('does not keep the browser for a page nobody looks at', async () => {
  const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  await show(true)
  await pass(20 * MINUTE)
  expect(warm).not.toHaveBeenCalled()
  seen.mockReturnValue('visible')
  await pass(MINUTE)
  expect(warm).toHaveBeenCalledTimes(1)
  seen.mockRestore()
})
