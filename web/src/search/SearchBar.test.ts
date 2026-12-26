// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { SHARED_SCOPE, storedTab } from '../pages/settingsStore.js'
import { fromLayerAbove } from '../ui/layers.js'
import { SearchBar } from './SearchBar.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const task = (id: string, project: string, title: string, category = 'ToDo') => ({ id, project, title, status: { name: 'Todo', category }, milestone: null })
const state = {
  projects: ['p-abc', 'p-xyz'],
  projectKeys: { 'p-abc': 'ABC', 'p-xyz': 'XYZ' },
  projectLabels: { 'p-abc': 'ABC Storefront', 'p-xyz': 'XYZ Warehouse' },
  tasks: [task('ABC-5', 'p-abc', 'Chain order'), task('ABC-6', 'p-abc', 'Project page', 'Won'), task('XYZ-7', 'p-xyz', 'Chain queue')],
  sessions: [],
  taskSessions: {},
  taskPrefixes: { 'p-abc': 'ABC', 'p-xyz': 'XYZ' },
  hotkeys: {},
  profiles: { profiles: [], kinds: [] },
  trackers: [{ projects: ['p-abc'], searches: true }, { projects: ['p-xyz'] }],
  config: { feeds: {}, shared: { browserAskForeign: false }, projects: { 'p-abc': { name: 'Storefront', repo: '/example/abc' }, 'p-xyz': { name: 'Warehouse', repo: '/example/xyz' } } },
} as unknown as EvenKeelState

const live = vi.hoisted(() => ({ read: vi.fn((_path: string, _params?: unknown, _options?: unknown): Promise<unknown> => new Promise(() => {})) }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ state, read: live.read }) }))

let root: Root
let panelClosed: ReturnType<typeof vi.fn<() => void>>

/** A panel under the bar that closes on Escape, as the session panel does. */
function panelEscape(event: KeyboardEvent) {
  if (fromLayerAbove(null, event.target)) return
  if (event.key === 'Escape') panelClosed()
}

let address = ''
function Address() {
  const { pathname, search } = useLocation()
  address = `${pathname}${search}`
  return null
}

async function mount(path: string, shown = state) {
  root = createRoot(document.getElementById('app')!)
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: [path] }, createElement(SearchBar, { state: shown }), createElement(Address))))
}

const bar = () => document.querySelector<HTMLDialogElement>('dialog.search')
const field = () => document.querySelector<HTMLInputElement>('.search__input')!
const chip = () => document.querySelector('.search__scope')?.textContent ?? null
const rows = () => [...document.querySelectorAll('.search__row .search__key')].map((key) => key.textContent)
const titles = () => [...document.querySelectorAll('.search__row .search__title')].map((title) => title.textContent)
const links = () => [...document.querySelectorAll('.search__row')].map((row) => row.getAttribute('href') ?? '')

async function press(target: EventTarget, init: KeyboardEventInit) {
  await act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
}
const searchKey = (target: EventTarget) => press(target, { key: '.', code: 'Period', ctrlKey: true })

async function type(text: string) {
  const input = field()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div><input id="outside" /><dialog id="card"><input id="in-card" /></dialog>'
  panelClosed = vi.fn()
  document.addEventListener('keydown', panelEscape)
  localStorage.clear()
})

afterEach(async () => {
  document.removeEventListener('keydown', panelEscape)
  await act(async () => root.unmount())
})

