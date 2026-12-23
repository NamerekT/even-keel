import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { savedRowsDirOf, saveRowsBeforeSteps } from '../storage/saved-rows.js'
import type { Database } from '../storage/database.js'
import { assembleBackups, assembleChainControl, assembleStartChain } from './hub-bootstrap.js'

/** A hub whose own machine's facts reach the mirror only when it catches up, as within the settle window (BTN-1550). */
function hub() {
  const order: string[] = []
  const dispatcher = {
    start: async (project: string) => void order.push(`start ${project}`),
    resume: (project: string) => void order.push(`resume ${project}`),
    stop: (project: string) => void order.push(`stop ${project}`),
  }
  const ctx = {
    branches: { refresh: async () => void order.push('branches') },
    dispatcher,
    machineLink: { port: { catchUp: async () => void order.push('catchUp') } },
    remotes: { settled: async () => void order.push('remotes') },
    SWITCHES: {},
  }
  const startChain = assembleStartChain(ctx as never)
  const control = assembleChainControl({ ...ctx, startChain } as never)
  return { order, control }
}

describe('the chain control of the hub', () => {
  it('catches up with the own machine and the remotes being read before Start admits the chain', async () => {
    const { order, control } = hub()
    await control.start('ABC')
    expect(order).toEqual(['branches', 'catchUp', 'remotes', 'start ABC'])
  })

  it('catches up with the own machine and the remotes being read before Resume admits the chain', async () => {
    const { order, control } = hub()
    await control.resume('ABC')
    expect(order).toEqual(['catchUp', 'remotes', 'resume ABC'])
  })

  it('leaves the other commands to the dispatcher as they are', () => {
    const { order, control } = hub()
    control.stop('ABC')
    expect(order).toEqual(['stop ABC'])
  })
})

describe('the backups of the hub', () => {
  let stateDir: string

  beforeEach(() => {
    stateDir = mkdtempSync(join(tmpdir(), 'even-keel-backups-'))
    vi.stubEnv('EVEN_KEEL_STATE_DIR', stateDir)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(stateDir, { recursive: true, force: true })
  })

  const assembled = () => assembleBackups({ db: {}, attachmentsDir: join(stateDir, 'files'), configStore: { current: { backup: { dir: null, keep: 3 } } }, stateChanged: () => {} } as never)

  it('show the page that the rows were not saved before the schema steps at the start', async () => {
    writeFileSync(savedRowsDirOf(stateDir), 'a file where the folder would be')
    await saveRowsBeforeSteps(stateDir, () => {})({ query: async () => ({ rows: [] }) } as unknown as Database, 5)

    expect(assembled().view().failure).toMatchObject({ code: 'storage.backupFailed' })
  })

  it('show no failure after a start without one', () => {
    expect(assembled().view().failure).toBeNull()
  })
})
