// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeakId, type LeaksQuery, type StatsLeaks } from '../../../src/stats/leaks.js'
import { fail } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { PageCard } from '../pages/OpenCard.js'
import { projectPath } from '../projectLookup.js'
import { watchWindows } from '../ui/windowStack.js'
import { FindingModal } from './FindingModal.js'
import { findingRows } from './findings.js'
import { LeakRow } from './LeakRow.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const source = createFakeSource('?delay=0')
const state = source.snapshot().state!
const project = state.projects.find((id) => state.projectKeys[id] === 'ABC')!

// The fake's tasks: ABC-4 ran in two sessions, ABC-6 in one, ABC-1 in none it knows of.
const TWO = 'ABC-4'
const ONE = 'ABC-6'
const NONE = 'ABC-1'
const KNOWN = '00000000-0000-4000-8000-000000000105'
const GONE = '00000000-0000-4000-8000-000000000999'
const TITLE = 'A title long enough to be cut under the key'

const leaks: StatsLeaks = {
  at: '2026-12-26T10:00:00Z',
  key: 'ABC',
  norms: DEFAULT_LEAK_NORMS,
  failed: {},
  start: { over: false, sessions: 0, median: null },
  reread: { over: false, reads: 0, repeats: 0, share: null, files: [] },
  loops: {
    over: true,
    count: 2,
    rows: [
      { sessionId: KNOWN, task: 'ABC-5', title: TITLE, brief: 'Bash npm test', error: 'boom', times: 9, callId: 'toolu_fake_c4' },
      { sessionId: GONE, task: null, title: null, brief: 'Read a.ts', error: 'gone', times: 3, callId: 'toolu_fake_c1' },
    ],
  },
  ramp: {
    over: true,
    sessions: 9,
    count: 3,
    median: 50_000,
    rows: [
      { sessionId: KNOWN, task: 'ABC-5', title: TITLE, tokens: 138_000 },
      { sessionId: GONE, task: null, title: null, tokens: 100_000 },
      { sessionId: KNOWN, task: 'ABC-FIX', title: null, tokens: 90_000 },
    ],
  },
  overEstimate: {
    over: true,
    closed: 9,
    count: 3,
    rows: [TWO, ONE, NONE].map((task) => ({
      task, title: TITLE, estimateMin: 10, workMin: 78, waitMin: 5, ratio: 7.8, splitOffered: false,
      commands: [{ command: 'npm test', times: 1, minutes: 5, sessionId: KNOWN, callId: 'c1' }],
    })),
    waited: { count: 0, minutes: 0, rows: [] },
  },
  bigModel: {
    over: true,
    count: 2,
    cost: 4,
    limit: null,
    rows: [TWO, ONE].map((task) => ({ task, title: TITLE, estimateMin: 5, model: 'claude-opus-5-5', effort: 'high', cost: 2, limit: null })),
  },
  hooks: { over: false, tokens: null, rows: [] },
  heavy: { over: false, calls: 0, count: 0, tokens: 0, rows: [] },
  unused: { over: false, sessions: 0, count: 0, rows: [], postponed: [], kept: [] },
}

const query: LeaksQuery = { scope: 'all', account: null, tz: 'UTC', from: '2026-11-27', to: '2026-12-26', project }

const findingOf = (id: LeakId) => findingRows(leaks, null).find((row) => row.id === id)!

let root: Root
let unwatch: () => void
let closed: ReturnType<typeof vi.fn<() => void>>

const step = async (run: () => void = () => {}) => {
  await act(async () => run())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))
}

async function until(selector: string): Promise<HTMLElement> {
  for (let tries = 0; tries < 200 && document.querySelector(selector) === null; tries++) await step()
  return document.querySelector<HTMLElement>(selector)!
}

async function mount(content: ReturnType<typeof createElement>, live: LiveSource = source) {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const page = createElement(MemoryRouter, { initialEntries: ['/leaks?period=30d'] }, content, createElement(PageCard, { state }))
  await step(() => root.render(createElement(LiveProvider, { source: live, children: page })))
}

const WINDOW = '.finding'
const CARD = '.task-card'
const CHAT = '.transcript'
const LIST = '.leaks-sessions'

/** The finding's window with its row at `index` picked. */
async function open(id: LeakId, index = 0, live?: LiveSource) {
  await mount(
    createElement(FindingModal, {
      row: findingOf(id), query, leaks, inventory: null, project: 'ABC', projectId: project, period: 'last 30 days', names: {},
      onUnused: () => {}, onNorm: () => {}, onClose: closed,
    }),
    live,
  )
  await step(() => document.querySelectorAll<HTMLElement>(`${WINDOW} .finding__row`)[index]!.click())
}

const shown = (selector: string) => document.querySelector(`${selector}[open]:not([data-window-leaving])`) !== null
const inside = () => document.querySelector<HTMLElement>(`${WINDOW} .finding__inside`)!
const cardButton = () => inside().querySelector<HTMLAnchorElement>('a.finding__task')
const chatButton = () => inside().querySelector<HTMLButtonElement>('button.finding__session')!
const escape = (selector: string) => step(() => document.querySelector(`${selector}[open]`)!.dispatchEvent(new Event('cancel', { cancelable: true })))

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  unwatch = watchWindows()
  closed = vi.fn<() => void>()
})

afterEach(async () => {
  await act(async () => root.unmount())
  unwatch()
  document.body.innerHTML = ''
})

