/** An error that ended a turn: OpenCode leaves no row of it in `opencode.db` (a model it does not know). */
export interface TurnError {
  at: number
  error: Record<string, unknown>
}

type Json = Record<string, unknown>

const DAY_MS = 24 * 60 * 60_000
/** A longer wait is a broken header, as OpenCode's own page takes it. */
const LONGEST_WAIT_MS = 45 * DAY_MS
/**
 * OpenCode 2 waits this long at most before it repeats a refused request, whatever the provider asked for: a longer
 * wait is only refused again, ten times over.
 */
const LONGEST_RETRY_MS = 15 * 60_000

/** The error types of a spent allowance or a rate; `provider.quota` may be unpaid credit too (`refusalOf`). */
const LIMIT_TYPES = new Set(
  ['rate-limit', 'free-limit', 'go-limit', 'budget-limit', 'model-budget-limit', 'chatgpt-limit', 'chatgpt-workspace-limit'].map((type) => `provider.${type}`),
)

/**
 * An error of OpenCode 2 (`{ type, message, status, response: { body }, retryAfterMs }`, BTN-2328) in the shape of 1.x
 * (`{ name, data }`), with the end of a limit as `data.resetsAt`: OpenCode Console names it in the body, any other
 * provider by the wait, which counts from `at`, when the error was written. An error of 1.x is given back as it is.
 */
export function errorV1(error: Json, at: number): Json {
  const { type, message, status, response, retryAfterMs } = error
  if (typeof type !== 'string' || error.data !== undefined) return error
  const body = typeof response === 'object' && response !== null ? (response as Json).body : undefined
  const resetsAt = resetOf(body, retryAfterMs, at)
  return { name: type, data: { message, statusCode: status, responseBody: body, ...(resetsAt === undefined ? {} : { resetsAt }) } }
}

function resetOf(body: unknown, retryAfterMs: unknown, at: number): string | undefined {
  const named = typeof body === 'string' ? Date.parse(/"resetsAt"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? '') : NaN
  const reset = Number.isFinite(named) ? named : typeof retryAfterMs === 'number' ? at + retryAfterMs : NaN
  return reset > at && reset - at <= LONGEST_WAIT_MS ? new Date(reset).toISOString() : undefined
}

/** What the error's type alone says of a refusal; `null` — nothing, its words decide. */
export function refusalOf({ name, data }: Json): 'credit' | 'limit' | null {
  if (typeof name !== 'string') return null
  if (name === 'provider.quota') return (data as Json | undefined)?.statusCode === 402 ? 'credit' : 'limit'
  return LIMIT_TYPES.has(name) ? 'limit' : null
}

/**
 * The refusal a live turn of OpenCode 2 stands on: its last event is a `retry` whose provider wants a longer wait than
 * OpenCode makes. The process lives on and repeats the request; a shorter wait is left to it.
 */
export function standingRetry(event: Json | undefined): TurnError | undefined {
  if (event?.type !== 'retry' || typeof event.timestamp !== 'number' || typeof event.error !== 'object' || event.error === null) return undefined
  const error = errorV1(event.error as Json, event.timestamp)
  const resetsAt = (error.data as Json | undefined)?.resetsAt
  return typeof resetsAt === 'string' && Date.parse(resetsAt) - event.timestamp > LONGEST_RETRY_MS ? { at: event.timestamp, error } : undefined
}
