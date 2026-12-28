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
import { EDGE_MS, LEAVE_MS } from './railSlide.js'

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

/** The media queries that hold, such as a screen without hover. */
let holding: string[]

async function mount() {
  const page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  const source = {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => snapshot,
    command: (name: string, body?: Record<string, unknown>) => command(name, body),
  } as unknown as LiveSource
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: [createElement(Rail, { key: 'rail' }), createElement(Address, { key: 'address' })] }))))
  drawn.length = 0
}

async function remount() {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  await mount()
}

beforeEach(async () => {
  localStorage.clear()
  holding = []
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: holding.includes(query), addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW)
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return [...(this.parentElement?.children ?? [])].indexOf(this) * ROW
  })
  listeners = new Set()
  command = vi.fn<LiveSource['command']>(() => new Promise(() => {}))
  push(fakeState('live', false, 0, [], null, null, null))
  await mount()
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const rail = () => document.querySelector<HTMLElement>('nav.rail')!
const lock = () => document.querySelector<HTMLButtonElement>('.rail__lock')
const edge = () => document.querySelector<HTMLElement>('.rail-edge')
const mark = () => document.querySelector('.rail-edge__mark')
const away = () => rail().classList.contains('rail--away')
const pointAt = (target: Element) => act(async () => void target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })))
const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))

/** The list left unlocked by an earlier visit. */
async function loose() {
  localStorage.setItem('even-keel.rail.lock', 'loose')
  await remount()
}

describe('the lock', () => {
  it('is closed at first, and the page stands beside the list', () => {
    expect(lock()!.getAttribute('aria-pressed')).toBe('true')
    expect(edge()).toBeNull()
    expect(document.documentElement.hasAttribute('data-rail')).toBe(true)
  })

  it('opened gives the page the whole width, leaves the list under the pointer, and stays so after a reload', async () => {
    await pointAt(lock()!)
    await act(async () => lock()!.click())
    expect(lock()!.getAttribute('aria-pressed')).toBe('false')
    expect(document.documentElement.hasAttribute('data-rail')).toBe(false)
    expect(away()).toBe(false)
    await remount()
    expect(lock()!.getAttribute('aria-pressed')).toBe('false')
    expect(away()).toBe(true)
  })

  it('is absent and the list stands where there are no projects', async () => {
    await act(async () => push({ ...state!, projects: [] }))
    await loose()
    expect(lock()).toBeNull()
    expect(edge()).toBeNull()
    expect(away()).toBe(false)
  })

  it('is absent and the list stands on a screen that cannot hover', async () => {
    holding = ['(hover: none)']
    await loose()
    expect(lock()).toBeNull()
    expect(away()).toBe(false)
    expect(document.documentElement.hasAttribute('data-rail')).toBe(true)
  })
})

describe('an unlocked list', () => {
  it('comes to the pointer at the edge and goes after it, drawing no row', async () => {
    await loose()
    vi.useFakeTimers()
    await pointAt(edge()!)
    await pass(EDGE_MS)
    expect(away()).toBe(false)
    await pointAt(document.body)
    await pass(LEAVE_MS - 1)
    expect(away()).toBe(false)
    await pass(1)
    expect(away()).toBe(true)
    expect(drawn).toEqual([])
  })

  it('does not go from under a project dragged past it', async () => {
    await loose()
    vi.useFakeTimers()
    await pointAt(edge()!)
    await pass(EDGE_MS)
    await pointer('pointerdown', row(order()[0]!), 10)
    await pointer('pointermove', window, 10 + ROW)
    await pointAt(document.body)
    await pass(LEAVE_MS * 2)
    expect(away()).toBe(false)
    await pointer('pointerup', window, 10 + ROW)
    await pass(LEAVE_MS)
    expect(away()).toBe(true)
  })

  it('comes with the numbers while Alt is held', async () => {
    await loose()
    vi.useFakeTimers()
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })))
    await pass(200)
    expect(away()).toBe(false)
    expect(document.querySelector('.rail__digit')).not.toBeNull()
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })))
    expect(away()).toBe(true)
  })

  it('stays away for a combination pressed with Alt', async () => {
    await loose()
    vi.useFakeTimers()
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })))
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', altKey: true })))
    await pass(1000)
    expect(away()).toBe(true)
  })

  it('leaves a mark at the edge while a project waits for the person', async () => {
    await loose()
    expect(mark()).not.toBeNull()
    await act(async () => push(null))
    expect(mark()).toBeNull()
    await act(async () => push({ ...fakeState('live', false, 0, [], null, null, null), sessions: [], pulse: {} }))
    expect(rows().length).toBeGreaterThan(0)
    expect(mark()).toBeNull()
  })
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
    // Past the neighbour's middle: its middle means "into a folder".
    await pointer('pointermove', window, 10 + 2 * ROW + 40)
    expect(row(first!).hasAttribute('data-lifted')).toBe(true)
    await pointer('pointerup', window, 10 + 2 * ROW + 40)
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

