// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenTab, PagePicker, PageState } from '../../../src/browser/live.js'
import { fail, notice, type Notice } from '../../../src/notice/notice.js'
import type { AppTabNews, EvenKeelApp } from '../desktop/bridge.js'
import type { LiveSource } from '../live/connection.js'
import { downloadWays } from '../live/downloadList.js'
import { LiveProvider } from '../live/context.js'
import type { TabWatchOptions } from '../live/tab.js'
import { tabId, type ChatTab } from './chatTabs.js'
import { LiveTab } from './LiveTab.js'
import { ChatPanelOpen } from './useChatPanel.js'
import { askHere, newTab, TabHost, tabWays, type TabHostState } from './liveTabs.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const TAB: ChatTab = { kind: 'page', ref: 'main', title: 'Cart', url: 'http://localhost:4761/cart' }
const HOST: TabHostState = { session: 's-1', chat: 'ABC/ABC-5', onHub: true }
const PAGE: PageState = {
  url: 'http://localhost:4761/cart',
  title: 'Cart — Shop',
  label: null,
  back: true,
  forward: false,
  loading: false,
  driver: null,
  waits: false,
  cursor: null,
  selection: '',
  failed: null,
  picker: null,
  under: null,
  spots: [],
  tabs: [],
}
const LIST: PagePicker = {
  id: 'p-1',
  type: 'select',
  name: 'Colour',
  box: { x: 20, y: 40, width: 200, height: 30 },
  value: '0',
  options: [
    { value: '0', label: 'White', group: null, off: false },
    { value: '2', label: 'Black', group: 'Dark', off: false },
    { value: '3', label: 'Brown', group: 'Dark', off: true },
  ],
  min: '',
  max: '',
  step: '',
}
const DAY: PagePicker = { ...LIST, id: 'p-2', type: 'date', name: null, value: '2026-12-01', options: [], min: '2026-01-01' }
const FRAME = { info: { width: 800, height: 600, scale: 1 }, jpeg: new Uint8Array([1]) }

let host: HTMLElement
let root: Root
/** The address the page's router stands at. */
let at: string
function Where() {
  const { pathname, search } = useLocation()
  at = pathname + search
  return null
}
/** Every watch the tab opened, the last one the live one. */
let watches: { options: TabWatchOptions; input: ReturnType<typeof vi.fn>; retry: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[]
let measured: (() => void)[]
const open = vi.fn<typeof tabWays.open>()
const install = vi.fn<typeof tabWays.install>()
const onTell = vi.fn()
const onRename = vi.fn()
const real = { ...tabWays }

const last = () => watches.at(-1)!
const does = (step: () => unknown) => act(async () => void (await step()))
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === name || each.getAttribute('aria-label') === name)
const press = (name: string) => does(() => button(name)!.click())
let snapshot: { state: unknown; link: string }
const source = { subscribe: () => () => {}, snapshot: () => snapshot, sharedUrl: (session: string, tool: string, index: number) => `/files/${session}/${tool}/${index}` } as unknown as LiveSource
const show = (tab = TAB, at: TabHostState | null = HOST) =>
  act(async () => root.render(createElement(LiveProvider, { source, children: createElement(TabHost.Provider, { value: at }, createElement(LiveTab, { tab, onClose: () => {}, onTell, onRename })) })))
const over = (why: Notice) => does(() => last().options.onState({ at: 'over', notice: why }))
const live = async (page: Partial<PageState> = {}) => {
  await does(() => last().options.onState({ at: 'live' }))
  await does(() => last().options.onPage({ ...PAGE, ...page }))
  await does(() => last().options.onFrame(FRAME))
  // The loader goes out before the picture stands in its place.
  for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
}

