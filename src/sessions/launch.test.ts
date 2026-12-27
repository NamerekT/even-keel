import { describe, expect, it } from 'vitest'
import { changedRun, keptRun, launchPlan, plainRun, runChoice, runOfLabel, type RunSettings } from './launch.js'
import { ModelsDev, vendorsOf, type ModelNames } from '../agent/models-dev.js'
import { MODELS_DEV } from '../agent/models-dev.fixture.js'
import { NO_PROFILE, type RunProfile } from './profiles.js'
import { taskRun } from './runs.js'

const sol: RunProfile = { ...NO_PROFILE, id: 'sol', name: 'Sol', provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', window: 250_000, prompt: 'You are Sol.' }
const sonnet: RunProfile = { ...NO_PROFILE, id: 'sonnet', name: 'Sonnet', provider: 'claude', model: 'sonnet' }
const settings: RunSettings = {
  provider: 'claude',
  accounts: { claude: 'global', codex: 'codex' },
  profile: { provider: 'claude', model: 'opus', effort: 'max', window: 400_000, prompt: 'You are Opus.' },
  chosen: null,
  profiles: [sol, sonnet],
}
const any = () => true
const catalogue = new ModelsDev(MODELS_DEV)
const names: ModelNames = {
  nameOn: (want, { provider }) => catalogue.nameOn(want, { agent: provider, vendors: vendorsOf(provider, ['openrouter']) }),
  takes: (named, effort) => catalogue.effortsOf(named)?.includes(effort) ?? true,
}

describe('runChoice', () => {
  it('runs a task without a run on the profile and the account of the project', () => {
    expect(runChoice(undefined, settings, any)).toEqual({ provider: 'claude', account: 'global', model: 'opus', effort: 'max', window: 400_000, extra: 'You are Opus.' })
  })

  it('leaves the model to the CLI when no level names one, and Claude to its built-in model', () => {
    expect(runChoice(undefined, plainRun('codex', 'codex'), any).model).toBeNull()
    expect(runChoice(undefined, plainRun('claude', 'global'), any).model).toBe('opus')
  })

  it('takes the profile and the account of the run apart', () => {
    expect(runChoice(taskRun({ profile: 'sol', account: { provider: 'codex', key: 'work' } }), settings, any)).toEqual({
      provider: 'codex', account: 'work', model: 'gpt-6.1-sol', effort: 'high', window: 250_000, extra: 'You are Sol.',
    })
    expect(runChoice(taskRun({ profile: 'sonnet' }), settings, any)).toEqual({ provider: 'claude', account: 'global', model: 'sonnet', effort: 'max', window: null, extra: null })
    expect(runChoice(taskRun({ account: { provider: 'claude', key: 'work' } }), settings, any)).toMatchObject({ account: 'work', model: 'opus' })
  })

  it('changes one field for a task with an unnamed profile', () => {
    expect(runChoice(taskRun({ effort: 'low' }), settings, any)).toMatchObject({ model: 'opus', effort: 'low', window: 400_000, extra: 'You are Opus.' })
  })

  it('passes no effort the agent of the account does not take', () => {
    const codex = { ...settings, provider: 'codex', profile: { ...NO_PROFILE, effort: 'max' } }
    expect(runChoice(undefined, codex, any).effort).toBeNull()
  })

  it('does not run a profile on an account of another agent', () => {
    expect(runChoice(taskRun({ profile: 'sol' }), settings, any)).toMatchObject({ provider: 'claude', mismatch: { kind: 'agent', agent: 'codex' } })
    expect(runChoice(taskRun({ account: { provider: 'codex', key: 'codex' } }), settings, any)).toMatchObject({ provider: 'codex', mismatch: { kind: 'agent', agent: 'claude' } })
  })

  it('runs a profile on an account of another agent by the name the model has there (BTN-2105)', () => {
    const copilot = taskRun({ account: { provider: 'copilot', key: 'copilot' } })
    expect(runChoice(copilot, settings, any, names)).toEqual({ provider: 'copilot', account: 'copilot', model: 'claude-opus-5.5', effort: 'max', window: 400_000, extra: 'You are Opus.' })
    expect(runChoice(taskRun({ profile: 'sol', account: { provider: 'opencode', key: 'router' } }), settings, any, names).model).toBe('openrouter/openai/gpt-6.1-sol')
    expect(runChoice(taskRun({ profile: 'sol' }), settings, any, names)).toMatchObject({ mismatch: { kind: 'agent', agent: 'codex' } })
  })

  it('finds the version of the latest model at each launch', () => {
    const latest = taskRun({ provider: 'codex', model: 'latest:gpt-sol', account: { provider: 'codex', key: 'codex' } })
    expect(runChoice(latest, settings, any, names)).toMatchObject({ model: 'gpt-6.2-sol' })
    expect(runChoice(latest, settings, any).model).toBe('latest:gpt-sol')
  })

  it('passes no effort the model does not take', () => {
    const takes = { ...names, takes: ({ model }: { model: string }, effort: string) => model !== 'opus' || effort !== 'max' }
    expect(runChoice(undefined, settings, any, takes).effort).toBeNull()
    expect(runChoice(taskRun({ profile: 'sonnet' }), settings, any, takes).effort).toBe('max')
  })

  it('does not run on another account in place of one that is not there', () => {
    const noCodex = (provider: string) => provider !== 'codex'
    const run = taskRun({ profile: 'sol', account: { provider: 'codex', key: 'codex' } })
    expect(runChoice(run, settings, noCodex)).toMatchObject({ provider: 'codex', account: 'codex', mismatch: { kind: 'account' } })
    expect(runChoice(undefined, { ...settings, accounts: {} }, any)).toMatchObject({ account: '', mismatch: { kind: 'account' } })
  })

  it('reads a profile that is gone as none', () => {
    expect(runChoice(taskRun({ profile: 'gone' }), settings, any)).toMatchObject({ model: 'opus' })
  })
})

describe('launchPlan', () => {
  it('appends the prompt of the profile, and nothing where it has none', () => {
    expect(launchPlan(undefined, 'ABC-1', settings, any).prompt).toBe('ABC-1\n\nYou are Opus.')
    expect(launchPlan(taskRun({ profile: 'sonnet' }), 'ABC-1', settings, any).prompt).toBe('ABC-1')
  })
})

describe('keptRun', () => {
  it('takes the account of the agent a run moves to, unless the change names one', () => {
    expect(keptRun(taskRun({ profile: 'sol' }), settings, false)).toEqual(taskRun({ profile: 'sol', account: { provider: 'codex', key: 'codex' } }))
    expect(keptRun(taskRun({ provider: 'codex', model: 'gpt-6.1-luna' }), settings, false)?.account).toEqual({ provider: 'codex', key: 'codex' })
    expect(keptRun(taskRun({ profile: 'sol', account: { provider: 'claude', key: 'work' } }), settings, true)?.account).toEqual({ provider: 'claude', key: 'work' })
    expect(keptRun(taskRun({ provider: 'copilot' }), settings, false)).toEqual(taskRun({ provider: 'copilot' }))
  })

  it('names no agent where the run has no fields: the account that runs the model by its own name stays (BTN-2597)', () => {
    const copilot = { ...settings, provider: 'copilot', accounts: { ...settings.accounts, copilot: 'copilot' }, profile: { ...NO_PROFILE, provider: 'codex', model: 'gpt-6.1-sol' } }
    expect(keptRun(taskRun({ machines: ['m'] }), copilot, false, names)).toEqual(taskRun({ machines: ['m'] }))
  })

  it('drops the account of the agent a run leaves', () => {
    expect(keptRun(taskRun({ profile: 'sonnet', account: { provider: 'codex', key: 'codex' } }), settings, false)).toEqual(taskRun({ profile: 'sonnet' }))
  })

  it('keeps nothing that is the same as the project says', () => {
    expect(keptRun(taskRun({ account: { provider: 'claude', key: 'global' } }), settings, true)).toBeNull()
    expect(keptRun(taskRun({ effort: 'max' }), settings, false)).toBeNull()
    expect(keptRun(taskRun({ ...settings.profile, machines: ['m'] }), settings, false)).toEqual(taskRun({ machines: ['m'] }))
    expect(keptRun(taskRun({ profile: 'sonnet' }), { ...settings, chosen: 'sonnet' }, false)).toBeNull()
  })

  it('keeps what the project says too where a machine has a level of its own: that level would win over the task (BTN-2106)', () => {
    const varies = { ...settings, chosen: 'sonnet', varies: true as const }
    const run = taskRun({ profile: 'sonnet', account: { provider: 'claude', key: 'global' } })
    expect(keptRun(run, varies, true)).toEqual(run)
    expect(keptRun(taskRun({}), varies, false)).toBeNull()
  })

  it('keeps a run on the project’s model without its window: it is not the same', () => {
    expect(keptRun(taskRun({ provider: 'claude', model: 'opus' }), settings, false)).toEqual(taskRun({ provider: 'claude', model: 'opus' }))
  })
})

describe('changedRun', () => {
  const onSol = taskRun({ profile: 'sol', account: { provider: 'codex', key: 'codex' } })

  it('brings the account of the profile picked, and leaves one the change names', () => {
    expect(changedRun(undefined, { profile: 'sol' }, settings)).toEqual(onSol)
    expect(changedRun(undefined, { profile: 'sol', account: { provider: 'codex', key: 'work' } }, settings)?.account).toEqual({ provider: 'codex', key: 'work' })
  })

  it('leaves a profile picked by name on the account that runs its model too (BTN-2105)', () => {
    const copilot = { ...settings, provider: 'copilot', accounts: { ...settings.accounts, copilot: 'copilot' } }
    expect(changedRun(undefined, { profile: 'sol' }, copilot, names)).toEqual(taskRun({ profile: 'sol' }))
    expect(changedRun(taskRun({ profile: 'sol' }), { effort: 'low' }, copilot, names)?.account).toBeNull()
    expect(changedRun(undefined, { provider: 'codex', model: 'gpt-6.1-sol' }, copilot, names)?.account).toEqual({ provider: 'codex', key: 'codex' })
    expect(changedRun(undefined, { profile: 'sol' }, settings, names)).toEqual(onSol)
  })

  it('goes back to the project with the profile cleared, its account too', () => {
    expect(changedRun(onSol, { profile: null }, settings)).toBeNull()
  })
})

describe('runOfLabel', () => {
  it('takes the window and the prompt of the profile on the model the label names', () => {
    const account = { provider: 'codex', key: 'codex' }
    const { window, prompt } = sol
    expect(runOfLabel({ provider: 'codex', model: 'gpt-6.1-sol' }, settings)).toEqual(taskRun({ provider: 'codex', model: 'gpt-6.1-sol', window, prompt, account }))
    expect(runOfLabel({ provider: 'codex', model: null }, settings)).toEqual(taskRun({ provider: 'codex', model: 'gpt-6.1-sol', window, prompt, account }))
    expect(runOfLabel({ provider: 'codex', model: 'gpt-6.1-luna' }, settings)).toEqual(taskRun({ provider: 'codex', model: 'gpt-6.1-luna', account }))
  })

  it('is nothing where the label says what the project says', () => {
    const plain = { ...settings, profile: { ...settings.profile, effort: null } }
    expect(runOfLabel({ provider: 'claude', model: null }, plain)).toBeNull()
    expect(runOfLabel({ provider: 'claude', model: 'opus' }, settings)).toBeNull()
  })
})