describe('folders', () => {
  const folderKey = () => document.querySelector<HTMLElement>('[data-folder-key]')!
  const card = () => document.querySelector<HTMLElement>('[data-folder-card]')
  const inCard = () => [...document.querySelectorAll<HTMLElement>('[data-folder-card] [data-in]')].map((each) => each.dataset.project)
  const sent = () => command.mock.calls.at(-1)![1] as { order: string[]; folders?: { name: string | null; projects: string[] }[] }
  const key = (type: string, code: string, altKey: boolean) => act(async () => void window.dispatchEvent(new KeyboardEvent(type, { key: code.replace('Digit', ''), code, altKey, bubbles: true, cancelable: true })))

  /** A folder of the first two projects of the list. */
  async function foldered(): Promise<string[]> {
    const [first, second] = order()
    await act(async () => push({ ...state!, folders: [{ id: 'f1', name: null, projects: [first!, second!] }] }))
    return [first!, second!]
  }

  it('is made of a project dropped on another one and held there', async () => {
    const [first, second] = order()
    // A list with no box is all edge to a drag, and it would scroll the aim away.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 1000))
    vi.useFakeTimers()
    await pointer('pointerdown', row(first!), 10)
    await pointer('pointermove', window, ROW + ROW / 2)
    await pass(220)
    await pointer('pointerup', window, ROW + ROW / 2)
    expect(sent().folders).toEqual([expect.objectContaining({ name: null, projects: [second, first] })])
    expect(document.querySelector('[data-folder-key]')).not.toBeNull()
  })

  it('opens by a press, and closes by Escape or a press outside', async () => {
    const members = await foldered()
    await act(async () => folderKey().click())
    expect(inCard()).toEqual(members)
    await press('Escape', document.body)
    expect(card()).toBeNull()
    await act(async () => folderKey().click())
    await pointer('pointerdown', document.body, 0)
    expect(card()).toBeNull()
  })

  it.each([
    { where: 'far from the top', folderTop: 450, cardHeight: 200, top: 392, from: 35 },
    { where: 'at the rail’s foot', folderTop: 750, cardHeight: 200, top: 542, from: 185 },
    { where: 'with no room for the card', folderTop: 450, cardHeight: 900, top: 8, from: 419 },
  ])('stands its card beside a folder $where', async ({ folderTop, cardHeight, top, from }) => {
    await foldered()
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.matches('.rail-card') ? cardHeight : ROW
    })
    // As in a browser, the wrapper the card sits in (`display: contents`) and all else unnamed here have no box.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('nav.rail')) return new DOMRect(0, 50, 240, 750)
      if (this.matches('[data-folder-key]')) return new DOMRect(0, folderTop, 240, ROW)
      return new DOMRect()
    })
    await act(async () => folderKey().click())
    expect(card()!.style.top).toBe(`${top}px`)
    expect(card()!.style.getPropertyValue('--from')).toBe(`${from}px`)
  })

  it('takes a name, and gives it up on Escape', async () => {
    await foldered()
    await act(async () => folderKey().click())
    const rename = async (text: string, how: string) => {
      await act(async () => card()!.querySelector<HTMLElement>('.rail-card__name')!.click())
      const input = card()!.querySelector('input')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await press(how, input)
    }
    await rename('Web', 'Escape')
    expect(command).not.toHaveBeenCalled()
    expect(card()).not.toBeNull()
    await rename('Web', 'Enter')
    expect(sent().folders).toEqual([expect.objectContaining({ name: 'Web' })])
    expect(card()!.querySelector('.rail-card__name')!.textContent).toBe('Web')
  })

  it('is gone once one project is carried out of it, leaving both in the list', async () => {
    const [first, second] = await foldered()
    await act(async () => folderKey().click())
    const carried = card()!.querySelector<HTMLElement>(`[data-project="${first}"]`)!
    await pointer('pointerdown', carried, 10)
    await pointer('pointermove', window, 10 * ROW)
    await pointer('pointerup', window, 10 * ROW)
    expect(sent()).not.toHaveProperty('folders', expect.arrayContaining([expect.anything()]))
    expect(document.querySelector('[data-folder-key]')).toBeNull()
    expect(card()).toBeNull()
    expect(order().slice(-1)).toEqual([first])
    expect(order()).toContain(second)
  })

  it('opens by Alt with its digit, then the project by a second digit', async () => {
    const [, second] = await foldered()
    await key('keydown', 'Digit1', true)
    expect(card()).not.toBeNull()
    expect(address).toBe('/')
    await key('keydown', 'Digit2', true)
    expect(address).toBe(`/p/${second}`)
    expect(card()).toBeNull()
  })

  it('closes once Alt is let go', async () => {
    await foldered()
    await key('keydown', 'Digit1', true)
    await key('keyup', 'Alt', false)
    expect(card()).toBeNull()
  })
})

it('stands as rows without words while there is no state', async () => {
  await act(async () => push(null))
  expect(document.querySelectorAll('.rail-skeleton').length).toBeGreaterThan(0)
  expect(rows()).toEqual([])
})
