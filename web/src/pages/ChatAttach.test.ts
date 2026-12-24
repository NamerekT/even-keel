// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatCard } from '../../../src/chats/model.js'
import type { PackagesView, SessionView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { ChatAttach } from './ChatAttach.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})

const text = t.session.chat.attachMenu
const pkg = (name: string, builtIn = false) => ({ name, kind: 'mcp', installed: true, servers: builtIn ? [] : [name], builtIn, removed: false, settings: {}, extras: false })
const cell = (enabled: boolean) => ({ choice: null, enabled, own: {}, problems: [] })
/** The project has `db` and `tasks` on, `browser` off; the bridge is Even Keel's own. */
const packages = {
  gateway: null,
  packages: [pkg('tasks'), pkg('browser'), pkg('db'), pkg('agent-bridge', true)],
  projects: { 'p-1': { cells: { tasks: cell(true), browser: cell(false), db: cell(true), 'agent-bridge': cell(true) }, problems: [], blocked: false, tracker: null } },
  keys: [],
  available: [],
  marketplace: null,
  imports: {},
} as unknown as PackagesView

const command = vi.fn<(name: string, body?: Record<string, unknown>) => Promise<void>>()
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: { packages }, command }) }))

const chat = { id: 'chat-000000000001', project: 'p-1' } as ChatCard
const onChanged = vi.fn()
const onAttach = vi.fn()

let root: Root
let host: HTMLElement
let coarse = false

beforeEach(() => {
  // Reduced motion: the sheet closes at once.
  const matches = (query: string) => query.includes('reduced-motion') || (coarse && query.includes('coarse'))
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches(query), addEventListener() {}, removeEventListener() {} }))
  command.mockResolvedValue()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  coarse = false
  vi.clearAllMocks()
})

const render = (own?: Record<string, boolean>, session?: Partial<SessionView>) =>
  act(async () =>
    root.render(
      createElement(ChatAttach, {
        owner: { chat: own === undefined ? chat : { ...chat, packages: own }, session: session as SessionView | undefined, onChanged },
        sending: false,
        onAttach,
      }),
    ),
  )
const press = (element: Element | null | undefined) => act(async () => element!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))
const key = (name: string) => act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })))
const plus = () => host.querySelector<HTMLButtonElement>('.chat__attach')!
const items = () => [...host.querySelectorAll<HTMLButtonElement>('[role=menuitem]')]
const names = () => [...host.querySelectorAll('.chat-packages__label')].map((label) => label.textContent)
const switchOf = (name: string) => host.querySelector<HTMLButtonElement>(`[role=switch][aria-label="${name}"]`)
const rowOf = (name: string) => [...host.querySelectorAll('.chat-packages__row')].find((row) => row.querySelector('.chat-packages__label')!.textContent === name)!

async function openList() {
  await press(plus())
  await press(items()[1])
}

it('opens a menu of the file picker and the packages with how many are on', async () => {
  await render()
  expect(items()).toHaveLength(0)
  await press(plus())
  expect(items().map((item) => item.textContent)).toEqual([t.session.chat.attach, `${text.packages}${text.count(3, 4)}`])
  expect(names()).toEqual([])
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!
  const picker = vi.spyOn(input, 'click').mockImplementation(() => {})
  await press(items()[0])
  expect(picker).toHaveBeenCalledOnce()
  expect(items()).toHaveLength(0)
  const file = new File(['x'], 'notes.txt')
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  expect(onAttach).toHaveBeenCalledWith([file])
})

it('sends the whole choice of the chat with a press, the list open and its rows in place', async () => {
  await render({ db: false })
  await openList()
  expect(names()).toEqual(['agent-bridge', 'tasks', 'browser', 'db'])
  await press(switchOf('browser'))
  expect(command).toHaveBeenCalledWith('chats/packages', { id: chat.id, packages: { db: false, browser: true } })
  expect(onChanged).toHaveBeenCalled()
  expect(switchOf('browser')!.getAttribute('aria-checked')).toBe('true')
  expect(rowOf('browser').textContent).toContain(text.onlyHere)
  expect(rowOf('db').textContent).toContain(text.offHere)
  await render({ db: false, browser: true })
  expect(names()).toEqual(['agent-bridge', 'tasks', 'browser', 'db'])
})

