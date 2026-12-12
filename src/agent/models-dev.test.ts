import { describe, expect, it } from 'vitest'
import { catalogueOf, ModelsDev, vendorsOf, type ModelPlace } from './models-dev.js'
import { MODELS_DEV } from './models-dev.fixture.js'

const catalogue = new ModelsDev(MODELS_DEV)
const claude: ModelPlace = { agent: 'claude', vendors: vendorsOf('claude', []) }
const codex: ModelPlace = { agent: 'codex', vendors: vendorsOf('codex', []) }
const copilot: ModelPlace = { agent: 'copilot', vendors: vendorsOf('copilot', []) }
const opencode = (...held: string[]): ModelPlace => ({ agent: 'opencode', vendors: vendorsOf('opencode', held) })

describe('ModelsDev.nameOn', () => {
  it('links one model over the agents by its canonical id', () => {
    const opus = { provider: 'claude', model: 'claude-opus-5-5' }
    expect(catalogue.nameOn(opus, copilot)).toBe('claude-opus-5.5')
    expect(catalogue.nameOn(opus, opencode('openrouter'))).toBe('openrouter/anthropic/claude-opus-5.5')
    expect(catalogue.nameOn({ provider: 'copilot', model: 'claude-opus-5.5' }, claude)).toBe('claude-opus-5-5')
    expect(catalogue.nameOn({ provider: 'codex', model: 'gpt-6.1-sol' }, opencode('openai'))).toBe('openai/gpt-6.1-sol')
    expect(catalogue.nameOn(opus, codex)).toBeNull()
  })

  it('links a model models.dev gives no canonical id by its maker’s own name', () => {
    expect(catalogue.nameOn({ provider: 'copilot', model: 'claude-opus-4.8' }, claude)).toBe('claude-opus-4-8')
  })

  it('names an OpenCode model by the sign-in of the account', () => {
    const sol = { provider: 'opencode', model: 'openai/gpt-6.1-sol' }
    expect(catalogue.nameOn(sol, opencode('openai', 'openrouter'))).toBe('openai/gpt-6.1-sol')
    expect(catalogue.nameOn(sol, opencode('openrouter'))).toBe('openrouter/openai/gpt-6.1-sol')
    expect(catalogue.nameOn({ provider: 'opencode', model: 'acme/model-1' }, opencode('openrouter'))).toBe('acme/model-1')
    // A key of the environment is not in the folder's sign-ins, only in its list.
    expect(catalogue.nameOn({ provider: 'opencode', model: 'openai/gpt-own' }, { ...opencode('openrouter'), list: { models: ['openai/gpt-own'], complete: true } })).toBe('openai/gpt-own')
  })

  it('keeps a free variant apart from the paid model', () => {
    expect(catalogue.nameOn({ provider: 'opencode', model: 'openrouter/minimax/minimax-m3' }, opencode())).toBeNull()
    expect(catalogue.nameOn({ provider: 'opencode', model: 'openrouter/minimax/minimax-m3:free' }, opencode())).toBe('opencode/minimax-m3-free')
  })

  it('keeps a variant billed on its own apart, whatever its canonical id says', () => {
    const models = { 'openai/gpt-6-luna': { canonical_model_id: 'openai/gpt-6-luna' }, 'openai/gpt-6-luna-pro': { canonical_model_id: 'openai/gpt-6-luna' }, 'x/flash-ultra-fast': { canonical_model_id: 'x/flash' }, 'x/flash:tee': { canonical_model_id: 'x/flash' } }
    expect(catalogueOf({ openrouter: { models } }).map(({ key }) => key)).toEqual(['openai/gpt-6-luna', 'openai/gpt-6-luna:pro', 'x/flash:ultra-fast', 'x/flash'])
  })

  it('takes a dated id for the model it is a snapshot of', () => {
    const models = { 'claude-haiku-4-5-20251001': { name: 'Claude Haiku 4.5' }, 'claude-haiku-4-5': { name: 'Claude Haiku 4.5 (latest)' } }
    expect(catalogueOf({ anthropic: { models } }).map(({ key, name }) => [key, name])).toEqual([
      ['anthropic/claude-haiku-4-5', 'Claude Haiku 4.5'],
      ['anthropic/claude-haiku-4-5', 'Claude Haiku 4.5'],
    ])
  })

  it('skips a model the account’s full list does not have', () => {
    const sol = { provider: 'opencode', model: 'openai/gpt-6.1-sol' }
    expect(catalogue.nameOn(sol, { ...codex, list: { models: ['gpt-6-luna'], complete: true } })).toBeNull()
    expect(catalogue.nameOn(sol, { ...codex, list: { models: ['gpt-6-luna'], complete: false } })).toBe('gpt-6.1-sol')
    expect(catalogue.nameOn(sol, { ...codex, list: { models: [], unlisted: ['gpt-6.1-sol'], complete: true } })).toBe('gpt-6.1-sol')
  })

  it('finds the latest model of a family, a special edition aside', () => {
    const sol = { provider: 'codex', model: 'latest:gpt-sol' }
    expect(catalogue.nameOn(sol, codex)).toBe('gpt-6.2-sol')
    expect(catalogue.nameOn(sol, { ...codex, list: { models: ['gpt-6.1-sol', 'gpt-6-luna'], complete: true } })).toBe('gpt-6.1-sol')
    expect(catalogue.nameOn({ provider: 'claude', model: 'opus' }, copilot)).toBe('claude-opus-5.5')
    expect(catalogue.nameOn({ provider: 'copilot', model: 'latest:claude-opus' }, claude)).toBe('opus')
    expect(catalogue.nameOn({ provider: 'codex', model: 'latest:gpt-nothing' }, codex)).toBeNull()
  })

  it('links nothing without the catalogue, the agent’s own names aside', () => {
    const empty = new ModelsDev()
    expect(empty.nameOn({ provider: 'claude', model: 'claude-opus-5-5' }, copilot)).toBeNull()
    expect(empty.nameOn({ provider: 'claude', model: 'claude-opus-5-5' }, claude)).toBe('claude-opus-5-5')
    expect(empty.nameOn({ provider: 'claude', model: 'opus' }, claude)).toBe('opus')
  })
})

describe('the facts of a model', () => {
  it('gives the efforts the model and the agent both have', () => {
    expect(catalogue.effortsOf({ provider: 'codex', model: 'gpt-6.1-sol' })).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(catalogue.effortsOf({ provider: 'opencode', model: 'openai/gpt-6.1-sol' })).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(catalogue.effortsOf({ provider: 'claude', model: 'opus' })).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(catalogue.effortsOf({ provider: 'opencode', model: 'openrouter/minimax/minimax-m3' })).toBeNull()
    expect(catalogue.effortsOf({ provider: 'codex', model: 'gpt-unknown' })).toBeNull()
  })

  it('gives the context', () => {
    expect(catalogue.contextOf({ provider: 'claude', model: 'opus' })).toBe(1_000_000)
    expect(catalogue.contextOf({ provider: 'claude', model: 'opusplan' })).toBeNull()
  })
})
