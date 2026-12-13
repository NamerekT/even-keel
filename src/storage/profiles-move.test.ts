import { describe, expect, it } from 'vitest'
import { modelOf } from '../agent/model-slots.js'
import { EFFORTS } from '../agent/providers.js'
import { parseConfig, runSettings } from '../config.js'
import { runChoice } from '../sessions/launch.js'
import { MAX_PROFILE_NAME, NO_PROFILE, type ProfileFields } from '../sessions/profiles.js'
import { movedNames, profilesMove, promptMatches, type OldRun } from './profiles-move.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const project = (own: Record<string, unknown> = {}) => ({ id: ABC, key: 'ABC', repo: 'C:\\repos\\abc', tracker: 'github', github: 'octo-org/abc', ...own })
const vendorOf = (account: string) => ({ chat: 'openai', free: 'opencode' })[account] ?? null
const ids = () => {
  let count = 0
  return () => `id-${++count}`
}

/** What a launch came to before the profiles, written out from the old code: `runChoice`, `launchPlan`, the windows' keys. */
function oldLaunch(raw: Record<string, any>, run: OldRun | null) {
  const own = raw.projects[0] as Record<string, any>
  const models: Record<string, string> = { claude: 'opus', ...raw.models, ...own.models }
  const accounts: Record<string, string> = { claude: 'global', codex: 'codex', ...raw.accounts, ...own.accounts }
  const base: string = own.provider ?? raw.provider ?? 'claude'
  const provider = run?.provider ?? base
  const account = accounts[provider]!
  const model = (run?.provider == null ? null : run.model) ?? modelOf(models, provider, provider === 'opencode' ? vendorOf(account) : null) ?? null
  const windowKey = { claude: 'autoCompactWindow', codex: 'codexAutoCompactWindow', opencode: 'openCodeAutoCompactWindow' }[provider]
  const window = windowKey === undefined ? null : own[windowKey] !== undefined ? own[windowKey] : (raw[windowKey] ?? null)
  const extra = Object.entries((raw.modelPrompts ?? {}) as Record<string, string>).filter(([pattern]) => promptMatches(pattern, provider, model)).map(([, text]) => text).join('\n\n')
  return { provider, account, model, effort: run?.effort != null && EFFORTS[provider]?.includes(run.effort) ? run.effort : null, window, extra: extra === '' ? null : extra }
}

const SHARED: Record<string, unknown>[] = [
  {},
  { models: { claude: 'sonnet' }, accounts: { claude: 'team' }, autoCompactWindow: 300_000, codexAutoCompactWindow: 250_000, openCodeAutoCompactWindow: 200_000, modelPrompts: { 'Claude | sonnet*': 'Check every change.', Codex: 'Use the rules.', '* | *luna': 'Be brief.' } },
  { provider: 'codex', models: { codex: 'gpt-6-luna', 'opencode/openai': 'openai/gpt-6-luna', 'opencode/opencode': 'opencode/big-pickle' }, accounts: { opencode: 'chat' }, codexAutoCompactWindow: 250_000, modelPrompts: { '* | *luna': 'Be brief.' } },
  { provider: 'opencode', accounts: { opencode: 'free' }, models: { 'opencode/opencode': 'opencode/big-pickle' } },
]
const OWN: Record<string, unknown>[] = [
  {},
  { provider: 'codex' },
  { provider: 'claude', accounts: { claude: 'other' } },
  { accounts: { claude: 'other', codex: 'codex-2' } },
  { models: { claude: 'haiku', codex: 'gpt-x' } },
  { autoCompactWindow: null, codexAutoCompactWindow: 400_000 },
  { provider: 'opencode', accounts: { opencode: 'chat' }, models: { 'opencode/openai': 'openai/gpt-x' }, openCodeAutoCompactWindow: 100_000 },
]
const RUNS: (OldRun | null)[] = [
  null,
  { provider: null, model: null, effort: 'high' },
  { provider: 'claude', model: 'opus', effort: null },
  { provider: 'claude', model: null, effort: 'max' },
  { provider: 'codex', model: null, effort: null },
  { provider: 'codex', model: 'gpt-6-luna', effort: 'minimal' },
  { provider: 'opencode', model: 'openai/gpt-y', effort: null },
]