it('names the source of two packages of one name in the row and in the label of its switch', async () => {
  const cells = packages.projects['p-1']!.cells
  const plugin = { ...packages.packages[2]!, name: 'db@acme', kind: 'plugin' as const }
  packages.packages.push(plugin)
  cells[plugin.name] = cell(false)
  try {
    await render()
    await openList()
    expect(names()).toEqual(['agent-bridge', 'db', 'tasks', 'browser', 'db'])
    expect([...host.querySelectorAll('.chat-packages__origin')].map((origin) => origin.textContent)).toEqual([t.packages.group.mcp, 'acme'])
    expect(switchOf('db')).toBeNull()
    expect(switchOf(`db, ${t.packages.group.mcp}`)!.getAttribute('aria-checked')).toBe('true')
    expect(switchOf('db, acme')!.getAttribute('aria-checked')).toBe('false')
    expect(switchOf('tasks')).not.toBeNull()
  } finally {
    packages.packages.pop()
    delete cells[plugin.name]
  }
})

it('has no switch for the built-in package', async () => {
  await render()
  await openList()
  expect(switchOf('agent-bridge')).toBeNull()
  expect(rowOf('agent-bridge').textContent).toContain(text.alwaysOn)
})

it('drops the choice of the chat with "As in the project", which is there only when there is one', async () => {
  await render({ db: false })
  await openList()
  await press(host.querySelector('.chat-packages__reset'))
  expect(command).toHaveBeenCalledWith('chats/packages', { id: chat.id, packages: {} })
  expect(host.querySelector('.chat-packages__reset')).toBeNull()
  expect(switchOf('db')!.getAttribute('aria-checked')).toBe('true')
})

it('names the price of the change and a package that did not connect', async () => {
  const session: Partial<SessionView> = { lamp: 'waiting', cache: null, contextTokens: 80_000, toolsBreakCache: true, lastActivityAt: new Date().toISOString() }
  await render({}, { ...session, packages: { active: ['tasks', 'db'], failed: ['db', 'browser'] } })
  await openList()
  expect(host.querySelector('.chat-packages__price')).toBeNull()
  expect(rowOf('db').textContent).toContain(text.failed)
  // Off, it is not to connect at all.
  expect(rowOf('browser').textContent).not.toContain(text.failed)
  await render({}, { ...session, packages: { active: ['tasks', 'db'], wanted: ['tasks'] } })
  expect(host.querySelector('.chat-packages__price')!.textContent).toBe(text.rereads('80k'))
})

it('goes by the keyboard into the list and back, and Escape returns the focus to the "+"', async () => {
  await render()
  await press(plus())
  expect(document.activeElement).toBe(items()[0])
  await key('ArrowDown')
  await key('ArrowRight')
  expect(document.activeElement).toBe(switchOf('db'))
  await key('ArrowDown')
  expect(document.activeElement).toBe(switchOf('tasks'))
  await key('ArrowLeft')
  expect(document.activeElement).toBe(items()[1])
  await key('Escape')
  expect(items()).toHaveLength(0)
  expect(document.activeElement).toBe(plus())
})

it('puts the same list under the tiles of the sheet on a touch screen', async () => {
  coarse = true
  await render()
  await press(plus())
  const sheet = host.querySelector('dialog.attach-sheet')!
  expect(sheet.querySelector('.attach-sheet__tile')).not.toBeNull()
  await press(sheet.querySelector('[role=switch][aria-label="browser"]'))
  expect(command).toHaveBeenCalledWith('chats/packages', { id: chat.id, packages: { browser: true } })
  expect(host.querySelector('dialog.attach-sheet')).not.toBeNull()
})