describe('the search bar (BTN-2084)', () => {
  it('opens on Mod+. typed in a field and over an open dialog', async () => {
    await mount('/')
    await searchKey(document.getElementById('outside')!)
    expect(bar()).not.toBeNull()
    await searchKey(field())
    await act(async () => void (await new Promise((done) => setTimeout(done, 200))))
    expect(bar()).toBeNull()

    document.querySelector<HTMLDialogElement>('#card')!.setAttribute('open', '')
    await searchKey(document.getElementById('in-card')!)
    expect(bar()).not.toBeNull()
  })

  it("scopes to the project of its page, and Backspace in the empty field drops the chip", async () => {
    await mount('/p/p-abc')
    await searchKey(document.body)
    expect(chip()).toBe('ABC')
    await type('chain')
    expect(rows()).toEqual(['ABC-5'])
    await type('')
    await press(field(), { key: 'Backspace' })
    expect(chip()).toBeNull()
    await type('chain')
    expect(rows()).toEqual(['ABC-5', 'XYZ-7'])
  })

  it('has no chip on the start screen and puts closed tasks last', async () => {
    await mount('/')
    await searchKey(document.body)
    expect(chip()).toBeNull()
    await type('abc')
    expect(rows()).toEqual(['ABC-5', 'ABC-6', 'ABC'])
  })

  it('finds the shared settings by their labels on the settings page, under the chip and without tabs (BTN-2087)', async () => {
    await mount('/settings')
    await searchKey(document.body)
    expect(chip()).toBe('Settings')
    expect(document.querySelector('.search__tabs')).toBeNull()
    await type('waiting session warm')
    expect(titles()).toEqual(['Keep the cache of a waiting session warm, hours'])
    expect(links()).toEqual(['/settings?setting=keepWarm'])
  })

  it("finds the project's own settings on its page beside the shared ones, and no project's elsewhere (BTN-2087)", async () => {
    await mount('/p/p-abc')
    await searchKey(document.body)
    await type('main branch')
    expect(links()[0]).toBe('/p/p-abc?setting=branch#settings')
    await act(async () => root.unmount())
    await mount('/')
    await searchKey(document.body)
    await type('main branch')
    expect(links().filter((link) => link.startsWith('/p/'))).toEqual([])
  })

  it("lands on the field a setting's address names and opens its tab (BTN-2087)", async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const page = document.createElement('div')
    page.className = 'settings-page'
    page.innerHTML = '<div class="settings__stack" id="warm"><span class="settings__label">Keep the cache of a waiting session warm, hours</span></div>'
    document.body.append(page)
    await mount('/settings?setting=keepWarm')
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
    expect(document.getElementById('warm')!.classList.contains('search-target')).toBe(true)
    expect(storedTab(SHARED_SCOPE)).toBe('sessions')
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  it("lands on a field of a machine's page and of a project's machine view (BTN-2094)", async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const page = document.createElement('div')
    page.className = 'machine-page'
    page.innerHTML = '<div class="settings__field" id="colour"><span class="settings__label">Colour</span></div>'
    const panel = document.createElement('aside')
    panel.className = 'panel settings'
    panel.innerHTML = '<div class="machine-own__servers" id="servers"><span class="settings__head-row"><span class="settings__label">Package servers on the machine</span></span></div>'
    document.body.append(page, panel)
    await mount('/machines/machine-1?setting=color')
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
    expect(document.getElementById('colour')!.classList.contains('search-target')).toBe(true)
    await act(async () => root.unmount())
    await mount('/p/p-abc?machine=machine-1&setting=machine.servers#settings')
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
    expect(document.getElementById('servers')!.classList.contains('search-target')).toBe(true)
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  it('closes on Escape and leaves the panel under it open', async () => {
    await mount('/p/p-abc')
    await searchKey(document.body)
    await press(field(), { key: 'Escape' })
    await act(async () => void (await new Promise((done) => setTimeout(done, 200))))
    expect(bar()).toBeNull()
    expect(panelClosed).not.toHaveBeenCalled()
  })
})

describe('what a press in the bar does (BTN-2296)', () => {
  const picked = () => document.querySelector('.search__row[data-picked="true"] .search__key')?.textContent ?? null
  const more = () => document.querySelector<HTMLButtonElement>('.search__more')
  const nothing = () => document.querySelector('.search__empty')
  const groups = () => [...document.querySelectorAll('.search__group')].map((group) => group.textContent)
  const pause = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))))
  const answered = () => pause(350)
  const gone = () => pause(200)
  const asked = (path: string) => live.read.mock.calls.filter(([each]) => each === path).map(([, params]) => params)
  /** Titles no setting's label or help holds: only the tasks' group comes. */
  const zebras = (count: number) => ({ ...state, tasks: Array.from({ length: count }, (_, at) => task(`ABC-${at + 1}`, 'p-abc', `Zebra ${at + 1}`)) }) as EvenKeelState

  beforeEach(() => void live.read.mockClear())
  afterEach(() => void vi.restoreAllMocks())

  it('opens as a modal window with the cursor in its field', async () => {
    const modal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    await mount('/')
    await searchKey(document.body)
    expect(modal.mock.contexts).toEqual([bar()])
    expect(bar()!.open).toBe(true)
    expect(document.activeElement).toBe(field())
  })

  it('the arrows move the choice, and Enter opens the chosen task', async () => {
    await mount('/')
    await searchKey(document.body)
    await type('chain')
    expect(picked()).toBe('ABC-5')
    await press(field(), { key: 'ArrowDown' })
    expect(picked()).toBe('XYZ-7')
    await press(field(), { key: 'ArrowUp' })
    expect(picked()).toBe('ABC-5')
    await press(field(), { key: 'ArrowDown' })
    await press(field(), { key: 'Enter' })
    expect(address).toBe('/?task=XYZ-7')
    await gone()
    expect(bar()).toBeNull()
  })

  it.each([['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }]])('%s+Enter opens the chosen task in a new tab and leaves the bar and the page as they are', async (_name, held) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    await mount('/')
    await searchKey(document.body)
    await type('chain')
    await press(field(), { key: 'Enter', ...held })
    expect(opened.mock.calls).toEqual([['/p/p-abc?task=ABC-5', '_blank', 'noopener']])
    await gone()
    expect(bar()).not.toBeNull()
    expect(address).toBe('/')
  })

  it('"2 more" under a long group shows the whole of it on its own tab', async () => {
    await mount('/', zebras(8))
    await searchKey(document.body)
    await type('zebra')
    expect(rows()).toHaveLength(6)
    expect(more()?.textContent).toBe('2 more')
    await act(async () => more()!.click())
    expect(rows()).toHaveLength(8)
    expect(document.querySelector('.search__tab--on')?.textContent).toBe('Tasks')
    expect(more()).toBeNull()
  })

  const stops = () => [...document.querySelectorAll('.search__row, .search__more')]
  const stop = () => stops().findIndex((each) => each.getAttribute('data-picked') === 'true')

  it('a query typed letter by letter leaves no extra rows, and the arrows walk every row and "N more" in order (BTN-2552)', async () => {
    // Eight tasks of the same word put "2 more" between the tasks and the settings.
    await mount('/p/p-abc', { ...state, tasks: Array.from({ length: 8 }, (_, at) => task(`ABC-${at + 1}`, 'p-abc', `Sort profiles ${at + 1}`)) } as EvenKeelState)
    await searchKey(document.body)
    await type('profiles')
    const fresh = titles()
    for (const query of ['', 'p', 'pro', 'profile', 'profiles']) await type(query)
    expect(titles()).toEqual(fresh)
    expect(more()).not.toBeNull()
    const count = stops().length
    for (let at = 1; at < count; at += 1) {
      await press(field(), { key: 'ArrowDown' })
      expect(stop()).toBe(at)
    }
    for (let at = count - 2; at >= 0; at -= 1) {
      await press(field(), { key: 'ArrowUp' })
      expect(stop()).toBe(at)
    }
  })

  it.each([['Enter', {}], ['Ctrl+Enter', { ctrlKey: true }]])('%s on the picked "2 more" shows its group whole (BTN-2552)', async (_name, held) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    await mount('/', zebras(8))
    await searchKey(document.body)
    await type('zebra')
    for (let at = 0; at < 6; at += 1) await press(field(), { key: 'ArrowDown' })
    expect(more()?.getAttribute('data-picked')).toBe('true')
    await press(field(), { key: 'Enter', ...held })
    expect(document.querySelector('.search__tab--on')?.textContent).toBe('Tasks')
    expect(rows()).toHaveLength(8)
    expect(opened).not.toHaveBeenCalled()
  })

  it.each([['Profiles', 'launch'], ['Tracker and CI profiles', 'trackers']])('the setting "%s" opens its own tab (BTN-2552)', async (title, tab) => {
    await mount('/settings')
    await searchKey(document.body)
    await type('profiles')
    const row = [...document.querySelectorAll<HTMLAnchorElement>('.search__row')].find((each) => each.querySelector('.search__title')!.textContent === title)!
    await act(async () => row.click())
    expect(storedTab(SHARED_SCOPE)).toBe(tab)
  })

  it('a group shown whole has no "0 more"', async () => {
    await mount('/', zebras(6))
    await searchKey(document.body)
    await type('zebra')
    expect(rows()).toHaveLength(6)
    expect(more()).toBeNull()
  })

  it('says "Nothing found" only for a query that found nothing, and its button searches everywhere', async () => {
    const none = { tasks: [], notices: [] }
    live.read.mockResolvedValueOnce(none).mockResolvedValueOnce(none).mockResolvedValueOnce(none)
    await mount('/p/p-abc')
    await searchKey(document.body)
    expect(nothing()).toBeNull()
    await type('chain')
    await answered()
    expect(rows()).toEqual(['ABC-5'])
    expect(nothing()).toBeNull()

    await type('xyz-7')
    await answered()
    expect(rows()).toEqual([])
    expect(nothing()?.textContent).toContain('Nothing found')
    await act(async () => nothing()!.querySelector('button')!.click())
    await answered()
    expect(asked('tasks/search')).toHaveLength(3)
    expect(rows()).toEqual(['XYZ-7'])
    expect(nothing()).toBeNull()
  })

  it("marks the match in a title, but not in a session's, which is found by its task's key alone", async () => {
    await mount('/', {
      ...state,
      projects: ['p-ses'],
      projectKeys: { 'p-ses': 'SES' },
      projectLabels: { 'p-ses': 'SES' },
      taskPrefixes: { 'p-ses': 'SES' },
      tasks: [task('SES-1', 'p-ses', 'The session list')],
      sessions: [{ sessionId: 'session-1', task: 'SES-1', model: 'haiku', startedAt: '2026-12-22T10:00:00.000Z', lamp: 'done', ended: true }],
      config: { feeds: {}, shared: { browserAskForeign: false }, projects: {} },
    } as unknown as EvenKeelState)
    await searchKey(document.body)
    await type('ses')
    const marks = [...document.querySelectorAll('.search__row')].slice(0, 2).map((row) => [row.querySelector('.search__title')!.textContent, row.querySelector('.search__title mark')?.textContent])
    expect(marks).toEqual([['The session list', 'ses'], ['Session', undefined]])
  })

  it('a row with no facts has no empty place for them', async () => {
    await mount('/')
    await searchKey(document.body)
    await type('abc')
    expect(rows()).toEqual(['ABC-5', 'ABC-6', 'ABC'])
    const facts = [...document.querySelectorAll('.search__row')].map((row) => row.querySelector('.search__facts')?.textContent ?? null)
    expect(facts).toEqual(['Todo', 'Todo', null])
  })

  it('keeps an opened task of the page in "Recent" without asking the service about it', async () => {
    await mount('/')
    await searchKey(document.body)
    await type('chain')
    await act(async () => document.querySelector<HTMLAnchorElement>('.search__row')!.click())
    expect(address).toBe('/?task=ABC-5')
    await gone()
    await searchKey(document.body)
    expect(groups()).toEqual(['RecentClear'])
    expect(rows()).toEqual(['ABC-5'])
    expect(asked('tasks/known')).toEqual([])
  })

  it('keeps an opened task the tracker found in "Recent" while the service still knows it', async () => {
    live.read.mockResolvedValueOnce({ tasks: [{ project: 'p-abc', id: 'ABC-44', title: 'Old release', status: { name: 'Done', category: 'Won' }, milestone: null }], notices: [] })
    await mount('/')
    await searchKey(document.body)
    await type('abc-44')
    await answered()
    await press(field(), { key: 'Enter' })
    expect(address).toBe('/?task=ABC-44')
    await gone()
    live.read.mockResolvedValueOnce({ tasks: ['ABC-44'] })
    await searchKey(document.body)
    expect(asked('tasks/known')).toEqual([{ tasks: ['ABC-44'] }])
    expect(groups()).toEqual(['RecentClear'])
    expect(rows()).toEqual(['ABC-44'])
  })
})

