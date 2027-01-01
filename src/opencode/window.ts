import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { CLAUDE_COMPACTION_GAP } from '../stats/checkpoint.js'
import { hasTable } from './db-v2.js'
import { withDatabase } from './db.js'

/** A model's limits in OpenCode's catalogue: the window and the most it writes in one step. */
export interface ModelLimit {
  context: number
  output: number
}

/** The window Even Keel sets for a chain session's model (`window` of its launch profile, BTN-856). */
export interface SessionWindow {
  model: string
  window: number
  output: number
}

/** Where OpenCode keeps its copy of the models.dev catalogue in an account's folder. */
export function catalogueFile(dir: string): string {
  return join(dir, 'cache', 'opencode', 'models.json')
}

/** The copy of models.dev OpenCode 1.x keeps, with every field of the site; empty when there is none. */
export function readModelsDev(dir: string): Promise<string> {
  return readFile(catalogueFile(dir), 'utf8').catch(() => '')
}

/**
 * The names and limits of the models OpenCode knows in the account's folder, in the shape of models.dev, from the newer
 * of its two copies: the file of 1.x (`readModelsDev`) and the row of OpenCode 2 (`catalogueV2`); empty when there is
 * none yet.
 */
export async function readCatalogue(dir: string): Promise<string> {
  const [row, file] = await Promise.all([catalogueV2(dir), stat(catalogueFile(dir)).catch(() => undefined)])
  return row === undefined || (file !== undefined && file.mtimeMs > row.at) ? readModelsDev(dir) : row.catalogue
}

interface CatalogueRow {
  at: number
  catalogue: string
}

/** The row unpacked last, by the account's folder: it is megabytes and changes about once a day. */
const unpacked = new Map<string, CatalogueRow>()
const CATALOGUE_ROWS = `from kv where key glob 'models-dev:*:catalog*' and key not glob '*:meta'`
const UNPACKED_MAX_BYTES = 256 * 1024 * 1024

/**
 * OpenCode 2 keeps the catalogue in its database (BTN-2328): the table `kv`, the key `models-dev:v10:catalog`, with
 * the hash of the address after it for another source than models.dev. `base` of its JSON is base64 of a gzipped list,
 * a provider each: `{ info: { id }, models, speeds }`, where `speeds` lists the models with their paid tiers.
 */
async function catalogueV2(dir: string): Promise<CatalogueRow | undefined> {
  const kept = unpacked.get(dir)
  const row = await withDatabase(dir, (db) => {
    if (!hasTable(db, 'kv')) return undefined
    const newest = db.prepare(`select key, time_updated as at ${CATALOGUE_ROWS} order by time_updated desc limit 1`).get() as { key: string; at: number } | undefined
    if (newest === undefined || newest.at === kept?.at) return { at: newest?.at, value: undefined }
    return { at: newest.at, value: (db.prepare('select value from kv where key = ?').get(newest.key) as { value: string }).value }
  })
  if (row?.at === undefined) return undefined
  if (row.value === undefined) return kept
  try {
    const { base } = JSON.parse(row.value) as { base: string }
    const list = JSON.parse((await promisify(gunzip)(Buffer.from(base, 'base64'), { maxOutputLength: UNPACKED_MAX_BYTES })).toString('utf8')) as ProviderRow[]
    const read = { at: row.at, catalogue: JSON.stringify(Object.fromEntries(list.map((each) => [each.info.id, { models: modelsOf(each) }]))) }
    unpacked.set(dir, read)
    return read
  } catch {
    return undefined
  }
}

interface ProviderRow {
  info: { id: string }
  models: ModelRow[]
  speeds?: ModelRow[]
}

interface ModelRow {
  id: string
  name?: string
  limit?: unknown
}

function modelsOf({ models, speeds = [] }: ProviderRow): Record<string, Omit<ModelRow, 'id'>> {
  return Object.fromEntries([...speeds, ...models].map(({ id, name, limit }) => [id, { name, limit }]))
}

