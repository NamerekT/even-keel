import { createHash } from 'node:crypto'

// The parameters of each request the CLI sent the API (`api-request`, BTN-2168): a service row without a uuid, written
// before the request. Only narrow columns are kept; the betas list repeats on every request, so it is kept once by its
// hash. Which response a request got is the database's view `request_messages` (`docs/tally/schema.md`).

export interface ApiRequestRow {
  id: string
  sessionId: string
  agentId: string
  at: string | null
  version: string | null
  querySource: string | null
  shapeHash: string | null
  model: string | null
  maxTokens: number | null
  /** `thinking.type` (`adaptive`, `enabled`, `disabled`) and `thinking.display`. */
  thinking: string | null
  thinkingDisplay: string | null
  /** `output_config.effort`. */
  effort: string | null
  betasHash: string | null
  /** The types of `context_management.edits`. */
  contextEdits: string[]
  /** Each cache mark as `<path joined by dots>:<ttl, 5m when absent>[:<scope>]`, in the request's order. */
  cachePlaces: string[]
  /** `thread.type` (`create`, `continue`); `base` — the request this one follows; `previousMessageId` — that one's response. */
  thread: string | null
  base: string | null
  previousMessageId: string | null
}

export interface RequestBetasRow {
  hash: string
  betas: string[]
}

export interface RequestRows {
  apiRequests: Map<string, ApiRequestRow>
  requestBetas: Map<string, RequestBetasRow>
}

export function emptyRequestRows(): RequestRows {
  return { apiRequests: new Map(), requestBetas: new Map() }
}

/** The SHA-256 of the betas in the order the CLI sent them. */
export const betasHash = (betas: string[]): string => createHash('sha256').update(betas.join('\n')).digest('hex')

/** Adds the row of an `api-request` line; any other line, or one without its id or session, adds none. */
export function noteRequest(rows: RequestRows, entry: Record<string, unknown> | { type?: unknown }): void {
  const line = entry as Record<string, unknown>
  if (line.type !== 'api-request') return
  const id = str(line.id)
  const sessionId = str(line.sessionId)
  if (id === null || sessionId === null) return
  const params = obj(line.params)
  const thinking = obj(params.thinking)
  const thread = obj(line.thread)

  let hash: string | null = null
  if (Array.isArray(params.betas)) {
    const betas = params.betas.filter((beta): beta is string => typeof beta === 'string')
    hash = betasHash(betas)
    if (!rows.requestBetas.has(hash)) rows.requestBetas.set(hash, { hash, betas })
  }

  rows.apiRequests.set(id, {
    id,
    sessionId,
    agentId: str(line.agentId) ?? '',
    at: str(line.timestamp),
    version: str(line.version),
    querySource: str(line.querySource),
    shapeHash: str(line.shapeHash),
    model: str(params.model),
    maxTokens: typeof params.max_tokens === 'number' && Number.isInteger(params.max_tokens) ? params.max_tokens : null,
    thinking: str(thinking.type),
    thinkingDisplay: str(thinking.display),
    effort: str(obj(params.output_config).effort),
    betasHash: hash,
    contextEdits: list(obj(params.context_management).edits).map((edit) => str(obj(edit).type)).filter((type) => type !== null),
    cachePlaces: list(line.cacheControl).map(cachePlace).filter((place) => place !== null),
    thread: str(thread.type),
    base: str(line.base),
    previousMessageId: str(thread.previous_message_id),
  })
}

function cachePlace(mark: unknown): string | null {
  const { path, value } = obj(mark)
  if (!Array.isArray(path) || path.length === 0) return null
  const { ttl, scope } = obj(value)
  return [path.join('.'), str(ttl) ?? '5m', ...(str(scope) === null ? [] : [scope as string])].join(':')
}

const obj = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
