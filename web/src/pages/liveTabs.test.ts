import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import { forgetRefusal, namedAfter, newTab, opensHere, shownAddress, tabTitle, tabWays, takeRefusal } from './liveTabs.js'

const HOST = { session: 's-1', chat: 'p-1/ABC-5', project: 'p-1' }

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('tabTitle', () => {
  const page = { label: null, title: 'Shop', url: 'http://localhost:4761/cart' }

  it("takes the person's name, then the agent's, then the page's title", () => {
    expect(tabTitle('stand 2', { ...page, label: 'Lamps' })).toBe('Lamps')
    expect(tabTitle('stand 2', page)).toBe('stand 2')
    for (const name of ['main', 'tab', 'tab-3', 'popup-1']) expect(tabTitle(name, page)).toBe('Shop')
  })

  it('names a page without a title by its host and an empty tab by nothing', () => {
    expect(tabTitle('main', { ...page, title: ' ' })).toBe('localhost:4761')
    expect(tabTitle('tab', { ...page, title: '', url: 'about:blank' })).toBeNull()
    expect(tabTitle('main', null)).toBeNull()
  })

  it('names a file of the session without a title by the file, not by its host (BTN-2813)', () => {
    expect(tabTitle('main', { ...page, title: '', url: 'http://0f3a.localhost:4790/My%20notes.html' })).toBe('My notes.html')
  })

  it('knows the name a tab got from its file, a number and all (BTN-2813)', () => {
    const path = '/srv/repo/Report 10.html'
    expect(['Report-10', 'Report-10-2', 'stand'].map((name) => namedAfter(name, path))).toEqual([true, true, false])
  })
})

describe('opensHere', () => {
  const far = { page: 'even-keel.example.com', onHub: true }

  it("offers a site's address anywhere", () => {
    expect(opensHere('https://example.com/a', far)).toBe('yes')
    expect(opensHere('https://example.com/a', { page: 'localhost', onHub: false })).toBe('yes')
  })

  it("offers a loopback address only at the machine's own screen", () => {
    for (const url of ['http://localhost:4761/cart', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://abc.localhost:5000/', 'http://0.0.0.0:80']) {
      expect(opensHere(url, far)).toBe('elsewhere')
      expect(opensHere(url, { page: 'localhost', onHub: false })).toBe('elsewhere')
      expect(opensHere(url, { page: '127.0.0.1', onHub: true })).toBe('yes')
    }
  })

  it('has nothing to open for a page of no site', () => {
    for (const url of ['about:blank', '', 'data:text/html,hi', 'chrome-error://chromewebdata/']) expect(opensHere(url, far)).toBe('none')
    expect([shownAddress('about:blank'), shownAddress('chrome-error://chromewebdata/'), shownAddress('http://localhost/')]).toEqual(['', '', 'http://localhost/'])
  })
})

describe('newTab', () => {
  beforeEach(() => void vi.stubGlobal('window', {}))

  it('names a tab that did not open apart from those there and keeps the reason', async () => {
    vi.spyOn(tabWays, 'open').mockRejectedValue(fail('browser.tabsFull', { limit: 8 }))
    const there = ['tab', 'tab-2', 'main'].map((ref) => ({ kind: 'page' as const, ref, title: ref }))
    expect(await newTab(HOST, there, 'New tab', 'example.com')).toEqual({ kind: 'page', ref: 'tab-3', title: 'New tab', url: 'example.com' })
    expect(takeRefusal('s-1', 'tab-3')?.code).toBe('browser.tabsFull')
    forgetRefusal('s-1', 'tab-3')
    expect(takeRefusal('s-1', 'tab-3')).toBeNull()
  })

  it('opens the address it was given under the name the machine gave (BTN-2382)', async () => {
    const open = vi.spyOn(tabWays, 'open').mockResolvedValue('tab-4')
    expect(await newTab(HOST, [], 'New tab', 'example.com')).toEqual({ kind: 'page', ref: 'tab-4', title: 'New tab', url: 'example.com' })
    expect(open).toHaveBeenCalledWith('s-1', { url: 'example.com' })
  })
})

describe('newTab in the desktop app (BTN-2473)', () => {
  const app = (list: readonly string[]) => vi.stubGlobal('window', { evenKeelApp: { can: ['tabs', 'agentTabs'], tabs: {}, agentTabs: { id: 'app-1', chats() {}, onList: (told: (ids: readonly string[]) => void) => told(list) } } })

  it('is a tab of the session that stands in this app', async () => {
    app(['agent:p-1/ABC-5/tab'])
    const open = vi.spyOn(tabWays, 'open').mockResolvedValue('tab')
    expect(await newTab(HOST, [], 'New tab', 'example.com')).toEqual({ kind: 'page', ref: 'tab', app: true, title: 'New tab', url: 'example.com' })
    expect(open).toHaveBeenCalledWith('s-1', { url: 'example.com', app: 'app-1' })
  })

  it('goes on without the word of an app that does not list it', async () => {
    vi.useFakeTimers()
    app([])
    vi.spyOn(tabWays, 'open').mockResolvedValue('tab-2')
    const opened = newTab(HOST, [], 'New tab', 'example.com')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await opened).toMatchObject({ ref: 'tab-2', app: true })
    vi.useRealTimers()
  })

  it('stays a tab of the app when it did not open, to be tried again there', async () => {
    app([])
    vi.spyOn(tabWays, 'open').mockRejectedValue(fail('browser.tabsFull', { limit: 8 }))
    expect(await newTab(HOST, [], 'New tab', 'example.com')).toMatchObject({ ref: 'tab', app: true })
    expect(takeRefusal('s-1', 'tab')?.code).toBe('browser.tabsFull')
    forgetRefusal('s-1', 'tab')
  })

  it('is on the machine of the session for a chat of no project', async () => {
    app([])
    const open = vi.spyOn(tabWays, 'open').mockResolvedValue('tab')
    expect(await newTab({ session: 's-1', chat: 'chat:c-9' }, [], 'New tab', 'example.com')).toEqual({ kind: 'page', ref: 'tab', title: 'New tab', url: 'example.com' })
    expect(open).toHaveBeenCalledWith('s-1', { url: 'example.com' })
  })
})
