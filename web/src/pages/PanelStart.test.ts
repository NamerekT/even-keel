// @vitest-environment happy-dom
import { act, createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail, notice, type Notice } from '../../../src/notice/notice.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import { LiveProvider } from '../live/context.js'
import type { LiveSource } from '../live/connection.js'
import type { Draft } from './chatDraft.js'
import { ChatFrame, PanelToggle } from './ChatSidePanel.js'
import { ChatFiles, sentFile, sharedFile, type ChatFilesState } from './feedFiles.js'
import { FileTab } from './FileTab.js'
import { TabHost, tabWays, type TabHostState } from './liveTabs.js'
import { MediaTab } from './MediaTab.js'
import { PanelStartContext } from './startFiles.js'
import { transcriptMedia } from './transcriptMedia.js'
import { useChatDraft } from './useChatDraft.js'
import { tabViews, useChatPanel, type ChatPanelState } from './useChatPanel.js'
import { useOpenFile } from './useOpenFile.js'
import { useSentTabs } from './useSentTabs.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('./chatDraft.js', async (original) => ({
  ...(await original<typeof import('./chatDraft.js')>()),
  readDraft: async () => null,
  writeDraft: async () => {},
}))

const at = '2026-12-24T10:00:00.000Z'
const INBOX = 'C:\\repo\\.temp\\inbox\\'
const words = t.session.chat.beside.start
const HOST: TabHostState = { session: 's-1', chat: 'ABC/ABC-5', project: 'p-1', onHub: true }
const urls = {
  sharedUrl: (session: string, tool: string, index: number) => `/s/${session}/${tool}/${index}`,
  sentFileUrl: (session: string, name: string) => `/f/${session}/${encodeURIComponent(name)}`,
  imageUrl: (session: string, tool: string, index: number) => `/i/${session}/${tool}/${index}`,
}

let host: HTMLElement
let root: Root
let panel: ChatPanelState
let draft: ReturnType<typeof useChatDraft>
let task = 0
let state: unknown
const command = vi.fn(async () => {})
const open = vi.fn<typeof tabWays.open>()
const install = vi.fn<typeof tabWays.install>()
const ways = { ...tabWays }

/** The browser's package in the project of the chat. */
const packages = (enabled: boolean, problem?: Notice) => ({
  packages: {
    marketplace: { name: 'even-keel' },
    packages: [{ name: 'browser@even-keel', removed: false }],
    projects: { 'p-1': { cells: { 'browser@even-keel': { enabled, problems: problem === undefined ? [] : [{ kind: 'browser', notice: problem }] } } } },
  },
})

interface Props {
  lines?: FeedLine[]
  tabHost?: TabHostState | null
  own?: Record<string, boolean>
  chat?: string
  /** `false` — a chat that is only read. */
  starts?: boolean
  narrow?: boolean
}