beforeEach(() => {
  vi.useFakeTimers()
  snapshot = { state: null, link: 'live' }
  watches = []
  measured = []
  for (const each of [open, install, onTell, onRename]) each.mockReset()
  open.mockResolvedValue('main')
  install.mockResolvedValue({})
  tabWays.watch = (options) => {
    const watch = { options, input: vi.fn(), retry: vi.fn(), close: vi.fn(), give: vi.fn() }
    watches.push(watch)
    return watch
  }
  tabWays.open = open
  tabWays.install = install
  tabWays.mirrors = false
  // The button of the chat's downloads asks by itself; `ChatDownloads.test.ts` is its own.
  vi.spyOn(downloadWays, 'list').mockReturnValue(new Promise(() => {}))
  vi.stubGlobal('ResizeObserver', class {
    constructor(changed: () => void) {
      measured.push(changed)
    }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 600, close() {} }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  host = document.createElement('div')
  document.body.append(host)
  const made = createRoot(host)
  // The menu of a tab leads to the settings: the tab stands under the page's router.
  root = { render: (node) => made.render(createElement(MemoryRouter, null, createElement(Where), node)), unmount: () => made.unmount() }
  at = ''
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(tabWays, real)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.restoreAllMocks()
})

describe('a tab of the session and the desktop app (BTN-2365)', () => {
  const ID = 'agent:ABC/ABC-5/main'
  const move = vi.fn<typeof tabWays.move>()
  let did: unknown[][]
  let tell: { list: (ids: readonly string[]) => void; news: (id: string, news: AppTabNews) => void }

  beforeEach(() => {
    did = []
    move.mockReset().mockResolvedValue({})
    tabWays.move = move
    const note = (name: string) => (...args: unknown[]) => void did.push([name, ...args])
    window.evenKeelApp = {
      can: ['tabs', 'agentTabs'],
      agentTabs: { id: 'app-1', chats: note('chats'), onList: (list: typeof tell.list) => void (tell = { ...tell, list }) },
      tabs: { open: note('open'), input: note('input'), place: note('place'), cover: note('cover'), draw: note('draw'), close: note('close'), sites: async () => [], signOutSites: async () => {}, onNews: (news: typeof tell.news) => void (tell = { ...tell, news }) },
    } as unknown as EvenKeelApp
  })
  afterEach(async () => {
    await does(() => tell.list([]))
    delete window.evenKeelApp
  })
  const page = (more: Partial<PageState> = {}): AppTabNews => ({ kind: 'page', page: { ...PAGE, ...more } as Extract<AppTabNews, { kind: 'page' }>['page'], size: { width: 800, height: 600 } })

  it('shows the site itself once the tab stands in this app, and who drives it', async () => {
    await show()
    await live()
    await does(() => tell.list([ID]))
    expect(last().close).toHaveBeenCalled()
    expect(did.find(([name]) => name === 'open')?.[1]).toMatchObject({ id: ID })
    await does(() => tell.news(ID, page({ driver: 'agent' })))
    expect(find('.native-picture')).not.toBeNull()
    expect(host.textContent).toContain('The agent drives the tab')
    expect(button('Open here')).toBeUndefined()
  })

  it('says that the tab is closed when its session closes it, and stays in the strip', async () => {
    await show()
    await does(() => tell.list([ID]))
    await does(() => tell.news(ID, page()))
    await does(() => tell.news(ID, { kind: 'gone', why: 'closed' }))
    expect(host.textContent).toContain('This tab is closed.')
    await press('Open again')
    expect(open).toHaveBeenCalledWith('s-1', { tab: 'main', url: 'http://localhost:4761/cart' })
  })

  describe('a closed tab the session opened from a file (BTN-2566)', () => {
    const AT: TabHostState = { ...HOST, project: 'p-1' }
    const FILE_URL = `http://${'0f'.repeat(16)}.localhost:4000/a.html`
    const CARD: ChatTab = { kind: 'page', ref: 'main', title: 'main', pageFile: 'out/a.html' }
    const settled = async () => {
      for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    }

    it('opens the file again under its name, on the machine of the session', async () => {
      delete window.evenKeelApp
      await show({ ...CARD, url: FILE_URL }, AT)
      await over(notice('browser.noTab', { name: 'main' }))
      await press('Open again')
      expect(open.mock.calls).toEqual([['s-1', { tab: 'main', file: 'out/a.html' }]])
    })

    it('opens it in the app the person pressed in, from the card and from the closed tab', async () => {
      await show(CARD, AT)
      await does(() => askHere('s-1', 'main'))
      await settled()
      expect(open.mock.calls).toEqual([['s-1', { tab: 'main', file: 'out/a.html', app: 'app-1' }]])
      await does(() => tell.list([ID]))
      await does(() => tell.news(ID, page({ url: FILE_URL })))
      await does(() => tell.news(ID, { kind: 'gone', why: 'closed' }))
      open.mockClear()
      await press('Open again')
      await settled()
      expect(open.mock.calls).toEqual([['s-1', { tab: 'main', file: 'out/a.html', app: 'app-1' }]])
    })

    it('makes no empty tab when nothing is left to open, and says to ask the session', async () => {
      await show({ kind: 'page', ref: 'main', title: 'main' }, AT)
      await over(notice('browser.noTab', { name: 'main' }))
      expect(host.textContent).toContain('This tab is closed.')
      expect(host.textContent).toContain('Ask the session to open the page again.')
      expect(button('Open again')).toBeUndefined()
      await does(() => askHere('s-1', 'main'))
      await settled()
      expect(open).not.toHaveBeenCalled()
    })

    it('opens an empty tab of the person again all the same', async () => {
      delete window.evenKeelApp
      await show({ kind: 'page', ref: 'tab-2', title: 'New tab' }, AT)
      await over(notice('browser.noTab', { name: 'tab-2' }))
      await press('Open again')
      expect(open.mock.calls).toEqual([['s-1', { tab: 'tab-2' }]])
    })
  })

  it('moves a tab of the machine here, and says why it did not', async () => {
    await show()
    await live()
    await press('Open here')
    expect(move).toHaveBeenCalledWith('s-1', 'main', 'app-1')
    await does(() => vi.advanceTimersByTime(6_000))
    move.mockRejectedValue(fail('browser.notMoved', {}))
    await press('Open here')
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    expect(find('.live-tab__failed')?.textContent).toContain('stays on the machine of the session')
  })

  it.each(['captcha', 'blocked'] as const)('puts the move first in the line over a %s page (BTN-2803)', async (wall) => {
    const url = `https://${wall}-here.example.com/`
    await show({ ...TAB, url })
    await live({ url, wall })
    const line = () => [...host.querySelectorAll<HTMLElement>('.live-tab__wall .button')]
    expect(line().map((each) => each.textContent)).toEqual(['Open here', 'Open in browser'])
    expect(line()[0]!.classList).toContain('button--primary')
    await does(() => line()[0]!.click())
    expect(move).toHaveBeenCalledWith('s-1', 'main', 'app-1')
  })

  it('offers no move for a file of the session, whose address ends with its tab', async () => {
    await show({ ...TAB, file: { ref: 'f-1', path: 'a.html' } })
    await live()
    expect(button('Open here')).toBeUndefined()
  })

  it('shows a tab that stands in the app on another computer as any other, and does not offer to move it (BTN-2435)', async () => {
    await show()
    await live()
    await does(() => last().options.onState({ at: 'live', app: true }))
    expect(host.textContent).toContain('Nobody drives the tab')
    expect(button('Open here')).toBeUndefined()
  })

  it('tells calmly of a tab in an app that cannot show it here, and looks again', async () => {
    delete window.evenKeelApp
    await show()
    await over(notice('browser.inApp', { name: 'main' }))
    expect(host.textContent).toContain('This tab stands in the Even Keel app on a computer.')
    expect(find('[role=alert]')).toBeNull()
    await press('Check again')
    expect(last().retry).toHaveBeenCalled()
  })

  describe('the one the person opened (BTN-2473)', () => {
    const AT: TabHostState = { ...HOST, project: 'p-1' }
    const MINE: ChatTab = { ...TAB, app: true }
    const settled = async () => {
      for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    }

    it('opens there again under its name when the app has started anew, once', async () => {
      await show(MINE, AT)
      expect(open.mock.calls).toEqual([['s-1', { tab: 'main', url: TAB.url, app: 'app-1' }]])
      expect(watches).toHaveLength(0)
      await does(() => tell.list([ID]))
      await does(() => tell.news(ID, page()))
      expect(find('.native-picture')).not.toBeNull()
      expect(open).toHaveBeenCalledOnce()
    })

    it('is watched the common way in a browser', async () => {
      delete window.evenKeelApp
      await show(MINE, AT)
      expect(open).not.toHaveBeenCalled()
      expect(watches).toHaveLength(1)
    })

    it('says why it did not open, asks nothing more by itself, and tries again in the app', async () => {
      open.mockRejectedValueOnce(fail('browser.tabsFull', { limit: 8 }))
      const tab = await newTab(AT, [], 'New tab', 'example.com')
      await show(tab, AT)
      await settled()
      expect(open).toHaveBeenCalledOnce()
      open.mockResolvedValue(tab.ref)
      await does(() => find<HTMLButtonElement>('.tab-frame__band button')!.click())
      expect(open).toHaveBeenLastCalledWith('s-1', { tab: tab.ref, url: 'example.com', app: 'app-1' })
    })

    it('leaves the strip when it is closed, as in any browser', async () => {
      const onClose = vi.fn()
      await does(() => root.render(createElement(LiveProvider, { source, children: createElement(TabHost.Provider, { value: AT }, createElement(LiveTab, { tab: MINE, onClose })) })))
      await does(() => tell.list([ID]))
      await does(() => tell.news(ID, page()))
      await does(() => tell.news(ID, { kind: 'gone', why: 'closed' }))
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('becomes a tab of the session when an older app had it as its own', async () => {
      const opened = vi.fn()
      const onClose = vi.fn()
      open.mockResolvedValue('tab-3')
      const old: ChatTab = { kind: 'page', ref: 'app:0f3a', title: 'Inbox', url: 'https://mail.example.com/' }
      await does(() => root.render(createElement(LiveProvider, { source, children: createElement(ChatPanelOpen, { value: opened }, createElement(TabHost.Provider, { value: AT }, createElement(LiveTab, { tab: old, onClose }))) })))
      expect(open).toHaveBeenCalledWith('s-1', { url: 'https://mail.example.com/', app: 'app-1' })
      await does(() => vi.advanceTimersByTime(2_000))
      expect(opened).toHaveBeenCalledWith({ kind: 'page', ref: 'tab-3', app: true, title: 'Inbox', url: 'https://mail.example.com/' })
      expect(onClose).toHaveBeenCalledOnce()
    })
  })

  describe('a press of the person in the app, whoever opened the tab (BTN-2572)', () => {
    const AT: TabHostState = { ...HOST, project: 'p-1' }
    const IN_APP = [['s-1', { tab: 'main', url: TAB.url, app: 'app-1' }]]
    const settled = async () => {
      for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    }

    it('opens a closed tab again in the app', async () => {
      await show(TAB, AT)
      await over(notice('browser.tabClosed', { name: 'main' }))
      await press('Open again')
      await settled()
      expect(open.mock.calls).toEqual([['s-1', { tab: 'main', url: PAGE.url, app: 'app-1' }]])
    })

    it('brings the tab of its card to the app, and leaves it there', async () => {
      await show(TAB, AT)
      await live()
      expect(open).not.toHaveBeenCalled()
      await does(() => askHere('s-1', 'main'))
      expect(open.mock.calls).toEqual(IN_APP)
      await does(() => tell.list([ID]))
      await settled()
      expect(find('.native-picture')).not.toBeNull()
      expect(open).toHaveBeenCalledOnce()
    })

    it('goes on watching a tab that stands in the app on another computer', async () => {
      open.mockRejectedValue(fail('browser.inApp', { name: 'main' }))
      await show(TAB, AT)
      await live()
      await does(() => askHere('s-1', 'main'))
      await settled()
      expect(watches.length).toBeGreaterThan(1)
      expect(find('[role=alert]')).toBeNull()
    })
  })
})

describe('the page drawn from its markup (BTN-2369)', () => {
  const mirror = { head: { doc: 'd1', full: true, width: 800, height: 600, dark: true }, body: new Uint8Array([1]), assets: 'key' }
  const frame = () => find<HTMLIFrameElement>('iframe.live-picture__mirror')
  const asVideo = () => button('Show as video')
  // The choice outlives the panel, so each test has a site of its own.
  let site = ''
  const own = (name: string): ChatTab => ((site = `https://${name}.example.com/`), { ...TAB, url: site })
  const mirrored = async () => {
    await does(() => last().options.onState({ at: 'live' }))
    await does(() => last().options.onPage({ ...PAGE, url: site, selection: 'some text' }))
    // Drawn once the frame says so, which here it never does.
    await does(() => void last().options.onMirror!(mirror))
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
  }
  const settings = () => (window as unknown as { happyDOM: { settings: { enableIframePageLoading: boolean } } }).happyDOM.settings
  beforeEach(() => {
    tabWays.mirrors = true
    // Else happy-dom prints a page of text about every frame it does not load.
    settings().enableIframePageLoading = true
    vi.spyOn(HTMLIFrameElement.prototype, 'src', 'get').mockReturnValue('about:blank')
  })
  afterEach(() => void (settings().enableIframePageLoading = false))

  it('stands in a frame of its own; video is asked for by the button, and the page again by the same one', async () => {
    await show(own('one'))
    await mirrored()
    expect(frame()?.getAttribute('src')).toMatch(/^data:text\/html/)
    expect(find('canvas')).toBeNull()
    expect(asVideo()?.getAttribute('aria-pressed')).toBe('false')
    // The person's own browser copies the text.
    expect(button('Copy the selected text')).toBeUndefined()
    await press('Show as video')
    expect(watches).toHaveLength(2)
    expect(watches[0]!.close).toHaveBeenCalled()
    expect(last().options.onMirror).toBeUndefined()
    await live({ url: site })
    expect(frame()).toBeNull()
    expect(find('canvas')).not.toBeNull()
    expect(asVideo()?.getAttribute('aria-pressed')).toBe('true')
    await press('Show as video')
    expect(last().options.onMirror).toBeDefined()
  })

  it('stays video on the site the person chose it for, in every tab, and on that one alone', async () => {
    await show(own('two'))
    await mirrored()
    await press('Show as video')
    await act(async () => root.render(null))
    await show(own('two'))
    expect(last().options.onMirror).toBeUndefined()
    await act(async () => root.render(null))
    await show(own('three'))
    expect(last().options.onMirror).toBeDefined()
  })

  it('follows the general setting, which the choice for a site goes before, and goes over with the tab to another site (BTN-2480)', async () => {
    snapshot = { state: { config: { shared: { browserVideo: true }, projects: {} }, taskSessions: {} }, link: 'live' }
    await show(own('five'))
    expect(last().options.onMirror).toBeUndefined()
    await live({ url: site })
    await press('Show as video')
    expect(last().options.onMirror).toBeDefined()
    await does(() => last().options.onPage({ ...PAGE, url: 'https://six.example.com/' }))
    expect(last().options.onMirror).toBeUndefined()
    await does(() => last().options.onPage({ ...PAGE, url: site }))
    expect(last().options.onMirror).toBeDefined()
  })

  it.each([
    ['the page cannot be mirrored', () => last().options.onMirror!(null)],
    ['the frame does not start', () => vi.advanceTimersByTime(10_000)],
  ])('is video when %s, and the button brings the page back', async (_, breaks) => {
    await show(own('four'))
    await mirrored()
    await does(breaks)
    expect(last().options.onMirror).toBeUndefined()
    await live({ url: site })
    expect(asVideo()?.getAttribute('aria-pressed')).toBe('true')
    await press('Show as video')
    expect(last().options.onMirror).toBeDefined()
  })
})

describe('a site in the way (BTN-2705)', () => {
  const CAPTCHA = 'asks you to prove you are not a robot'
  const DISTRUSTED = 'may not trust this browser'
  const BLOCKED = 'took this browser for a robot'
  const APP = 'Even Keel app for Windows'
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
  const PHONE = 'Mozilla/5.0 (Linux; Android 15; Mobile)'
  const link = (name: string) => [...host.querySelectorAll<HTMLAnchorElement>('a.button')].find((each) => each.textContent === name)
  const says = () => host.textContent!
  const as = (agent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent)
  // What the person has closed outlives the tab, so each test has a site of its own.
  const own = (name: string): ChatTab => ({ ...TAB, url: `https://${name}.example.com/` })
  const walled = async (name: string, wall: PageState['wall'], tab = own(name), at: TabHostState | null = HOST) => {
    await show(tab, at)
    await live({ url: tab.url!, wall })
    return tab.url!
  }
  /** The ways out the line offers, as they stand; the main one is marked. */
  const exits = () => [...host.querySelectorAll('.live-tab__wall .button')].map((each) => `${each.textContent}${each.classList.contains('button--primary') ? ' *' : ''}`)
  beforeEach(() => void as(WINDOWS))

  describe('over the mirror', () => {
    const settings = () => (window as unknown as { happyDOM: { settings: { enableIframePageLoading: boolean } } }).happyDOM.settings
    beforeEach(() => {
      tabWays.mirrors = true
      settings().enableIframePageLoading = true
      vi.spyOn(HTMLIFrameElement.prototype, 'src', 'get').mockReturnValue('about:blank')
    })
    afterEach(() => void (settings().enableIframePageLoading = false))
    const mirrored = async (url: string, wall: PageState['wall']) => {
      await show({ ...TAB, url })
      await does(() => last().options.onState({ at: 'live' }))
      await does(() => last().options.onPage({ ...PAGE, url, wall, inexact: url }))
      await does(() => void last().options.onMirror!({ head: { doc: 'd1', full: true, width: 800, height: 600, dark: true }, body: new Uint8Array([1]), assets: 'key' }))
      for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    }

    it('puts the app before the video for a captcha, and keeps its line over the video (BTN-2803)', async () => {
      await mirrored('https://wall-mirror.example.com/', 'captcha')
      expect(says()).toContain(CAPTCHA)
      expect(says()).toContain(DISTRUSTED)
      expect(says()).toContain(APP)
      // One line at a time: the captcha is why the mirror is off.
      expect(says()).not.toContain('inaccurately')
      expect(exits()).toEqual(['Get the app *', 'Show video', 'Open in browser'])
      await press('Show video')
      expect(last().options.onMirror).toBeUndefined()
      await live({ url: 'https://wall-mirror.example.com/', wall: 'captcha' })
      expect(says()).toContain(CAPTCHA)
      expect(exits()).toEqual(['Get the app *', 'Open in browser'])
    })

    it('puts the person’s own browser before the video for a captcha elsewhere', async () => {
      as(PHONE)
      await mirrored('https://wall-mirror-phone.example.com/', 'captcha')
      expect(says()).toContain(DISTRUSTED)
      expect(says()).not.toContain(APP)
      expect(exits()).toEqual(['Open in browser *', 'Show video'])
    })
  })

  it('says nothing of a captcha of a tab in the app shown as video: it is answered there', async () => {
    await show(own('wall-away-video'))
    await does(() => last().options.onState({ at: 'live', app: true }))
    await does(() => last().options.onPage({ ...PAGE, url: own('wall-away-video').url!, wall: 'captcha' }))
    await does(() => last().options.onFrame(FRAME))
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    expect(says()).not.toContain(CAPTCHA)
  })

  it('offers the app and the person’s own browser to a person on Windows', async () => {
    const url = await walled('wall-windows', 'blocked')
    expect(says()).toContain(BLOCKED)
    expect(says()).toContain(APP)
    expect(link('Get the app')?.href).toMatch(/\/docs\/desktop\/$/)
    expect(link('Open in browser')?.href).toBe(url)
  })

  it('says nothing of the app elsewhere', async () => {
    as(PHONE)
    await walled('wall-phone', 'blocked')
    expect(says()).toContain(BLOCKED)
    expect(says()).not.toContain(APP)
    expect(link('Get the app')).toBeUndefined()
    expect(link('Open in browser')).toBeDefined()
  })

  it('offers no app for a tab that stands in it already', async () => {
    await show(own('wall-away'))
    await does(() => last().options.onState({ at: 'live', app: true }))
    await does(() => last().options.onPage({ ...PAGE, url: own('wall-away').url!, wall: 'blocked' }))
    await does(() => last().options.onFrame(FRAME))
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    expect(says()).toContain(BLOCKED)
    expect(link('Get the app')).toBeUndefined()
  })

  it('offers no way to open an address that opens only on the machine of the tab', async () => {
    await walled('wall-far', 'blocked', TAB, { ...HOST, onHub: false })
    expect(says()).toContain(BLOCKED)
    expect(link('Open in browser')).toBeUndefined()
  })

  it('stays closed on the site the person closed it on, and goes by itself from a page with no wall', async () => {
    const url = await walled('wall-close', 'blocked')
    await press('Close')
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    expect(says()).not.toContain(BLOCKED)
    await does(() => last().options.onPage({ ...PAGE, url: `${url}other`, wall: 'blocked' }))
    expect(says()).not.toContain(BLOCKED)
    await does(() => last().options.onPage({ ...PAGE, url: 'https://wall-next.example.com/', wall: 'blocked' }))
    expect(says()).toContain(BLOCKED)
    await does(() => last().options.onPage({ ...PAGE, url: 'https://wall-next.example.com/a' }))
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
    expect(says()).not.toContain(BLOCKED)
  })
})

describe('what the browser opens outside the picture (BTN-2316)', () => {
  const options = () => [...host.querySelectorAll<HTMLElement>('[role=option]')]
  const picks = () => last().input.mock.calls.map(([input]) => input).filter((input) => input.kind === 'pick')
  const key = (name: string) => does(() => find('[role=listbox]')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })))

  it('draws the open list of the page, and gives the option pressed', async () => {
    await show()
    await live({ picker: LIST })
    expect(find('[role=listbox]')?.getAttribute('aria-label')).toBe('Colour')
    expect(options().map((option) => [option.textContent, option.getAttribute('aria-selected'), option.getAttribute('aria-disabled')])).toEqual([
      ['White', 'true', null],
      ['Black', 'false', null],
      ['Brown', 'false', 'true'],
    ])
    expect(find('.select__group')?.textContent).toBe('Dark')
    await does(() => options()[2]!.click())
    expect(picks()).toEqual([])
    await does(() => options()[1]!.click())
    expect(picks()).toEqual([{ kind: 'pick', id: 'p-1', value: '2' }])
    expect(find('[role=listbox]')).toBeNull()
  })

  it('takes the keyboard for the list, and gives it back to the page', async () => {
    await show()
    await live({ picker: LIST })
    expect(document.activeElement).toBe(find('[role=listbox]'))
    await key('b')
    await key('Enter')
    expect(picks()).toEqual([{ kind: 'pick', id: 'p-1', value: '2' }])
    expect(document.activeElement).toBe(find('textarea'))
  })

  it.each([
    ['Escape', () => key('Escape')],
    ['a press beside it', () => does(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))],
  ])('closes the list with nothing picked by %s', async (_, close) => {
    await show()
    await live({ picker: LIST })
    await close()
    expect(picks()).toEqual([{ kind: 'pick', id: 'p-1', value: null }])
    expect(find('[role=listbox]')).toBeNull()
  })

  it('goes with the list of the page', async () => {
    await show()
    await live({ picker: LIST })
    await does(() => last().options.onPage(PAGE))
    expect(find('[role=listbox]')).toBeNull()
    expect(picks()).toEqual([])
  })

  it('leaves the wheel over the list to the list', async () => {
    await show()
    await live({ picker: LIST })
    const wheel = (selector: string) => does(() => find(selector)!.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true })))
    const wheels = () => last().input.mock.calls.filter(([input]) => input.kind === 'wheel').length
    await wheel('[role=option]')
    expect(wheels()).toBe(0)
    await wheel('canvas')
    expect(wheels()).toBe(1)
  })

  describe('the suggestions of a field (BTN-2317)', () => {
    const CITY: PagePicker = {
      ...LIST,
      id: 'p-3',
      type: 'datalist',
      name: 'City',
      value: '',
      options: [
        { value: 'Berlin', label: 'Berlin', note: 'Germany', group: null, off: false },
        { value: 'Bern', label: 'Bern', group: null, off: false },
      ],
    }
    const field = () => find<HTMLTextAreaElement>('textarea')!
    const type = (name: string, init: KeyboardEventInit = {}) => does(() => field().dispatchEvent(new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true, ...init })))
    const keys = () => last().input.mock.calls.map(([input]) => input).filter((input) => input.kind === 'key').map((input) => input.key)
    const active = () => options().find((option) => option.dataset.active === 'true')?.id
    const opens = async () => {
      await show()
      await live()
      await does(() => field().focus())
      await does(() => last().options.onPage({ ...PAGE, picker: CITY }))
    }

    it('shows them and leaves the keyboard with the page', async () => {
      await opens()
      expect(find('[role=listbox]')?.getAttribute('aria-label')).toBe('City')
      expect(options().map((option) => [...option.children].map((part) => part.textContent))).toEqual([['Berlin', 'Germany'], ['Bern']])
      expect(find('.live-tab__over input')).toBeNull()
      expect(document.activeElement).toBe(field())
      for (const name of ['e', 'Enter', 'Tab', 'ArrowLeft']) await type(name)
      expect(keys()).toEqual(['e', 'Enter', 'Tab', 'ArrowLeft'])
      expect(picks()).toEqual([])
    })

    it('takes the arrows and Enter on an option', async () => {
      await opens()
      await type('ArrowDown')
      await type('ArrowDown')
      expect(field().getAttribute('aria-activedescendant')).toBe(options()[1]!.id)
      await type('Enter')
      expect(picks()).toEqual([{ kind: 'pick', id: 'p-3', value: 'Bern' }])
      expect(keys()).toEqual([])
      expect(find('[role=listbox]')).toBeNull()
      expect(field().hasAttribute('aria-activedescendant')).toBe(false)
      await type('ArrowDown')
      expect(keys()).toEqual(['ArrowDown'])
    })

    it('stands on no option once the typing changes them, but on the same one while they stay', async () => {
      await opens()
      await type('ArrowDown')
      await does(() => last().options.onPage({ ...PAGE, title: 'Two', picker: structuredClone(CITY) }))
      expect(active()).toBe(options()[0]!.id)
      await does(() => last().options.onPage({ ...PAGE, picker: { ...CITY, options: CITY.options.slice(1) } }))
      expect(active()).toBeUndefined()
      expect(options()).toHaveLength(1)
    })

    it('gives the pressed one', async () => {
      await opens()
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      await does(() => options()[0]!.dispatchEvent(down))
      expect(down.defaultPrevented).toBe(true)
      await does(() => options()[0]!.click())
      expect(picks()).toEqual([{ kind: 'pick', id: 'p-3', value: 'Berlin' }])
      expect(document.activeElement).toBe(field())
    })

    it.each([
      ['Escape', () => type('Escape')],
      ['a press beside the picture', () => does(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))],
      ['the keyboard gone elsewhere', () => does(() => field().blur())],
    ])('closes with nothing picked by %s', async (_, close) => {
      await opens()
      await close()
      expect(picks()).toEqual([{ kind: 'pick', id: 'p-3', value: null }])
      expect(keys()).toEqual([])
      expect(find('[role=listbox]')).toBeNull()
    })

    it('leaves a press on the picture to the page', async () => {
      await opens()
      await does(() => find('canvas')!.dispatchEvent(new Event('pointerdown', { bubbles: true })))
      expect(picks()).toEqual([])
      expect(find('[role=listbox]')).not.toBeNull()
    })
  })

  it("asks for a date in a field of the person's own browser", async () => {
    await show()
    await live({ picker: DAY })
    const field = find<HTMLInputElement>('.live-tab__over input')!
    expect([field.type, field.value, field.min]).toEqual(['date', '2026-12-01', '2026-01-01'])
    await does(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '2026-12-24')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await press('Choose')
    expect(picks()).toEqual([{ kind: 'pick', id: 'p-2', value: '2026-12-24' }])
  })
})

