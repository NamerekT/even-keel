// @vitest-environment happy-dom
import { act, createElement, Fragment, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'

const live = vi.hoisted(() => ({ state: null as unknown }))
const send = vi.fn(async () => true)

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: live.state, command: vi.fn() }), useMissingModels: () => undefined }))
vi.mock('../live/useCommand.js', () => ({ useCommand: () => ({ send, sending: false, failure: null }) }))
vi.mock('./FixButtons.js', () => {
  const Fix = () => createElement('button', { type: 'button', className: 'notice-fix' }, 'Fix')
  return { NoticeFixButton: Fix, FixButton: Fix }
})

const { HomeTable } = await import('./HomeTable.js')
const { ProjectCard } = await import('./ProjectCard.js')
const { Typed, Typists } = await import('../ui/Typed.js')

const OPEN = { name: 'Todo', category: 'ToDo' }
const task = (id: string, status: object = OPEN) => ({ id, project: 'p-1', title: `Task ${id}`, status, labels: [], blockedBy: [], priority: 'medium' })

interface Chain {
  order?: string[]
  backlog?: string[]
  active?: object[]
  sessions?: object[]
  tracker?: object
  chain?: object
  name?: string
}

const LIVE = { state: 'live', lastOkAt: null, error: null }

function stateWith({ order = [], backlog = [], active = [], sessions = [], tracker = {}, chain = {}, name }: Chain): EvenKeelState {
  return {
    projects: ['p-1'],
    projectKeys: { 'p-1': 'ABC' },
    projectLabels: { 'p-1': 'ABC' },
    projectNames: {},
    config: { projects: { 'p-1': { color: 1, name } }, shared: {}, trackers: [], feeds: {} },
    profiles: { profiles: [{ id: 'main', name: 'Main profile' }] },
    chain: { active, queue: [], parallel: 1, skipped: {}, projects: { 'p-1': { order, waiting: [], backlog, error: null } }, ...chain },
    tasks: [...order, ...backlog].map((id) => task(id)),
    sessions,
    taskSessions: {},
    trackers: [{ name: 'main', title: 'Huly', tracker: 'Huly', kind: 'huly', projects: ['p-1'], profile: null, health: LIVE, readAt: { 'p-1': '2026-01-01T00:00:00Z' }, ...tracker }],
    launches: [{ day: '2026-01-01', counts: { 'p-1': 3 } }],
    account: { accounts: [] },
    machineNames: { hub: 'Server', desk: 'Desk' },
  } as unknown as EvenKeelState
}

let root: Root
let host: HTMLElement
let path = ''

function Probe() {
  path = useLocation().pathname
  return null
}

async function render(chain: Chain, page: (table: ReactNode) => ReactNode = (table) => table) {
  const state = stateWith(chain)
  live.state = state
  const blocks = [{ title: null, count: 1, sections: [{ title: null, cards: ['p-1'] }] }]
  const table = createElement(HomeTable, { state, blocks, framed: false, turnOf: new Map() } as unknown as Parameters<typeof HomeTable>[0])
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(Probe), page(table))))
}

async function press(selector: string) {
  const target = host.querySelector(`.ptable__row ${selector}`)
  if (target === null) throw new Error(`no ${selector} in the row`)
  await act(async () => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  path = ''
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
})

const paused = { project: 'p-1', current: { task: 'ABC-1' }, paused: true, error: notice('chain.limitsUnread', { account: 'john@example.com' }) }
const lanes = [
  { project: 'p-1', current: { task: 'ABC-1' }, paused: false, error: null },
  { project: 'p-1', current: { task: 'ABC-2' }, paused: false, error: null, machine: 'desk' },
]

describe("a press on a project's row (BTN-2110)", () => {
  it.each<[string, string, Chain]>([
    ['the name', '.ptable__link', { order: ['ABC-1'] }],
    ['the tracker icon', '.ptable__tracker svg', { order: ['ABC-1'] }],
    ['the progress bar', '.card__bar', { order: ['ABC-1'] }],
    ['the joke of an empty project', '.ptable__quip', {}],
    ['the bars of the launches', '.ptable__spark-bar', { order: ['ABC-1'] }],
    ["the backlog's +N", '.ptable__backlog .count-badge', { order: ['ABC-1'], backlog: ['ABC-5'] }],
    ['the pill of the other lanes', '.ptable__more .count-badge', { order: ['ABC-1', 'ABC-2'], active: lanes }],
    ["the machine's icon", '.ptable__machine', { order: ['ABC-1', 'ABC-2'], active: lanes }],
    ['the error', '.ptable__error', { order: ['ABC-1'], active: [paused] }],
  ])('on %s opens the project', async (_name, selector, chain) => {
    await render(chain)
    await press(selector)
    expect(path).toBe('/p/p-1')
  })

  it('on "Start" starts the chain and opens nothing', async () => {
    await render({ order: ['ABC-1'] })
    await press('.button--primary')
    expect(send).toHaveBeenCalledWith('chain/start', { project: 'p-1' })
    expect(path).toBe('/')
  })

  it('on the button of a fix opens nothing', async () => {
    await render({ order: ['ABC-1'], active: [paused] })
    await press('.notice-fix')
    expect(path).toBe('/')
  })
})

