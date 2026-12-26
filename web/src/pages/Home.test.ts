// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { fakeState } from '../live/fakeState.js'
import { Home } from './Home.js'
import { memeSet } from './memeSet.js'
import { ProjectNotices } from './ProjectNotices.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const DAY = '2026-03-10'
let root: Root
let address: string
let narrow: boolean
let command: ReturnType<typeof vi.fn<LiveSource['command']>>

const base = () => fakeState('live', false, 0, [], null, null, null)
const launched = (state: EvenKeelState, counts: Record<string, number>): EvenKeelState => ({ ...state, launches: [{ day: DAY, counts }] })
const empty = (state: EvenKeelState): EvenKeelState => ({ ...state, projects: [], projectKeys: {}, projectLabels: {}, tasks: [], demo: null, config: { ...state.config, projects: {} } })

function Address() {
  address = useLocation().pathname
  return null
}

async function show(state: EvenKeelState, page: ReactElement = createElement(Home, { state })) {
  const never = () => new Promise(() => {})
  const source = new Proxy({ subscribe: () => () => {}, snapshot: () => snapshot, command } as Record<string, unknown>, {
    get: (target, name: string) => target[name] ?? never,
  }) as unknown as LiveSource
  const snapshot = { state, link: 'live' }
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const routes = createElement(Routes, null, createElement(Route, { path: '/', element: page }), createElement(Route, { path: '*', element: null }))
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(LiveProvider, { source, children: [createElement(Address, { key: 'address' }), createElement('div', { key: 'page' }, routes)] }))))
}

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)
const tale = () => [...document.querySelectorAll('.idle__press > :not(.idle__room)')].map((each) => each.textContent).join()

beforeEach(() => {
  narrow = false
  address = '/'
  command = vi.fn<LiveSource['command']>(() => new Promise(() => {}))
  HTMLElement.prototype.showPopover = () => {}
  HTMLElement.prototype.hidePopover = () => {}
  // Reduced motion: a line is on the page whole, with no clock to wind.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion') || (query === '(max-width: 760px)' && narrow),
    addEventListener() {},
    removeEventListener() {},
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('with projects', () => {
  it('has the boat, a line and the chart, and no button to add a project', async () => {
    await show(launched(base(), { ABC: 3 }))
    expect(find('.idle__voyage')).not.toBeNull()
    expect(tale()).not.toBe('')
    expect(find('.chart')).not.toBeNull()
    expect(document.body.textContent).not.toContain(t.home.addFirst)
  })

  it('opens a project from the chart', async () => {
    await show(launched(base(), { ABC: 3 }))
    await act(async () => find<HTMLAnchorElement>('.chart__key-link')!.click())
    expect(address).toBe('/p/ABC')
  })

  it('has no chart while nothing was launched, or only a test project was', async () => {
    const state = base()
    const test = state.projects.find((id) => state.config.projects[id]?.testProject)!
    await show(launched(state, { [test]: 5 }))
    expect(find('.idle__voyage')).not.toBeNull()
    expect(find('.chart')).toBeNull()
  })

  it('draws another line at each press, never the same twice in a row', async () => {
    await show(base())
    for (let press = 0; press < 20; press++) {
      const before = tale()
      await act(async () => find('.idle__press')!.click())
      expect(tale()).not.toBe(before)
    }
  })
})

describe('with no project', () => {
  it('offers to add one or to look at the demo', async () => {
    await show(empty(base()))
    expect(find('.idle__voyage')).not.toBeNull()
    expect(find('.harbor__actions a')?.textContent).toBe(t.home.addFirst)
    await act(async () => find('.harbor__actions button')!.click())
    expect(command.mock.calls.map(([name]) => name)).toEqual(['demo/start'])
  })

  it('offers nothing while the config does not parse: its projects are unknown, not none', async () => {
    await show({ ...empty(base()), configError: { code: 'config.parse' } as unknown as EvenKeelState['configError'] })
    expect(find('.idle__voyage')).not.toBeNull()
    expect(find('.harbor__actions')).toBeNull()
  })
})

describe('on a phone', () => {
  it('is the list of projects instead of the boat and the chart', async () => {
    narrow = true
    await show(launched(base(), { ABC: 3 }))
    expect(find('.rail--page')?.textContent).toContain('ABC')
    expect(find('.rail--page')?.textContent).toContain(t.rail.add)
    expect(find('.idle__voyage')).toBeNull()
    expect(find('.chart')).toBeNull()
  })

  it('has the boat when there is no project', async () => {
    narrow = true
    await show(empty(base()))
    expect(find('.idle__voyage')).not.toBeNull()
    expect(find('.harbor__actions')).not.toBeNull()
  })
})

describe('the lines about projects', () => {
  it('are told of every project they are true of, by its label', () => {
    const state = base()
    const bare = { ...state, projectLabels: { ...state.projectLabels, XYZ: 'Shop' }, tasks: state.tasks.filter((task) => !task.id.startsWith('XYZ-')) }
    const { projects } = memeSet(bare, ['ABC', 'XYZ'], () => null)
    expect(projects.map((each) => each.label)).toEqual([state.projectLabels.ABC, 'Shop'])
    expect(projects[1]!.moments).not.toEqual(projects[0]!.moments)
  })

  it('count what a project cost by its own number', () => {
    const spent = (dear: string) => memeSet(base(), ['ABC', 'OPS'], (project) => (project === dear ? 5000 : 1)).projects.filter((each) => each.moments.includes('spend'))
    expect(spent('ABC').map((each) => each.label)).toEqual(['ABC'])
    expect(spent('OPS').map((each) => each.label)).toEqual(['OPS'])
  })
})

describe('a project on a turned-off tracker profile', () => {
  it('says so on its page and turns the profile on', async () => {
    const state = base()
    const off = { ...state, trackers: state.trackers.map((each) => (each.projects.includes('ABC') ? { ...each, disabled: true as const } : each)) }
    const { name } = off.trackers.find((each) => each.projects.includes('ABC'))!
    await show(off, createElement(ProjectNotices, { state: off, project: 'ABC', rows: [] }))
    const button = [...document.querySelectorAll('button')].find((each) => each.textContent === t.fix.enableProfile)
    await act(async () => button!.click())
    expect(command).toHaveBeenCalledExactlyOnceWith('profiles/disable', { id: name, disabled: false })
  })
})
