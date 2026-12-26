import { describe, expect, it } from 'vitest'
import { fakeTask } from '../../src/tracker/fixture.js'
import { taskRun } from '../../src/sessions/runs.js'
import type { EvenKeelState, MachineCard } from '../../src/state.js'
import { machineBacklog, machineChain, machineCount, machineProjects, machineState, poolOf, severalMachines } from './machineView.js'
import type { ChainBlock } from './state.js'

const card = (id: string, patch: Partial<MachineCard> = {}): MachineCard => ({
  id, name: id, color: '#7a8fa6', own: id === 'pc', online: true, offlineSince: null, gitUser: true, agents: ['claude'], limitedUntil: {},
  projects: [projectRow('ABC')], accounts: [], active: null, ...patch,
})

function projectRow(project: string, enabled = true, packagesBlocked = false): MachineCard['projects'][number] {
  return { project, enabled, packagesBlocked, packagesUnready: [], trackerMissing: null }
}

const state = (patch: Partial<EvenKeelState['chain']> = {}) =>
  ({
    tasks: ['ABC-1', 'ABC-2', 'ABC-3'].map((id) => ({ ...fakeTask(id, { title: `Title ${id}` }), project: 'ABC' })),
    runs: { ABC: { 'ABC-3': taskRun({ account: { provider: 'codex', key: 'codex' } }) } },
    config: { projects: { ABC: { provider: null } }, shared: { provider: 'claude' } },
    ownMachine: 'pc',
    taskSessions: {},
    chain: { active: [], queue: ['ABC'], parallel: 2, projects: { ABC: { order: ['ABC-1', 'ABC-2', 'ABC-3'], waiting: [], backlog: [], error: null } }, skipped: {}, leftovers: {}, ...patch },
  }) as unknown as EvenKeelState

const lane = (machine: string | undefined, task: string | null) => ({
  project: 'ABC', ...(machine !== undefined && { machine }), current: task === null ? null : { task, sessionId: null, since: '' }, paused: false, error: null,
})

