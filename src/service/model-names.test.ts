import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { ModelList } from '../agent/contract.js'
import { linkedNames } from '../agent/model-links.js'
import { ModelsDev } from '../agent/models-dev.js'
import { laggingCatalogue, MODELS_DEV } from '../agent/models-dev.fixture.js'
import { authFile } from '../opencode/home.js'
import { claudeVersions, wireModelNames, type NamesContext } from './model-names.js'

const OPUS = { provider: 'claude', model: 'claude-opus-5-5' }
let dir: string
let lists: Record<string, ModelList>
let read: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'model-names-'))
  mkdirSync(dirname(authFile(dir)), { recursive: true })
  writeFileSync(authFile(dir), JSON.stringify({ openrouter: { type: 'api', key: 'fake' } }))
  lists = {}
  read = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const names = (catalogue = MODELS_DEV) => {
  const homes = ['claude', 'codex', 'copilot', 'opencode'].map((agent) => ({ key: agent, agent, dir }) as AccountHome)
  return wireModelNames({
    homes: { list: () => homes, find: (key: string) => homes.find((home) => home.key === key) },
    models: {
      kept: (home: AccountHome) => lists[home.key] ?? null,
      missing: (home: AccountHome, model: string) => (lists[home.key]?.complete === true && !lists[home.key]!.models.includes(model) ? lists[home.key]!.models : null),
      readLater: (home: AccountHome) => {
        read.push(home.key)
        return undefined
      },
    },
    modelsDev: { current: new ModelsDev(catalogue) },
    machineChanged: () => {},
  } as unknown as NamesContext)
}

describe('wireModelNames', () => {
  it('names a model by the sign-ins of the folder and reads its list behind the answer', () => {
    expect(names().nameOn(OPUS, { provider: 'opencode', key: 'opencode' })).toBe('openrouter/anthropic/claude-opus-5.5')
    expect(read).toEqual(['opencode'])
    expect(names().nameOn(OPUS, { provider: 'claude', key: 'claude' })).toBe('claude-opus-5-5')
    expect(names().nameOn(OPUS, { provider: 'codex', key: 'codex' })).toBeNull()
    expect(read).toEqual(['opencode'])
  })

  it('reads a list that alone says no again', () => {
    lists.copilot = { models: ['gpt-6.1-sol'], complete: true }
    expect(names().nameOn(OPUS, { provider: 'copilot', key: 'copilot' })).toBeNull()
    expect(read).toEqual(['copilot'])
  })

  it('reads a list not read yet where only the list can tell of the model', () => {
    const sonnet = { provider: 'claude', model: 'claude-sonnet-5-6' }
    expect(names(laggingCatalogue()).nameOn(sonnet, { provider: 'copilot', key: 'copilot' })).toBeNull()
    expect(names(laggingCatalogue()).nameOn(sonnet, { provider: 'codex', key: 'codex' })).toBeNull()
    expect(read).toEqual(['copilot'])
    lists.copilot = { models: ['claude-sonnet-5.6'], complete: true }
    expect(names(laggingCatalogue()).nameOn(sonnet, { provider: 'copilot', key: 'copilot' })).toBe('claude-sonnet-5.6')
    expect(read).toEqual(['copilot'])
  })

  it('takes the efforts of the latest model the accounts have', () => {
    const latest = { provider: 'copilot', model: 'latest:claude-sonnet' }
    expect(names(laggingCatalogue()).effortsOf(latest)).toEqual(['low', 'medium', 'high'])
    lists.copilot = { models: ['claude-sonnet-5.5', 'claude-sonnet-5.6'], complete: true }
    expect(names(laggingCatalogue()).effortsOf(latest)).toEqual(['low', 'medium', 'high', 'xhigh'])
  })

  it('gives the page the names that are not as written', () => {
    const links = names().links([OPUS, { provider: 'codex', model: 'gpt-6.1-sol' }, { provider: null, model: null }])
    expect(links).toEqual({
      'claude\nclaude-opus-5-5': { copilot: 'claude-opus-5.5', opencode: 'openrouter/anthropic/claude-opus-5.5' },
      'codex\ngpt-6.1-sol': { copilot: 'gpt-6.1-sol', opencode: 'openrouter/openai/gpt-6.1-sol' },
    })
    const page = linkedNames(links)
    expect(page.nameOn(OPUS, { provider: 'copilot', key: 'copilot' })).toBe('claude-opus-5.5')
    expect(page.nameOn(OPUS, { provider: 'claude', key: 'claude' })).toBe('claude-opus-5-5')
    expect(page.nameOn(OPUS, { provider: 'codex', key: 'codex' })).toBeNull()
  })

  it('gives the page the accounts whose list has no such model, a list not read yet says nothing (BTN-2113)', () => {
    const sol = { provider: 'codex', model: 'gpt-6.1-sol' }
    expect(names().lacks([sol, OPUS])).toEqual({})
    lists.codex = { models: ['gpt-6-luna'], complete: true }
    lists.claude = { models: ['sonnet'], complete: false }
    const lacks = names().lacks([sol, OPUS, { provider: null, model: null }])
    expect(lacks).toEqual({ 'codex\ngpt-6.1-sol': ['codex'] })
    const page = linkedNames({}, lacks)
    expect(page.lacks(sol, 'codex')).toBe(true)
    expect(page.lacks(sol, 'other')).toBe(false)
    expect(page.lacks(OPUS, 'codex')).toBe(false)
  })

  it('says whether the model takes an effort', () => {
    expect(names().takes({ provider: 'codex', model: 'gpt-6.1-sol' }, 'xhigh')).toBe(true)
    expect(names().takes({ provider: 'codex', model: 'gpt-6.1-sol' }, 'minimal')).toBe(false)
    expect(names().takes({ provider: 'codex', model: 'gpt-unknown' }, 'minimal')).toBe(true)
  })
})

it('lists Claude’s versions still offered, the newest first', () => {
  expect(claudeVersions(new ModelsDev(MODELS_DEV))).toEqual(['claude-haiku-5-5', 'claude-opus-5-5', 'claude-opus-4-8'])
})
