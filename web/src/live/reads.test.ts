import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noticeOf } from '../../../src/notice/notice.js'
import { fetchOrNull, fetchStart, SESSION_WAIT_MS } from './reads.js'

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
    expect(await fetchStart('/f', 100, {}, async () => new Response('# Audit'))).toEqual({ text: '# Audit', whole: true, size: null })
    expect(await fetchStart('/f', 100, {}, async () => new Response(null, { status: 404 }))).toBeNull()
    expect(await codeOf(fetchStart('/f', 100, {}, async () => new Response(null, { status: 502 })))).toBe('request.noAnswer')
    expect(await fetchStart('/f', 100, {}, async () => new Response(null, { status: 416 }))).toEqual({ text: '', whole: true, size: 0 })
  })

  it('reads the start of a large file only (BTN-2217)', async () => {
    const send = vi.fn<typeof fetch>(async () => new Response('0123', { status: 206, headers: { 'content-range': 'bytes 0-3/9000' } }))
    expect(await fetchStart('/f', 4, {}, send)).toEqual({ text: '0123', whole: false, size: 9000 })
    expect(send.mock.lastCall![1]!.headers).toEqual({ range: 'bytes=0-3' })
    // One that ignores the range is left once it has given enough.
    let left = false
    const endless = new ReadableStream({ pull: (stream) => stream.enqueue(new TextEncoder().encode('abc')), cancel: () => { left = true } })
    expect(await fetchStart('/f', 4, {}, async () => new Response(endless))).toEqual({ text: 'abca', whole: false, size: null })
    expect(left).toBe(true)
  })

  it('reads UTF-16 by its mark and leaves out a character cut in two', async () => {
    expect((await fetchStart('/f', 100, {}, async () => new Response(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x16, 0x04]))))?.text).toBe('AЖ')
    expect((await fetchStart('/f', 3, {}, async () => new Response('Жук')))?.text).toBe('Ж')
  })
})
