// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice, type Notice } from '../../../src/notice/notice.js'
import { BacklogPanel } from './BacklogPanel.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})
const read = vi.hoisted(() => vi.fn())
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null, command: vi.fn(), read }), useMissingModels: () => undefined }))
const send = vi.hoisted(() => vi.fn(async () => true))
vi.mock('../live/useCommand.js', () => ({ useCommand: () => ({ send, sending: false, failure: null }) }))

const TASK = {
  id: 'ABC-5',
  project: 'p-1',
  title: 'Sort the inbox',
  status: { name: 'Backlog', category: 'Backlog' },
  priority: 'medium',
  milestone: { id: 'm-1', label: 'v0.2' },
  parent: 'ABC-1',
  labels: [],
  blockedBy: [],
}

let root: Root
let host: HTMLElement
const onCard = vi.fn()
const onMove = vi.fn()

async function render(refused: Notice | null = null, extra: Record<string, unknown> = {}) {
  const props = {
    tasks: [TASK],
    runOf: () => ({ provider: 'claude', model: 'opus', effort: 'high' }),
    works: { 'ABC-5': { files: 2, ahead: 0, path: '/work/abc-5', branch: 'abc-5' } },
    ready: () => ({ refused }),
    links: () => ({ blockers: [{ id: 'ABC-3', title: 'First', lamp: 'ahead' }], dependents: [] }),
    onCard,
    onClose: () => {},
    onPoint: () => {},
    leaving: null,
    onMove,
    onSettled: () => {},
    changed: ['ABC-5'],
    project: 'p-1',
    ...extra,
  } as unknown as Parameters<typeof BacklogPanel>[0]
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(BacklogPanel, props))))
}

async function press(selector: string) {
  const target = host.querySelector(`.backlog__row ${selector}`)
  if (target === null) throw new Error(`no ${selector} in the row`)
  await act(async () => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
})

describe('a press on a backlog row (BTN-2110)', () => {
  it.each([
    ['the key', '.backlog__key'],
    ['the title', '.backlog__name'],
    ['the milestone', '.backlog__milestone-name'],
    ['the work chip', '.chip--work'],
    ['the run label', '.run-label'],
    ['the parent', '.backlog__parent'],
    ['the priority', '.backlog__priority'],
    ['the mark of a changed text', '.chip--changed'],
  ])('on %s opens the card, once', async (_name, selector) => {
    await render()
    await press(selector)
    expect(onCard.mock.calls).toEqual([['ABC-5']])
  })

  it('on "Into the chain" moves the task and opens nothing', async () => {
    await render()
    await press('.backlog__ready svg')
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onCard).not.toHaveBeenCalled()
  })

  it('on "Into the chain" the service refuses, puts the row back at the answer', async () => {
    let answer: (ok: boolean) => void = () => {}
    send.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await render()
    await press('.backlog__ready svg')
    const row = host.querySelector('.backlog__row')!
    expect(row.className).toContain('backlog__row--leaving')
    await act(async () => answer(false))
    expect(row.className).not.toContain('backlog__row--leaving')
    expect(row.className).toContain('backlog__row--back')
  })

  it('leaves no fixed height on a refused row under reduced motion, where no animation ends to take it off', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    send.mockResolvedValueOnce(false)
    await render()
    await press('.backlog__ready svg')
    expect(host.querySelector<HTMLElement>('.backlog__row')!.style.getPropertyValue('--row-height')).toBe('')
  })

  it('on a refused "Into the chain" does nothing', async () => {
    await render(notice('chain.limitsUnread', { account: 'john@example.com' }))
    await press('.backlog__ready svg')
    expect(onMove).not.toHaveBeenCalled()
    expect(onCard).not.toHaveBeenCalled()
  })

  it('on the lock shows the blockers and opens nothing; a blocker there opens its own card', async () => {
    await render()
    await press('.links__count--blockers')
    expect(onCard).not.toHaveBeenCalled()
    await press('.links__task')
    expect(onCard.mock.calls).toEqual([['ABC-3']])
  })
})