describe('the row over the page (BTN-2701)', () => {
  const menu = async () => {
    await does(() => find<HTMLButtonElement>('[aria-haspopup="menu"]')!.click())
    return [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  }

  it('has bare icons for the modes, with their keys in the tip', async () => {
    await show()
    await live()
    for (const name of ['Element', 'Area']) expect(button(name)!.textContent).toBe('')
  })

  it('opens the address in the browser from the menu at its end', async () => {
    await show()
    await live()
    expect(find('a[target="_blank"]')).toBeNull()
    const [open, ...more] = await menu()
    expect(more.map((each) => each.textContent)).toEqual(['Site data…', 'Browser settings…'])
    expect([open!.textContent, open!.getAttribute('href')]).toEqual(['Open in your browser', PAGE.url])
  })

  it("opens the browser's section of the settings from that menu", async () => {
    await show()
    await live()
    const [, , settings] = await menu()
    await does(() => settings!.click())
    expect(at).toBe('/settings?setting=browser')
  })

  it('greys that line with the reason when the address does not open from here', async () => {
    await show(TAB, { ...HOST, onHub: false })
    await live()
    const [open] = await menu()
    expect(open!.getAttribute('aria-disabled')).toBe('true')
    expect(open!.textContent).toContain('Only the machine this tab is on can open this address')
  })
})

describe('the live tab (BTN-2221)', () => {
  it('waits for the first picture, then shows it with its address and title', async () => {
    await show()
    expect(last().options).toMatchObject({ session: 's-1', tab: 'main' })
    expect(find('canvas')).toBeNull()
    await live()
    expect(find('canvas')).not.toBeNull()
    expect(find<HTMLInputElement>('.live-tools__address input')?.value).toBe(PAGE.url)
    expect(onTell).toHaveBeenLastCalledWith({ title: PAGE.title, url: PAGE.url })
  })

  it('names the size the page has, which another window on the same tab may have set', async () => {
    const size = () => find('.live-foot__size')?.textContent
    await show()
    await live()
    expect(size()).toBe('800×600')
    await does(() => last().options.onFrame({ ...FRAME, info: { width: 390, height: 714.4, scale: 1 } }))
    expect(size()).toBe('390×714')
  })

  it("tells the page the size of its box once it stands still", async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(700)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
    await show()
    await does(() => {
      for (const changed of measured) changed()
      vi.advanceTimersByTime(1_000)
    })
    expect(last().input).toHaveBeenCalledWith({ kind: 'size', width: 700, height: 500 })
  })

  it('closes its stream with another tab on view and with the panel closed', async () => {
    await show()
    const first = last()
    await show({ ...TAB, ref: 'shop' })
    expect(first.close).toHaveBeenCalledOnce()
    expect(last().options.tab).toBe('shop')
    await act(async () => root.render(null))
    expect(last().close).toHaveBeenCalledOnce()
  })

  it('goes where the person says, and back; what cannot be done sends nothing', async () => {
    await show()
    await live()
    const field = find<HTMLInputElement>('.live-tools__address input')!
    await does(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, ' localhost:3000 ')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await does(() => find('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    await press('Back')
    await press('Forward')
    await press('Reload the page')
    expect(last().input.mock.calls.map(([input]) => input)).toEqual([{ kind: 'url', url: 'localhost:3000' }, { kind: 'go', to: 'back' }, { kind: 'go', to: 'reload' }])
  })

  it('says who drives it', async () => {
    await show()
    await live()
    const now = () => find('.live-foot')?.dataset.now
    expect(now()).toBe('none')
    await does(() => last().options.onPage({ ...PAGE, driver: 'agent' }))
    expect(now()).toBe('agent')
    await does(() => last().options.onPage({ ...PAGE, driver: 'person' }))
    expect(now()).toBe('person')
    await does(() => last().options.onPage({ ...PAGE, driver: 'person', waits: true }))
    expect(now()).toBe('waits')
    await does(() => last().options.onState({ at: 'lost' }))
    expect(now()).toBe('lost')
    expect(find('canvas')).not.toBeNull()
  })

  it('says that the agent waits for an answer, a secret too, while the line is there', async () => {
    const card = { id: 'c-1', project: 'ABC', task: 'ABC-5', chat: null, tab: 'main', site: 'shop.example.com', kind: 'secret', address: 'https://shop.example.com/login' }
    snapshot = { state: { browserConsents: [card] }, link: 'live' }
    await show()
    await live({ driver: 'agent' })
    expect(find('.live-foot')?.dataset.now).toBe('asks')
    expect(find('.live-foot')?.textContent).toContain('The agent waits for your answer')
    await does(() => last().options.onState({ at: 'lost' }))
    expect(find('.live-foot')?.dataset.now).toBe('lost')
    await show({ ...TAB, ref: 'second' })
    await live({ driver: 'agent' })
    expect(find('.live-foot')?.dataset.now).toBe('agent')
  })

  it("draws the agent's cursor with what it does, never while the person drives", async () => {
    const cursor = { x: 100, y: 50, act: 'click', name: 'Pay', n: 1 }
    await show()
    await live({ driver: 'agent', cursor })
    expect(find('.agent-cursor__label')?.textContent).toBe('Pressing “Pay”')
    await does(() => last().options.onPage({ ...PAGE, driver: 'person', cursor }))
    expect(find('.agent-cursor')).toBeNull()
  })

  it('gives its name away only while it can take one', async () => {
    await show()
    expect(onRename).toHaveBeenLastCalledWith(null)
    await live()
    onRename.mock.lastCall![0]('Shop')
    expect(last().input).toHaveBeenCalledWith({ kind: 'name', name: 'Shop' })
    await does(() => last().options.onState({ at: 'lost' }))
    expect(onRename).toHaveBeenLastCalledWith(null)
  })

  it.each(['browser.noTab', 'browser.tabClosed', 'browser.tabCrashed'] as const)('opens again at its address after %s', async (code) => {
    await show()
    await live()
    await over(notice(code, { name: 'main' }))
    expect(find('canvas')).toBeNull()
    await press('Open again')
    expect(open).toHaveBeenCalledWith('s-1', { tab: 'main', url: PAGE.url })
    expect(watches).toHaveLength(2)
    await live()
    expect(find('canvas')).not.toBeNull()
  })

  it('installs the browser and opens by itself once it is there', async () => {
    const missing = (cause?: Notice) => fail('browser.noEngine', {}, cause === undefined ? {} : { cause })
    await show()
    await over(missing().notice)
    expect(host.textContent).toContain('There is no browser on the machine of this session yet.')
    open.mockRejectedValueOnce(missing(notice('browser.installing', {})))
    await press('Install the browser')
    expect(install).toHaveBeenCalledWith('s-1')
    await does(() => vi.advanceTimersByTime(5_000))
    expect(button('Installing the browser…')?.disabled).toBe(true)
    expect(watches).toHaveLength(1)
    await does(() => vi.advanceTimersByTime(5_000))
    expect(watches).toHaveLength(2)
    await live()
    expect(find('canvas')).not.toBeNull()
  })

  it('says why no browser can be installed', async () => {
    await show()
    await over(notice('browser.noEngine', {}, { cause: notice('browser.offline', {}) }))
    expect(host.textContent).toContain('the machine cannot reach cdn.playwright.dev')
  })

  it('says Even Keel is restarting in place of the picture, until a new one comes (BTN-2592)', async () => {
    const said = 'Even Keel on this computer is restarting…'
    await show()
    await live()
    await does(() => last().options.onState({ at: 'restarting' }))
    expect(host.textContent).toContain(said)
    expect(button('Open again')).toBeUndefined()
    await does(() => last().options.onState({ at: 'live' }))
    expect(host.textContent).not.toContain('This tab is closed.')
    await live()
    expect(host.textContent).not.toContain(said)
    expect(find('canvas')).not.toBeNull()
  })

  it('tries again when its machine is away', async () => {
    await show()
    await over(notice('browser.machineOffline', { name: 'laptop' }))
    expect(host.textContent).toContain('laptop')
    await does(() => find<HTMLButtonElement>('.tab-frame__band button')!.click())
    expect(last().retry).toHaveBeenCalledOnce()
  })

  it('watches nothing while a new tab did not open, says why, and tries again with its address', async () => {
    open.mockRejectedValueOnce(fail('browser.machineOld', { name: 'laptop' }))
    const tab = await newTab(HOST, [], 'New tab', 'example.com')
    await show(tab)
    expect(watches).toHaveLength(0)
    expect(host.textContent).toContain('laptop')
    await does(() => find<HTMLButtonElement>('.tab-frame__band button')!.click())
    expect(open).toHaveBeenLastCalledWith('s-1', { tab: tab.ref, url: 'example.com' })
    expect(watches).toHaveLength(1)
  })

  it('is closed for good in a transcript only read', async () => {
    await show(TAB, null)
    expect(watches).toHaveLength(0)
    expect(button('Open again')).toBeUndefined()
  })
})

describe('the tabs its page opens (BTN-2390)', () => {
  /** The strip, by the names of its tabs. */
  let there: Set<string>
  const opened = vi.fn<(tab: ChatTab) => void>()
  const added = vi.fn<(tab: ChatTab) => void>((tab) => void there.add(tabId(tab)))
  let ids = 0
  const popup = (opener: OpenTab['opener'], over: Partial<OpenTab> = {}): OpenTab => ({ id: `id-${++ids}`, name: 'popup-1', opener, label: null, url: 'https://claude.ai/login', ...over })
  const MAIN: OpenTab = { id: 'id-main', name: 'main', opener: null, label: null, url: PAGE.url }
  const inStrip = () =>
    act(async () =>
      root.render(
        createElement(LiveProvider, {
          source,
          children: createElement(ChatPanelOpen.Provider, { value: opened }, createElement(TabHost.Provider, { value: HOST }, createElement(LiveTab, { tab: TAB, onClose: () => {}, strip: { has: (id) => there.has(id), add: added } }))),
        }),
      ),
    )
  const tells = (page: Partial<PageState>) => does(() => last().options.onPage({ ...PAGE, ...page }))

  beforeEach(async () => {
    there = new Set([tabId(TAB)])
    opened.mockReset()
    added.mockClear()
    await inStrip()
  })

  it('goes to the one a press of the person opened, once', async () => {
    await live({ tabs: [MAIN] })
    const tab = popup('person')
    await tells({ tabs: [MAIN, tab] })
    await tells({ tabs: [MAIN, tab], loading: true })
    expect(opened.mock.calls).toEqual([[{ kind: 'page', ref: 'popup-1', title: 'claude.ai', url: tab.url }]])
    expect(added).not.toHaveBeenCalled()
  })

  it('only adds the one a step of the agent opened', async () => {
    await live({ tabs: [MAIN] })
    await tells({ tabs: [MAIN, popup('agent', { url: 'about:blank' })] })
    expect(added.mock.calls).toEqual([[{ kind: 'page', ref: 'popup-1', title: 'New tab' }]])
    expect(opened).not.toHaveBeenCalled()
  })

  it('only adds what was open before it was watched, and none that no page opened', async () => {
    await live({ tabs: [MAIN, popup('person'), popup(null, { name: 'docs' })] })
    expect(added.mock.calls.map(([tab]) => tab.ref)).toEqual(['popup-1'])
    expect(opened).not.toHaveBeenCalled()
  })

  it('does not bring back one closed in the strip while the browser still has it', async () => {
    await live({ tabs: [MAIN] })
    const tabs = [MAIN, popup('person')]
    await tells({ tabs })
    await act(async () => root.render(null))
    await inStrip()
    await live({ tabs })
    expect(opened).toHaveBeenCalledOnce()
    expect(added).not.toHaveBeenCalled()
  })

  it('goes to a new one of a name given before', async () => {
    await live({ tabs: [MAIN] })
    await tells({ tabs: [MAIN, popup('person')] })
    await tells({ tabs: [MAIN] })
    await tells({ tabs: [MAIN, popup('person')] })
    expect(opened).toHaveBeenCalledTimes(2)
  })

  it('at the limit says so and brings the tabs the strip does not show', async () => {
    const failed = notice('browser.popupFull', { limit: 8 })
    const docs = popup(null, { name: 'docs', url: 'https://docs.example.com/' })
    await live({ tabs: [MAIN, docs], failed })
    expect(find('.live-tab__failed')?.textContent).toContain('8 tabs open')
    await press('Show the open tabs')
    expect(added.mock.calls).toEqual([[{ kind: 'page', ref: 'docs', title: 'docs', url: docs.url }]])
    expect(opened).not.toHaveBeenCalled()
    await inStrip()
    expect(find('.live-tab__failed')).not.toBeNull()
    expect(button('Show the open tabs')).toBeUndefined()
  })
})

describe('a tab of an HTML file of the chat (BTN-2217)', () => {
  const FILE_TAB: ChatTab = { kind: 'page', ref: 'report', title: 'report.html', file: { ref: 'shared/s-1/call-1/0/report.html', path: '/srv/repo/report.html' } }
  const SITE = 'http://f-1.localhost:4900/report.html'
  const asked = vi.fn<typeof fetch>()
  const link = () => find<HTMLAnchorElement>('a[download]')
  const settle = async () => {
    for (let phase = 0; phase < 3; phase++) await does(() => vi.advanceTimersByTime(1_000))
  }
  beforeEach(() => {
    asked.mockReset()
    asked.mockImplementation(async () => new Response('<h1>Report</h1>'))
    vi.stubGlobal('fetch', asked)
  })

  it('has the switch of its look and the download in place of the address', async () => {
    await show(FILE_TAB)
    await live({ url: SITE })
    expect(find('.live-tools__address')).toBeNull()
    expect(link()?.getAttribute('href')).toBe('/files/s-1/call-1/0')
    expect(link()?.getAttribute('download')).toBe('report.html')
    expect(asked).not.toHaveBeenCalled()
  })

  it("is called by the file's name until a person names it", async () => {
    await show(FILE_TAB)
    await live({ url: SITE })
    expect(onTell).toHaveBeenLastCalledWith({ title: 'report.html', url: SITE })
    await live({ url: SITE, label: 'Numbers' })
    expect(onTell).toHaveBeenLastCalledWith({ title: 'Numbers', url: SITE })
  })

  it('shows the source over the same picture and leaves that picture as it was', async () => {
    await show(FILE_TAB)
    await live({ url: SITE })
    const picture = find('canvas')
    await press('Source')
    expect(find('canvas')).toBe(picture)
    await settle()
    expect(find('.file-view__over .file-view__lines')?.textContent).toBe('<h1>Report</h1>')
    // Without its foot the box would grow, and the page would take the new size.
    expect(find('.live-foot')).not.toBeNull()
    await press('Preview')
    expect(find('.file-view__over')).toBeNull()
    expect(find('canvas')).toBe(picture)
    expect(picture).not.toBeNull()
  })

  it('has its picture when the first one came under the source', async () => {
    await show(FILE_TAB)
    await press('Source')
    await live({ url: SITE })
    await press('Preview')
    expect(find('canvas')).not.toBeNull()
  })

  it('says over the picture that the file is gone', async () => {
    asked.mockImplementation(async () => new Response(null, { status: 404 }))
    await show(FILE_TAB)
    await live({ url: SITE })
    await press('Source')
    await settle()
    expect(find('.file-view__over .tab-frame__gone')).not.toBeNull()
  })

  it('is a page as any other once it went to another address', async () => {
    await show(FILE_TAB)
    await live({ url: 'http://localhost:4761/cart' })
    expect(find('.live-tools__address')).not.toBeNull()
    expect(link()).toBeNull()
  })

  it('is a page by its own title once a link led it to another file of the folder (BTN-2813)', async () => {
    await show(FILE_TAB)
    await live({ url: SITE })
    const beside = 'http://f-1.localhost:4900/details.html'
    await live({ url: beside, title: 'Details' })
    expect(link()).toBeNull()
    expect(onTell).toHaveBeenLastCalledWith({ title: 'Details', url: beside })
  })

  it("opens again by the file's path, in the tab the browser gives it", async () => {
    const opened = vi.fn()
    const closed = vi.fn()
    open.mockResolvedValue('report-2')
    await act(async () =>
      root.render(createElement(LiveProvider, { source, children: createElement(TabHost.Provider, { value: HOST }, createElement(ChatPanelOpen.Provider, { value: opened }, createElement(LiveTab, { tab: FILE_TAB, onClose: closed, onTell, onRename }))) })),
    )
    await over(notice('browser.noTab', { name: 'report' }))
    await press('Open again')
    expect(open).toHaveBeenCalledWith('s-1', { file: '/srv/repo/report.html' })
    expect(opened).toHaveBeenCalledWith({ ...FILE_TAB, ref: 'report-2' })
    expect(closed).toHaveBeenCalledOnce()
  })
})
