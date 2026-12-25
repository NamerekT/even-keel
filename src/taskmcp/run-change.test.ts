import { beforeEach, describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { launchProfiles } from '../service/launch-profiles.js'
import { NO_PROFILE, type RunProfile } from '../sessions/profiles.js'
import { taskRun, type TaskRun } from '../sessions/runs.js'
import { refusalText } from './fields.js'
import { RunChange, type NamedAccount, type RunAsk, type RunChangeDeps } from './run-change.js'

const DEEP: RunProfile = { ...NO_PROFILE, id: 'p-deep', name: 'Deep', provider: 'claude', model: 'opus', effort: 'high', window: 400_000 }
const FAST: RunProfile = { ...NO_PROFILE, id: 'p-fast', name: 'Fast GPT', provider: 'codex', model: 'gpt-example' }

let profiles: RunProfile[]
let accounts: NamedAccount[]
let deps: RunChangeDeps
let modelsFull: boolean

const settings = () => ({ provider: 'claude', accounts: { claude: 'main', codex: 'codex' }, profile: DEEP, chosen: DEEP.id, profiles })

beforeEach(() => {
  modelsFull = true
  profiles = [DEEP, FAST]
  accounts = [
    { provider: 'claude', key: 'main', name: 'Main' },
    { provider: 'claude', key: 'spare-2', name: 'Spare' },
    { provider: 'codex', key: 'codex', name: 'Shared' },
    { provider: 'codex', key: 'codex-2', name: 'Shared' },
  ]
  deps = {
    runSettings: settings,
    accounts: () => accounts,
    launchProfiles: launchProfiles({
      profiles: () => profiles,
      save: (profile) => void (profiles = [...profiles, profile]),
      remove: () => {},
      runSettings: settings,
      taskRuns: { of: () => undefined, onProfile: () => [] },
      setRun: () => {},
      models: {
        homes: () => accounts.map(({ key, provider }): AccountHome => ({ key, dir: key, global: false, agent: provider })),
        modelsOf: async ({ agent }) => ({ models: agent === 'codex' ? ['gpt-example', 'gpt-other'] : ['opus', 'sonnet'], complete: modelsFull }),
        contextOf: async () => 1_000_000,
        nameOn: (want, home) => (want.provider === home.agent ? want.model : null),
        effortsOf: () => null,
      },
    }),
  }
})

const after = async (ask: RunAsk, current?: TaskRun) => (await RunChange.planned(deps, 'app', ask)).after(current)
const refusal = async (work: Promise<unknown>) => work.then(() => 'no refusal', refusalText)

describe('a run by a launch profile and an account (BTN-2104)', () => {
  it('names a profile in any case; its agent gets its account of the settings', async () => {
    expect(await after({ profile: 'fast gpt' })).toEqual({ run: taskRun({ profile: 'p-fast', account: { provider: 'codex', key: 'codex' } }), notes: [] })
  })

  it('the profile the project is on anyway is nothing set', async () => {
    expect((await after({ profile: 'Deep' })).run).toBeNull()
  })

  it('takes an account by its key or by the name the page shows', async () => {
    const spare = taskRun({ account: { provider: 'claude', key: 'spare-2' } })
    expect((await after({ account: 'spare-2' })).run).toEqual(spare)
    expect((await after({ account: 'SPARE' })).run).toEqual(spare)
    expect((await after({ account: null }, spare)).run).toBeNull()
  })

  it('refuses a name nothing has, or several accounts have, naming what there is', async () => {
    expect(await refusal(after({ profile: 'Slow' }))).toBe('there is no launch profile "Slow"; there are Deep, Fast GPT')
    expect(await refusal(after({ account: 'nope' }))).toBe('there is no account "nope"; there are main (Claude), spare-2 (Claude), codex (Codex), codex-2 (Codex)')
    expect(await refusal(after({ account: 'shared' }))).toBe('"shared" names several accounts: codex (Codex), codex-2 (Codex); name one by its key')
  })

  it('a profile goes without fields of its own', async () => {
    expect(await refusal(after({ profile: 'Deep', effort: 'low' }))).toBe('"run" takes either "profile" or the fields of one, not both')
    expect((await after({ profile: 'Fast GPT', provider: null, model: null })).run?.profile).toBe('p-fast')
  })

  it('warns of a task that will wait: its account is of another agent than its profile', async () => {
    const { run, notes } = await after({ profile: 'Fast GPT', account: 'main' })
    expect(run).toEqual(taskRun({ profile: 'p-fast' }))
    expect(notes).toEqual(["warning: the task will wait: its profile runs on Codex, its account main is Claude's; name a profile and an \"account\" of one agent"])
  })

  it('warns of an agent without an account', async () => {
    accounts = accounts.filter((each) => each.provider !== 'codex')
    expect((await after({ profile: 'Fast GPT' })).notes).toEqual(['warning: the task will wait: there is no Codex account codex; name an "account"'])
  })
})

describe('a run that names only a model (BTN-2427)', () => {
  const SONNET: RunProfile = { ...NO_PROFILE, id: 'p-sonnet', name: 'Latest Sonnet', provider: 'claude', model: 'sonnet', window: 400_000 }
  const CAREFUL: RunProfile = { ...SONNET, id: 'p-careful', name: 'Careful', effort: 'high' }
  const ask: RunAsk = { provider: 'claude', model: 'sonnet' }
  const asked = async (given: RunAsk, current?: TaskRun) => {
    const change = await RunChange.planned(deps, 'app', given)
    return { run: (await change.after(current)).run, note: change.modelNote('DEMO-1') }
  }

  beforeEach(() => {
    profiles = [DEEP, FAST, SONNET]
  })

  it('goes on the one launch profile of that model and says so', async () => {
    const note = ['launch profile "Latest Sonnet" taken: the only one of Claude | sonnet']
    expect(await asked(ask)).toEqual({ run: taskRun({ profile: 'p-sonnet' }), note })
    expect(await asked(ask, taskRun({ provider: 'claude', model: 'haiku', window: 200_000 }))).toEqual({ run: taskRun({ profile: 'p-sonnet' }), note })
    expect((await asked({ provider: 'Claude', model: ' Sonnet ', effort: null, window: null, prompt: null, profile: null })).run).toEqual(taskRun({ profile: 'p-sonnet' }))
  })

  it('takes the latest of a family by either of its names, a version only by itself', async () => {
    expect((await asked({ provider: 'claude', model: 'latest:claude-sonnet' })).run?.profile).toBe('p-sonnet')
    expect(await asked({ provider: 'claude', model: 'claude-sonnet-5-6' })).toEqual({ run: taskRun({ provider: 'claude', model: 'claude-sonnet-5-6' }), note: [] })
  })

  it('keeps the account and the machines named beside the model', async () => {
    deps.poolMachines = () => [{ id: 'pc-1', name: 'Desk' }]
    expect((await asked({ ...ask, account: 'spare-2', machines: ['desk'] })).run).toEqual(taskRun({ profile: 'p-sonnet', account: { provider: 'claude', key: 'spare-2' }, machines: ['pc-1'] }))
  })

  it('leaves the fields with several such profiles and shows how to take one', async () => {
    profiles.push(CAREFUL)
    expect(await asked(ask)).toEqual({
      run: taskRun({ provider: 'claude', model: 'sonnet' }),
      note: ['launch profiles of Claude | sonnet: "Latest Sonnet", "Careful"; to take one: task_update("DEMO-1", run: {profile: "Latest Sonnet"})'],
    })
  })

  it('with none it is the fields, and nothing is said', async () => {
    profiles = [DEEP, FAST]
    expect(await asked(ask)).toEqual({ run: taskRun({ provider: 'claude', model: 'sonnet' }), note: [] })
    profiles = [{ ...SONNET, provider: 'copilot', model: 'latest:claude-sonnet' }]
    expect(await asked(ask)).toEqual({ run: taskRun({ provider: 'claude', model: 'sonnet' }), note: [] })
  })

  it('any other field of a profile, or saveAs, is a run of its own', async () => {
    for (const own of [{ effort: 'low' }, { window: 300_000 }, { prompt: 'Be brief.' }]) {
      expect(await asked({ ...ask, ...own })).toEqual({ run: taskRun({ ...ask, ...own }), note: [] })
    }
    const saved = await asked({ ...ask, saveAs: 'Plain' })
    expect(saved).toEqual({ run: taskRun({ profile: profiles.at(-1)!.id }), note: [] })
    expect(profiles.at(-1)).toMatchObject({ name: 'Plain', window: null })
  })
})

describe('fields of a run only for this task (BTN-2104)', () => {
  it('takes the window and the prompt too', async () => {
    expect((await after({ provider: 'claude', model: 'sonnet', window: 300_000, prompt: 'Be brief.' })).run).toEqual(
      taskRun({ provider: 'claude', model: 'sonnet', window: 300_000, prompt: 'Be brief.' }),
    )
  })

  it('one field on a task with a named profile is its own copy of that profile', async () => {
    const run = taskRun({ profile: 'p-fast', account: { provider: 'codex', key: 'codex' } })
    expect((await after({ effort: 'high' }, run)).run).toEqual(taskRun({ provider: 'codex', model: 'gpt-example', effort: 'high', account: { provider: 'codex', key: 'codex' } }))
  })

  it('refuses a window over the context before anything is written', async () => {
    const change = await RunChange.planned(deps, 'app', { provider: 'claude', model: 'opus', window: 2_000_000 })
    expect(await refusal(change.checkNew())).toMatch(/window 2000000 is larger than the context of opus, 1000000 tokens/)
  })

  it('keeps a model no account has: the answer warns of it, the call is not resent', async () => {
    const change = await RunChange.planned(deps, 'app', { provider: 'claude', model: 'opsu' })
    await change.checkNew()
    expect((await change.after(undefined)).run?.model).toBe('opsu')
  })
})

describe('a model no list has', () => {
  it('warns of it with the nearest names where the lists are not full', async () => {
    modelsFull = false
    expect((await after({ provider: 'codex', model: 'gpt-exampel' })).notes).toEqual([expect.stringMatching(/^warning: gpt-exampel is in no list of the .* the nearest names are gpt-example, gpt-other$/)])
  })
})

describe('saveAs: the fields as a new launch profile (BTN-2104)', () => {
  const ask: RunAsk = { provider: 'claude', model: 'sonnet', effort: 'low', saveAs: 'Cheap' }

  it('saves the profile once for every task of the call and puts them on it', async () => {
    const change = await RunChange.planned(deps, 'app', ask)
    expect(profiles).toHaveLength(2)
    const first = await change.after(undefined)
    const second = await change.after(undefined)
    expect(profiles[2]).toMatchObject({ name: 'Cheap', provider: 'claude', model: 'sonnet', effort: 'low', window: null, prompt: null })
    expect(profiles).toHaveLength(3)
    expect(first).toEqual({ run: taskRun({ profile: profiles[2]!.id }), notes: ['launch profile "Cheap" saved'] })
    expect(second).toEqual({ run: first.run, notes: [] })
  })

  it('a repeated call finds the profile it saved; other fields under that name are refused', async () => {
    await after(ask)
    expect((await after(ask)).run).toEqual(taskRun({ profile: profiles[2]!.id }))
    expect(profiles).toHaveLength(3)
    expect(await refusal(after({ ...ask, effort: 'high' }))).toMatch(/there is a launch profile Cheap already/)
  })

  it('refuses a model no account has, and a name with no fields', async () => {
    expect(await refusal(after({ ...ask, model: 'sonet' }))).toMatch(/sonet/)
    expect(await refusal(after({ saveAs: 'Empty' }))).toMatch(/^"saveAs" keeps the fields/)
    expect(await refusal(after({ profile: 'Deep', saveAs: 'Copy' }))).toMatch(/^"saveAs" keeps the fields/)
    expect(profiles).toHaveLength(2)
  })
})
