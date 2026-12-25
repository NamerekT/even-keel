import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { killBrowser } from '../browser/left.js'
import { descendantsOf, killLeftovers } from '../claude/tree.js'
import { killTree, signal, stopTree, treeTargets } from './process.js'

/**
 * `kill(-1)` signals every process of the user (BTN-2358). `process.kill` is a stand-in in every test here, with no
 * real signal to fall back on: a failing test must not take down the machine it runs on.
 */
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const kill = vi.fn((_pid: number, _signal?: string | number) => true as const)

beforeEach(() => {
  kill.mockClear()
  vi.spyOn(process, 'kill').mockImplementation(kill)
  Object.defineProperty(process, 'platform', { value: 'linux' })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  vi.restoreAllMocks()
})

/** The signals sent; `kill(pid, 0)` only asks whether the process lives. */
const sent = () => kill.mock.calls.filter(([, kind]) => kind !== 0)

const REFUSED = [1, 0, -1, -5, 1.5, NaN, Infinity]

describe('a pid that is not one process', () => {
  it.each(REFUSED)('killTree sends nothing to %s', async (pid) => {
    await killTree(pid)
    await killTree(pid, 'SIGKILL')
    expect(sent()).toEqual([])
  })

  it.each(REFUSED)('stopTree refuses %s at once, without asking whose it is', async (pid) => {
    const ours = vi.fn(async () => true)
    expect(await stopTree(pid, ours, { termMs: 20, killMs: 20, pollMs: 5 })).toBe(false)
    expect(ours).not.toHaveBeenCalled()
    expect(sent()).toEqual([])
  })

  it.each([1, 0, -1, 1.5, -1.5, NaN, Infinity, -Infinity])('signal refuses the target %s', (target) => {
    expect(signal(target, 'SIGTERM')).toBe(false)
    expect(sent()).toEqual([])
  })

  it('killLeftovers skips it and still ends the others', async () => {
    await killLeftovers([{ pid: 1 }, { pid: 0 }, { pid: -1 }, { pid: 2147483647 }])
    expect(sent()).toEqual([[2147483647, 'SIGTERM']])
  })

  it('killLeftovers signals the others in their order, a script before what it runs (BTN-2471)', async () => {
    await killLeftovers([{ pid: 2147483647 }, { pid: 2147483645 }, { pid: 2147483646 }])
    expect(sent().map(([pid]) => pid)).toEqual([2147483647, 2147483645, 2147483646])
  })

  it('killBrowser sends nothing to it or to what runs under it', async () => {
    await killBrowser({ pid: 1 }, () => {})
    expect(sent()).toEqual([])
  })
})

describe('the tree of init', () => {
  it('has no targets: it is every process of the machine', () => {
    const table = [{ pid: 1, ppid: 0, pgid: 1 }, { pid: 10, ppid: 1, pgid: 10 }, { pid: 11, ppid: 10, pgid: 11 }]
    expect(treeTargets(table, 1, 99)).toEqual({ groups: [], pids: [] })
    expect(treeTargets(table, 0, 99)).toEqual({ groups: [], pids: [] })
  })

  it('is not listed as what a session started', async () => {
    const list = vi.fn(async (): Promise<[number, number][]> => [[1, 0], [10, 1], [11, 10]])
    expect(await descendantsOf({ pid: 1 }, () => {}, list)).toEqual([])
    expect(list).not.toHaveBeenCalled()
  })
})

it('signals a real pid and its group', () => {
  expect(signal(10, 'SIGTERM')).toBe(true)
  expect(signal(-10, 'SIGKILL')).toBe(true)
  expect(sent()).toEqual([[10, 'SIGTERM'], [-10, 'SIGKILL']])
})