describe('machineState', () => {
  it('judges a card offline, then working, then blocked, then at a limit, then free', () => {
    const view = state({ active: [lane(undefined, 'ABC-1')] as never })
    const cards = [card('pc'), card('srv')]
    expect(machineState(view, cards, card('srv', { online: false, offlineSince: 5 }), 'ABC')).toEqual({ lamp: 'offline', since: 5 })
    expect(machineState(view, cards, cards[0]!, 'ABC')).toEqual({ lamp: 'working', task: { id: 'ABC-1', title: 'Title ABC-1' } })
    expect(machineState(view, cards, card('srv', { otherBuild: '0.3.9', gitUser: false }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'version', version: '0.3.9' })
    expect(machineState(view, cards, card('srv', { gitUser: false }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'git' })
    // Its state over the link's limit: the hub sees none of its sessions (BTN-1560); off the link it is offline still.
    expect(machineState(view, cards, card('srv', { stateTooLarge: { bytes: 9_000_000, since: 1 } }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'state' })
    expect(machineState(view, cards, card('srv', { online: false, offlineSince: 5, stateTooLarge: { bytes: 9_000_000, since: 1 } }), 'ABC')).toEqual({ lamp: 'offline', since: 5 })
    // A proxy holds its stream (BTN-1844): the reason stands through each spell off the link of its reconnects.
    expect(machineState(view, cards, card('srv', { streamHeld: 1 }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'proxy' })
    expect(machineState(view, cards, card('srv', { online: false, offlineSince: 5, streamHeld: 1 }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'proxy' })
    expect(machineState(view, cards, card('srv', { projects: [projectRow('ABC', true, true)] }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'packages' })
    expect(machineState(view, cards, card('srv', { limitedUntil: { claude: '2026-11-17T18:40:00Z' } }), 'ABC')).toEqual({ lamp: 'limit', until: '2026-11-17T18:40:00Z' })
    expect(machineState(view, cards, cards[1]!, 'ABC')).toEqual({ lamp: 'free', task: { id: 'ABC-2', title: 'Title ABC-2' } })
    // The hub refuses a machine of another protocol at the handshake: off the link, its card names the other build (BTN-1609).
    expect(machineState(view, cards, card('srv', { online: false, offlineSince: 5, otherBuild: '0.3.9' }), 'ABC')).toEqual({ lamp: 'blocked', reason: 'version', version: '0.3.9' })
  })

  it('holds a missing git name against a machine only when it has a project', () => {
    const cards = [card('pc'), card('srv', { projects: [], gitUser: false })]
    // No project of its own: nobody works there yet, on any page.
    expect(machineState(state(), cards, cards[1]!)).toEqual({ lamp: 'free', reason: 'git' })
    expect(machineState(state(), cards, cards[1]!, 'ABC')).toEqual({ lamp: 'free', reason: 'git' })
    expect(machineState(state(), cards, card('srv', { gitUser: false, projects: [projectRow('ABC', false)] }))).toEqual({ lamp: 'free', reason: 'git' })
    // A project counts whether its chain is queued or not; the own machine also has those without a pool.
    const pooled = [card('pc'), card('srv', { gitUser: false })]
    expect(machineState(state({ queue: [] }), pooled, pooled[1]!)).toEqual({ lamp: 'blocked', reason: 'git' })
    const unpooled = [card('pc', { projects: [], gitUser: false })]
    expect(machineState(state({ queue: [] }), unpooled, unpooled[0]!)).toEqual({ lamp: 'blocked', reason: 'git' })
  })

  it('guesses the next task past the ones held, skipped and of a provider the machine has no account of', () => {
    const cards = [card('pc'), card('srv', { agents: ['claude', 'codex'] })]
    const view = state({ active: [lane('srv', 'ABC-1')] as never, skipped: { ABC: ['ABC-2'] } })
    expect(machineState(view, cards, cards[0]!, 'ABC')).toEqual({ lamp: 'free' })
    expect(machineState(state(), cards, cards[0]!)).toMatchObject({ task: { id: 'ABC-1' } })
  })

  it('guesses past a task begun on another machine, a session without one being the own machine’s', () => {
    const cards = [card('pc'), card('srv')]
    const view = { ...state(), taskSessions: { 'ABC-1': [{}], 'ABC-2': [{ machine: 'srv' }] } } as unknown as EvenKeelState
    expect(machineState(view, cards, cards[1]!, 'ABC')).toMatchObject({ task: { id: 'ABC-2' } })
    expect(machineState(view, cards, cards[0]!, 'ABC')).toMatchObject({ task: { id: 'ABC-1' } })
  })

  it('guesses past a task a machine off the link holds, though no session of it is known (BTN-1975)', () => {
    // ABC-3 runs on Codex, of which only the machine off the link has an account.
    const cards = [card('pc'), card('srv', { online: false, agents: ['claude', 'codex'] })]
    const view = { ...state(), stranded: { ABC: { 'ABC-1': { machine: 'srv', pushed: true }, 'ABC-2': { machine: 'srv', pushed: null } } } } as unknown as EvenKeelState
    expect(machineState(view, cards, cards[0]!, 'ABC')).toEqual({ lamp: 'free' })
    expect(machineState({ ...view, stranded: { ABC: { 'ABC-1': { machine: 'pc', pushed: true } } } } as EvenKeelState, cards, cards[0]!, 'ABC')).toMatchObject({ task: { id: 'ABC-1' } })
  })

  it('judges a card off any project page by the projects of its pool', () => {
    const cards = [card('pc'), card('srv', { projects: [] })]
    expect(machineState(state(), cards, cards[1]!)).toEqual({ lamp: 'free' })
  })
})

describe('poolOf', () => {
  it('falls back to the own machine where no row is on', () => {
    expect(poolOf([card('pc', { projects: [] }), card('srv', { projects: [] })], 'ABC').map((each) => each.id)).toEqual(['pc'])
  })
})

const block = (id: string, patch: Partial<ChainBlock> = {}) => ({ id, open: true, locked: false, current: false, sessions: [], run: null, ...patch }) as ChainBlock

describe('machineChain', () => {
  const cards = [card('pc'), card('srv')]
  const tag = (id: string) => [{ id, name: id }]

  it('keeps a machine its own tasks and those it may take, without the tags', () => {
    const blocks = [
      block('ABC-1', { open: false, machines: tag('pc') }),
      block('ABC-2', { machines: [...tag('pc'), ...tag('srv')] }),
      block('ABC-3', { run: { provider: 'codex', model: null, effort: null } }),
      block('ABC-4'),
      block('ABC-FIX.1', { open: false }),
    ]
    const view = state()
    expect(machineChain(blocks, view, cards, 'ABC', 'srv').map((each) => [each.id, each.machines])).toEqual([['ABC-2', undefined], ['ABC-3', undefined], ['ABC-4', undefined]])
    expect(machineChain(blocks, view, [card('pc'), card('srv', { agents: ['codex'] })], 'ABC', 'pc').map((each) => each.id)).toEqual(['ABC-1', 'ABC-4', 'ABC-FIX.1'])
  })

  it('counts a task run or running without a machine tag as the own machine’s', () => {
    const blocks = [block('ABC-1', { current: true }), block('ABC-2', { open: false, sessions: [{} as ChainBlock['sessions'][number]] }), block('ABC-3', { open: false })]
    expect(machineChain(blocks, state(), cards, 'ABC', 'srv').map((each) => each.id)).toEqual(['ABC-3'])
    expect(machineChain(blocks, state(), cards, 'ABC', 'pc').map((each) => each.id)).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
  })

  it('shows a machine out of the pool none of the open tasks', () => {
    const blocks = [block('ABC-1')]
    expect(machineChain(blocks, state(), [card('pc'), card('srv', { projects: [] })], 'ABC', 'srv')).toEqual([])
  })

  it('gives an open task pinned to machines only to those, its pin tag not read as where it ran (BTN-1623)', () => {
    const view = { ...state(), runs: { ABC: { 'ABC-2': taskRun({ machines: ['srv'] }) } } } as EvenKeelState
    const blocks = [block('ABC-1'), block('ABC-2', { machines: tag('srv'), pinned: true })]
    expect(machineChain(blocks, view, cards, 'ABC', 'pc').map((each) => each.id)).toEqual(['ABC-1'])
    expect(machineChain(blocks, view, cards, 'ABC', 'srv').map((each) => each.id)).toEqual(['ABC-1', 'ABC-2'])
  })
})

describe('machineBacklog', () => {
  it('leaves the tasks of a provider the machine may not run', () => {
    const cards = [card('pc'), card('srv', { agents: ['codex'] })]
    expect(machineBacklog([{ id: 'ABC-2' }, { id: 'ABC-3' }], state(), cards, 'ABC', 'srv')).toEqual([{ id: 'ABC-3' }])
  })

  it('leaves the tasks pinned to other machines (BTN-1623)', () => {
    const view = { ...state(), runs: { ABC: { 'ABC-2': taskRun({ machines: ['srv'] }) } } } as EvenKeelState
    expect(machineBacklog([{ id: 'ABC-1' }, { id: 'ABC-2' }], view, [card('pc'), card('srv')], 'ABC', 'pc')).toEqual([{ id: 'ABC-1' }])
  })
})

describe('machineProjects', () => {
  const row = (project: string, enabled = true) => projectRow(project, enabled)

  it('keeps the projects whose pool has the machine, turned off too, in their order', () => {
    const cards = [card('pc', { projects: [row('ABC'), row('DEF')] }), card('srv', { projects: [row('DEF', false), row('ABC')] })]
    expect(machineProjects(cards, ['ABC', 'DEF', 'GHI'], 'srv')).toEqual(['ABC', 'DEF'])
  })

  it('gives the own machine every project without a pool', () => {
    const cards = [card('pc', { projects: [] }), card('srv', { projects: [row('DEF')] })]
    expect(machineProjects(cards, ['ABC', 'DEF'], 'pc')).toEqual(['ABC'])
  })
})

describe('machineCount', () => {
  it('gives the bare count while every machine is on the link', () => {
    expect(machineCount([card('pc'), card('srv')])).toEqual({ text: '2', away: [] })
  })

  it('gives online/all and the names of the machines off the link', () => {
    const cards = [card('pc'), card('srv', { name: 'Server', online: false }), card('box', { name: 'Box', online: false })]
    expect(machineCount(cards)).toEqual({ text: '1/3', away: ['Server', 'Box'] })
  })
})

describe('whether the hub has several machines (BTN-1552)', () => {
  const names = { pc: 'Workstation', old: 'Old workstation', srv: 'Home server' }

  it('counts the live ones, not every machine the hub ever had', () => {
    expect(severalMachines({ machineNames: { pc: names.pc, old: names.old }, liveMachines: ['pc'] })).toBe(false)
    expect(severalMachines({ machineNames: names, liveMachines: ['pc', 'srv'] })).toBe(true)
  })

  it('falls back to the names of an older service that tells no live ones', () => {
    expect(severalMachines({ machineNames: { pc: names.pc } })).toBe(false)
    expect(severalMachines({ machineNames: names })).toBe(true)
    expect(severalMachines(null)).toBe(false)
  })
})