describe('what the search found is marked in the row (BTN-2256)', () => {
  async function search(query: string) {
    await render()
    const field = host.querySelector<HTMLInputElement>('.backlog__search-field')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, query)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const marks = () => [...host.querySelectorAll('.backlog__row mark')].map((mark) => [mark.parentElement!.className, mark.textContent])
  const wholeTag = () => host.querySelector('.run-label--found') !== null

  it.each([
    ['abc-5', [['backlog__key', 'ABC-5']]],
    ['INBOX', [['backlog__name', 'inbox']]],
    ['v0.2', [['backlog__milestone-name', 'v0.2']]],
    ['claude opus', [['run-label__provider', 'Claude'], ['run-label__model', 'opus']]],
  ])('%s', async (query, expected) => {
    await search(query)
    expect(marks()).toEqual(expected)
    expect(wholeTag()).toBe(false)
  })

  it('marks the whole run tag for a word it does not spell out: the effort is a scale', async () => {
    await search('high')
    expect(marks()).toEqual([])
    expect(wholeTag()).toBe(true)
  })

  it('marks nothing without a query', async () => {
    await render()
    expect(marks()).toEqual([])
    expect(wholeTag()).toBe(false)
  })

  it('a press on a marked piece still opens the card, once', async () => {
    await search('inbox')
    await press('.backlog__name mark')
    expect(onCard.mock.calls).toEqual([['ABC-5']])
  })
})

describe("the backlog's search by descriptions (BTN-2348)", () => {
  const found = (id: string, snippet?: string | null) => ({ project: 'p-1', id, title: 'x', status: TASK.status, milestone: null, ...(snippet !== undefined && { snippet }) })
  const answer = (tasks: unknown[], notices: unknown[] = []) => read.mockResolvedValue({ tasks, notices })
  const tasks = [TASK, { ...TASK, id: 'ABC-6', title: 'Login page' }, { ...TASK, id: 'ABC-7', title: 'Other' }]
  const toggle = () => host.querySelector<HTMLButtonElement>('.search__switch')
  const keys = () => [...host.querySelectorAll('.backlog__key')].map((key) => key.textContent)

  async function type(query: string) {
    const field = host.querySelector<HTMLInputElement>('.backlog__search-field')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, query)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const settle = () => act(async () => vi.advanceTimersByTimeAsync(400))

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('has no switch where no tracker searches descriptions, and asks nothing', async () => {
    localStorage.setItem('even-keel.search.descriptions', '1')
    await render(null, { tasks })
    await type('login')
    await settle()
    expect(toggle()).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })

  it('asks nothing while the switch is off; on, it asks among the backlog and keeps the choice', async () => {
    answer([])
    await render(null, { tasks, describes: true })
    await type('login')
    await settle()
    expect(read).not.toHaveBeenCalled()
    await act(async () => toggle()!.click())
    await settle()
    expect(toggle()!.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('even-keel.search.descriptions')).toBe('1')
    expect(read).toHaveBeenCalledWith('tasks/search', { text: 'login', project: 'p-1', descriptions: true, among: ['ABC-5', 'ABC-6', 'ABC-7'] }, expect.anything())
  })

  it('adds the tasks found by their descriptions with a piece of it, in the order of the list, each once', async () => {
    localStorage.setItem('even-keel.search.descriptions', '1')
    answer([found('ABC-7', 'the login form hangs'), found('ABC-6'), found('ABC-99', 'login')])
    await render(null, { tasks, describes: true })
    await type('login')
    await settle()
    expect(keys()).toEqual(['ABC-7', 'ABC-6'])
    expect([...host.querySelectorAll('.backlog__snippet')].map((each) => each.textContent)).toEqual(['the login form hangs'])
    expect(host.querySelector('.backlog__snippet mark')!.textContent).toBe('login')
    expect(host.querySelector('.backlog__found')!.textContent).toContain('2')
  })

  it('says "in description" where the tracker gives no text or one without the word', async () => {
    localStorage.setItem('even-keel.search.descriptions', '1')
    answer([found('ABC-5', null), found('ABC-7', 'a piece of something else')])
    await render(null, { tasks, describes: true })
    await type('login')
    await settle()
    expect([...host.querySelectorAll('.backlog__snippet')].map((each) => each.textContent)).toEqual(['in descriptiona piece of something else', 'in description'])
  })

  it('shows the wait and then what the tracker said, and no "nothing found" while it waits', async () => {
    localStorage.setItem('even-keel.search.descriptions', '1')
    answer([], [{ code: 'search.failed', params: { tracker: 'GitHub' } }])
    await render(null, { tasks, describes: true })
    await type('zzz')
    expect(host.querySelector('.search__wait')).not.toBeNull()
    expect(host.querySelector('.backlog__nothing')).toBeNull()
    await settle()
    expect(host.querySelector('.search__wait')).toBeNull()
    expect(host.querySelector('.search__notice')!.textContent).toContain('GitHub')
    expect(host.querySelector('.backlog__nothing')).not.toBeNull()
  })
})
