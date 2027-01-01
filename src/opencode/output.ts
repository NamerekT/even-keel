/** What the CLI prints, read back: the events of `run --format json` and the model list. */
import type { OneTurnAnswer } from '../agent/contract.js'
import { lastEvent } from '../codex/turns.js'
import { errorV1, standingRetry, type TurnError } from './errors-v2.js'

/** Not OpenCode's own: Even Keel writes it into a turn's output for a stream that failed in silence. */
export const STREAM_ERROR_EVENT = 'even_keel_stream_error'

/**
 * The text of `writeArgs`' last step and every step's tokens and cost; the events do not name the model, so it is the
 * one asked for. Throws with the provider's words when the turn failed.
 */
export function parseWriteAnswer(stdout: string, model: string | null, durationMs: number): OneTurnAnswer {
  let texts: string[] = []
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let cost = 0
  const count = (value: unknown) => (typeof value === 'number' ? value : 0)
  for (const line of stdout.split('\n')) {
    const event = parse(line)
    const part = event?.part as Record<string, unknown> | undefined
    if (event?.type === 'error') throw new Error(errorOf(event.error))
    if (event?.type === 'step_start') texts = []
    if (event?.type === 'text' && typeof part?.text === 'string' && part.text.trim() !== '') texts.push(part.text.trim())
    if (event?.type !== 'step_finish') continue
    const used = (part?.tokens ?? {}) as Record<string, unknown>
    const cache = (used.cache ?? {}) as Record<string, unknown>
    tokens.input += count(used.input)
    tokens.output += count(used.output) + count(used.reasoning)
    tokens.cacheRead += count(cache.read)
    tokens.cacheWrite += count(cache.write)
    cost += count(part?.cost)
  }
  if (texts.length === 0) throw new Error('the turn ended with no message')
  return { text: texts.join('\n\n'), spend: { model, tokens, cost, durationMs } }
}

function errorOf(error: unknown): string {
  const value = errorV1((error ?? {}) as Record<string, unknown>, Date.now()) as { name?: unknown; data?: { message?: unknown } }
  if (typeof value.data?.message === 'string' && value.data.message !== '') return value.data.message
  return typeof value.name === 'string' ? value.name : 'the turn failed'
}

/** The session id of a turn, from the first event of `opencode run --format json` that carries one. */
export function sessionOf(stdout: string): string | undefined {
  for (const line of stdout.split('\n')) {
    const event = parse(line)
    if (typeof event?.sessionID === 'string' && event.sessionID !== '') return event.sessionID
  }
  return undefined
}

/**
 * The reason of a turn that failed with nothing in its file: a spawn that never ran gives its error (BTN-1505), else
 * whether the process exited or lived on silent.
 */
export function silentTurnDetail({ exited, spawnError, waitedMs }: { exited: boolean; spawnError: string; waitedMs: number }): string {
  if (spawnError !== '') return spawnError
  return exited ? 'the opencode process exited with no output' : `the opencode process was alive but wrote nothing for ${Math.round(waitedMs / 1000)} s`
}

/**
 * The turn's last event says it is over: an error, or a step that finished for any reason but a tool call. A turn that
 * `waited` for its background jobs (`waitsForJobs`) may go on after such a step: only an error or its exit ends it.
 */
export function turnEnded(stdout: string, waited = false): boolean {
  const event = lastEvent(stdout)
  if (event?.type === 'error') return true
  const part = event?.part as Record<string, unknown> | undefined
  return !waited && event?.type === 'step_finish' && part?.reason !== 'tool-calls'
}

/** Whether the model has begun a step of the turn: OpenCode 2 sets every plugin up before the first one. */
export function stepStarted(stdout: string): boolean {
  return stdout.split('\n').some((line) => parse(line)?.type === 'step_start')
}

/** The error a turn of the session ended or stands on, read from the end of its output: it is always the last event. */
export function turnError(tail: string, sessionId: string): TurnError | undefined {
  const event = lastEvent(tail)
  if (event?.sessionID !== sessionId || typeof event.timestamp !== 'number') return undefined
  if (!['error', STREAM_ERROR_EVENT].includes(String(event.type))) return standingRetry(event)
  const error = event.error
  return { at: event.timestamp, error: typeof error === 'object' && error !== null ? errorV1(error as Record<string, unknown>, event.timestamp) : {} }
}

/** The turn cannot go on though its process lives: a stream that failed in silence, or a wait OpenCode 2 cannot sit out. */
export function stuck(tail: string): boolean {
  const event = lastEvent(tail)
  return event?.type === STREAM_ERROR_EVENT || standingRetry(event) !== undefined
}

/** `opencode models`: one `<provider>/<model>` a line, the models of the providers the account is signed in to. */
export function parseModels(stdout: string): string[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[^\s/]+\/\S+$/.test(line))
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