it("the project's key and its name are parts of their own: the link between them holds the dots' colour (BTN-2258)", async () => {
  await render({ order: ['ABC-1'], name: 'Customer portal' })
  const link = host.querySelector('.ptable__link')!
  expect([...link.childNodes].map((part) => [(part as HTMLElement).className, part.textContent])).toEqual([
    ['ptable__key', 'ABC'],
    ['ptable__name', 'Customer portal'],
  ])
})

describe('a row tells what the card tells (BTN-2234)', () => {
  const text = (selector: string) => host.querySelector(`.ptable__row ${selector}`)?.textContent ?? null
  const DOWN = { health: { state: 'down', lastOkAt: null, error: 'boom', notice: notice('chain.limitsUnread', { account: 'john@example.com' }) } }
  const broken = notice('chain.unread', { project: 'ABC', tracker: 'Huly' })
  const refused = notice('statusMove.notDone', { task: 'ABC-1', status: 'Closed', level: 'source' })

  it("the order's own error, on a row at full ink", async () => {
    await render({ chain: { projects: { 'p-1': { order: [], waiting: [], backlog: [], error: broken } } } })
    expect(text('.ptable__error')).toContain('not started')
    expect(host.querySelector('.ptable__row--quiet')).toBeNull()
  })

  it('a refused close of an open task', async () => {
    await render({ order: ['ABC-1'], tracker: { completionFailures: { 'p-1': [refused] } } })
    expect(text('.ptable__error')).toContain('stays open')
  })

  it('its own error next to a task and Start held back by nothing', async () => {
    await render({ order: ['ABC-1'], chain: { projects: { 'p-1': { order: ['ABC-1'], waiting: [], backlog: [], error: broken } } } })
    expect(text('.ptable__error')).toContain('not started')
    expect(host.querySelector('.ptable__actions .button--primary')).toBeNull()
  })

  it('tasks not loaded yet instead of a joke about an empty project', async () => {
    await render({ chain: { projects: {} } })
    expect(host.querySelector('.ptable__quip')).toBeNull()
    expect(text('.ptable__task')).toBe('Tasks are not loaded yet')
  })

  it('why they are not: the tracker is down', async () => {
    await render({ chain: { projects: {} }, tracker: DOWN })
    expect(text('.ptable__error')).toContain('john@example.com')
  })

  it('a profile that is off: no error, no Start, a button that turns it on', async () => {
    await render({ order: ['ABC-1'], tracker: { disabled: true, health: { ...LIVE, state: 'off' }, completionFailures: { 'p-1': [refused] } } })
    expect(text('.ptable__task')).toBe('The profile Main profile is off: tasks are not read.')
    expect(host.querySelector('.ptable__error')).toBeNull()
    expect(text('.ptable__actions')).toBe('Turn on')
    await press('.ptable__actions button')
    expect(send).toHaveBeenCalledWith('profiles/disable', { id: 'main', disabled: false })
  })

  it('a start that waits for a fresh read', async () => {
    await render({ order: ['ABC-1'], tracker: { liveSince: '2026-01-02T00:00:00Z' } })
    expect(host.querySelector('.ptable__actions button')!.getAttribute('aria-disabled')).toBe('true')
    expect(text('.ptable__actions')).toContain('Reading tasks')
  })

  it('a held task by its reason', async () => {
    await render({ order: ['ABC-1'], chain: { skipped: { 'p-1': ['ABC-1'] } } })
    expect(text('.card__task-label--held')).toContain('Skipped')
  })
})

