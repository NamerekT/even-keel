import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CLASSIFY, dbSettings, parseConfig, parseShippedPrices, unpricedToLog } from './config.js'
import { priceCovers } from './price-names.js'
import { DEFAULT_SIGN_RULES } from './signs.js'
import { DEFAULT_STEPS } from './step-runs.js'

const price = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 }

describe('parseConfig', () => {
  it('reads prices per model', () => {
    expect(parseConfig({ prices: { 'claude-opus-5-5': price } })).toEqual({
      evenKeelUrl: 'http://127.0.0.1:4747',
      prices: [{ model: 'claude-opus-5-5', ...price, longPrompt: null }],
      signs: DEFAULT_SIGN_RULES,
      classify: DEFAULT_CLASSIFY,
      ruleHistory: null,
      reportsSince: null,
      unpriced: [],
      steps: DEFAULT_STEPS,
    })
  })

  it('lays sign rules and classifier settings over the defaults', () => {
    const config = parseConfig({ prices: { 'claude-opus-5-5': price }, signs: { repeatRun: 4 }, classify: { perRun: 0 } })
    expect(config.signs).toEqual({ ...DEFAULT_SIGN_RULES, repeatRun: 4 })
    expect(config.classify).toEqual({ ...DEFAULT_CLASSIFY, perRun: 0 })
  })

  it('rejects unknown or non-integer sign and classifier settings', () => {
    const prices = { 'claude-opus-5-5': price }
    expect(() => parseConfig({ prices, signs: { repeatRun: 0 } })).toThrow(/signs.repeatRun/)
    expect(() => parseConfig({ prices, signs: { repeats: 2 } })).toThrow(/signs.repeats/)
    expect(() => parseConfig({ prices, classify: { idleMinutes: 1.5 } })).toThrow(/classify.idleMinutes/)
    expect(() => parseConfig({ prices, classify: { perRun: -1 } })).toThrow(/classify.perRun/)
  })

  it('rejects a price with a missing or negative number', () => {
    expect(() => parseConfig({ prices: { 'claude-opus-5-5': { ...price, cacheWrite1h: undefined } } })).toThrow(/cacheWrite1h/)
    expect(() => parseConfig({ prices: { 'claude-opus-5-5': { ...price, output: -1 } } })).toThrow(/output/)
  })

  it('reads the price of a web search when given and rejects a bad one', () => {
    expect(parseConfig({ prices: { m: { ...price, webSearch: 0.01 } } }).prices[0]?.webSearch).toBe(0.01)
    expect(parseConfig({ prices: { m: price } }).prices[0]).not.toHaveProperty('webSearch')
    expect(() => parseConfig({ prices: { m: { ...price, webSearch: -1 } } })).toThrow(/prices.m.webSearch/)
    expect(() => parseConfig({ prices: { m: { ...price, webSearch: '0.01' } } })).toThrow(/prices.m.webSearch/)
  })

  it('reads the price of a long prompt with its threshold', () => {
    const longPrompt = { over: 100000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite5m: 0.625, cacheWrite1h: 1 }
    expect(parseConfig({ prices: { 'claude-haiku-5-5': { ...price, longPrompt } } }).prices).toEqual([
      { model: 'claude-haiku-5-5', ...price, longPrompt },
    ])
  })

  it('rejects a long prompt price without a threshold or with a bad number', () => {
    const longPrompt = { over: 100000, ...price }
    expect(() => parseConfig({ prices: { m: { ...price, longPrompt: { ...longPrompt, over: undefined } } } })).toThrow(/prices.m.longPrompt.over/)
    expect(() => parseConfig({ prices: { m: { ...price, longPrompt: { ...longPrompt, over: 1.5 } } } })).toThrow(/prices.m.longPrompt.over/)
    expect(() => parseConfig({ prices: { m: { ...price, longPrompt: { ...longPrompt, input: -1 } } } })).toThrow(/prices.m.longPrompt.input/)
    expect(() => parseConfig({ prices: { m: { ...price, longPrompt: 5 } } })).toThrow(/prices.m.longPrompt/)
  })

  it('needs no price of its own, but takes only an object', () => {
    expect(parseConfig({}).prices).toEqual([])
    expect(parseConfig({ prices: {} }).prices).toEqual([])
    expect(() => parseConfig({ prices: [price] })).toThrow(/prices/)
  })

  it('takes the rule history path when given', () => {
    const prices = { 'claude-opus-5-5': price }
    expect(parseConfig({ prices }).ruleHistory).toBeNull()
    expect(parseConfig({ prices, ruleHistory: 'state/history.jsonl' }).ruleHistory).toBe('state/history.jsonl')
    expect(() => parseConfig({ prices, ruleHistory: 5 })).toThrow(/ruleHistory/)
  })

  it('takes the first day of Huly time reports as a date', () => {
    const prices = { 'claude-opus-5-5': price }
    expect(parseConfig({ prices, reportsSince: '2026-10-03' }).reportsSince).toBe('2026-10-03')
    expect(parseConfig({ prices, reportsSince: null }).reportsSince).toBeNull()
    expect(() => parseConfig({ prices, reportsSince: '3 Oct' })).toThrow(/reportsSince/)
  })

  it('takes the models known to have no price', () => {
    const prices = { 'claude-opus-5-5': price }
    expect(parseConfig({ prices }).unpriced).toEqual([])
    expect(parseConfig({ prices, unpriced: ['codex-auto-review'] }).unpriced).toEqual(['codex-auto-review'])
    expect(() => parseConfig({ prices, unpriced: 'codex-auto-review' })).toThrow(/unpriced/)
    expect(() => parseConfig({ prices, unpriced: [''] })).toThrow(/unpriced/)
  })

  it('rejects an unpriced model that a price covers', () => {
    expect(() => parseConfig({ prices: { 'claude-opus-5': price }, unpriced: ['claude-opus-5-20261221'] })).toThrow(/unpriced.*claude-opus-5-20261221/)
    expect(() => parseConfig({ prices: { 'claude-opus-5*': price }, unpriced: ['claude-opus-5-5'] })).toThrow(/unpriced.*claude-opus-5-5/)
    expect(parseConfig({ prices: { 'claude-opus-5': price }, unpriced: ['claude-opus-5-5'] }).unpriced).toEqual(['claude-opus-5-5'])
  })

  it('leaves a shipped price out for a model the user calls unpriced', () => {
    const raw = { 'gpt-9': { fixed: true, ...price }, 'gpt-9-sol': price }
    expect(parseShippedPrices(raw, ['gpt-9-sol'])).toEqual([{ model: 'gpt-9', ...price, longPrompt: null, fixed: true }])
  })

  it('lays step rules over the defaults and drops a rule set to null', () => {
    const prices = { 'claude-opus-5-5': price }
    const steps = parseConfig({
      prices,
      steps: {
        rules: { lint: '^npx\\s+eslint\\b', 'git-merge': null, 'unity-batch': null },
        projects: { Game: { bake: 'bake\\.ps1', stale: null } },
        slowSeconds: 120,
        growth: { ratio: 2 },
      },
    }).steps
    expect(Object.keys(steps.rules)).toEqual(['unity-check', 'vitest', 'dotnet-test', 'build', 'lint'])
    expect(steps.projects).toEqual({ Game: { bake: 'bake\\.ps1' } })
    expect([steps.slowSeconds, steps.growth]).toEqual([120, { ...DEFAULT_STEPS.growth, ratio: 2 }])
    expect(parseConfig({ prices }).steps).toEqual(DEFAULT_STEPS)
  })

  it('rejects a broken step rule or setting', () => {
    const prices = { 'claude-opus-5-5': price }
    expect(() => parseConfig({ prices, steps: { rules: { bad: '(' } } })).toThrow(/steps\.rules\.bad/)
    expect(() => parseConfig({ prices, steps: { projects: { Game: { bad: 5 } } } })).toThrow(/steps\.projects\.Game\.bad/)
    expect(() => parseConfig({ prices, steps: { slowSeconds: 0 } })).toThrow(/slowSeconds/)
    expect(() => parseConfig({ prices, steps: { growth: { ratio: 1 } } })).toThrow(/growth\.ratio/)
    expect(() => parseConfig({ prices, steps: { growth: { minRuns: 1.5 } } })).toThrow(/growth\.minRuns/)
    expect(() => parseConfig({ prices, steps: { speed: 1 } })).toThrow(/steps\.speed/)
  })
})

