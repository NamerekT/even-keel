import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountHome } from '../../src/account/homes.js'
import { pricesOf } from '../../src/agent/models-dev-prices.js'
import { catalogueFile } from '../../src/opencode/window.js'
import { cataloguePrices, newestCatalogue } from './catalogue.js'

const cost = (input: number) => ({ cost: { input, output: input } })
const BODY = {
  anthropic: {
    models: {
      'claude-opus-9': {
        cost: {
          input: 5, output: 25, cache_read: 0.5, cache_write: 6.25,
          context_over_200k: { input: 10, output: 37.5, cache_read: 1, cache_write: 12.5 },
        },
      },
    },
  },
  openai: {
    models: {
      'gpt-9-sol': {
        cost: {
          input: 2, output: 10, cache_read: 0.2,
          tiers: [{ input: 4, output: 15, cache_read: 0.4, tier: { type: 'context', size: 272000 } }],
          context_over_200k: { input: 4, output: 15, cache_read: 0.4 },
        },
      },
    },
  },
  google: { models: { 'gemini-9': { cost: { input: 1, output: 4, context_over_200k: { input: 2, output: 8 } } }, 'free-9': {} } },
  'github-copilot': { models: { 'gpt-9-sol': cost(3), 'mai-9': cost(4) } },
  openrouter: { models: { 'anthropic/claude-opus-9.1': cost(6), 'qwen-9:free': cost(0) } },
}
const CATALOGUE = pricesOf(BODY)!

const priced = (provider: string | null, model: string) => cataloguePrices(CATALOGUE, [{ provider, model }]).map((price) => [price.model, price.input])

describe('prices from the models.dev catalogue', () => {
  it('prices Claude with what models.dev does not tell: twice the input for an hour of cache, and a web search', () => {
    expect(cataloguePrices(CATALOGUE, [{ provider: 'anthropic', model: 'claude-opus-9' }])).toEqual([
      {
        model: 'anthropic/claude-opus-9', input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10, webSearch: 0.01,
        longPrompt: { over: 200000, input: 10, output: 37.5, cacheRead: 1, cacheWrite5m: 12.5, cacheWrite1h: 20 },
      },
    ])
    expect(cataloguePrices(CATALOGUE, [{ provider: 'openrouter', model: 'anthropic/claude-opus-9.1' }])).toMatchObject([{ cacheWrite1h: 12, webSearch: 0.01 }])
  })

  it('prices a missing cache write or read as input, and takes a context tier as the long prompt price', () => {
    expect(cataloguePrices(CATALOGUE, [{ provider: 'openai', model: 'gpt-9-sol' }, { provider: 'google', model: 'gemini-9' }])).toEqual([
      {
        model: 'openai/gpt-9-sol', input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2, cacheWrite1h: 0,
        longPrompt: { over: 272000, input: 4, output: 15, cacheRead: 0.4, cacheWrite5m: 4, cacheWrite1h: 0 },
      },
      {
        model: 'google/gemini-9', input: 1, output: 4, cacheRead: 1, cacheWrite5m: 1, cacheWrite1h: 0,
        longPrompt: { over: 200000, input: 2, output: 8, cacheRead: 2, cacheWrite5m: 2, cacheWrite1h: 0 },
      },
    ])
  })

  it('finds a dated, dotted or versioned name at its model, under the name of the response', () => {
    for (const model of ['claude-opus-9-20261221', 'claude-opus-9@20261221', 'claude-opus-9[1m]', 'claude-opus-9-latest']) {
      expect(priced('anthropic', model)).toEqual([[`anthropic/${model}`, 5]])
    }
  })

  it('looks for a model of no known provider at its maker, then at Copilot, and for Copilot’s the other way round', () => {
    expect(priced(null, 'gpt-9-sol')).toEqual([['/gpt-9-sol', 2]])
    expect(priced(null, 'mai-9')).toEqual([['/mai-9', 4]])
    expect(priced(null, 'gemini-9')).toEqual([])
    expect(priced('github-copilot', 'gpt-9-sol')).toEqual([['github-copilot/gpt-9-sol', 3]])
    expect(priced('github-copilot', 'claude-opus-9')).toEqual([['github-copilot/claude-opus-9', 5]])
  })

  it('gives no price for a model it lacks, one without a cost, a relative or another provider of the same name', () => {
    expect(priced('google', 'free-9')).toEqual([])
    expect(priced('openrouter', 'claude-opus-9')).toEqual([])
    expect(priced('openrouter', 'qwen-9')).toEqual([])
    expect(priced('anthropic', 'claude-opus')).toEqual([])
    expect(priced('anthropic', 'claude-opus-9-1')).toEqual([])
    expect(priced('constructor', 'name')).toEqual([])
  })
})

describe('the newest catalogue of the OpenCode accounts', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const catalogue = (input: number) => ({ anthropic: { models: { a: cost(input) } }, openai: { models: { o: cost(input) } } })

  function home(agent: string, copy?: unknown, mtime?: Date): AccountHome {
    const dir = mkdtempSync(join(tmpdir(), 'tally-catalogue-'))
    dirs.push(dir)
    if (copy !== undefined) {
      const file = catalogueFile(dir)
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, typeof copy === 'string' ? copy : JSON.stringify(copy))
      if (mtime !== undefined) utimesSync(file, mtime, mtime)
    }
    return { key: dir, dir, global: false, agent }
  }

  it('reads the most recently written copy among OpenCode folders only', () => {
    const old = home('opencode', catalogue(1), new Date('2026-10-01'))
    const fresh = home('opencode', catalogue(2), new Date('2026-11-01'))
    const claude = home('claude', catalogue(3), new Date('2026-11-05'))
    expect(newestCatalogue([old, claude, fresh])).toEqual(pricesOf(catalogue(2)))
  })

  it('skips a broken copy and one without prices, and reads none without OpenCode folders', () => {
    const broken = home('opencode', '{', new Date('2026-11-01'))
    const empty = home('opencode', { anthropic: {} }, new Date('2026-10-20'))
    const good = home('opencode', catalogue(1), new Date('2026-10-01'))
    expect(newestCatalogue([broken, empty, good])).toEqual(pricesOf(catalogue(1)))
    expect(newestCatalogue([home('opencode'), home('claude', catalogue(1))])).toBeUndefined()
  })
})
