import { readFileSync, statSync } from 'node:fs'
import type { AccountHome } from '../../src/account/homes.js'
import { pricesOf, type ModelPrices } from '../../src/agent/models-dev-prices.js'
import { OPENCODE } from '../../src/opencode/name.js'
import { catalogueFile } from '../../src/opencode/window.js'
import type { Price, Rates } from './config.js'
import { priceKey, priceName } from './price-names.js'

/**
 * Prices from the models.dev catalogue (BTN-859), USD per million tokens as in the config. Even Keel downloads it once a
 * day and keeps its prices (`ModelsDevStore`); OpenCode's copy stands in while nothing was downloaded. Tally itself asks
 * the network for nothing.
 */

/** A response's model with the provider that served it, `null` — not known: its row's key is `<provider>/<model>`. */
export interface CatalogueModel {
  provider: string | null
  model: string
}

export const catalogueKey = ({ provider, model }: CatalogueModel): string => `${provider ?? ''}/${model}`

// models.dev names the long prompt price `context_over_200k`; its `tiers` give the actual threshold.
const OVER_200K = 200_000
const COPILOT = 'github-copilot'
/** No `gemini-` here: the classifier answers under such names for free, and only the paid price would be found. */
const MAKERS = [['claude-', 'anthropic'], ['gpt-', 'openai']] as const
/** Anthropic's price of a cache write for an hour, of input, and of a web search: models.dev has neither. */
const CLAUDE_WRITE_1H = 2
const CLAUDE_WEB_SEARCH = 0.01

/** The most recently written copy among the OpenCode accounts' folders; one that does not parse or lacks prices is skipped. */
export function newestCatalogue(homes: AccountHome[]): ModelPrices | undefined {
  const files = homes
    .filter((home) => home.agent === OPENCODE)
    .flatMap((home) => {
      const file = catalogueFile(home.dir)
      try {
        return [{ file, mtime: statSync(file).mtimeMs }]
      } catch {
        return []
      }
    })
    .sort((a, b) => b.mtime - a.mtime)
  for (const { file } of files) {
    try {
      const prices = pricesOf(JSON.parse(readFileSync(file, 'utf8')))
      if (prices !== undefined) return prices
    } catch {
      // the next copy
    }
  }
  return undefined
}

/**
 * The price of each model the catalogue has, keyed `<provider>/<model>` with the model as the response names it. A
 * missing cache read or write costs as input; the first context tier, else `context_over_200k`, is the long prompt price.
 */
export function cataloguePrices(catalogue: ModelPrices, models: CatalogueModel[]): Price[] {
  return models.flatMap(({ provider, model }) => {
    const cost = costOf(catalogue, provider, model)
    const claude = model.slice(model.lastIndexOf('/') + 1).startsWith('claude-')
    const base = cost === undefined ? undefined : ratesOf(cost, claude)
    if (cost === undefined || base === undefined) return []
    return [{ model: catalogueKey({ provider, model }), ...base, longPrompt: longPromptOf(cost, claude), ...(claude && { webSearch: CLAUDE_WEB_SEARCH }) }]
  })
}

/** The entry of the model's own provider; Copilot's models and those of no known provider are looked for at their maker too. */
function costOf(catalogue: ModelPrices, provider: string | null, model: string): Record<string, unknown> | undefined {
  const maker = MAKERS.filter(([prefix]) => model.startsWith(prefix)).map(([, vendor]) => vendor)
  const sections = provider === null ? [...maker, COPILOT] : provider === COPILOT ? [COPILOT, ...maker] : [provider]
  for (const section of sections) {
    const priced = Object.hasOwn(catalogue, section) ? catalogue[section]! : {}
    const name = [model, priceKey(model), priceName(model)].find((each) => Object.hasOwn(priced, each))
    if (name !== undefined) return priced[name]
  }
  return undefined
}

function longPromptOf(cost: Record<string, unknown>, claude: boolean): Price['longPrompt'] {
  const tier = (Array.isArray(cost.tiers) ? cost.tiers : []).map(record).find((each) => record(each?.tier)?.type === 'context')
  const size = record(tier?.tier)?.size
  if (tier !== undefined && typeof size === 'number' && size > 0) {
    const rates = ratesOf(tier, claude)
    if (rates !== undefined) return { over: size, ...rates }
  }
  const over = record(cost.context_over_200k)
  const rates = over === undefined ? undefined : ratesOf(over, claude)
  return rates === undefined ? null : { over: OVER_200K, ...rates }
}

function ratesOf(cost: Record<string, unknown>, claude: boolean): Rates | undefined {
  const input = rate(cost.input)
  const output = rate(cost.output)
  if (input === undefined || output === undefined) return undefined
  return {
    input, output,
    cacheRead: rate(cost.cache_read) ?? input,
    cacheWrite5m: rate(cost.cache_write) ?? input,
    cacheWrite1h: claude ? input * CLAUDE_WRITE_1H : 0,
  }
}

function rate(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}