describe('the shipped tally.config.json and prices.json', () => {
  const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
  const shipped = parseConfig(read('../tally.config.json'))
  const prices = parseShippedPrices(read('../prices.json'), shipped.unpriced)
  const priceOf = (model: string) => prices.find((price) => priceCovers(price.model, model))

  it('ships no price in the config, which is for the edits of the user', () => {
    expect(shipped.prices).toEqual([])
  })

  it('keeps from models.dev only the prices that differ from it on purpose', () => {
    expect(prices.filter((price) => price.fixed).map((price) => price.model)).toEqual([
      'big-pickle', 'deepseek-v4.1-flash', 'deepseek-v4.1-flash-free', 'minimax/minimax-m3.1-flash',
      'google-gemini*', 'google-gemma*', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite',
    ])
  })

  it('gives a model it does not list no price of a relative', () => {
    for (const model of ['claude-opus-5-7', 'claude-opus-6', 'gpt-6.4-astra', 'gpt-6.2-sol-healthcare']) expect(priceOf(model), model).toBeUndefined()
    expect(priceOf('claude-haiku-4-5-20251001')?.model).toBe('claude-haiku-4-5')
  })

  it('prices the retired models, which models.dev no longer lists', () => {
    expect(priceOf('claude-opus-4-1-20250805')).toMatchObject({ input: 15, output: 75, cacheRead: 1.5 })
    expect(priceOf('claude-opus-4-20250514')).toMatchObject({ input: 15, output: 75, cacheRead: 1.5 })
    expect(priceOf('claude-sonnet-4-5-20250929')).toMatchObject({ input: 3, output: 15, cacheRead: 0.3 })
  })

  it('prices the models Codex runs by their own entry, with the long prompt over 272k', () => {
    for (const model of ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna']) {
      expect(priceOf(model)?.model).toBe(model)
      expect(priceOf(model)?.longPrompt?.over).toBe(272_000)
    }
    expect(priceOf('gpt-5.4-mini')).toMatchObject({ model: 'gpt-5.4-mini', input: 0.75, output: 4.5, longPrompt: null })
  })

  it('uses the official rates of GPT-6.3 Astra and GPT-5.6 Sol', () => {
    expect(priceOf('gpt-6.3-astra')).toMatchObject({
      input: 8, output: 40, cacheRead: 0.4, cacheWrite5m: 10,
      longPrompt: { input: 16, output: 60, cacheRead: 0.8, cacheWrite5m: 20 },
    })
    expect(priceOf('gpt-5.6-sol')).toMatchObject({
      input: 5, output: 30, cacheRead: 0.5, cacheWrite5m: 6.25,
      longPrompt: { input: 10, output: 45, cacheRead: 1, cacheWrite5m: 12.5 },
    })
  })

  it('uses the official Terra standard and long-context rates', () => {
    expect(priceOf('gpt-6.1-terra')).toMatchObject({
      input: 1, output: 5, cacheRead: 0.05, cacheWrite5m: 1.25,
      longPrompt: { over: 272000, input: 2, output: 7.5, cacheRead: 0.1, cacheWrite5m: 2.5 },
    })
  })

  it('prices Fable 5.2 by its own entry, not the older Fable 5 prefix', () => {
    expect(priceOf('claude-fable-5-2')).toEqual({
      model: 'claude-fable-5-2',
      input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16,
      longPrompt: null, webSearch: 0.01, fixed: false,
    })
  })

  it('prices a web search of every Claude model at $10 per thousand', () => {
    for (const price of prices.filter((entry) => entry.model.startsWith('claude-'))) expect(price.webSearch, price.model).toBe(0.01)
  })

  it('prices Opus 5.6 and Sonnet 5.6 by their own entries, not the older Opus 5 and Sonnet 5 prefixes', () => {
    expect(priceOf('claude-opus-5-6')).toMatchObject({
      model: 'claude-opus-5-6',
      input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8,
      longPrompt: null,
    })
    expect(priceOf('claude-sonnet-5-6')).toMatchObject({
      model: 'claude-sonnet-5-6',
      input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4,
      longPrompt: null,
    })
  })

  it('prices cache reads of Sonnet 5.5 at half the rate of Sonnet 5', () => {
    expect(priceOf('claude-sonnet-5-5')).toMatchObject({ model: 'claude-sonnet-5-5', cacheRead: 0.1 })
    expect(priceOf('claude-sonnet-5')).toMatchObject({ model: 'claude-sonnet-5', cacheRead: 0.2 })
  })

  it('prices paid and free DeepSeek V4.1 Flash at the same off-peak API rates', () => {
    for (const model of ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-free']) {
      expect(priceOf(model)).toEqual({
        model,
        input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite5m: 0.15, cacheWrite1h: 0,
        longPrompt: null, fixed: true,
      })
    }
  })

  it("leaves the models with no public price unpriced without a log line", () => {
    expect(shipped.unpriced).toEqual(['codex-auto-review', 'gpt-reserve', 'mai-code-1.1-flash', 'mai-code-2-flash', 'probe'])
    expect(unpricedToLog(['codex-auto-review', 'gpt-7', 'gpt-reserve', 'mai-code-2-flash', 'probe'], shipped.unpriced)).toEqual(['gpt-7'])
  })

  it("prices the classifier's Gemini at 0 under the names LiteLLM answers with", () => {
    for (const model of ['google-gemini-3.1-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']) {
      expect(priceOf(model), model).toMatchObject({ input: 0, output: 0 })
    }
    expect(priceOf('gemini-3.6-flash'), 'a bare gemini- prefix would price paid Gemini at 0').toBeUndefined()
  })
})

describe('dbSettings', () => {
  it('connects as the writer from the environment', () => {
    expect(dbSettings({ TALLY_DB_HOST: '100.64.0.1', TALLY_DB_NAME: 'tally', TALLY_WRITER_PASSWORD: 'secret' })).toEqual({
      host: '100.64.0.1',
      port: 5432,
      database: 'tally',
      user: 'tally_writer',
      password: 'secret',
    })
  })

  it('names the missing variables', () => {
    expect(() => dbSettings({ TALLY_DB_HOST: 'h' })).toThrow(/TALLY_WRITER_PASSWORD/)
  })

  it('leaves the database local without a server host', () => {
    expect(dbSettings({ TALLY_WRITER_PASSWORD: 'secret' })).toBeNull()
  })
})
