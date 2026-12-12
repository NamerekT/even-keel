import { describe, expect, it } from 'vitest'
import { NO_PROFILE, type RunProfile } from '../sessions/profiles.js'
import { starterProfiles, withDefaultProfile, withoutProfile, withProfile } from './profiles-form.js'

const named = (id: string, fields: Partial<RunProfile> = {}): RunProfile => ({ id, name: id, ...NO_PROFILE, ...fields })
const OPUS = named('opus', { provider: 'claude', model: 'opus' })
const SONNET = named('sonnet', { provider: 'claude', model: 'sonnet' })
const GPT = named('gpt', { provider: 'codex', model: 'gpt-6.1-sol' })
const HIGH = named('high', { effort: 'high' })

const project = (fields: Record<string, unknown> = {}) => ({ id: 'id-abc', key: 'ABC', tracker: 'builtin', repo: 'C:\\abc', ...fields })
const raw = (fields: Record<string, unknown> = {}) => ({ profiles: [OPUS, SONNET, GPT, HIGH], profile: 'opus', provider: 'claude', accounts: { claude: 'global', codex: 'codex' }, projects: [project()], ...fields })
const only = (config: Record<string, unknown>) => (config.projects as Record<string, unknown>[])[0]!

describe('withProfile', () => {
  it('puts a changed profile in its place and adds a new one last', () => {
    const changed = { ...SONNET, effort: 'low' }
    expect(withProfile(raw(), changed).profiles).toEqual([OPUS, changed, GPT, HIGH])
    const added = named('new', { provider: 'claude' })
    expect(withProfile(raw(), added).profiles).toEqual([OPUS, SONNET, GPT, HIGH, added])
  })
})

describe('withoutProfile', () => {
  it('moves the hub and the projects on the profile to the one that takes its place', () => {
    const next = withoutProfile(raw({ projects: [project({ profile: 'opus' })] }), 'opus', 'sonnet')
    expect(next).toMatchObject({ profiles: [SONNET, GPT, HIGH], profile: 'sonnet', provider: 'claude' })
    expect(only(next)).toEqual(project({ profile: 'sonnet' }))
  })

  it('leaves a project on another profile as it is', () => {
    const before = project({ profile: 'sonnet' })
    expect(only(withoutProfile(raw({ projects: [before] }), 'opus', 'sonnet'))).toEqual(before)
  })

  it('goes back to the level above with no profile in its place', () => {
    expect(only(withoutProfile(raw({ projects: [project({ profile: 'sonnet' })] }), 'sonnet', null))).toEqual(project())
    expect(withoutProfile(raw(), 'opus', null).profile).toBeNull()
  })

  it('takes the account of the new agent with the profile, on the hub and in a project', () => {
    const hub = withoutProfile(raw(), 'opus', 'gpt')
    expect(hub).toMatchObject({ provider: 'codex', profile: 'gpt' })
    expect(only(hub)).toEqual(project())

    const own = withoutProfile(raw({ projects: [project({ profile: 'sonnet' })] }), 'sonnet', 'gpt')
    expect(own.provider).toBe('claude')
    expect(only(own)).toEqual(project({ profile: 'gpt', provider: 'codex', accounts: { codex: 'codex' } }))
  })

  it("drops a project's own account when its new profile is of the shared agent", () => {
    const before = project({ profile: 'gpt', provider: 'codex', accounts: { codex: 'codex' } })
    expect(only(withoutProfile(raw({ projects: [before] }), 'gpt', 'sonnet'))).toEqual(project({ profile: 'sonnet' }))
  })

  it('refuses a profile that is not there', () => {
    expect(() => withoutProfile(raw(), 'gone', null)).toThrow('gone')
    expect(() => withoutProfile(raw(), 'opus', 'opus')).toThrow('opus')
  })
})

describe('withDefaultProfile', () => {
  it('adds a profile on the defaults of an agent that has none, under a free name', () => {
    const next = withDefaultProfile([named('x', { name: 'Codex' })], 'codex')
    expect(next).toHaveLength(2)
    expect(next[1]).toMatchObject({ name: 'Codex 2', provider: 'codex', model: null })
    expect(withDefaultProfile(next, 'codex')).toBe(next)
  })
})

describe('starterProfiles', () => {
  it("makes a profile for each agent found, the shared agent's first and chosen", () => {
    const next = starterProfiles({ language: 'ru' }, ['codex', 'claude', 'codex'], 'claude')
    const profiles = next.profiles as RunProfile[]
    expect(profiles.map(({ name, provider, model }) => [name, provider, model])).toEqual([
      ['Claude | opus', 'claude', 'opus'],
      ['Codex', 'codex', null],
    ])
    expect(next).toMatchObject({ language: 'ru', profile: profiles[0]!.id })
  })

  it('leaves settings with profiles alone', () => {
    expect(starterProfiles(raw(), ['codex'], 'claude')).toEqual(raw())
  })
})
