import { describe, expect, it } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { setLanguage } from '../i18n/index.js'
import { needlesOf, ranked, type Hit } from './match.js'
import { projectSource, settingSource } from './sources.js'
import { MACHINE_PAGE_ENTRIES, MACHINE_VIEW_ENTRIES, PROJECT_ENTRIES, SHARED_ENTRIES } from './settings.js'

setLanguage('en')

const state = {
  projects: ['p-abc'],
  projectKeys: { 'p-abc': 'ABC' },
  profiles: { profiles: [], kinds: [] },
  trackers: [],
  machineNames: { pc: 'Workstation', 'machine-1': 'Example laptop', old: 'Example old laptop' },
  liveMachines: ['pc', 'machine-1'],
  ownMachine: 'pc',
  config: { shared: { browserAskForeign: false } },
} as unknown as EvenKeelState

const ofMachine = (hit: Hit) => hit.id.startsWith('setting:machine:') || hit.id.includes(':machine.')
const machineHits = (context: { current?: string; machine?: string }) => settingSource.hits({ state, chats: new Map(), ...context }).filter(ofMachine)

describe('the search finds a project by its name and its folder (BTN-2097)', () => {
  const projects = {
    ...state,
    projects: ['p-named', 'p-bare'],
    projectKeys: { 'p-named': 'BTN', 'p-bare': 'XYZ' },
    projectLabels: { 'p-named': 'BTN', 'p-bare': 'XYZ' },
    config: {
      projects: {
        'p-named': { name: 'Example Keel', repo: '/home/example/projects/example-app' },
        'p-bare': { name: null, repo: 'C:\\Projects\\demo_tool\\' },
      },
    },
  } as unknown as EvenKeelState
  const found = (query: string) => ranked(projectSource.hits({ state: projects, chats: new Map() }), needlesOf(query), null).map((hit) => hit.key)

  it('finds a project with a unique key by its name, titled with it', () => {
    expect(found('example keel')).toEqual(['BTN'])
    expect(projectSource.hits({ state: projects, chats: new Map() })[0]).toMatchObject({ title: 'Example Keel' })
  })

  it("finds a project without a name by its folder's last segment, spaces standing for dashes and underscores", () => {
    expect(found('demo_tool')).toEqual(['XYZ'])
    expect(found('demo tool')).toEqual(['XYZ'])
    expect(found('example app')).toEqual(['BTN'])
  })

  it("does not find a project by a parent folder of its path", () => {
    expect(found('projects')).toEqual([])
  })
})

describe("the search finds a machine's fields (BTN-2094)", () => {
  it("finds each live machine's page fields, the hub's capacity under its own label", () => {
    const hits = machineHits({})
    expect(hits.map((hit) => hit.href)).toEqual([
      '/machines/pc?setting=capacity',
      '/machines/pc?setting=color',
      '/machines/pc?setting=ownConfig',
      '/machines/machine-1?setting=capacity',
      '/machines/machine-1?setting=color',
      '/machines/machine-1?setting=ownConfig',
    ])
    expect(hits[0]).toMatchObject({ title: "This machine's capacity", facts: ['Workstation'] })
    expect(hits[3]).toMatchObject({ title: 'Tasks at once', facts: ['Example laptop'] })
  })

  it('finds no machine page fields with the hub alone', () => {
    const alone = { ...state, machineNames: { pc: 'Workstation' }, liveMachines: ['pc'] } as EvenKeelState
    expect(settingSource.hits({ state: alone, chats: new Map(), current: 'p-abc', machine: 'pc' }).filter(ofMachine)).toEqual([])
  })

  it("finds the picked machine's view of the project on its page, its address keeping the machine", () => {
    const view = machineHits({ current: 'p-abc', machine: 'machine-1' }).filter((hit) => hit.project === 'p-abc')
    expect(view[0]).toMatchObject({ title: 'Folder', facts: ['Example laptop'], href: '/p/p-abc?machine=machine-1&setting=machine.folder#settings' })
    expect(view.map((hit) => hit.id)).toContain('setting:p-abc:machine.servers')
  })

  it("leaves the own values out of the hub's own view, and the view out without a machine picked or off a project's page", () => {
    const own = machineHits({ current: 'p-abc', machine: 'pc' }).filter((hit) => hit.project === 'p-abc')
    expect(own.map((hit) => hit.id)).toEqual(['setting:p-abc:machine.folder', 'setting:p-abc:machine.pool', 'setting:p-abc:machine.git', 'setting:p-abc:machine.packages'])
    expect(machineHits({ current: 'p-abc' }).filter((hit) => hit.project === 'p-abc')).toEqual([])
    expect(machineHits({ machine: 'machine-1' }).filter((hit) => hit.project !== null)).toEqual([])
  })
})

describe('the search finds the foreign sites of a project only while they are asked about (BTN-2447)', () => {
  it.each([true, false])('the question on: %s', (browserAskForeign) => {
    const asking = { ...state, config: { shared: { browserAskForeign } } } as unknown as EvenKeelState
    const ids = settingSource.hits({ state: asking, chats: new Map(), current: 'p-abc' }).map((hit) => hit.id)
    expect(ids.includes('setting:p-abc:browserAllowed')).toBe(browserAskForeign)
    expect(ids).toContain('setting:p-abc:browserOwn')
  })
})

describe('a setting has its own id in its list: the address and the row are found by it (BTN-2552)', () => {
  it.each([
    ['shared', SHARED_ENTRIES],
    ['project', PROJECT_ENTRIES],
    ['machine page', MACHINE_PAGE_ENTRIES],
    ['machine view', MACHINE_VIEW_ENTRIES],
  ])('%s', (_name, entries: readonly { id: string }[]) => {
    const ids = entries.map((entry) => entry.id)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
  })
})