describe('the lane that waits for the person comes first (BTN-2234)', () => {
  const session = (task: string, lamp: string, more: object = {}) => ({ task, project: 'p-1', lamp, asking: false, ask: null, background: null, account: null, contextTokens: 1000, contextWindow: null, action: null, ...more })
  const asked: Chain = {
    order: ['ABC-1', 'ABC-2'],
    active: lanes,
    sessions: [session('ABC-1', 'working'), session('ABC-2', 'waiting', { ask: { questions: [] } })],
  }

  it('on the row and on the card alike', async () => {
    await render(asked)
    expect(host.querySelector('.ptable__lane .card__task-id')!.textContent).toBe('ABC-2')
    await act(async () => root.render(createElement(MemoryRouter, null, createElement(ProjectCard, { state: live.state as EvenKeelState, project: 'p-1', turn: 0 }))))
    expect(host.querySelector('.card__task .card__task-id')!.textContent).toBe('ABC-2')
    expect(host.querySelector('.card__task .lamp--waiting')).not.toBeNull()
  })
})

describe("a running task's action line (BTN-2165)", () => {
  const MEME = 'A long line about the harbour'
  const acting = (at: string, text: string): Chain => ({
    order: ['ABC-1'],
    active: [{ project: 'p-1', current: { task: 'ABC-1' }, paused: false, error: null }],
    sessions: [{ task: 'ABC-1', project: 'p-1', lamp: 'working', background: null, account: null, contextTokens: 1000, contextWindow: null, action: { at, kind: 'tool', text } }],
  })
  const printed = (selector: string) => {
    const line = host.querySelector(`${selector} [aria-hidden]`)!
    const rest = line.querySelector('.typed__rest')?.textContent ?? ''
    return line.textContent!.slice(0, line.textContent!.length - rest.length)
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it("types at once while the page's only typist is busy with the line under the title", async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    const meme = createElement(Typed, { parts: [MEME], pace: { charMs: 1000, pauseMs: 0 }, className: 'meme' })
    const page = (table: ReactNode) => createElement(Typists, { count: 1, children: createElement(Fragment, null, meme, table) })
    await render(acting('1', 'Read src/index.ts'), page)
    await render(acting('2', 'Run the tests'), page)
    await act(async () => vi.advanceTimersByTime(2500))
    expect(printed('.meme')).toBe(MEME.slice(0, 2))
    expect(printed('.screen__line:not(.screen__line--out)')).toBe('Run the tests')
  })
})

describe("a held lane's action line (BTN-2229)", () => {
  const COMMAND = '$ npm test'
  const hold = { at: '2026-01-01T04:00:00Z', account: 'main', resetsAt: '2026-01-01T04:20:00Z', lastReplyAt: null, then: 'resume', acted: null }
  const held = (limit: object | undefined, session: object = {}): Chain => ({
    order: ['ABC-1'],
    active: [{ project: 'p-1', current: { task: 'ABC-1', ...(limit !== undefined && { limit }) }, paused: false, error: null }],
    sessions: [{ task: 'ABC-1', project: 'p-1', lamp: 'finished', asking: false, ask: null, waitingFor: null, startupDialog: null, background: null, account: null, contextTokens: 1000, contextWindow: null, action: { at: '1', kind: 'tool', text: COMMAND }, ...session }],
  })
  const line = () => host.querySelector('.ptable__now .block__action')!

  it('says the limit the lane waits out, as the chain row does', async () => {
    await render(held(hold))
    expect(line().getAttribute('title')).toContain('continues this session')
    expect(line().classList.contains('screen--error')).toBe(true)
  })

  it.each<[string, object | undefined, object]>([
    ['the lane waits for nothing', undefined, {}],
    ['the wait is acted on', { ...hold, acted: 'relay' }, {}],
    ['the wait is a temporary model error', { ...hold, transient: true }, {}],
    ['the session is at work', hold, { lamp: 'working' }],
    ['the session hit the limit itself', hold, { lamp: 'limit' }],
    ['the session asks a question', hold, { lamp: 'waiting', ask: { questions: [] } }],
  ])('keeps the last action when %s', async (_name, limit, session) => {
    await render(held(limit, session))
    expect(line().getAttribute('title')).toBe(COMMAND)
  })

  it("does not take another lane's wait", async () => {
    const chain = held(undefined)
    await render({ ...chain, order: ['ABC-1', 'ABC-2'], active: [...chain.active!, { project: 'p-1', current: { task: 'ABC-2', limit: hold }, paused: false, error: null, machine: 'desk' }] })
    const own = host.querySelector('.ptable__lane .card__task-id')!.textContent
    expect(own).toBe('ABC-1')
    expect(line().getAttribute('title')).toBe(COMMAND)
  })
})