/**
 * The limits of `<provider>/<model>` in the catalogue (`{ <provider>: { models: { <model>: { limit } } } }`); `null`
 * when it has no such model or no `context` and `output`, both of which a config's `limit` must give.
 */
export function limitOf(catalogue: string, model: string): ModelLimit | null {
  const { context, output } = (entryOf(catalogue, model)?.limit ?? {}) as Record<string, unknown>
  return positive(context) && positive(output) ? { context, output } : null
}

/** OpenCode's own constants of `compactionPoint`: 1.19.5's, then 2.6.7's. */
const RESERVED_V1 = 20_000
const MAX_OUTPUT_V1 = 32_000
const BUFFER_SHARE_V2 = 0.15
const MIN_BUFFER_V2 = 16_000

/**
 * The context a session of `<provider>/<model>` compacts at with no window set, by the model's limits in the catalogue;
 * `null` — no such model or no limit of its context. OpenCode 1.19.5: the input limit less 20k (the output limit, when
 * that is less), else the context less the output limit, 32k at most. 2.6.7: the smaller of the input limit and the
 * context less 15% of it, 16k at least from 32k on. A config of the user's or the project's own is not seen.
 */
export function compactionPoint(catalogue: string, model: string, major: number): number | null {
  const { context, input, output } = (entryOf(catalogue, model)?.limit ?? {}) as Record<string, unknown>
  if (major >= 2) {
    const limits = [context, input].filter(positive)
    if (limits.length === 0) return null
    const full = Math.min(...limits)
    return full - Math.max(Math.floor(full * BUFFER_SHARE_V2), full >= 2 * MIN_BUFFER_V2 ? MIN_BUFFER_V2 : 0)
  }
  if (!positive(context)) return null
  const most = positive(output) ? Math.min(output, MAX_OUTPUT_V1) : MAX_OUTPUT_V1
  const point = positive(input) ? input - Math.min(RESERVED_V1, most) : context - most
  return point > 0 ? point : null
}

/** The name the catalogue gives `<provider>/<model>`, as it writes it (`NVIDIA: … (free)`); `null` — none. */
export function titleOf(catalogue: string, model: string): string | null {
  const name = entryOf(catalogue, model)?.name
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
}

/** `titleOf` in the account folder's own catalogue. */
export async function modelTitle(dir: string, model: string): Promise<string | null> {
  return titleOf(await readCatalogue(dir), model)
}

/** The summary with the catalogue's name of its model, none when `title` is `null`. */
export function withTitle<T extends { modelTitle?: string }>(summary: T, title: string | null): T {
  return title === null ? summary : { ...summary, modelTitle: title }
}

function entryOf(catalogue: string, model: string): Record<string, unknown> | undefined {
  const slash = model.indexOf('/')
  if (slash <= 0) return undefined
  try {
    const entry: unknown = JSON.parse(catalogue)?.[model.slice(0, slash)]?.models?.[model.slice(slash + 1)]
    return typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/**
 * The window a session of `model` gets from the setting: only below the model's own, so a 250k setting on a 200k
 * model sets nothing. No setting, no model chosen (`-m`) or a model the catalogue does not know — the model's own.
 */
export function sessionWindow(catalogue: string, model: string | null, setting: number | undefined): SessionWindow | undefined {
  if (setting === undefined || model === null) return undefined
  const limit = limitOf(catalogue, model)
  return limit === null || setting >= limit.context ? undefined : { model, window: setting, output: limit.output }
}

/**
 * The part of `OPENCODE_CONFIG_CONTENT` that sets the window. OpenCode 1.19.5 compacts at `limit.input` less
 * `compaction.reserved` when the model has an input limit, so both are set: the session compacts at the window less
 * 32k, where Claude's does (`compactionLimit`).
 */
export function windowConfig({ model, window, output }: SessionWindow): Record<string, unknown> {
  const slash = model.indexOf('/')
  const limit = { context: window, input: window, output }
  return {
    provider: { [model.slice(0, slash)]: { models: { [model.slice(slash + 1)]: { limit } } } },
    compaction: { reserved: CLAUDE_COMPACTION_GAP },
  }
}
