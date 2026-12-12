import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { ModelList } from '../agent/contract.js'
import { checkModel, type ModelFacts } from './profile-check.js'
import { NO_PROFILE, type ProfileFields } from './profiles.js'

interface Account {
  list?: ModelList | null
  contexts?: Record<string, number>
}

const facts = (accounts: Record<string, Account>): ModelFacts => ({
  homes: () => Object.keys(accounts).map((key) => ({ key }) as AccountHome),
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
    expect(await checkModel(facts(accounts), of({ provider: 'claude', model: 'opsu' }))).toEqual({ code: 'profile.modelUnlisted', params: { model: 'opsu', agent: 'Claude' } })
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
    const accounts = facts({ one: { list: part('opus'), contexts: { opus: 200_000 } } })
    await expect(checkModel(accounts, of({ provider: 'claude', window: 300_000 }))).rejects.toEqual(refused('profile.windowOver', { model: 'opus' }))
  })
})