function Window({ lines = [], tabHost = HOST, own, chat = 'ABC/ABC-5', starts = true, narrow = false }: Props) {
  panel = useChatPanel(chat, narrow, starts)
  draft = useChatDraft({ project: 'p-1', task: `T-${task}` }, 's-1')
  const media = useMemo(() => transcriptMedia(lines, { image: (tool, index) => urls.imageUrl('s-1', tool, index), file: (name) => urls.sentFileUrl('s-1', name), shared: (tool, index) => urls.sharedUrl('s-1', tool, index), holder: () => 's-1' }, 'picture'), [lines])
  const open = useOpenFile(panel)
  const files = useMemo<ChatFilesState>(() => ({ sent: (path) => sentFile(path, 's-1', urls), shared: (share, tool, index) => sharedFile(share, tool, index, 's-1', urls), open }), [open])
  useSentTabs(panel, { session: 's-1', lines, media, files })
  const start = { lines, media, files, attach: draft.attach, refuse: draft.refuse, ...(own !== undefined && { packages: own }) }
  const chatBox = createElement('header', { className: 'panel__head' }, createElement(PanelToggle, { panel, narrow }))
  const frame = createElement(ChatFrame, { panel, narrow, onClose: () => {}, children: chatBox })
  return createElement(TabHost.Provider, { value: tabHost }, createElement(ChatFiles.Provider, { value: files }, createElement(PanelStartContext.Provider, { value: start }, frame)))
}

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)))
const show = async (props: Props = {}) => {
  const snapshot = { state, link: 'live' }
  const source = { subscribe: () => () => {}, snapshot: () => snapshot, command, ...urls } as unknown as LiveSource
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(Window, props) })))
  await settle()
}
const does = async (step: () => void) => {
  await act(async () => step())
  await settle()
}
const find = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)
const toggle = () => does(() => find<HTMLButtonElement>('.chat__panel-toggle')!.click())
const address = () => find<HTMLInputElement>('.panel-start__address input')
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.panel-start button')].find((each) => each.textContent === name)
const listed = () => [...host.querySelectorAll('.panel-start__name')].map((each) => each.textContent)
const titles = () => panel.tabs.map(({ title }) => title)
const type = (text: string) =>
  does(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(address()!, text)
    address()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
const submit = () => does(() => address()!.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
const pick = (...files: File[]) =>
  does(() => {
    const input = find<HTMLInputElement>('.panel-start input[type=file]')!
    Object.defineProperty(input, 'files', { configurable: true, value: files })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
const notes = () => new File(['All green.'], 'notes.txt', { type: 'text/plain' })
const shot = () => new File(['png'], 'shot.png', { type: 'image/png' })
const sent = (...files: string[]): FeedLine => ({ kind: 'prompt', at, text: 'Look', files })

beforeEach(() => {
  task++
  state = null
  localStorage.clear()
  for (const mock of [command, open, install]) mock.mockReset()
  Object.assign(tabWays, { open, install })
  open.mockResolvedValue('tab-2')
  install.mockResolvedValue({})
  vi.stubGlobal('fetch', vi.fn(async () => new Response('From the service.')))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  tabViews.page = ({ tab }) => createElement('p', { className: 'view' }, tab.ref)
  tabViews.file = FileTab
  tabViews.media = MediaTab
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  for (const kind of ['page', 'file', 'media'] as const) delete tabViews[kind]
  Object.assign(tabWays, ways)
})

describe('the panel opened by hand (BTN-2382)', () => {
  it('opens and shuts empty by the button of a chat without tabs, its address in focus, and stays so after a reload', async () => {
    await show()
    expect(find('.side-panel')).toBeNull()
    await toggle()
    expect(find('.side-panel__title')?.textContent).toBe(words.title)
    expect(find('[role=tab]')).toBeNull()
    expect(document.activeElement).toBe(address())
    await act(async () => root.unmount())
    root = createRoot(host)
    await show()
    expect(find('.panel-start')).not.toBeNull()
    await toggle()
    expect(find('.chat__panel-toggle')?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => root.unmount())
    root = createRoot(host)
    await show()
    expect(find('.side-panel')).toBeNull()
  })

  it('is shut by its last tab, and opens empty again after it', async () => {
    await show()
    await does(() => panel.open({ kind: 'page', ref: 'main', title: 'Shop' }))
    await does(() => panel.close('page:main'))
    expect(panel.shown).toBe(false)
    await toggle()
    expect(find('.panel-start')).not.toBeNull()
  })

  it('asks for the browser only once the address is given, and shows it in a tab', async () => {
    await show()
    await toggle()
    await type('   ')
    await submit()
    expect(open).not.toHaveBeenCalled()
    await type(' localhost:4761 ')
    await submit()
    expect(open.mock.calls).toEqual([['s-1', { url: 'localhost:4761' }]])
    expect(panel.tabs).toEqual([{ kind: 'page', ref: 'tab-2', title: 'New tab', url: 'localhost:4761' }])
    expect(find('.view')?.textContent).toBe('tab-2')
  })

  it('opens no tab in the chat shown meanwhile', async () => {
    let answer = (_name: string) => {}
    open.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await show()
    await toggle()
    await type('example.com')
    await submit()
    await show({ chat: 'ABC/ABC-6' })
    await does(() => answer('tab-2'))
    expect([panel.chat, panel.tabs]).toEqual(['ABC/ABC-6', []])
  })
})

describe('the site of the start screen', () => {
  it('has the offer in place of the address while the package is off, unless the chat has it on its own', async () => {
    state = packages(false)
    await show()
    await toggle()
    expect(address()).toBeNull()
    expect(host.textContent).toContain(words.noBrowser)
    expect(find('.panel-start .tag')?.textContent).toBe(t.packages.preview)
    await does(() => button(t.session.browserOffer.turnOn)!.click())
    expect(command).toHaveBeenCalledWith('packages/project', { project: 'p-1', name: 'browser@even-keel', choice: 'on' })
    expect(button(words.fromComputer)).toBeDefined()
    await show({ own: { 'browser@even-keel': true } })
    expect(address()).not.toBeNull()
  })

  it('offers to install the browser its machine lacks, and says why it did not come', async () => {
    state = packages(true, notice('browser.offline', {}))
    await show()
    await toggle()
    expect(address()).toBeNull()
    install.mockRejectedValueOnce(fail('browser.machineOffline', { name: 'laptop' }))
    await does(() => button(t.session.chat.live.install)!.click())
    expect(install).toHaveBeenCalledWith('s-1')
    expect(find('.panel-start [role=alert]')?.textContent).toContain('laptop')
    // The state tells of the hub's machine alone.
    await show({ tabHost: { ...HOST, onHub: false } })
    expect(address()).not.toBeNull()
  })

  it('waits for the first message of a chat with no session, its files do not', async () => {
    await show({ tabHost: { ...HOST, session: '' } })
    await toggle()
    expect(address()).toBeNull()
    expect(host.textContent).toContain(words.noSession)
    expect(button(words.fromComputer)).toBeDefined()
  })
})

describe('the files of the start screen', () => {
  it('lists those of the chat, and a press opens one in a tab', async () => {
    await show({ lines: [sent(`${INBOX}notes.txt`, `${INBOX}logs.zip`), sent(`${INBOX}shot.png`)] })
    await toggle()
    expect(listed()).toEqual(['shot.png', 'notes.txt', 'logs.zip'])
    expect(find('a.panel-start__file')?.getAttribute('download')).toBe('logs.zip')
    await does(() => [...host.querySelectorAll<HTMLButtonElement>('button.panel-start__file')].at(-1)!.click())
    expect(panel.active).toMatchObject({ kind: 'file', ref: 'sent/s-1/notes.txt' })
  })

  describe('by pages of ten (BTN-2510)', () => {
    /** `notes-<count>.txt` is the newest. */
    const many = (count: number) => [sent(...Array.from({ length: count }, (_, at) => `${INBOX}notes-${count - at}.txt`))]
    const named = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, at) => `notes-${from - at}.txt`)
    const place = () => find('.pager')?.firstElementChild?.textContent
    const arrow = (name: string) => find<HTMLButtonElement>(`.pager button[aria-label="${name}"]`)!
    const { newer, older, range } = t.pager

    it.each([0, 10])('has no arrows with %i files', async (count) => {
      await show({ lines: many(count) })
      await toggle()
      expect(listed()).toEqual(named(count, 1))
      expect(find('.pager')).toBeNull()
      expect(find('.panel-start__files--paged')).toBeNull()
    })

    it('has the eleventh on a second page', async () => {
      await show({ lines: many(11) })
      await toggle()
      expect(listed()).toEqual(named(11, 2))
      await does(() => arrow(older).click())
      expect([listed(), place()]).toEqual([['notes-1.txt'], range(11, 11, 11)])
      expect(find('.panel-start__files--paged')).not.toBeNull()
    })

    it('goes through 43 from the newest to the oldest and back, an arrow at the edge greyed', async () => {
      await show({ lines: many(43) })
      await toggle()
      expect([listed(), place()]).toEqual([named(43, 34), range(1, 10, 43)])
      expect([arrow(newer).disabled, arrow(older).disabled]).toEqual([true, false])
      for (let turn = 0; turn < 4; turn++) await does(() => arrow(older).click())
      expect([listed(), place()]).toEqual([named(3, 1), range(41, 43, 43)])
      expect([arrow(newer).disabled, arrow(older).disabled]).toEqual([false, true])
      await does(() => arrow(newer).click())
      expect(listed()).toEqual(named(13, 4))
    })

    it('stays on its page when a file comes, and goes to the last one when there are fewer', async () => {
      await show({ lines: many(25) })
      await toggle()
      await does(() => arrow(older).click())
      await show({ lines: many(26) })
      expect([listed(), place()]).toEqual([named(16, 7), range(11, 20, 26)])
      await does(() => arrow(older).click())
      await show({ lines: many(12) })
      expect([listed(), place()]).toEqual([named(2, 1), range(11, 12, 12)])
      await show({ lines: many(4) })
      expect(listed()).toEqual(named(4, 1))
    })

    it('opens anew on the first page', async () => {
      await show({ lines: many(43) })
      await toggle()
      await does(() => arrow(older).click())
      await toggle()
      // The panel stands until its motion out is over.
      await vi.waitFor(async () => {
        await settle()
        expect(find('.panel-start')).toBeNull()
      })
      await toggle()
      expect(place()).toBe(range(1, 10, 43))
      await does(() => arrow(older).click())
      await does(() => panel.open({ kind: 'page', ref: 'main', title: 'Shop' }))
      await does(() => panel.start())
      expect(place()).toBe(range(1, 10, 43))
    })
  })

  it("opens one of the person's own in a tab and puts it into the field, with nothing sent", async () => {
    await show()
    await toggle()
    await pick(notes())
    expect(titles()).toEqual(['notes.txt'])
    await vi.waitFor(async () => {
      await settle()
      expect(find('.tab-frame')?.textContent).toContain('All green.')
    })
    expect(draft.files.map(({ name }) => name)).toEqual(['notes.txt'])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('has one tab after the send, which the file in the feed goes to', async () => {
    await show()
    await toggle()
    await pick(notes(), shot())
    const posted: string[][] = []
    await does(() => void draft.send(async ({ files }) => posted.push(files.map(({ name }) => name))))
    expect(posted).toEqual([['notes.txt', 'shot.png']])
    // The message of the page itself comes first, the transcript's with whole paths after it.
    for (const folder of ['', INBOX]) await show({ lines: [sent(`${folder}notes.txt`, `${folder}shot.png`)] })
    expect(titles()).toEqual(['notes.txt', 'shot.png'])
    expect(panel.tabs[0]?.file).toEqual({ ref: 'sent/s-1/notes.txt', path: `${INBOX}notes.txt` })
    for (const [place, name] of ['notes.txt', 'shot.png'].entries()) {
      await does(() => panel.start())
      await does(() => host.querySelectorAll<HTMLButtonElement>('button.panel-start__file')[place]!.click())
      expect(titles()).toEqual(['notes.txt', 'shot.png'])
      expect(panel.active?.title).toBe(name)
    }
  })

  it('keeps the tab of a file taken out of the field, which is not sent', async () => {
    await show()
    await toggle()
    await pick(notes())
    await does(() => draft.setFiles(() => []))
    await does(() => draft.setText('Look'))
    const posted: number[] = []
    await does(() => void draft.send(async ({ files }) => posted.push(files.length)))
    expect(posted).toEqual([0])
    expect(titles()).toEqual(['notes.txt'])
    expect(panel.tabs[0]?.file).toBeUndefined()
  })

  it('says what it cannot show and what it could not read, and the first is in the field', async () => {
    const locked = notes()
    locked.arrayBuffer = () => Promise.reject(new DOMException('gone', 'NotReadableError'))
    await show()
    await toggle()
    await pick(new File(['x'], 'budget.xlsx'), locked)
    expect(panel.tabs).toEqual([])
    expect(find('.panel-start__left')?.textContent).toBe(words.unread(['notes.txt']) + words.unshown(['budget.xlsx']))
    expect(draft.files.map(({ name }) => name)).toEqual(['budget.xlsx'])
  })
})

describe('a file of the computer dragged over the panel (BTN-2797)', () => {
  /** The head with two tabs of 100 px from 510, and the content under it. */
  const BOXES: [string, [left: number, top: number, right: number, bottom: number]][] = [
    ['.side-panel__head', [500, 0, 1000, 45]],
    ['.panel-tab:nth-child(1)', [510, 5, 610, 35]],
    ['.panel-tab:nth-child(2)', [614, 5, 714, 35]],
  ]
  const ON_BODY = { x: 700, y: 300 }
  const BETWEEN = { x: 612, y: 20 }
  const drop = t.session.chat.beside.drop

  const carried = (files: File[], types: string[]) => ({
    types,
    dropEffect: 'none',
    items: files.map((file) => ({ kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false }) })),
  })
  /** One drag event on the element `selector`; answers whether the page took it. */
  const drag = async (type: string, selector: string, at = ON_BODY, files: File[] = [notes()], types = ['Files'], to: Element | null = null) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, relatedTarget: to })
    Object.defineProperty(event, 'dataTransfer', { value: carried(files, types) })
    await does(() => find(selector)!.dispatchEvent(event))
    return event.defaultPrevented
  }
  const zone = () => find('.drop-zone--over')?.textContent ?? null
  const inField = () => draft.files.map(({ name }) => name)
  const shop = () => panel.open({ kind: 'page', ref: 'main', title: 'Shop' })
  const blog = () => panel.open({ kind: 'page', ref: 'blog', title: 'Blog' })
  const leftLine = () => find('.panel-start__left')?.textContent ?? null

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [left, top, right, bottom] = BOXES.find(([selector]) => this.matches(selector))?.[1] ?? [0, 0, 0, 0]
      return { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top } as DOMRect
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('is taken by the start screen anywhere on it, and opens as by the button', async () => {
    await show()
    await toggle()
    expect(await drag('dragover', '.panel-start')).toBe(true)
    expect(zone()).toBe(drop.panel)
    await drag('drop', '.panel-start')
    expect(zone()).toBeNull()
    expect(titles()).toEqual(['notes.txt'])
    expect(inField()).toEqual(['notes.txt'])
  })

  it('is taken by the strip into the place between two tabs, several in order with the last on view', async () => {
    await show()
    await does(shop)
    await does(blog)
    expect(await drag('dragover', '.side-panel__head', BETWEEN)).toBe(true)
    expect(zone()).toBe(drop.panel)
    expect(find('.panel-tab--before .panel-tab__title')?.textContent).toBe('Blog')
    await drag('drop', '.side-panel__head', BETWEEN, [notes(), shot()])
    expect(titles()).toEqual(['Shop', 'notes.txt', 'shot.png', 'Blog'])
    expect(panel.active?.title).toBe('shot.png')
    expect(inField()).toEqual(['notes.txt', 'shot.png'])
  })

  const dropDownload = async (selector: string, at = ON_BODY) => {
    const given = JSON.stringify({ url: '/api/tab/download?session=s-1&id=d1', name: 'orders.txt', size: 3 })
    for (const type of ['dragover', 'drop']) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y })
      Object.defineProperty(event, 'dataTransfer', { value: { types: ['application/x-even-keel-download', 'downloadurl'], dropEffect: 'none', items: [], getData: () => given } })
      await does(() => find(selector)!.dispatchEvent(event))
    }
  }

  it('takes a row of the downloads as that file (BTN-2798)', async () => {
    await show()
    await does(shop)
    await dropDownload('.side-panel__head', BETWEEN)
    expect(titles()).toEqual(['Shop', 'orders.txt'])
    expect(inField()).toEqual(['orders.txt'])
  })

  it('says over the field why a row of the downloads did not come', async () => {
    await show()
    await toggle()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ notice: { code: 'browser.appOffline', params: {} } }), { status: 409 })))
    await dropDownload('.panel-start')
    expect(inField()).toEqual([])
    expect(draft.failure).toMatchObject({ code: 'browser.appOffline' })
  })

  it('is not taken over the content of a tab', async () => {
    await show()
    await does(shop)
    await drag('dragover', '.side-panel__head', BETWEEN)
    expect(await drag('dragover', '.side-panel__tab')).toBe(false)
    expect(zone()).toBeNull()
    expect(await drag('drop', '.side-panel__tab')).toBe(false)
    expect(titles()).toEqual(['Shop'])
    expect(inField()).toEqual([])
  })

  it('shows its place until it leaves the panel', async () => {
    await show()
    await toggle()
    await drag('dragenter', '.panel-start')
    await drag('dragleave', '.panel-start', ON_BODY, [], ['Files'], find('.side-panel__head'))
    expect(zone()).toBe(drop.panel)
    await drag('dragleave', '.panel-start', ON_BODY, [], ['Files'], document.body)
    expect(zone()).toBeNull()
  })

  it.each([
    ['a picture of another page', ['text/uri-list', 'text/html', 'Files']],
    ['a link', ['text/uri-list', 'text/plain']],
    ['a text', ['text/plain']],
  ])('is not %s', async (_what, types) => {
    await show()
    await toggle()
    await drag('dragover', '.panel-start', ON_BODY, [shot()], types)
    expect(zone()).toBeNull()
    await drag('drop', '.panel-start', ON_BODY, [shot()], types)
    expect([titles(), inField()]).toEqual([[], []])
  })

  it.each([
    ['a chat that is only read', { starts: false }],
    ['a phone', { narrow: true }],
  ])('is not taken in %s', async (_where, props) => {
    await show(props)
    await does(shop)
    expect(await drag('dragover', '.side-panel__head', BETWEEN)).toBe(false)
    expect(await drag('drop', '.side-panel__head', BETWEEN)).toBe(false)
    expect(titles()).toEqual(['Shop'])
  })

  it('says over the tab on view what it cannot show, until another tab is picked', async () => {
    await show()
    await does(shop)
    await drag('drop', '.side-panel__head', BETWEEN, [new File(['x'], 'budget.xlsx')])
    expect(find('.view')?.textContent).toBe('main')
    expect(leftLine()).toBe(words.unshown(['budget.xlsx']))
    expect(inField()).toEqual(['budget.xlsx'])
    await does(blog)
    expect(leftLine()).toBeNull()
    await does(() => panel.pick('page:main'))
    expect(leftLine()).toBeNull()
  })

  it('says it over the tab the others opened in, and the line is closed by its cross', async () => {
    await show()
    await toggle()
    await pick(notes(), new File(['x'], 'budget.xlsx'))
    expect(titles()).toEqual(['notes.txt'])
    expect(leftLine()).toBe(words.unshown(['budget.xlsx']))
    await does(() => find<HTMLButtonElement>('.side-panel__left button')!.click())
    expect(leftLine()).toBeNull()
  })
})
