import { describe, expect, it } from 'vitest'
import { runSettings, parseConfig } from '../config.js'
import { NO_PROFILE, type RunProfile } from '../sessions/profiles.js'
import { TaskRuns, taskRun, type TaskRun } from '../sessions/runs.js'
import { withoutProfile, withProfile } from '../settings/profiles-form.js'
import { launchProfiles } from './launch-profiles.js'

const named = (id: string, fields: Partial<RunProfile> = {}): RunProfile => ({ id, name: id, ...NO_PROFILE, ...fields })
const OPUS = named('opus', { provider: 'claude', model: 'opus' })
const FAST = named('fast', { provider: 'claude', model: 'haiku' })
const GPT = named('gpt', { provider: 'codex', model: 'gpt-6' })

function fixture(runs: Record<string, TaskRun> = {}) {
  let raw: Record<string, unknown> = {
    profiles: [OPUS, FAST, GPT],
    profile: 'opus',
    accounts: { claude: 'global', codex: 'codex-1' },
    projects: [{ id: 'p', key: 'ABC', tracker: 'builtin', repo: 'C:\\abc' }],
  }
  const config = () => parseConfig(raw)
  const taskRuns = new TaskRuns(Object.entries(runs).map(([task, run]) => ({ project: 'p', task, ...run })))
  const asked: string[] = []
  const control = launchProfiles({
    profiles: () => config().profiles,
    save: (profile) => void (raw = withProfile(raw, profile)),
    remove: (id, by) => void (raw = withoutProfile(raw, id, by)),
    runSettings: (project) => runSettings(config(), project),
    taskRuns,
    setRun: (project, task, run) => taskRuns.set(project, task, run),
    models: {
      homes: () => [{ key: 'one', agent: 'codex' } as never],
      nameOn: (want, home) => (want.provider === home.agent ? want.model : null),
      effortsOf: ({ model }) => (model === 'haiku' ? ['low', 'high'] : null),
      modelsOf: async () => (asked.push('list'), { models: ['gpt-6'], complete: true }),
      contextOf: async () => 100_000,
    },
  })
  return { control, config, taskRuns, asked }
}

describe('launch profiles of the page and the tasks server', () => {
  it('saves a new profile under an id of its own, trimmed', async () => {
    const { control, config } = fixture()
    const { id, warning } = await control.save({ name: ' Deep ', provider: 'Codex', model: 'gpt-6', effort: 'HIGH', window: 90_000, prompt: ' Think. ' })
    expect(warning).toBeNull()
    expect(config().profiles.at(-1)).toEqual({ id, name: 'Deep', provider: 'codex', model: 'gpt-6', effort: 'high', window: 90_000, prompt: 'Think.' })
  })

  it('changes a profile in place, its own name free for it', async () => {
    const { control, config } = fixture()
    await control.save({ ...GPT, name: 'GPT', effort: 'low' })
    expect(config().profiles).toEqual([OPUS, FAST, { ...GPT, name: 'GPT', effort: 'low' }])
  })

  it('does not ask for a model the profile already runs on: its account may be signed out', async () => {
    const { control, asked } = fixture()
    await control.save({ ...OPUS, name: 'Opus, deep', effort: 'high' })
    expect(asked).toEqual([])
  })

  it('checks a changed effort of a model the profile already runs on, with no account asked', async () => {
    const { control, asked } = fixture()
    expect((await control.check({ ...FAST, effort: 'max' })).problem).toMatchObject({ code: 'profile.noEffort', params: { known: ['low', 'high'] } })
    expect((await control.check({ ...FAST, effort: 'high' })).problem).toBeNull()
    expect(asked).toEqual([])
  })

  it.each([
    [{ name: 'FAST' }, 'profile.nameTaken'],
    [{ name: '' }, 'profile.name'],
    [{ name: 'New', provider: 'codex', model: 'gpt-7' }, 'profile.noModel'],
    [{ name: 'New', provider: 'codex', model: 'gpt-6', window: 100_001 }, 'profile.windowOver'],
    [{ name: 'New', provider: 'claude', effort: 'minimal' }, 'run.unknownEffort'],
    [{ id: 'gone', name: 'New' }, 'profile.unknown'],
  ])('refuses %j with %s, the same by check and by save', async (draft, code) => {
    const { control, config } = fixture()
    expect((await control.check(draft)).problem).toMatchObject({ code })
    await expect(control.save(draft)).rejects.toMatchObject({ notice: { code } })
    expect(config().profiles).toEqual([OPUS, FAST, GPT])
  })

  it('checks without writing', async () => {
    const { control, config } = fixture()
    expect(await control.check({ name: 'New', provider: 'codex', model: 'gpt-6' })).toEqual({ problem: null, warning: null })
    expect(config().profiles).toHaveLength(3)
  })

  it('puts another profile in the place of a deleted one, on the tasks too', () => {
    const { control, config, taskRuns } = fixture({ 'ABC-1': taskRun({ profile: 'fast' }), 'ABC-2': taskRun({ profile: 'fast', account: { provider: 'claude', key: 'second' } }), 'ABC-3': taskRun({ profile: 'gpt' }) })
    control.remove('fast', 'gpt')
    expect(config().profiles).toEqual([OPUS, GPT])
    const codex = { provider: 'codex', key: 'codex-1' }
    expect(taskRuns.of('p', 'ABC-1')).toEqual(taskRun({ profile: 'gpt', account: codex }))
    expect(taskRuns.of('p', 'ABC-2')).toEqual(taskRun({ profile: 'gpt', account: codex }))
    expect(taskRuns.of('p', 'ABC-3')).toEqual(taskRun({ profile: 'gpt' }))
  })

  it('gives the tasks back to their project with nothing in its place, an account that fits kept', () => {
    const second = { provider: 'claude', key: 'second' }
    const { control, taskRuns } = fixture({ 'ABC-1': taskRun({ profile: 'fast' }), 'ABC-2': taskRun({ profile: 'fast', account: second }), 'ABC-3': taskRun({ profile: 'gpt', account: { provider: 'codex', key: 'codex-1' } }) })
    control.remove('fast', null)
    control.remove('gpt', null)
    expect(taskRuns.ofProject('p')).toEqual({ 'ABC-2': taskRun({ account: second }) })
  })
})