describe('tasks beyond the page (BTN-2085)', () => {
  const wait = () => document.querySelector('.search__wait')?.textContent ?? null
  const nothing = () => document.querySelector('.search__empty')

  it('says it is searching the tracker, not "Nothing found", until the answer comes', async () => {
    let answer!: (found: unknown) => void
    live.read.mockImplementationOnce((path, params) => {
      expect([path, params]).toEqual(['tasks/search', { text: 'old', project: 'p-abc', descriptions: false }])
      return new Promise((done) => (answer = done))
    })
    await mount('/p/p-abc')
    await searchKey(document.body)
    await type('old')
    expect(wait()).toBe('Searching the tracker…')
    expect(nothing()).toBeNull()

    await act(async () => void (await new Promise((done) => setTimeout(done, 350))))
    await act(async () => answer({ tasks: [{ project: 'p-abc', id: 'ABC-44', title: 'Old release', status: { name: 'Done', category: 'Won' }, milestone: null }], notices: [] }))
    expect(wait()).toBeNull()
    expect(rows()).toEqual(['ABC-44'])
    expect(document.querySelector('.search__row--closed')).not.toBeNull()
  })
})

describe('the "Search descriptions" switch (BTN-2096)', () => {
  const toggle = () => document.querySelector<HTMLButtonElement>('.search__switch')
  const snippets = () => [...document.querySelectorAll('.search__snippet')].map((each) => each.textContent)
  const pause = () => act(async () => void (await new Promise((done) => setTimeout(done, 350))))

  it('stands only where a tracker of the scope searches descriptions, on the tasks tabs, and is kept on', async () => {
    await mount('/p/p-xyz')
    await searchKey(document.body)
    expect(toggle()).toBeNull()
    await act(async () => document.querySelector<HTMLButtonElement>('.search__scope-off')!.click())
    expect(toggle()?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => toggle()!.click())
    expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('even-keel.search.descriptions')).toBe('1')
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.search__tab')].find((tab) => tab.textContent === 'Chats')!.click())
    expect(toggle()).toBeNull()
  })

  it('asks with descriptions and puts the piece under a task the page holds, not in a row of its own', async () => {
    localStorage.setItem('even-keel.search.descriptions', '1')
    let answer!: (found: unknown) => void
    live.read.mockImplementationOnce((path, params) => {
      expect([path, params]).toEqual(['tasks/search', { text: 'login', project: 'p-abc', descriptions: true }])
      return new Promise((done) => (answer = done))
    })
    await mount('/p/p-abc')
    await searchKey(document.body)
    expect(toggle()?.getAttribute('aria-pressed')).toBe('true')
    await type('login')
    await pause()
    const found = (id: string, title: string, snippet: string | null) => ({ project: 'p-abc', id, title, status: { name: 'Todo', category: 'ToDo' }, milestone: null, snippet })
    await act(async () => answer({ tasks: [found('ABC-5', 'Chain order', '…the login form hangs'), found('ABC-50', 'Sign-in', null)], notices: [] }))
    expect(rows()).toEqual(['ABC-5', 'ABC-50'])
    expect(snippets()).toEqual(['…the login form hangs', 'in description'])
    expect(document.querySelector('.search__snippet mark')?.textContent).toBe('login')
  })
})
