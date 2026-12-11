import { describe, expect, it } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { setLanguage } from '../i18n/index.js'
import type { Hit } from './match.js'
import { settingSource } from './sources.js'

setLanguage('en')

const state = {
  projects: ['p-abc'],
  projectKeys: { 'p-abc': 'ABC' },
  profiles: { profiles: [], kinds: [] },
  machineNames: { pc: 'Workstation', 'machine-1': 'Example laptop', old: 'Example old laptop' },
  liveMachines: ['pc', 'machine-1'],
  ownMachine: 'pc',
} as unknown as EvenKeelState

const ofMachine = (hit: Hit) => hit.id.startsWith('setting:machine:') || hit.id.includes(':machine.')
const machineHits = (context: { current?: string; machine?: string }) => settingSource.hits({ state, chats: new Map(), ...context }).filter(ofMachine)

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
