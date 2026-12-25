import { answerFailure, noAnswer, reach } from './answer.js'

/** How long a read of a session waits for its answer to begin: over the hub's own wait for the machine (`src/machine/read-limits.ts`), whose notice says more. */
export const SESSION_WAIT_MS = 75_000

interface ReadOptions {
  /** The reader's own cancel: the request is closed, and the hub lets go of the machine. */
  signal?: AbortSignal | undefined
  waitMs?: number
  cache?: RequestCache
  headers?: Record<string, string>
}

/**
 * A GET whose answer must begin within `waitMs`, if given; the body then takes as long as it takes (EKR-237). An answer
 * that never began or broke off is `request.noAnswer`; the reader's own cancel goes on as it is.
 */
async function answered<T>(path: string, { signal, waitMs, cache = 'no-store', headers }: ReadOptions, read: (response: Response) => Promise<T>, send?: typeof fetch): Promise<T> {
  const stop = new AbortController()
  const cancel = () => stop.abort(signal?.reason)
  if (signal?.aborted === true) cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = waitMs === undefined ? undefined : setTimeout(() => stop.abort(), waitMs)
  try {
    const response = await reach(path, { cache, signal: stop.signal, ...(headers !== undefined && { headers }) }, send)
    clearTimeout(timer)
    return await read(response)
  } catch (error) {
    if (signal?.aborted !== true && (stop.signal.aborted || error instanceof TypeError)) throw noAnswer(error)
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

const failureOf = async (path: string, response: Response) =>
  answerFailure(path, response.status, (await response.json().catch(() => null)) as { error?: string; notice?: unknown } | null)

/** A JSON answer; `null` — 404. */
export function fetchOrNull<T>(path: string, options: ReadOptions = {}, send?: typeof fetch): Promise<T | null> {
  return answered(path, options, async (response) => {
    if (response.status === 404) return null
    if (!response.ok) throw await failureOf(path, response)
    return (await response.json()) as T
  }, send)
}

export interface FileStart {
  text: string
  /** The file ends where the text does. */
  whole: boolean
  /** Bytes of the whole file; `null` — not told. */
  size: number | null
}

/** The first `bytes` of a file as text, never more of it than that; `null` — 404, the file is gone (BTN-2217). The hub puts the deadline on it, as on every file. */
export function fetchStart(path: string, bytes: number, { signal, cache = 'default' }: Pick<ReadOptions, 'signal' | 'cache'>, send?: typeof fetch): Promise<FileStart | null> {
  return answered(path, { signal, cache, headers: { range: `bytes=0-${bytes - 1}` } }, async (response) => {
    if (response.status === 404) return null
    // No byte to give: the file is empty.
    if (response.status === 416) return { text: '', whole: true, size: 0 }
    if (!response.ok) throw await failureOf(path, response)
    const { body, more } = await startOf(response, bytes)
    const size = sizeOf(response)
    const whole = !more && (size === null || size <= body.length)
    return { text: textOf(body, whole), whole, size }
  }, send)
}

/** The same of a file the page holds itself. */
export async function readStart(file: File, bytes: number): Promise<FileStart> {
  const whole = file.size <= bytes
  return { text: textOf(new Uint8Array(await file.slice(0, bytes).arrayBuffer()), whole), whole, size: file.size }
}

function sizeOf(response: Response): number | null {
  const told = response.status === 206 ? /\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1] : response.headers.get('content-length')
  return told == null ? null : Number(told)
}

/** An answer that ignored the range is left as soon as it has given enough. */
async function startOf(response: Response, bytes: number): Promise<{ body: Uint8Array; more: boolean }> {
  const reader = response.body?.getReader()
  const body = new Uint8Array(bytes)
  let length = 0
  let more = false
  while (reader !== undefined && !more) {
    const { done, value } = await reader.read()
    if (done) break
    more = length + value.length > bytes
    body.set(value.subarray(0, bytes - length), length)
    length = Math.min(bytes, length + value.length)
  }
  if (more) await reader!.cancel().catch(() => {})
  return { body: body.subarray(0, length), more }
}

/** UTF-8, or UTF-16 by its mark, as PowerShell writes a log; a character cut in two at the end is left out. */
function textOf(body: Uint8Array, whole: boolean): string {
  const encoding = body[0] === 0xff && body[1] === 0xfe ? 'utf-16le' : body[0] === 0xfe && body[1] === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding).decode(body, { stream: !whole })
}
