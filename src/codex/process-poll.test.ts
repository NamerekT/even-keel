import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const listing = vi.hoisted(() => ({ calls: 0, stdout: '', fails: false }))

vi.mock('node:child_process', async (original) => ({
  ...await original<typeof import('node:child_process')>(),
  execFile: (_file: string, _args: string[], _options: unknown, done: (error: Error | null, result?: { stdout: string }) => void) => {
    listing.calls++
    const { stdout, fails } = listing
    setImmediate(() => (fails ? done(new Error('timed out')) : done(null, { stdout })))
  },
}))

const platform = process.platform
let polled: typeof import('./process.js').polledProcessStartedAt
let isAlive: typeof import('../agent/process.js').isAlive
let treeIsAlive: typeof import('../claude/tree.js').isAlive

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 })
  vi.resetModules()
  Object.defineProperty(process, 'platform', { value: 'win32' })
  ;({ polledProcessStartedAt: polled } = await import('./process.js'))
  ;({ isAlive } = await import('../agent/process.js'))
  ;({ isAlive: treeIsAlive } = await import('../claude/tree.js'))
  Object.assign(listing, { calls: 0, stdout: '10 500\r\n20 600\r\n30 \r\n', fails: false })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function exited(): void {
  vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('no process'), { code: 'ESRCH' }) })
}

describe('polledProcessStartedAt on Windows', () => {
  it('asks once for processes it already knows', async () => {
    expect(await polled(10)).toBe(500)
    vi.advanceTimersByTime(3_000)
    expect(await polled(10)).toBe(500)
    expect(await polled(20)).toBe(600)
    expect(listing.calls).toBe(1)
  })

  it('shares one listing between concurrent polls', async () => {
    expect(await Promise.all([polled(10), polled(20)])).toEqual([500, 600])
    expect(listing.calls).toBe(1)
  })

  it('asks once more for a pid it does not know', async () => {
    await polled(10)
    listing.stdout += '40 700\r\n'
    expect(await polled(40)).toBe(700)
    expect(await polled(40)).toBe(700)
    expect(listing.calls).toBe(2)
  })

  it('lists again after a minute, which catches a reused pid and drops the gone', async () => {
    await polled(10)
    listing.stdout = '10 900\r\n'
    vi.advanceTimersByTime(59_000)
    expect(await polled(10)).toBe(500)
    vi.advanceTimersByTime(1_000)
    expect(await polled(10)).toBe(900)
    expect(listing.calls).toBe(2)
    expect(await polled(20)).toBeUndefined()
  })

  it.each([['agent', () => isAlive(10)], ['claude', () => treeIsAlive(10)]])('forgets a process the %s liveness check saw gone', async (_name, check) => {
    await polled(10)
    exited()
    expect(check()).toBe(false)
    listing.stdout = '10 900\r\n'
    expect(await polled(10)).toBe(900)
  })

  it('does not take a failed listing for an answer', async () => {
    listing.fails = true
    expect(await polled(10)).toBeUndefined()
    listing.fails = false
    expect(await polled(10)).toBe(500)
    expect(listing.calls).toBe(2)
  })

  it('does not ask again about a process that gives no start time', async () => {
    expect(await polled(30)).toBeUndefined()
    expect(await polled(30)).toBeUndefined()
    expect(listing.calls).toBe(1)
  })
})
