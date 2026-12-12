import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { ModelList } from '../agent/contract.js'
import { ModelsDev, vendorsOf } from '../agent/models-dev.js'
import { MODELS_DEV } from '../agent/models-dev.fixture.js'
import { checkEffort, checkModel, type ModelFacts } from './profile-check.js'
import { NO_PROFILE, type ProfileFields } from './profiles.js'

interface Account {
  /** The profile's own in the tests that name none. */
  agent?: string
  list?: ModelList | null
  contexts?: Record<string, number>
}

const CATALOGUE = new ModelsDev(MODELS_DEV)
const facts = (accounts: Record<string, Account>, agent = 'opencode'): ModelFacts => ({
  homes: () => Object.entries(accounts).map(([key, account]) => ({ key, agent: account.agent ?? agent }) as AccountHome),
  nameOn: (want, home) => CATALOGUE.nameOn(want, { agent: home.agent, vendors: vendorsOf(home.agent, ['openrouter']), list: accounts[home.key]!.list }),
  effortsOf: (named) => CATALOGUE.effortsOf(named),
  modelsOf: async (home) => accounts[home.key]!.list ?? null,
  contextOf: async (home, model) => accounts[home.key]!.contexts?.[model] ?? null,
})
const full = (...models: string[]): ModelList => ({ models, complete: true })
const part = (...models: string[]): ModelList => ({ models, complete: false })
const of = (fields: Partial<ProfileFields>): ProfileFields => ({ ...NO_PROFILE, provider: 'opencode', ...fields })
const refused = (code: string, params: Record<string, unknown> = {}) => expect.objectContaining({ notice: { code, params: expect.objectContaining(params) } })

describe('checkModel', () => {
  it('takes a model one of the accounts has, an unlisted one too', async () => {
    const accounts = facts({ one: { list: full('zai/glm-6') }, two: { list: { ...full('openai/gpt-6'), unlisted: ['openai/gpt-hidden'] } } })
    expect(await checkModel(accounts, of({ model: 'openai/gpt-6' }))).toBeNull()
    expect(await checkModel(accounts, of({ model: 'openai/gpt-hidden' }))).toBeNull()
  })

  it('refuses a model no account has when every list is full, the nearest names first', async () => {
    await expect(checkModel(facts({ one: { list: full('zai/glm-6', 'openai/gpt-6') } }), of({ model: 'openai/gpt-7' }))).rejects.toEqual(
      refused('profile.noModel', { model: 'openai/gpt-7', agent: 'OpenCode', known: ['openai/gpt-6', 'zai/glm-6'] }),
    )
  })

  it.each([
    ['a list that leaves names out', { one: { list: full('opus') }, two: { list: part('opus') } }],
    ['an account that did not answer', { one: { list: full('opus') }, two: { list: null } }],
    ['no account of the agent', {}],
  ])('warns of a model not seen, with %s', async (_why, accounts) => {
    expect(await checkModel(facts(accounts, 'claude'), of({ provider: 'claude', model: 'opsu' }))).toEqual({
      code: 'profile.modelUnlisted',
      params: { model: 'opsu', agent: 'Claude', known: Object.keys(accounts).length === 0 ? [] : ['opus'] },
    })
  })

  it('says nothing of a profile without a model', async () => {
    expect(await checkModel(facts({ one: { list: full('a') } }), of({}))).toBeNull()
    expect(await checkModel(facts({}), { ...NO_PROFILE, window: 5 })).toBeNull()
  })

  it("refuses a window over the model's context on every account that names one", async () => {
    const accounts = facts({ one: { list: full('a/b'), contexts: { 'a/b': 200_000 } }, two: { list: full('a/b'), contexts: { 'a/b': 400_000 } }, three: { list: full('a/b') } })
    expect(await checkModel(accounts, of({ model: 'a/b', window: 400_000 }))).toBeNull()
    await expect(checkModel(accounts, of({ model: 'a/b', window: 400_001 }))).rejects.toEqual(refused('profile.windowOver', { window: 400_001, context: 400_000, model: 'a/b' }))
  })

  it("takes the window against the agent's default model where the profile names none", async () => {
    const accounts = facts({ one: { list: part('opus'), contexts: { opus: 200_000 } } }, 'claude')
    await expect(checkModel(accounts, of({ provider: 'claude', window: 300_000 }))).rejects.toEqual(refused('profile.windowOver', { model: 'opus' }))
  })

  it("takes a model another agent's account runs by its own name", async () => {
    const want = of({ provider: 'claude', model: 'claude-opus-5-5' })
    expect(await checkModel(facts({ router: { agent: 'opencode', list: full('openrouter/anthropic/claude-opus-5.5') } }), want)).toBeNull()
    expect(await checkModel(facts({ router: { agent: 'opencode', list: full('openrouter/openai/gpt-6.1-sol') } }), want)).toMatchObject({ code: 'profile.modelUnlisted' })
  })

  it('takes the latest of a family an account has, and refuses one none has', async () => {
    const codex = facts({ one: { list: full('gpt-6.1-sol') } }, 'codex')
    expect(await checkModel(codex, of({ provider: 'codex', model: 'latest:gpt-sol' }))).toBeNull()
    await expect(checkModel(codex, of({ provider: 'codex', model: 'latest:gpt-luna' }))).rejects.toEqual(refused('profile.noModel', { known: ['gpt-6.1-sol'] }))
    await expect(checkModel(facts({ key: { list: part() } }, 'codex'), of({ provider: 'codex', model: 'latest:gpt-moon' }))).rejects.toEqual(refused('profile.noModel'))
  })

  it('takes the window of the latest model by its name in the account', async () => {
    const codex = facts({ one: { list: full('gpt-6.1-sol'), contexts: { 'gpt-6.1-sol': 400_000 } } }, 'codex')
    await expect(checkModel(codex, of({ provider: 'codex', model: 'latest:gpt-sol', window: 400_001 }))).rejects.toEqual(refused('profile.windowOver', { context: 400_000 }))
  })
})

describe('checkEffort', () => {
  const check = (fields: Partial<ProfileFields>) => () => checkEffort(facts({}), of(fields))

  it('refuses a level the model does not take, naming those it does', () => {
    expect(check({ provider: 'codex', model: 'gpt-6.1-sol', effort: 'minimal' })).toThrow(refused('profile.noEffort', { model: 'gpt-6.1-sol', known: ['low', 'medium', 'high', 'xhigh'] }))
    expect(check({ provider: 'claude', effort: 'high' })).not.toThrow()
  })

  it('takes any level of a model nothing is known of, and of no model', () => {
    expect(check({ provider: 'codex', model: 'gpt-own', effort: 'minimal' })).not.toThrow()
    expect(check({ provider: null, effort: 'minimal' })).not.toThrow()
  })
})
