import { chromium } from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
import { testEngine } from './engine.fixture.js'
import { guardPipe, MessageFilter } from './pipe.js'

const LIMITS = { kept: 20, message: 1_000 }

/** What comes out of the filter for `messages`, given to it in pieces of `size` bytes. */
function through(messages: string[], size: number, limits = LIMITS) {
  const out: Buffer[] = []
  const tooLong = vi.fn()
  const filter = new MessageFilter((chunk) => void out.push(Buffer.from(chunk)), tooLong, limits)
  const all = Buffer.from(messages.map((each) => `${each}\0`).join(''))
  for (let at = 0; at < all.length; at += size) filter.write(all.subarray(at, at + size))
  return { out: Buffer.concat(out).toString().split('\0').slice(0, -1), tooLong }
}

const paused = (postData: string, entries: string[], method = 'Fetch.requestPaused') =>
  JSON.stringify({ method, params: { requestId: 'job-1', request: { url: 'http://x/"\\', headers: { a: '"postData":' }, postData, postDataEntries: entries.map((bytes) => ({ bytes })) }, frameId: 'F' }, sessionId: 'S' })

describe.each([1, 2, 7, 64, 100_000])('the messages of the browser in pieces of %i bytes', (size) => {
  it('leaves everything short as it is', () => {
    const messages = ['{"id":1,"result":{}}', paused('a"\\', ['YQ==']), '{}', JSON.stringify({ method: 'Runtime.consoleAPICalled', params: { postData: 'x'.repeat(200) } })]
    expect(through(messages, size)).toMatchObject({ out: messages })
  })

  it.each(['Fetch.requestPaused', 'Network.requestWillBeSent'])('takes a long body out of %s and keeps the rest', (method) => {
    const long = '\\"é\u0000'.repeat(500)
    const { out, tooLong } = through([paused(long, ['A'.repeat(5_000)], method), '{"id":2}'], size)
    expect(out).toEqual([paused('', [''], method), '{"id":2}'])
    expect(tooLong).not.toHaveBeenCalled()
  })

  it('counts the parts of a body together', () => {
    expect(through([paused('', ['A'.repeat(12), 'B'.repeat(12), 'C'.repeat(4)])], size).out).toEqual([paused('', ['A'.repeat(12), '', 'C'.repeat(4)])])
  })

  it('tells once of a message that is too long, and passes nothing after it', () => {
    const { out, tooLong } = through(['{"id":1}', JSON.stringify({ method: 'Runtime.consoleAPICalled', params: 'x'.repeat(3_000) }), '{"id":2}'], size)
    expect(out[0]).toBe('{"id":1}')
    expect(out).not.toContain('{"id":2}')
    expect(tooLong).toHaveBeenCalledOnce()
  })
})

it('counts each message on its own', () => {
  const messages = Array.from({ length: 5 }, (_, id) => JSON.stringify({ id, result: 'x'.repeat(900) }))
  const { out, tooLong } = through(messages, 64)
  expect(out).toEqual(messages)
  expect(tooLong).not.toHaveBeenCalled()
})

const engine = testEngine()

it.skipIf(engine === undefined)('keeps nothing of what a page writes to its console', { timeout: 30_000 }, async () => {
  const context = await chromium.launchPersistentContext('', { executablePath: engine!, chromiumSandbox: false })
  try {
    const tooLong = vi.fn()
    guardPipe(context, tooLong, 1_000_000)
    // The error of a browser that ended has the last lines of its log.
    const error = await context.pages()[0]!.evaluate(() => (console.log('loud'.repeat(1_000_000)), new Promise(() => {}))).catch((each: unknown) => String(each))
    expect(tooLong).toHaveBeenCalledOnce()
    expect(error).toContain('closed')
    expect(error).not.toContain('loudloud')
  } finally {
    await context.close()
  }
})
