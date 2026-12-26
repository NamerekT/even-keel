import { describe, expect, it } from 'vitest'
import type { ActiveChain, ChainMachines, ChainState } from '../chain/model.js'
import type { MachineSystems } from './choice.js'
import { pinnable, pinWaits as waitsOf, projectMachines } from './pins.js'

const P = 'proj-1'

const pinWaits = (project: string, pins: Record<string, string[]>, at: ChainState, hub: ChainMachines, systems: MachineSystems = {}, inherited = false) =>
  waitsOf(project, Object.fromEntries(Object.entries(pins).map(([task, choice]) => [task, { choice, inherited }])), at, hub, systems)

function machines(over: Partial<ChainMachines> & { online?: string[]; holders?: Record<string, string> } = {}): ChainMachines {
  const online = over.online ?? ['own', 'pc', 'srv']
  return {
    own: () => 'own',
    list: () => online.map((id) => ({ id, capacity: 1 })),
    serves: (_project, machine) => ['own', 'pc', 'srv'].includes(machine),
    width: () => 2,
    holder: (_project, task) => over.holders?.[task],
    runs: () => true,
    gone: (machine) => machine === 'old',
    bind: () => {},
    ...over,
  }
}

const lane = (task: string, machine: string, project = P): ActiveChain => ({ project, machine, current: { task } }) as unknown as ActiveChain
const state = (...active: ActiveChain[]): ChainState => ({ active }) as unknown as ChainState

describe('pinnable', () => {
  it('is the pool turned on and not revoked, the own machine of a project with none', () => {
    expect(pinnable(['pc', 'old', 'srv'], ['own', 'pc', 'srv'], 'own')).toEqual(['pc', 'srv'])
    expect(pinnable([], ['own', 'pc'], 'own')).toEqual(['own'])
    expect(pinnable(['old'], ['own'], 'own')).toEqual(['own'])
  })
})

describe('projectMachines (BTN-2424)', () => {
  it("is the project's whole list, turned on or off, without the revoked", () => {
    expect(projectMachines(['pc', 'old', 'srv'], ['srv'], ['own', 'pc', 'srv'], 'own')).toEqual(['pc', 'srv'])
  })

  it('is the own machine of a project with no list', () => {
    expect(projectMachines([], [], ['own', 'pc'], 'own')).toEqual(['own'])
    expect(projectMachines(['old'], [], ['own'], 'own')).toEqual(['own'])
  })

  it('has the own machine while it runs the tasks because every listed one is turned off', () => {
    expect(projectMachines(['pc'], [], ['own', 'pc'], 'own')).toEqual(['own', 'pc'])
    expect(projectMachines(['own', 'pc'], [], ['own', 'pc'], 'own')).toEqual(['own', 'pc'])
  })
})

