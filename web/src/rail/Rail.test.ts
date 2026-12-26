// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import type { LiveSnapshot, LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { fakeState } from '../live/fakeState.js'
import { Rail } from './Rail.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

/** The lamp is drawn with its row and only then, so it counts the rows' renders. */
const drawn = vi.hoisted(() => [] as string[])
vi.mock('./RailLamp.js', () => ({
  RailLamp: ({ row }: { row: { project: string } }) => {
    drawn.push(row.project)
    return null
  },
}))

const ROW = 54
let state: EvenKeelState | null
let snapshot: LiveSnapshot
let listeners: Set<() => void>
let command: ReturnType<typeof vi.fn<LiveSource['command']>>
let root: Root
let address: string

function Address() {
  address = useLocation().pathname
  return null
}

const rows = () => [...document.querySelectorAll<HTMLElement>('li[data-main]')]
const order = () => rows().map((row) => row.dataset.glide)
const row = (project: string) => rows().find((each) => each.dataset.glide === project)!

function push(next: EvenKeelState | null) {
  state = next
  snapshot = { state, link: 'live' as LiveSnapshot['link'] }
  for (const each of listeners) each()
}

const pointer = (type: string, target: EventTarget, clientY: number) =>
  act(async () => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', clientY })))
const press = (key: string, target: EventTarget, altKey = false) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true })))

const patchSession = (each: EvenKeelState, task: string, patch: Partial<SessionView>): EvenKeelState => ({
  ...each,
  sessions: each.sessions.map((session) => (session.task === task ? { ...session, ...patch } : { ...session })),
})

beforeEach(async () => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW)
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return [...(this.parentElement?.children ?? [])].indexOf(this) * ROW
  })
  listeners = new Set()
  command = vi.fn<LiveSource['command']>(() => new Promise(() => {}))
  push(fakeState('live', false, 0, [], null, null, null))
  const source = {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => snapshot,
    command: (name: string, body?: Record<string, unknown>) => command(name, body),
  } as unknown as LiveSource
  const page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: [createElement(Rail, { key: 'rail' }), createElement(Address, { key: 'address' })] }))))
  drawn.length = 0
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('what a state event draws', () => {
  it('one row for a session whose state changed', async () => {
    await act(async () => push(patchSession(state!, 'ABC-5', { lamp: 'waiting', asking: true })))
    expect(drawn).toEqual(['ABC'])
  })

  it('no row for what the rail does not show, such as a growing context', async () => {
    await act(async () => push(patchSession(state!, 'ABC-5', { contextTokens: 123_456 })))
    expect(drawn).toEqual([])
  })
})

describe('the order', () => {
  it('follows a drag at once and sends the main part alone', async () => {
    const [first, second, third] = order()
    await pointer('pointerdown', row(first!), 10)
    await pointer('pointermove', window, 10 + 2 * ROW)
    expect(row(first!).className).toContain('rail__item--held')
    await pointer('pointerup', window, 10 + 2 * ROW)
    expect(order().slice(0, 3)).toEqual([second, third, first])
    expect(command).toHaveBeenCalledExactlyOnceWith('chain/queue', { order: order() })
  })

  it('stays as it was after Escape', async () => {
    const before = order()
    await pointer('pointerdown', row(before[0]!), 10)
    await pointer('pointermove', window, 10 + 2 * ROW)
    await press('Escape', document.body)
    await pointer('pointerup', window, 10 + 2 * ROW)
    expect(order()).toEqual(before)
    expect(command).not.toHaveBeenCalled()
  })

  it('opens nothing by the click that ends a drag, and the project by an ordinary one', async () => {
    const id = order()[0]!
    const link = row(id).querySelector<HTMLElement>('[data-press-key]')!
    await pointer('pointerdown', link, 10)
    await pointer('pointermove', window, 10 + ROW)
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
    await act(async () => link.click())
    expect(address).toBe('/')
    await act(async () => new Promise((done) => setTimeout(done)))
    await act(async () => row(id).querySelector<HTMLElement>('[data-press-key]')!.click())
    expect(address).toBe(`/p/${id}`)
  })

  it('keeps the second of two moves when the state brings the first', async () => {
    const answers: (() => void)[] = []
    command.mockImplementation(() => new Promise((done) => answers.push(done)))
    const [first, second, third] = order()
    const key = () => row(first!).querySelector<HTMLElement>('[data-press-key]')!
    await press('ArrowDown', key(), true)
    const once = order()
    await press('ArrowDown', key(), true)
    expect(order().slice(0, 3)).toEqual([second, third, first])
    const full = [...once, ...state!.projects.filter((project) => !once.includes(project))] as string[]
    await act(async () => {
      push({ ...state!, projects: full })
      answers[0]!()
    })
    expect(order().slice(0, 3)).toEqual([second, third, first])
  })

  it('goes back when the service refuses, and says so', async () => {
    const before = order()
    command.mockRejectedValue(new Error('no'))
    await press('ArrowDown', row(before[0]!).querySelector('[data-press-key]')!, true)
    expect(order()).toEqual(before)
    expect(document.querySelector('.rail__failure')).not.toBeNull()
  })
})

it('stands as rows without words while there is no state', async () => {
  await act(async () => push(null))
  expect(document.querySelectorAll('.rail-skeleton').length).toBeGreaterThan(0)
  expect(rows()).toEqual([])
})
