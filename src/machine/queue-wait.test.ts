import { describe, expect, it } from 'vitest'
import type { ActiveChain, ChainMachines, ChainState } from '../chain/model.js'
import { queueWaits } from './queue-wait.js'

const P = 'proj-1'

function machines(online = ['own', 'pc']): ChainMachines {
  return {
    own: () => 'own',
    list: () => online.map((id) => ({ id, capacity: 1 })),
    serves: (_project, machine) => ['own', 'pc', 'srv'].includes(machine),
    width: () => 1,
    holder: () => undefined,
    runs: () => true,
    bind: () => {},
  }
}

const lane = (project: string, machine: string): ActiveChain => ({ project, machine, current: null }) as unknown as ActiveChain
const state = (queue: string[], ...active: ActiveChain[]): ChainState => ({ queue, active }) as unknown as ChainState
const names = { srv: 'Home server', old: 'Old box' }

describe('queueWaits (BTN-1975)', () => {
  it('a queued project with a free place whose tasks a machine off the link holds waits for that machine', () => {
    const stranded = { [P]: { 'A-1': { machine: 'srv', pushed: true }, 'A-2': { machine: 'srv', pushed: null } } }
    expect(queueWaits(state([P]), machines(), stranded, names)).toEqual({
      [P]: { code: 'chain.queueHeldAway', params: { name: 'Home server', machine: 'srv', tasks: ['A-1', 'A-2'] } },
    })
  })

  it('names every machine holding its tasks, the button going to the first', () => {
    const stranded = { [P]: { 'A-1': { machine: 'srv', pushed: true }, 'A-2': { machine: 'old', pushed: false } } }
    expect(queueWaits(state([P]), machines(), stranded, names)[P]?.params).toEqual({ name: 'Home server, Old box', machine: 'srv', tasks: ['A-1', 'A-2'] })
  })

  it('says nothing while every place is taken: the project only waits its turn', () => {
    const stranded = { [P]: { 'A-1': { machine: 'srv', pushed: true } } }
    expect(queueWaits(state([P], lane('other', 'own'), lane('other-2', 'pc')), machines(), stranded, names)).toEqual({})
  })

  it('counts only a free place on a machine of the project', () => {
    const stranded = { [P]: { 'A-1': { machine: 'srv', pushed: true } } }
    expect(queueWaits(state([P], lane('other', 'own')), machines(['own', 'far']), stranded, names)).toEqual({})
  })

  it('says nothing of a queued project no machine off the link holds a task of, or of one not queued', () => {
    const stranded = { other: { 'B-1': { machine: 'srv', pushed: true } } }
    expect(queueWaits(state([P]), machines(), stranded, names)).toEqual({})
    expect(queueWaits(state([]), machines(), { [P]: { 'A-1': { machine: 'srv', pushed: true } } }, names)).toEqual({})
  })
})