describe('pinWaits (BTN-1623)', () => {
  it('a pinned task whose machine is online and free waits for nothing', () => {
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(), machines())).toEqual({})
  })

  it('waits "busy" while each online machine of its list runs a task of the project', () => {
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(lane('A-2', 'pc')), machines())).toEqual({ 'A-1': 'busy' })
    // A machine full of another project's lanes is busy as well.
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(lane('B-1', 'pc', 'other')), machines())).toEqual({ 'A-1': 'busy' })
    expect(pinWaits(P, { 'A-1': ['pc', 'srv'] }, state(lane('A-2', 'pc')), machines())).toEqual({})
  })

  it('waits "offline" while no machine of its list is on the link', () => {
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(), machines({ online: ['own', 'srv'] }))).toEqual({ 'A-1': 'offline' })
  })

  it('is "gone" when every machine of its list is revoked or out of the pool', () => {
    expect(pinWaits(P, { 'A-1': ['old'] }, state(), machines())).toEqual({ 'A-1': 'gone' })
    expect(pinWaits(P, { 'A-1': ['far'] }, state(), machines())).toEqual({ 'A-1': 'gone' })
  })

  it('is "off" while the machines of its list left in the project are turned off, on the link or not (BTN-2424)', () => {
    const off = machines({ online: ['own', 'srv'], listed: (_project, machine) => (machine === 'srv' || machine === 'pc' ? 'off' : machine === 'own' ? 'on' : undefined) })
    expect(pinWaits(P, { 'A-1': ['srv'], 'A-2': ['pc'], 'A-3': ['srv', 'old', 'far'] }, state(), off)).toEqual({ 'A-1': 'off', 'A-2': 'off', 'A-3': 'off' })
    expect(pinWaits(P, { 'A-1': ['old', 'far'] }, state(), off)).toEqual({ 'A-1': 'gone' })
  })

  it('counts the reason by the machines turned on once the list has one (BTN-2424)', () => {
    const mixed = (online: string[]) => machines({ online, listed: (_project, machine) => (machine === 'pc' ? 'off' : 'on') })
    expect(pinWaits(P, { 'A-1': ['pc', 'srv'] }, state(), mixed(['own', 'pc']))).toEqual({ 'A-1': 'offline' })
    expect(pinWaits(P, { 'A-1': ['pc', 'srv'] }, state(lane('A-2', 'srv')), mixed(['own', 'pc', 'srv']))).toEqual({ 'A-1': 'busy' })
    expect(pinWaits(P, { 'A-1': ['pc', 'srv'] }, state(), mixed(['own', 'pc', 'srv']))).toEqual({})
  })

  it('a task held by its own pinned machine, turned off since, waits "off" (BTN-2424)', () => {
    const off = machines({ holders: { 'A-1': 'pc' }, listed: (_project, machine) => (machine === 'pc' ? 'off' : 'on') })
    expect(pinWaits(P, { 'A-1': ['pc', 'srv'] }, state(), off)).toEqual({ 'A-1': 'off' })
  })

  it('a machine turned on whose folder stands off the main branch is not "gone" (BTN-2424)', () => {
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(), machines({ serves: (_project, machine) => machine !== 'pc', listed: () => 'on' }))).toEqual({})
  })

  it('is "elsewhere" when a machine off its list holds it, in a lane or not', () => {
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(lane('A-1', 'srv')), machines({ holders: { 'A-1': 'srv' } }))).toEqual({ 'A-1': 'elsewhere' })
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(), machines({ holders: { 'A-1': 'srv' } }))).toEqual({ 'A-1': 'elsewhere' })
  })

  it('a task running in a lane of its own machine, or with no pin, waits for nothing', () => {
    expect(pinWaits(P, { 'A-1': ['pc'] }, state(lane('A-1', 'pc')), machines({ online: ['own'], holders: { 'A-1': 'pc' } }))).toEqual({})
    expect(pinWaits(P, { 'A-1': [] }, state(), machines({ online: ['own'] }))).toEqual({})
  })

  it('a task its own pinned machine holds waits for that one, not for another of the list', () => {
    expect(pinWaits(P, { 'A-1': ['pc', 'srv'] }, state(), machines({ online: ['own', 'srv'], holders: { 'A-1': 'pc' } }))).toEqual({ 'A-1': 'offline' })
  })

  describe('by system (BTN-2512)', () => {
    const systems: MachineSystems = { own: 'linux', pc: 'windows', srv: 'linux', far: 'macos' }

    it('waits by the machines of the system, a new one counted as soon as the hub has it', () => {
      expect(pinWaits(P, { 'A-1': ['os:windows'] }, state(), machines(), systems)).toEqual({})
      expect(pinWaits(P, { 'A-1': ['os:windows'] }, state(lane('A-2', 'pc')), machines(), systems)).toEqual({ 'A-1': 'busy' })
      expect(pinWaits(P, { 'A-1': ['os:windows'] }, state(), machines({ online: ['own', 'srv'] }), systems)).toEqual({ 'A-1': 'offline' })
      expect(pinWaits(P, { 'A-1': ['os:windows'] }, state(), machines({ list: () => [{ id: 'new', capacity: 1 }], serves: () => true }), { ...systems, new: 'windows' })).toEqual({})
    })

    it('is "none" when the pool has no machine of the system, one out of the pool counting for nothing', () => {
      expect(pinWaits(P, { 'A-1': ['os:macos'], 'A-2': ['os:macos', 'old'] }, state(), machines(), systems)).toEqual({ 'A-1': 'none', 'A-2': 'none' })
      expect(pinWaits(P, { 'A-1': ['os:macos', 'srv'] }, state(), machines(), systems)).toEqual({})
    })

    it("tells of a machine off the task's own choice, not of one off its component's that already runs it", () => {
      const held = machines({ holders: { 'A-1': 'srv' }, launched: () => true })
      expect(pinWaits(P, { 'A-1': ['os:windows'] }, state(), held, systems)).toEqual({ 'A-1': 'elsewhere' })
      expect(pinWaits(P, { 'A-1': ['os:windows'] }, state(), held, systems, true)).toEqual({})
    })

    it('a task held without a launch off its component waits as if nobody held it', () => {
      const held = machines({ holders: { 'A-1': 'srv' }, launched: () => false })
      expect(pinWaits(P, { 'A-1': ['os:macos'] }, state(), held, systems, true)).toEqual({ 'A-1': 'none' })
    })
  })
})
