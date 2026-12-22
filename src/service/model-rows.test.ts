import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { catalogueOf, ModelsDev, vendorsOf } from '../agent/models-dev.js'
import { laggingCatalogue, MODELS_DEV, MODELS_DEV_BODY } from '../agent/models-dev.fixture.js'
import { NO_PROFILE } from '../sessions/profiles.js'
import type { ModelRows } from '../sessions/model-view.js'
import { modelRoutes, modelRows, type RouteFacts, type RowsAccount } from './model-rows.js'

const CATALOGUE = new ModelsDev(MODELS_DEV)
const account = (agent: string, models: string[], complete = true): RowsAccount => {
  const list = { models, complete }
  return { list, place: { agent, vendors: vendorsOf(agent, ['openrouter']), list } }
}
const look = ({ rows }: ModelRows) => rows.map((row) => [row.latest ?? row.title, ...row.names.map(({ provider, model }) => `${provider}:${model}`)])

const CLAUDE = account('claude', ['opus', 'opusplan', 'claude-opus-5-5', 'claude-opus-4-8'], false)
const CODEX = account('codex', ['gpt-6.1-sol', 'gpt-6-luna'])
const COPILOT = account('copilot', ['claude-opus-5.5', 'gpt-6.1-sol'])
const ROUTER = account('opencode', ['openrouter/anthropic/claude-opus-5.5', 'openrouter/minimax/minimax-m3', 'openrouter/minimax/minimax-m3:free'])

describe('modelRows', () => {
  it('gives a model of several agents one row, under the newest family first, the latest ahead of its versions', () => {
    expect(look(modelRows(CATALOGUE, [COPILOT, ROUTER, CODEX, CLAUDE]))).toEqual([
      ['claude-opus', 'claude:opus', 'opencode:latest:claude-opus', 'copilot:latest:claude-opus'],
      ['Claude Opus 5.5', 'claude:claude-opus-5-5', 'opencode:openrouter/anthropic/claude-opus-5.5', 'copilot:claude-opus-5.5'],
      ['Claude Opus 4.8', 'claude:claude-opus-4-8'],
      [null, 'claude:opusplan'],
      ['gpt-sol', 'codex:latest:gpt-sol', 'copilot:latest:gpt-sol'],
      ['GPT-6.1 Sol', 'codex:gpt-6.1-sol', 'copilot:gpt-6.1-sol'],
      ['GPT-6 Luna', 'codex:gpt-6-luna'],
      ['MiniMax-M3', 'opencode:openrouter/minimax/minimax-m3'],
      ['MiniMax-M3 (free)', 'opencode:openrouter/minimax/minimax-m3:free'],
    ])
  })

  it("tells the model's efforts where they are known, and the agents whose lists are not full", () => {
    const { rows, open } = modelRows(CATALOGUE, [CLAUDE, CODEX, { ...COPILOT, list: null }])
    expect(rows.find((row) => row.title === 'GPT-6.1 Sol')!.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(rows.find((row) => row.title === 'GPT-6 Luna')!.efforts).toBeNull()
    expect(open).toEqual(['claude', 'copilot'])
  })

  it("knows Claude's aliases with no models.dev at all", () => {
    expect(look(modelRows(new ModelsDev(), [account('claude', ['opus', 'sonnet[1m]'], false)]))).toContainEqual(['claude-opus', 'claude:opus'])
  })

  it('leaves out the latest of a family that went on under other names', () => {
    const { openai } = MODELS_DEV_BODY
    const late = { ...openai.models['gpt-6.2-sol-healthcare'], release_date: '2027-03-01' }
    const body = { ...MODELS_DEV_BODY, openai: { models: { ...openai.models, 'gpt-6.3-sol-preview': late } } }
    expect(look(modelRows(new ModelsDev(catalogueOf(body)), [CODEX])).map(([name]) => name)).not.toContain('gpt-sol')
  })

  it('keeps the latest of a family whose only newer model is an edition of one there is', () => {
    const { openai } = MODELS_DEV_BODY
    const late = { ...openai.models['gpt-6.2-sol-healthcare'], release_date: '2027-03-01' }
    const body = { ...MODELS_DEV_BODY, openai: { models: { ...openai.models, 'gpt-6.2-sol-healthcare': late } } }
    expect(look(modelRows(new ModelsDev(catalogueOf(body)), [CODEX])).map(([name]) => name)).toContain('gpt-sol')
  })
})

it('gives a model models.dev lacks at one provider the row and the latest it has at the others, the same once it is there', () => {
  const accounts = [account('claude', ['claude-sonnet-5-6', 'claude-sonnet-5-5'], false), account('copilot', ['claude-sonnet-5.5', 'claude-sonnet-5.6'])]
  const behind = modelRows(new ModelsDev(laggingCatalogue()), accounts)
  expect(look(behind)).toEqual([
    ['claude-sonnet', 'claude:sonnet', 'copilot:latest:claude-sonnet'],
    ['Claude Sonnet 5.6', 'claude:claude-sonnet-5-6', 'copilot:claude-sonnet-5.6'],
    ['Claude Sonnet 5.5', 'claude:claude-sonnet-5-5', 'copilot:claude-sonnet-5.5'],
  ])
  expect(modelRows(new ModelsDev(laggingCatalogue(true)), accounts)).toEqual(behind)
})

describe('modelRoutes', () => {
  const homes = ['claude', 'codex', 'copilot'].map((agent) => ({ key: agent, agent }) as AccountHome)
  const facts: RouteFacts = {
    homes: () => homes,
    nameOn: (want, home) => CATALOGUE.nameOn(want, { agent: home.agent, vendors: vendorsOf(home.agent, []) }),
    lacks: (_home, model) => model === 'claude-opus-4-8',
    takes: (_named, effort) => effort !== 'minimal',
  }
  const OPUS = { ...NO_PROFILE, provider: 'claude', model: 'claude-opus-5-5' }

  it('names the model in each account, and the account without it', () => {
    expect(modelRoutes(facts, OPUS)).toEqual([
      { account: 'claude', has: true, model: 'claude-opus-5-5', effort: true },
      { account: 'codex', has: false, model: null, effort: true },
      { account: 'copilot', has: true, model: 'claude-opus-5.5', effort: true },
    ])
    expect(modelRoutes(facts, { ...OPUS, effort: 'minimal' }).map((route) => route.effort)).toEqual([false, true, false])
    expect(modelRoutes(facts, { ...OPUS, model: 'claude-opus-4-8' })[0]).toMatchObject({ has: false, model: null })
  })

  it("runs the agent's default on its own accounts alone, and nothing without an agent", () => {
    expect(modelRoutes(facts, { ...NO_PROFILE, provider: 'codex' })).toEqual([{ account: 'codex', has: true, model: null, effort: true }])
    expect(modelRoutes(facts, { ...NO_PROFILE, effort: 'high' })).toEqual([])
  })
})
