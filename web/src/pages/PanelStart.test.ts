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
}

function Window({ lines = [], tabHost = HOST, own, chat = 'ABC/ABC-5' }: Props) {
  panel = useChatPanel(chat, false, true)
  draft = useChatDraft({ project: 'p-1', task: `T-${task}` }, 's-1')
  const media = useMemo(() => transcriptMedia(lines, { image: (tool, index) => urls.imageUrl('s-1', tool, index), file: (name) => urls.sentFileUrl('s-1', name), shared: (tool, index) => urls.sharedUrl('s-1', tool, index), holder: () => 's-1' }, 'picture'), [lines])
  const open = useOpenFile(panel, tabHost)
  const files = useMemo<ChatFilesState>(() => ({ sent: (path) => sentFile(path, 's-1', urls), shared: (share, tool, index) => sharedFile(share, tool, index, 's-1', urls), open }), [open])
  useSentTabs(panel, { session: 's-1', lines, media, files })
  const start = { lines, media, files, attach: draft.attach, ...(own !== undefined && { packages: own }) }
  const chatBox = createElement('header', { className: 'panel__head' }, createElement(PanelToggle, { panel, narrow: false }))
  const frame = createElement(ChatFrame, { panel, narrow: false, onClose: () => {}, children: chatBox })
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
