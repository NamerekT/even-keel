import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import { linkedNames } from '../../../src/agent/model-links.js'
import { NO_PROFILE, type RunProfile } from '../../../src/sessions/profiles.js'
import { taskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { accountWith, launchMarks, launchPlace, launchSettings, launchSources, ownChoice, pickGroups, pickOf, pickValue, placesOf, profileForAgent, profilePlaces, variedLevels, waitOf } from './launchChoice.js'

const NOW = new Date('2026-12-12T12:00:00Z')
const LATER = '2026-12-12T18:40:00Z'
const deep: RunProfile = { ...NO_PROFILE, id: 'deep', name: 'Opus deep', provider: 'claude', model: 'opus', effort: 'high' }
const sol: RunProfile = { ...NO_PROFILE, id: 'sol', name: 'Sol', provider: 'codex', model: 'gpt-6.1-sol' }
const quiet: RunProfile = { ...NO_PROFILE, id: 'quiet', name: 'Quiet', effort: 'low' }
const profiles = [deep, sol, quiet]

const entry = (key: string, agent: string, change: object = {}) => ({ key, agent, name: key, status: { loggedIn: true }, limits: null, ...change }) as unknown as AccountEntry
const spent = { limits: { fiveHour: { usedPercentage: 100, resetsAt: LATER }, sevenDay: null } }
const view = (...accounts: AccountEntry[]) => ({ accounts }) as unknown as AccountView
const accounts = view(entry('global', 'claude'), entry('work', 'claude', spent), entry('codex', 'codex'))

const shared = { provider: 'claude', accounts: { claude: 'global', codex: 'codex' }, profile: 'deep' }
const settings = launchSettings(profiles, shared)

describe('what a level runs on', () => {
  it('takes the profile and the account each from the project where it has one', () => {
    expect(launchSettings(profiles, shared, { provider: null, accounts: {}, profile: 'quiet' })).toMatchObject({
      provider: 'claude', accounts: { claude: 'global' }, chosen: 'quiet', profile: { provider: 'claude', model: 'opus', effort: 'low' },
    })
    expect(launchSettings(profiles, shared, { provider: 'codex', accounts: { codex: 'codex-2' }, profile: null })).toMatchObject({
      provider: 'codex', accounts: { claude: 'global', codex: 'codex-2' }, chosen: 'deep',
    })
  })

  it('puts a machine between the project and the shared values, the project there over both (BTN-2106)', () => {
    const machine = { profile: 'sol', account: { provider: 'codex', key: 'codex' } }
    expect(launchSettings(profiles, shared, undefined, { machine })).toMatchObject({ provider: 'codex', chosen: 'sol' })
    const own = { provider: null, accounts: {}, profile: 'quiet' }
    expect(launchSettings(profiles, shared, own, { machine })).toMatchObject({ provider: 'codex', chosen: 'quiet', profile: { provider: 'codex', effort: 'low' } })
    expect(launchSettings(profiles, shared, own, { machine, project: { profile: 'deep', account: null } })).toMatchObject({ provider: 'codex', chosen: 'deep' })
  })

  it('names the level the profile and the account each come from', () => {
    expect(launchSources(shared)).toEqual({ profile: 'shared', account: 'shared' })
    const machine = { profile: null, account: { provider: 'claude', key: 'work' } }
    expect(launchSources(shared, { provider: null, accounts: {}, profile: 'quiet' }, machine)).toEqual({ profile: 'project', account: 'machine' })
    expect(launchSources(shared, { provider: null, accounts: { claude: 'global' }, profile: null }, machine)).toEqual({ profile: 'shared', account: 'project' })
  })
})

describe('the marks of where a launch comes from', () => {
  const inherited = { profile: null, account: null }
  const account = { provider: 'claude', key: 'work' }

  it('is one for the whole launch where both parts are of one level', () => {
    expect(launchMarks(inherited, { profile: 'machine', account: 'machine' })).toEqual([{ from: 'machine', part: null }])
    expect(launchMarks({ profile: 'deep', account }, { profile: 'shared', account: 'project' })).toEqual([{ from: 'own', part: null }])
  })

  it('names the part where the levels differ', () => {
    expect(launchMarks(inherited, { profile: 'project', account: 'shared' })).toEqual([{ from: 'project', part: 'profile' }, { from: 'shared', part: 'account' }])
    expect(launchMarks({ profile: 'deep', account: null }, { profile: 'shared', account: 'machine' })).toEqual([{ from: 'own', part: 'profile' }, { from: 'machine', part: 'account' }])
  })
})

describe('the profile by default of another agent', () => {
  it('keeps one that agent runs, else takes the first of the agent, else none', () => {
    expect(profileForAgent(profiles, 'deep', 'claude')).toBe('deep')
    expect(profileForAgent(profiles, 'quiet', 'codex')).toBe('quiet')
    expect(profileForAgent(profiles, 'deep', 'codex')).toBe('sol')
    expect(profileForAgent(profiles, 'deep', 'opencode')).toBeNull()
    expect(profileForAgent(profiles, null, 'codex')).toBeNull()
  })
})

describe('the groups of the list', () => {
  it("gives a profile the accounts of its agent, and one without a model those of the level above's agent", () => {
    const groups = pickGroups(profiles, accounts, { provider: 'codex', model: null }, NOW)
    expect(groups.map((group) => [group.profile.id, group.rows.map((row) => row.account.key)])).toEqual([
      ['deep', ['global', 'work']],
      ['sol', ['codex']],
      ['quiet', ['codex']],
    ])
  })

  it('tells until when the limit of an account is spent, and who is signed out', () => {
    const groups = pickGroups([deep], view(entry('work', 'claude', spent), entry('old', 'claude', { needsLogin: true })), null, NOW)
    expect(groups[0]!.rows.map(({ limit, out }) => ({ limit, out }))).toEqual([{ limit: LATER, out: false }, { limit: null, out: true }])
  })

  it('keeps the group of a profile nobody can run, with no rows', () => {
    expect(pickGroups([sol], view(entry('global', 'claude')), null, NOW)).toEqual([{ profile: sol, agent: 'codex', rows: [] }])
  })
})

describe('a profile on another agent (BTN-2105)', () => {
  const names = linkedNames({ 'codex\ngpt-6.1-sol': { pilot: 'gpt-6.1-sol' } })
  const view2 = view(entry('pilot', 'copilot'), entry('codex', 'codex'), entry('global', 'claude'))

  it('offers the accounts its model has a name in after those of its agent', () => {
    expect(pickGroups([sol], view2, null, NOW, names)[0]!.rows.map((row) => row.account.key)).toEqual(['codex', 'pilot'])
    expect(pickGroups([sol], view2, null, NOW)[0]!.rows.map((row) => row.account.key)).toEqual(['codex'])
  })

  it('does not wait on such an account', () => {
    const run = taskRun({ profile: 'sol', account: { provider: 'copilot', key: 'pilot' } })
    expect(waitOf(run, settings, view2, NOW, names)).toBeNull()
    expect(waitOf(run, settings, view2, NOW)).toMatchObject({ why: 'agent' })
  })
})

describe('an account without the model of the profile (BTN-2113)', () => {
  const luna: RunProfile = { ...NO_PROFILE, id: 'luna', name: 'Luna', provider: 'codex', model: 'latest:gpt-luna' }
  const zen = entry('zen', 'opencode')
  const view2 = view(zen, entry('codex', 'codex'), entry('codex-2', 'codex'))
  const names = linkedNames({ 'codex\nlatest:gpt-luna': { zen: 'openai/gpt-6-luna', 'codex-2': 'gpt-6-luna' } }, { 'codex\nlatest:gpt-luna': ['codex', 'zen'] })
  const lunaSettings = launchSettings([luna, quiet], { provider: 'codex', accounts: { codex: 'codex' }, profile: 'luna' })

  it('is marked in the list and goes after those that have it', () => {
    const rows = pickGroups([luna], view2, null, NOW, names)[0]!.rows
    expect(rows.map((row) => [row.account.key, row.lacks])).toEqual([['codex-2', false], ['codex', true], ['zen', true]])
  })

  it("is judged by the level above's model where the profile names none", () => {
    const above = lunaSettings.profile
    expect(pickGroups([quiet], view2, above, NOW, names)[0]!.rows.map((row) => [row.account.key, row.lacks])).toEqual([['codex-2', false], ['codex', true]])
  })

  it('makes the launch wait, with the model as the profile names it', () => {
    expect(waitOf(undefined, lunaSettings, view2, NOW, names)).toEqual({ why: 'model', model: 'latest:gpt-luna', provider: 'codex', account: 'codex' })
    expect(waitOf(taskRun({ account: { provider: 'codex', key: 'codex-2' } }), lunaSettings, view2, NOW, names)).toBeNull()
  })
})

describe('the account of a profile just saved (BTN-2113)', () => {
  const route = (account: string, has = true, effort = true) => ({ account, has, model: has ? 'm' : null, effort })
  const zen = { provider: 'opencode', key: 'zen' }
  const view2 = view(entry('zen', 'opencode'), entry('old', 'codex', { needsLogin: true }), entry('leaving', 'codex', { removing: true }), entry('codex', 'codex'), entry('codex-2', 'codex'), entry('pilot', 'copilot'))

  it('is the one in use while it has the model, a part of the profile lost or not', () => {
    expect(accountWith([route('zen', true, false), route('codex')], zen, view2)).toEqual(zen)
  })

  it('is else one with the whole profile, the level’s own account first', () => {
    const routes = [route('zen', false), route('old'), route('leaving'), route('pilot', true, false), route('codex'), route('codex-2')]
    expect(accountWith(routes, zen, view2)).toEqual({ provider: 'codex', key: 'codex' })
    expect(accountWith(routes, zen, view2, { codex: 'codex-2' })).toEqual({ provider: 'codex', key: 'codex-2' })
    expect(accountWith(routes, null, view2, { codex: 'old' })).toEqual({ provider: 'codex', key: 'codex' })
  })

  it('is else one that runs it in part, and stays where none has the model', () => {
    expect(accountWith([route('zen', false), route('pilot', true, false)], zen, view2)).toEqual({ provider: 'copilot', key: 'pilot' })
    expect(accountWith([route('zen', false), route('codex', false), route('old')], zen, view2)).toEqual(zen)
    expect(accountWith([], zen, view2)).toEqual(zen)
  })
})

describe('where the launch of a task is chosen (BTN-2113)', () => {
  const state = (runs: object, own: object = {}) => ({ runs, config: { shared, projects: { ABC: { provider: null, accounts: {}, profile: null, ...own } } } }) as unknown as EvenKeelState

  it('is its card while the task has a launch of its own', () => {
    expect(launchPlace(state({ ABC: { 'ABC-5': taskRun({ profile: 'deep' }) } }), 'ABC', 'ABC-5')).toBe('task')
    expect(launchPlace(state({ ABC: { 'ABC-5': taskRun({ account: { provider: 'claude', key: 'work' } }) } }), 'ABC', 'ABC-5')).toBe('task')
    expect(launchPlace(state({ ABC: { 'ABC-5': taskRun({ machines: ['pc'] }) } }), 'ABC', 'ABC-5')).toBe('shared')
  })

  it('is else the project with a choice of its own, else the shared settings', () => {
    expect(launchPlace(state({}, { profile: 'sol' }), 'ABC', 'ABC-5')).toBe('project')
    expect(launchPlace(state({}, { provider: 'codex', accounts: { codex: 'codex' } }), 'ABC', 'ABC-5')).toBe('project')
    expect(launchPlace(state({}), 'ABC', 'ABC-5')).toBe('shared')
  })
})

describe('a pick', () => {
  it('survives the value of the list', () => {
    const account = { provider: 'codex', key: 'odd "key"' }
    expect(pickOf(pickValue('sol', account))).toEqual({ profile: 'sol', account })
  })

  it('keeps only what differs from the level above', () => {
    expect(ownChoice({ profile: 'deep', account: { provider: 'claude', key: 'global' } }, settings)).toEqual({ profile: null, account: null })
    expect(ownChoice({ profile: 'quiet', account: { provider: 'claude', key: 'global' } }, settings)).toEqual({ profile: 'quiet', account: null })
    expect(ownChoice({ profile: 'deep', account: { provider: 'claude', key: 'work' } }, settings)).toEqual({ profile: null, account: { provider: 'claude', key: 'work' } })
    const codex = { provider: 'codex', key: 'codex' }
    expect(ownChoice({ profile: 'sol', account: codex }, settings)).toEqual({ profile: 'sol', account: codex })
    expect(ownChoice({ profile: 'quiet', account: null }, settings)).toEqual({ profile: 'quiet', account: null })
  })

  it('keeps the same as above too where a machine would say something else (BTN-2106)', () => {
    const picked = { profile: 'deep', account: { provider: 'claude', key: 'global' } }
    expect(ownChoice(picked, { ...settings, varies: true })).toEqual(picked)
  })
})

describe('a level some machine puts under this one (BTN-2106)', () => {
  const levels = { nas: { own: { profile: 'sol', account: null }, projects: {} }, pc: { projects: { ABC: { profile: 'quiet', account: null } } } }

  it("is a machine's own one for a project, and the project's there too for a task", () => {
    expect(variedLevels(levels, null)).toEqual({ varies: true })
    expect(variedLevels({ pc: levels.pc }, null)).toEqual({})
    expect(variedLevels({ pc: levels.pc }, 'ABC')).toEqual({ varies: true })
    expect(variedLevels({ pc: levels.pc }, 'XYZ')).toEqual({})
    expect(variedLevels(undefined, 'ABC')).toEqual({})
  })
})

describe('why a launch waits', () => {
  it('is nothing for an account of the profile that has limit left', () => {
    expect(waitOf(undefined, settings, accounts, NOW)).toBeNull()
  })

  it("names the profile's agent the account is not of", () => {
    expect(waitOf(taskRun({ profile: 'sol' }), settings, accounts, NOW)).toEqual({ why: 'agent', agent: 'codex', provider: 'claude', account: 'global' })
  })

  it('names an account that is not there', () => {
    expect(waitOf(taskRun({ account: { provider: 'claude', key: 'gone' } }), settings, accounts, NOW)).toEqual({ why: 'account', provider: 'claude', account: 'gone' })
  })

  it('names when a spent limit comes back', () => {
    expect(waitOf(taskRun({ account: { provider: 'claude', key: 'work' } }), settings, accounts, NOW)).toEqual({ why: 'limit', provider: 'claude', account: 'work', until: LATER })
  })
})

describe('where a profile stands', () => {
  const state = {
    config: {
      shared: { ...shared, profile: 'deep' },
      projects: { ABC: { profile: 'deep' }, DEMO: { profile: null }, XYZ: { profile: 'sol' } },
    },
    runs: { ABC: { 'ABC-5': taskRun({ profile: 'deep' }), 'ABC-6': taskRun({ effort: 'low' }) }, DEMO: { 'DEMO-1': taskRun({ profile: 'deep' }) } },
    projects: ['ABC', 'DEMO', 'XYZ'],
    runLevels: { nas: { own: { profile: 'sol', account: null }, projects: { ABC: { profile: 'deep', account: null } } } },
  } as unknown as EvenKeelState

  it('counts the shared settings, the projects, the machines and the tasks that name it themselves', () => {
    expect(profilePlaces('deep', state)).toEqual({ shared: true, projects: ['ABC'], machines: [{ machine: 'nas', project: 'ABC' }], tasks: ['ABC-5', 'DEMO-1'] })
    expect(profilePlaces('sol', state)).toEqual({ shared: false, projects: ['XYZ'], machines: [{ machine: 'nas', project: null }], tasks: [] })
    expect(profilePlaces('quiet', state)).toEqual({ shared: false, projects: [], machines: [], tasks: [] })
  })

  it('is a count of them all', () => {
    expect(placesOf(profilePlaces('deep', state))).toBe(5)
    expect(placesOf(profilePlaces('quiet', state))).toBe(0)
  })
})
