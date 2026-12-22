import { readFileSync } from 'node:fs'
import { writeAtomic } from '../storage/atomic.js'
import { catalogueOf, ModelsDev, type CatalogueModel } from './models-dev.js'
import { pricesOf, readModelPrices, writeModelPrices } from './models-dev-prices.js'

const DAY_MS = 24 * 60 * 60_000
const RETRY_MS = 60 * 60_000
const CHECK_MS = 10 * 60_000
/** A file of another version is a cache to make anew, never migrated. */
const VERSION = 1

export interface ModelsDevStoreDeps {
  /** What is kept of the catalogue between starts. */
  file: string
  /** The file of its prices, which Tally reads (BTN-2228). */
  prices: string
  /** `downloadModelsDev`. */
  download(): Promise<unknown>
  /** The copies of the same catalogue OpenCode keeps in its account folders, as text; `''` — none. */
  copies(): Promise<string[]>
  now(): number
  log(line: string): void
  onChange(): void
}

/**
 * The models of models.dev (BTN-2105), downloaded once a day and kept in a file; while nothing was ever downloaded,
 * OpenCode's copy of it stands in. `current` answers at once, empty at worst: no launch waits for the site.
 */
export class ModelsDevStore {
  current = new ModelsDev()
  private at = 0
  private askedAt = Number.NEGATIVE_INFINITY
  private running: Promise<void> | undefined

  constructor(private readonly deps: ModelsDevStoreDeps) {
    const kept = readKept(deps.file)
    if (kept === undefined) return
    this.current = new ModelsDev(kept.models)
    // A file kept before there were prices, or whose prices are gone, does not wait for its day to end.
    if (readModelPrices(deps.prices) !== undefined) this.at = kept.at
  }

  start(): void {
    void this.refresh()
    setInterval(() => void this.refresh(), CHECK_MS).unref()
  }

  /** Downloads the catalogue when the kept one is a day old; never throws. */
  refresh(): Promise<void> {
    return (this.running ??= this.download().finally(() => (this.running = undefined)))
  }

  private async download(): Promise<void> {
    const now = this.deps.now()
    if (now - this.at < DAY_MS || now - this.askedAt < RETRY_MS) return
    this.askedAt = now
    try {
      const body = await this.deps.download()
      const models = catalogueOf(body)
      if (models.length === 0) throw new Error('no models in the answer')
      this.at = now
      this.take(models)
      writeAtomic(this.deps.file, JSON.stringify({ version: VERSION, at: now, models }))
      const prices = pricesOf(body)
      if (prices === undefined) this.deps.log('models.dev: the answer has no prices of Anthropic or OpenAI, the last good ones stay')
      else writeModelPrices(this.deps.prices, now, prices)
    } catch (error) {
      this.deps.log(`models.dev: the catalogue was not downloaded: ${error instanceof Error ? error.message : String(error)}`)
      if (this.current.models.length === 0) await this.copied()
    }
  }

  private async copied(): Promise<void> {
    for (const text of await this.deps.copies().catch(() => [])) {
      const models = modelsIn(text)
      if (models.length > 0) return this.take(models)
    }
  }

  private take(models: CatalogueModel[]): void {
    this.current = new ModelsDev(models)
    this.deps.onChange()
  }
}

function modelsIn(text: string): CatalogueModel[] {
  try {
    return catalogueOf(JSON.parse(text))
  } catch {
    return []
  }
}

function readKept(file: string): { at: number; models: CatalogueModel[] } | undefined {
  try {
    const { version, at, models } = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown; at?: unknown; models?: unknown }
    return version === VERSION && typeof at === 'number' && Array.isArray(models) ? { at, models: models as CatalogueModel[] } : undefined
  } catch {
    return undefined
  }
}
