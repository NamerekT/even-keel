import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import { forgetRefusal, newTab, opensHere, shownAddress, tabTitle, tabWays, takeRefusal } from './liveTabs.js'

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

  it("never shows the name of the desktop app's own tab", () => {
    expect(tabTitle('app:0f3a', page)).toBe('Shop')
    expect(tabTitle('app:0f3a', null)).toBeNull()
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
  it('names a tab that did not open apart from those there and keeps the reason', async () => {
    vi.spyOn(tabWays, 'open').mockRejectedValue(fail('browser.tabsFull', { limit: 8 }))
    const there = ['tab', 'tab-2', 'main'].map((ref) => ({ kind: 'page' as const, ref, title: ref }))
    expect(await newTab('s-1', there, 'New tab', 'example.com')).toEqual({ kind: 'page', ref: 'tab-3', title: 'New tab', url: 'example.com' })
    expect(takeRefusal('s-1', 'tab-3')?.code).toBe('browser.tabsFull')
    forgetRefusal('s-1', 'tab-3')
    expect(takeRefusal('s-1', 'tab-3')).toBeNull()
  })

  it('opens the address it was given under the name the machine gave (BTN-2382)', async () => {
    const open = vi.spyOn(tabWays, 'open').mockResolvedValue('tab-4')
    expect(await newTab('s-1', [], 'New tab', 'example.com')).toMatchObject({ ref: 'tab-4', url: 'example.com' })
    expect(open).toHaveBeenCalledWith('s-1', { url: 'example.com' })
  })

  it('makes one of the desktop app where the app can and the project is known', async () => {
    const open = vi.spyOn(tabWays, 'open').mockResolvedValue('tab-5')
    vi.stubGlobal('window', { evenKeelApp: { can: ['notify', 'tabs'], tabs: {} } })
    expect(await newTab('s-1', [], 'New tab', 'example.com', 'p-1')).toMatchObject({ ref: expect.stringMatching(/^app:/), url: 'example.com' })
    expect(open).not.toHaveBeenCalled()
    expect(await newTab('s-1', [], 'New tab', 'example.com')).toMatchObject({ ref: 'tab-5' })
    vi.stubGlobal('window', { evenKeelApp: { can: ['notify'] } })
    expect(await newTab('s-1', [], 'New tab', 'example.com', 'p-1')).toMatchObject({ ref: 'tab-5' })
  })
})
