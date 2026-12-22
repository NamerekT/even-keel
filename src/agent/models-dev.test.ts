import { describe, expect, it } from 'vitest'
import { catalogueOf, ModelsDev, vendorsOf, type ModelPlace } from './models-dev.js'
import { laggingCatalogue, MODELS_DEV } from './models-dev.fixture.js'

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

describe('a model the account lists before models.dev has it at that provider', () => {
  const behind = new ModelsDev(laggingCatalogue())
  const caughtUp = new ModelsDev(laggingCatalogue(true))
  const latest = { provider: 'copilot', model: 'latest:claude-sonnet' }
  const listing = (place: ModelPlace, models: string[], complete = true): ModelPlace => ({ ...place, list: { models, complete } })
  const github = opencode('github-copilot')

  it('is the latest of its family, under the name of the list', () => {
    expect(behind.nameOn(latest, listing(copilot, ['auto', 'claude-sonnet-5.5', 'claude-sonnet-5.6']))).toBe('claude-sonnet-5.6')
    expect(behind.nameOn(latest, listing(github, ['github-copilot/claude-sonnet-5.5', 'github-copilot/claude-sonnet-5.6']))).toBe('github-copilot/claude-sonnet-5.6')
  })

  it('is not without a full list that has it', () => {
    expect(behind.nameOn(latest, copilot)).toBe('claude-sonnet-5.5')
    expect(behind.nameOn(latest, listing(copilot, ['claude-sonnet-5.5', 'claude-sonnet-5.6'], false))).toBe('claude-sonnet-5.5')
    expect(behind.nameOn(latest, listing(copilot, ['claude-sonnet-5.5']))).toBe('claude-sonnet-5.5')
  })

  it('leaves a variant and a special edition out of the latest', () => {
    for (const other of ['claude-sonnet-5.6-fast', 'claude-sonnet-5.6-healthcare', 'claude-sonnet-5.6-pro', 'claude-sonnet-5.7'])
      expect(behind.nameOn(latest, listing(copilot, ['claude-sonnet-5.5', other]))).toBe('claude-sonnet-5.5')
  })

  it('has its name in the account and in the others, a variant only its own', () => {
    const want = { provider: 'claude', model: 'claude-sonnet-5-6' }
    expect(behind.nameOn(want, listing(copilot, ['claude-sonnet-5.6-fast', 'claude-sonnet-5.6']))).toBe('claude-sonnet-5.6')
    expect(behind.nameOn(want, listing(copilot, ['claude-sonnet-5.6-fast']))).toBeNull()
    expect(behind.nameOn(want, copilot)).toBeNull()
    expect(behind.nameOn({ provider: 'copilot', model: 'claude-sonnet-5.6' }, claude)).toBe('claude-sonnet-5-6')
    expect(behind.nameOn({ provider: 'opencode', model: 'github-copilot/claude-sonnet-5.6' }, claude)).toBe('claude-sonnet-5-6')
  })

  it('takes its facts from the model of its maker', () => {
    const named = { provider: 'copilot', model: 'claude-sonnet-5.6' }
    expect(behind.effortsOf(named)).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(behind.contextOf(named)).toBe(2_000_000)
    expect(behind.contextOf(latest, listing(copilot, ['claude-sonnet-5.6']))).toBe(2_000_000)
  })

  it('is no model at all where the name fits two, or another maker’s', () => {
    // Two makers' models, one whose canonical id is another edition, one no maker is named of.
    for (const model of ['twin-1', 'moved-1', 'own-1']) expect(behind.find({ provider: 'copilot', model })).toBeUndefined()
    expect(behind.find({ provider: 'opencode', model: 'openrouter/acme/claude-sonnet-5.6' })).toBeUndefined()
    expect(behind.find({ provider: 'opencode', model: 'ollama/claude-sonnet-5.6' })).toBeUndefined()
  })

  it('changes nothing once models.dev has it', () => {
    const place = listing(copilot, ['claude-sonnet-5.5', 'claude-sonnet-5.6'])
    for (const want of [latest, { provider: 'claude', model: 'claude-sonnet-5-6' }]) expect(caughtUp.nameOn(want, place)).toBe(behind.nameOn(want, place))
    const named = { provider: 'copilot', model: 'claude-sonnet-5.6' }
    expect(caughtUp.find(named)).toEqual(behind.find(named))
  })
})
