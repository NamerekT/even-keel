import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MODELS_DEV_BODY } from './models-dev.fixture.js'
import { readModelPrices } from './models-dev-prices.js'
import { ModelsDevStore } from './models-dev-store.js'

const DAY = 24 * 60 * 60_000
const OPUS = { provider: 'copilot', model: 'claude-opus-5.5' }

let dir: string
let file: string
let prices: string
let now: number
let asked: number
let answer: () => Promise<unknown>
let copies: string[]
let lines: string[]
let changes: number

const store = () =>
  new ModelsDevStore({
    file,
    prices,
    download: () => {
      asked++
      return answer()
    },
    copies: async () => copies,
    now: () => now,
    log: (line) => void lines.push(line),
    onChange: () => void changes++,
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'models-dev-'))
  file = join(dir, 'models-dev.json')
  prices = join(dir, 'model-prices.json')
  now = Date.parse('2026-12-12T09:00:00Z')
  asked = changes = 0
  answer = async () => MODELS_DEV_BODY
  copies = []
  lines = []
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('ModelsDevStore', () => {
  it('downloads the catalogue once a day and keeps it over a restart', async () => {
    const first = store()
    expect(first.current.find(OPUS)).toBeUndefined()
    await first.refresh()
    expect(first.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    expect(changes).toBe(1)
    await first.refresh()
    const second = store()
    expect(second.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    await second.refresh()
    expect(asked).toBe(1)
    now += DAY
    await second.refresh()
    expect(asked).toBe(2)
  })

  it('keeps what it has when the site does not answer, and asks again in an hour', async () => {
    await store().refresh()
    now += DAY
    answer = () => Promise.reject(new Error('offline'))
    const later = store()
    await later.refresh()
    await later.refresh()
    expect(asked).toBe(2)
    expect(lines).toEqual(['models.dev: the catalogue was not downloaded: offline'])
    expect(later.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    now += 60 * 60_000
    await later.refresh()
    expect(asked).toBe(3)
  })

  it('takes OpenCode’s copy while nothing was ever downloaded', async () => {
    answer = async () => ({ message: 'not the catalogue' })
    copies = ['', 'not json', JSON.stringify(MODELS_DEV_BODY)]
    const fresh = store()
    await fresh.refresh()
    expect(fresh.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
    expect(lines).toEqual(['models.dev: the catalogue was not downloaded: no models in the answer'])
  })

  it('starts anew from a file it cannot read', async () => {
    writeFileSync(file, '{"version":0,"models":[1]}')
    const fresh = store()
    expect(fresh.current.models).toEqual([])
    await fresh.refresh()
    expect(JSON.parse(readFileSync(file, 'utf8')).at).toBe(now)
  })
})

describe('the prices the store keeps for Tally', () => {
  it('keeps the cost of every priced model by its provider', async () => {
    expect(readModelPrices(prices)).toBeUndefined()
    await store().refresh()
    const kept = readModelPrices(prices)
    expect(kept?.at).toBe(now)
    expect(kept?.prices.anthropic?.['claude-opus-5-5']).toEqual({ input: 2, output: 10 })
    expect(Object.keys(kept?.prices ?? {})).toEqual(Object.keys(MODELS_DEV_BODY))
  })

  it('keeps the last good prices when the site is silent or answers without them, and takes its models all the same', async () => {
    await store().refresh()
    const good = readModelPrices(prices)
    now += DAY
    answer = () => Promise.reject(new Error('offline'))
    await store().refresh()
    expect(readModelPrices(prices)).toEqual(good)
    now += DAY
    answer = async () => ({ ...MODELS_DEV_BODY, openai: { models: { 'gpt-6.2-sol': { name: 'GPT-6.2 Sol', cost: { input: '2' } } } } })
    const later = store()
    await later.refresh()
    expect(readModelPrices(prices)).toEqual(good)
    expect(lines.at(-1)).toMatch(/no prices of Anthropic or OpenAI/)
    expect(JSON.parse(readFileSync(file, 'utf8')).at).toBe(now)
    expect(later.current.find(OPUS)?.name).toBe('Claude Opus 5.5')
  })

  it('downloads at once where the models are kept but no prices are, as after an update', async () => {
    await store().refresh()
    for (const lost of [() => rmSync(prices), () => writeFileSync(prices, '{"version":1,"at":')]) {
      lost()
      asked = 0
      await store().refresh()
      expect(asked).toBe(1)
      expect(readModelPrices(prices)?.at).toBe(now)
    }
  })
})
