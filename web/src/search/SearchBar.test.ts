// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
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
  config: { feeds: {}, projects: { 'p-abc': { name: 'Storefront', repo: '/example/abc' }, 'p-xyz': { name: 'Warehouse', repo: '/example/xyz' } } },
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

async function mount(path: string) {
  root = createRoot(document.getElementById('app')!)
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: [path] }, createElement(SearchBar, { state }))))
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

  it('has no chip on the home page and puts closed tasks last', async () => {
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