describe('profilesMove', () => {
  const combinations = SHARED.flatMap((shared, hub) => OWN.map((own, level) => ({ hub, level, raw: { version: 41, ...shared, projects: [project(own)] } })))

  it.each(combinations)('starts every session as before: shared settings $hub, project $level', ({ raw }) => {
    const { config, runOf } = profilesMove(raw, vendorOf, ids())
    const settings = runSettings(parseConfig(config), ABC)
    for (const run of RUNS) {
      const expected = oldLaunch(raw, run)
      const { provider, account, model, effort, window, extra, mismatch } = runChoice(run === null ? undefined : (runOf(ABC, run) ?? undefined), settings, () => true)
      if (expected.account === undefined) {
        // The old launch went to the project's agent without a word; the task waits now.
        expect(mismatch).toBeDefined()
        continue
      }
      expect({ provider, account, model, effort, window, extra, mismatch }, JSON.stringify(run)).toEqual({ ...expected, mismatch: undefined })
    }
  })

  it('makes a profile of each shared model, named after it, and of nothing twice', () => {
    const { config } = profilesMove({ models: { codex: 'gpt-6-luna' }, accounts: { opencode: 'free' }, projects: [project({ models: { claude: 'sonnet' } }), { ...project({ models: { claude: 'sonnet' } }), id: 'second' }] }, vendorOf, ids())
    expect((config.profiles as { name: string }[]).map((each) => each.name)).toEqual(['Claude | opus', 'Codex | gpt-6-luna', 'OpenCode', 'Claude | sonnet'])
    expect(config.profile).toBe('id-1')
    expect((config.projects as { profile?: string }[]).map((each) => each.profile)).toEqual(['id-4', 'id-4'])
  })

  it('tells profiles of one model by their windows', () => {
    const { config } = profilesMove({ autoCompactWindow: 300_000, projects: [project({ autoCompactWindow: null })] }, vendorOf, ids())
    expect(config.profiles).toEqual([
      { id: 'id-1', name: 'Claude | opus · 300k', provider: 'claude', model: 'opus', effort: null, window: 300_000, prompt: null },
      { id: 'id-2', name: 'Claude | opus', provider: 'claude', model: 'opus', effort: null, window: null, prompt: null },
    ])
  })

  it('names a model without its route (BTN-2114)', () => {
    const { config } = profilesMove({ provider: 'opencode', accounts: { opencode: 'free' }, models: { 'opencode/opencode': 'opencode/deepseek-v4.1-flash-free' } }, vendorOf, ids())
    expect((config.profiles as { name: string }[])[0]!.name).toBe('OpenCode | deepseek-v4.1-flash-free')
  })

  it('leaves a project that ran as Even Keel does without a profile or an account of its own', () => {
    const { config } = profilesMove({ projects: [project({ provider: 'claude', models: { claude: 'opus' }, accounts: { claude: 'global', codex: 'codex-2' } })] }, vendorOf, ids())
    expect(config.projects).toEqual([project()])
  })

  it("pins an account of another agent on the project's runs of that agent", () => {
    const { runOf } = profilesMove({ projects: [project({ accounts: { codex: 'codex-2' } })] }, vendorOf, ids())
    expect(runOf(ABC, { provider: 'codex', model: null, effort: null })?.account).toEqual({ provider: 'codex', key: 'codex-2' })
  })

  it('drops a run that says what the project does, and keeps its machines', () => {
    const { runOf } = profilesMove({ projects: [project()] }, vendorOf, ids())
    expect(runOf(ABC, { provider: 'claude', model: 'opus', effort: null })).toBeNull()
    expect(runOf(ABC, { provider: 'claude', model: 'opus', effort: null, machines: ['m1'] })).toMatchObject({ provider: null, machines: ['m1'] })
  })

  it('leaves a config without projects and a provider it does not know to the check', () => {
    expect(profilesMove({}, vendorOf, ids()).config.projects).toBeUndefined()
    expect(profilesMove({ projects: [project({ provider: 'gemini' })] }, vendorOf, ids()).config.projects).toEqual([project({ provider: 'gemini' })])
  })
})

describe('movedNames (BTN-2114)', () => {
  const named = (...profiles: Partial<ProfileFields>[]) => movedNames(profiles.map((each) => ({ ...NO_PROFILE, provider: 'opencode', model: 'openai/gpt-6-sol', ...each })))

  it('adds nothing to a name that stands alone', () => {
    expect(named({ window: 200_000, prompt: 'Be brief.' })).toEqual(['OpenCode | gpt-6-sol'])
  })

  it('adds the window, to the token where rounding would hide the difference', () => {
    expect(named({ window: 200_000 }, { window: 1_000_000 }, {})).toEqual(['OpenCode | gpt-6-sol · 200k', 'OpenCode | gpt-6-sol · 1M', 'OpenCode | gpt-6-sol'])
    expect(named({ window: 237_500 }, { window: 237_000 })).toEqual(['OpenCode | gpt-6-sol · 237500', 'OpenCode | gpt-6-sol · 237k'])
  })

  it('adds the beginning of the prompt where the windows are the same', () => {
    expect(named({ prompt: 'Check every change\ntwice before the merge.' }, {}, { prompt: 'Be brief.' })).toEqual(['OpenCode | gpt-6-sol · Check every change twice…', 'OpenCode | gpt-6-sol', 'OpenCode | gpt-6-sol · Be brief.'])
  })

  it('adds the route where the models only end the same', () => {
    expect(named({}, { model: 'openrouter/openai/gpt-6-sol' })).toEqual(['OpenCode | gpt-6-sol · openai', 'OpenCode | gpt-6-sol · openrouter/openai'])
  })

  it('cuts a long model rather than what tells it from its namesake, and numbers names still the same', () => {
    const model = `openai/${'m'.repeat(80)}`
    const names = named({ model, window: 200_000 }, { model })
    expect(names[0]).toMatch(/m · 200k$/)
    expect(names.every((name) => name.length <= MAX_PROFILE_NAME)).toBe(true)
    expect(named({ prompt: 'Check every change twice, then merge.' }, { prompt: 'Check every change twice, then stop.' })).toEqual(['OpenCode | gpt-6-sol', 'OpenCode | gpt-6-sol 2'])
  })
})

describe('promptMatches', () => {
  it.each([
    ['Codex', 'codex', null, true],
    ['Codex', 'claude', 'opus', false],
    ['Claude | sonnet*', 'claude', 'sonnet-5', true],
    ['* | *luna', 'opencode', 'openai/gpt-6-luna', true],
    ['* | *', 'codex', null, false],
    ['| sonnet', 'claude', 'sonnet', false],
    ['a.c', 'abc', null, false],
  ])('%s on %s | %s', (pattern, provider, model, expected) => {
    expect(promptMatches(pattern, provider, model)).toBe(expected)
  })
})
