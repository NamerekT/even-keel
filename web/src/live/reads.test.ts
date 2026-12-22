import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noticeOf } from '../../../src/notice/notice.js'
import { fetchOrNull, fetchText, SESSION_WAIT_MS } from './reads.js'

const codeOf = (call: Promise<unknown>) => call.then(() => 'answered', (error: unknown) => (error instanceof DOMException ? error.name : noticeOf(error).code))
/** A request nobody answers: it ends only when it is aborted. */
const silent = vi.fn((_path: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error))))

describe("the page's reads of a session (EKR-237)", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('ends a read whose answer never begins', async () => {
    const read = codeOf(fetchOrNull('/api/sessions/s-1', { waitMs: SESSION_WAIT_MS }, silent))
    await vi.advanceTimersByTimeAsync(SESSION_WAIT_MS)
    expect(await read).toBe('request.noAnswer')
  })

  it('never cuts an answer that has begun', async () => {
    let finish = () => {}
    const body = new ReadableStream({ start: (stream) => { finish = () => { stream.enqueue(new TextEncoder().encode('{"lines":[]}')); stream.close() } } })
    const read = fetchOrNull('/api/sessions/s-1', { waitMs: SESSION_WAIT_MS }, async () => new Response(body))
    await vi.advanceTimersByTimeAsync(SESSION_WAIT_MS * 5)
    finish()
    expect(await read).toEqual({ lines: [] })
  })

  it("closes the request on the reader's cancel, which is no failure of the service", async () => {
    const reader = new AbortController()
    const read = codeOf(fetchOrNull('/api/sessions/s-1', { signal: reader.signal }, silent))
    reader.abort()
    expect(await read).toBe('AbortError')
    expect(silent.mock.lastCall![1]!.signal!.aborted).toBe(true)
  })

  it("tells the service's own notice, a missing session and an answer that broke off apart", async () => {
    const notice = { code: 'machine.readLate', params: { seconds: 60 } }
    expect(await codeOf(fetchOrNull('/x', {}, async () => Response.json({ error: 'late', notice }, { status: 400 })))).toBe('machine.readLate')
    expect(await fetchOrNull('/x', {}, async () => new Response(null, { status: 404 }))).toBeNull()
    const broken = new ReadableStream({ start: (stream) => stream.error(new TypeError('network error')) })
    expect(await codeOf(fetchOrNull('/x', {}, async () => new Response(broken)))).toBe('request.noAnswer')
  })

  it('gives a file as text, and null only for one that is gone', async () => {
    const { signal } = new AbortController()
    expect(await fetchText('/f', signal, async () => new Response('# Audit'))).toBe('# Audit')
    expect(await fetchText('/f', signal, async () => new Response(null, { status: 404 }))).toBeNull()
    expect(await codeOf(fetchText('/f', signal, async () => new Response(null, { status: 502 })))).toBe('request.noAnswer')
  })
})