describe.each<[LeakId, string]>([['overEstimate', TWO], ['bigModel', TWO], ['ramp', 'ABC-5'], ['loops', 'ABC-5']])('a row of %s', (id, task) => {
  it('names its task with its title, and "Task" opens the card over the window', async () => {
    await open(id)
    expect(inside().textContent).toContain(task)
    expect(cardButton()!.getAttribute('href')).toBe(`${projectPath(project)}?task=${task}`)
    expect(inside().innerHTML).toContain(TITLE)
    await step(() => cardButton()!.click())
    await until(CARD)
    expect([shown(CARD), shown(WINDOW)]).toEqual([true, true])
    await escape(CARD)
    expect([shown(CARD), shown(WINDOW), closed.mock.calls.length]).toEqual([false, true, 0])
  })

  it('leaves Ctrl+click and the middle button to the browser, which opens the link in a new tab', async () => {
    await open(id)
    const press = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    let kept = false
    document.addEventListener('click', (event) => { kept = !event.defaultPrevented; event.preventDefault() }, { once: true })
    await step(() => cardButton()!.dispatchEvent(press))
    expect([kept, shown(CARD)]).toEqual([true, false])
  })
})

describe.each<LeakId>(['ramp', 'loops'])('a row of %s, whose session is known', (id) => {
  it('opens that very session, only to read, and Escape closes the chat alone', async () => {
    await open(id)
    await step(() => chatButton().click())
    const chat = await until(CHAT)
    expect(chat.getAttribute('aria-label')).toBe(t.session.transcriptDialog(KNOWN.slice(0, 8)))
    expect(chat.querySelector('.composer textarea, .chat__field')).toBeNull()
    await step(() => chat.dispatchEvent(new Event('close')))
    expect([shown(CHAT), shown(WINDOW), closed.mock.calls.length]).toEqual([false, true, 0])
  })

  it('names a session without a task as such, with no link, and its chat says the transcript is gone', async () => {
    await open(id, 1)
    expect(cardButton()).toBeNull()
    expect(inside().textContent).toContain(t.leaks.advice.noTask)
    await step(() => chatButton().click())
    await until(`${CHAT} .placeholder`)
    expect(document.querySelector(CHAT)!.textContent).toContain(t.session.notFound)
  })
})

it('gives no link to a fix of main, which has no card', async () => {
  await open('ramp', 2)
  expect(cardButton()).toBeNull()
  expect(inside().textContent).toContain('ABC-FIX')
})

it('opens a long command in the chat of the session it ran in, not in the list of the task’s sessions', async () => {
  await open('overEstimate')
  await step(() => inside().querySelector<HTMLButtonElement>('.finding__piece--go')!.click())
  const chat = await until(CHAT)
  expect(chat.getAttribute('aria-label')).toBe(t.session.transcriptDialog(KNOWN.slice(0, 8)))
  expect(shown(LIST)).toBe(false)
})

describe.each<LeakId>(['overEstimate', 'bigModel'])("a row of %s, which knows only its task", (id) => {
  it('opens the only session of a task at once', async () => {
    await open(id, 1)
    await step(() => chatButton().click())
    const chat = await until(CHAT)
    expect(chat.getAttribute('aria-label')).toBe(t.session.transcriptDialog(state.taskSessions[ONE]![0]!.sessionId.slice(0, 8)))
    expect(shown(LIST)).toBe(false)
  })

  it('lists the sessions of a task with several, and the chosen one opens over the list', async () => {
    await open(id)
    await step(() => chatButton().click())
    await until(`${LIST} .sessions__open`)
    const rows = document.querySelectorAll<HTMLButtonElement>(`${LIST} .sessions__open`)
    expect(rows).toHaveLength(2)
    await step(() => rows[1]!.click())
    const chat = await until(CHAT)
    expect(chat.getAttribute('aria-label')).toBe(t.session.transcriptDialog(state.taskSessions[TWO]![1]!.sessionId.slice(0, 8)))
    await step(() => chat.dispatchEvent(new Event('close')))
    expect([shown(CHAT), shown(LIST), shown(WINDOW)]).toEqual([false, true, true])
    await escape(LIST)
    expect([shown(LIST), shown(WINDOW), closed.mock.calls.length]).toEqual([false, true, 0])
  })
})

it('says a task has no sessions Even Keel knows of', async () => {
  await open('overEstimate', 2)
  await step(() => chatButton().click())
  await until(`${LIST} .placeholder`)
  expect(document.querySelector(LIST)!.textContent).toContain(t.leaks.advice.noSessions)
})

it('says why the sessions could not be read, with Retry', async () => {
  let failing = true
  const query: LiveSource['query'] = async (name, body) => {
    if (name === 'history/task' && failing) throw fail('machine.readLate', { seconds: 60 })
    return source.query(name, body)
  }
  await open('overEstimate', 2, { ...source, query })
  await step(() => chatButton().click())
  await until(`${LIST} .read-failure`)
  failing = false
  await step(() => document.querySelector<HTMLButtonElement>(`${LIST} .read-failure button`)!.click())
  await until(`${LIST} .placeholder`)
  expect(document.querySelector(`${LIST} .read-failure`)).toBeNull()
})

describe('the row of a finding on the page', () => {
  const row = (id: LeakId) => mount(createElement(LeakRow, { row: findingOf(id), project }))

  it('names its worst task by a link that opens the card', async () => {
    await row('overEstimate')
    const link = document.querySelector<HTMLAnchorElement>('.leaks-row__line a')!
    expect(link.textContent).toBe(TWO)
    expect(link.closest('.leaks-row__line')!.textContent).toBe(t.leaks.overEstimate.line(TWO, '10 min', '1 h 18 min'))
    await step(() => link.click())
    await until(CARD)
    expect(shown(CARD)).toBe(true)
  })

  it('does so inside the line of the long ramp-up', async () => {
    await row('ramp')
    expect(document.querySelector('.leaks-row__line a')!.textContent).toBe('ABC-5')
    expect(document.querySelector('.leaks-row__line')!.textContent).toBe(t.leaks.ramp.line('ABC-5', '138k'))
  })
})
