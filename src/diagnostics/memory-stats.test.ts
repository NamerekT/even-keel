import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it } from 'vitest'
import { MACHINE_DIR, openMachineDatabase } from '../link/machine-store.js'
import { databaseDirOf, openStateDatabase } from '../storage/owner.js'
import { MemoryStats, memoryStats } from './memory-stats.js'

const MB = 2 ** 20
const HOUR = 60 * 60_000
const usage = () => ({ rss: 1433 * MB, heapTotal: 420 * MB, heapUsed: 310 * MB, external: 200 * MB, arrayBuffers: 60 * MB })
const database = (mb: number, closed = false) => ({ closed, Module: { wasmMemory: { buffer: { byteLength: mb * MB } } } })

describe('memory stats', () => {
  let enabled: boolean
  let at: number
  let stats: MemoryStats

  beforeEach(() => {
    enabled = true
    at = 0
    stats = new MemoryStats(() => enabled, usage, () => at)
  })

  it('names the process memory and the wasm memory of every open database', () => {
    stats.watch('state', database(189))
    stats.watch('machine', database(290))
    expect(stats.report()).toBe('memory: rss 1433 MB, JS heap 310 of 420 MB, external 200 MB (array buffers 60 MB); PGlite: state 189 MB, machine 290 MB')
  })

  it('leaves out a closed database, and PGlite whole when none is open', () => {
    stats.watch('state', database(189, true))
    expect(stats.report()).toBe('memory: rss 1433 MB, JS heap 310 of 420 MB, external 200 MB (array buffers 60 MB)')
  })

  it('reports once an hour', () => {
    expect(stats.report()).toBeDefined()
    at = HOUR - 1
    expect(stats.report()).toBeUndefined()
    at = HOUR
    expect(stats.report()).toBeDefined()
  })

  it('says nothing while off and reports at once when turned on again', () => {
    stats.report()
    enabled = false
    at = 1
    expect(stats.report()).toBeUndefined()
    enabled = true
    at = 2
    expect(stats.report()).toBeDefined()
  })

  it('reads the wasm memory of a real PGlite', async () => {
    const db = await PGlite.create()
    stats.watch('state', db)
    expect(stats.report()).toMatch(/; PGlite: state [1-9]\d+ MB$/)
    await db.close()
    at = HOUR
    expect(stats.report()).not.toContain('PGlite')
  })
})

describe('the databases the service opens', { timeout: 120_000 }, () => {
  it('are watched under their names', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'memory-stats-'))
    const before = process.env.EVEN_KEEL_MEMORY_STATS
    const state = await openStateDatabase(databaseDirOf(stateDir))
    const machine = await openMachineDatabase(join(stateDir, MACHINE_DIR))
    try {
      process.env.EVEN_KEEL_MEMORY_STATS = '1'
      // The files of the `shared` set run in one process, so either database may have been opened first.
      const open = memoryStats.report()?.split('; PGlite: ')[1]?.split(', ').sort()
      expect(open).toEqual([expect.stringMatching(/^machine \d+ MB$/), expect.stringMatching(/^state \d+ MB$/)])
    } finally {
      if (before === undefined) delete process.env.EVEN_KEEL_MEMORY_STATS
      else process.env.EVEN_KEEL_MEMORY_STATS = before
      await machine.close()
      await state.close()
      rmSync(stateDir, { recursive: true, force: true })
    }
  })
})
