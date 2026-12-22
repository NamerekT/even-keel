import { readFileSync } from 'node:fs'
import { writeAtomic } from '../storage/atomic.js'

/** models.dev's `cost` of each priced model, by its provider and its id there: USD per million tokens. */
export type ModelPrices = Record<string, Record<string, Record<string, unknown>>>

/** Where the state folder keeps them: the store writes it, Tally's collector reads it. */
export const MODEL_PRICES_FILE = 'model-prices.json'
/** A file of another version is a cache to make anew, never migrated. */
const VERSION = 1
/** An answer without prices of these is not the catalogue, or a broken one. */
const REQUIRED = ['anthropic', 'openai']

/** The prices of `https://models.dev/api.json`, or of OpenCode's copy of it; `undefined` — the answer is not to be trusted. */
export function pricesOf(body: unknown): ModelPrices | undefined {
  const prices: ModelPrices = {}
  for (const [provider, section] of Object.entries(record(body) ?? {})) {
    const priced = Object.entries(record(record(section)?.models) ?? {}).flatMap(([model, raw]) => {
      const cost = record(record(raw)?.cost)
      return cost !== undefined && amount(cost.input) && amount(cost.output) ? [[model, cost] as const] : []
    })
    if (priced.length > 0) prices[provider] = Object.fromEntries(priced)
  }
  return REQUIRED.every((provider) => Object.hasOwn(prices, provider)) ? prices : undefined
}

export function writeModelPrices(file: string, at: number, prices: ModelPrices): void {
  writeAtomic(file, JSON.stringify({ version: VERSION, at, prices }))
}

/** The prices of the last good download; `undefined` — there are none, or the file does not read. */
export function readModelPrices(file: string): { at: number; prices: ModelPrices } | undefined {
  try {
    const { version, at, prices } = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown; at?: unknown; prices?: unknown }
    return version === VERSION && typeof at === 'number' && record(prices) !== undefined ? { at, prices: prices as ModelPrices } : undefined
  } catch {
    return undefined
  }
}

const amount = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}
