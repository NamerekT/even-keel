import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const linux = vi.hoisted(() => ({ calls: 0, stdout: '', fails: false, startTicks: 0 }))

vi.mock('node:child_process', async (original) => ({
  ...await original<typeof import('node:child_process')>(),
  execFile: (_file: string, _args: string[], _options: unknown, done: (error: Error | null, result?: { stdout: string }) => void) => {
    linux.calls++
    const { stdout, fails } = linux
    setImmediate(() => (fails ? done(new Error('timed out')) : done(null, { stdout })))
  },
}))

vi.mock('node:fs/promises', async (original) => ({
  ...await original<typeof import('node:fs/promises')>(),
  readFile: async (path: string) => (path === '/proc/stat' ? 'btime 1000\n' : `10 (a ) b) S ${'0 '.repeat(18)}${linux.startTicks} 0\n`),
}))

const platform = process.platform
let startedAt: typeof import('./process.js').processStartedAt

beforeEach(async () => {
  vi.resetModules()
  Object.defineProperty(process, 'platform', { value: 'linux' })
  ;({ processStartedAt: startedAt } = await import('./process.js'))
  Object.assign(linux, { calls: 0, stdout: '100\n', fails: false, startTicks: 500 })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
})

describe('processStartedAt on Linux', () => {
  it('asks for the clock frequency once and reads the process every time', async () => {
    expect(await Promise.all([startedAt(10), startedAt(20)])).toEqual([1_005_000, 1_005_000])
    linux.startTicks = 700
    expect(await startedAt(10)).toBe(1_007_000)
    expect(linux.calls).toBe(1)
  })

  it.each([
    ['a failed query', { fails: true }],
    ['an unusable answer', { stdout: 'undefined\n' }],
  ])('does not remember %s', async (_name, broken) => {
    Object.assign(linux, broken)
    expect(await startedAt(10)).toBeUndefined()
    Object.assign(linux, { fails: false, stdout: '100\n' })
    expect(await startedAt(10)).toBe(1_005_000)
    expect(linux.calls).toBe(2)
  })
})
