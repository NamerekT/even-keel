import { expect, it } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeaksHere, type LeaksQuery } from '../stats/leaks.js'
import type { MachineLeaks } from '../machine/services.js'
import { leaksInventory, type LeaksInventoryDeps } from './leaks-inventory.js'

// BTN-2031: the hub asks every machine of the project's pool for its files and merges the answers.

const query: LeaksQuery = { scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-07', project: 'id-abc' }

const here = (bigFile: string): LeaksHere => ({ instructions: [], hooks: [], start: null, bigFiles: [{ path: bigFile, lines: 900 }] })
const answering = (value: LeaksHere | null): MachineLeaks => ({ here: async () => value })

function deps(over: Partial<LeaksInventoryDeps> = {}): LeaksInventoryDeps {
  return {
    machines: () => [
      { machine: 'hub', leaks: answering(here('src/a.ts')) },
      { machine: 'pc', leaks: answering(here('src/b.ts')) },
      { machine: 'laptop', leaks: undefined },
      { machine: 'slow', leaks: { here: () => new Promise(() => {}) } },
      { machine: 'bare', leaks: answering(null) },
    ],
    norms: (project) => (project === 'id-abc' ? DEFAULT_LEAK_NORMS : null),
    reads: async () => null,
    log: () => {},
    waitMs: 20,
    now: () => new Date('2026-11-08T10:00:00Z'),
    ...over,
  }
}

it('merges the machines that answered and names those off the link or late, leaving out one without the folder', async () => {
  const inventory = await leaksInventory(deps(), query)
  expect(inventory?.machines).toEqual(['hub', 'pc'])
  expect(inventory?.missing).toEqual(['laptop', 'slow'])
  expect(inventory?.bigFiles.rows.map((row) => row.path)).toEqual(['src/a.ts', 'src/b.ts'])
  expect(inventory?.at).toBe('2026-11-08T10:00:00.000Z')
})

it("asks Tally for the reads of every machine's big files and keeps only those read", async () => {
  const asked: string[][] = []
  const inventory = await leaksInventory(deps({ reads: async (_, paths) => (asked.push(paths), [{ path: 'src/b.ts', reads: 3, chars: 8_000 }]) }), query)
  expect(asked).toEqual([['src/a.ts', 'src/b.ts']])
  expect(inventory?.bigFiles).toMatchObject({ tally: true, count: 1, rows: [{ path: 'src/b.ts', reads: 3, tokens: 2_000 }] })
})

it('passes the norm of long files to the machines and answers null for a project it does not know', async () => {
  const lines: number[] = []
  const norms = { ...DEFAULT_LEAK_NORMS, fileLines: 400 }
  await leaksInventory(deps({ norms: () => norms, machines: () => [{ machine: 'hub', leaks: { here: async (_, fileLines) => (lines.push(fileLines), null) } }] }), query)
  expect(lines).toEqual([400])
  expect(await leaksInventory(deps(), { ...query, project: 'id-none' })).toBeNull()
})
