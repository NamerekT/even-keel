import { describe, expect, it } from 'vitest'
import { ConfigStore } from '../config-store.js'
import { mirrorDefinitions } from '../settings/store.js'
import { Writes } from '../storage/database.js'
import { memoryDatabase } from '../storage/memory.js'
import { seedProfiles, shutdown } from './lifecycle.js'

function contextOf(order: string[], packages: () => Promise<void> = async () => void order.push('packages')) {
  return {
    cliChecks: { stop: () => void order.push('cliChecks') },
    memory: { stop: () => void order.push('memory') },
    packages: { close: packages },
    packageHub: { close: async () => void order.push('packageHub') },
    tally: { stop: async () => void order.push('tally') },
    backups: { stop: async () => void order.push('backups') },
    machineLink: { close: async () => void order.push('machineLink') },
    writes: { settled: async () => void order.push('writes') },
    stateDb: { close: async () => void order.push('stateDb') },
  } as unknown as Parameters<typeof shutdown>[0]
}

describe('seedProfiles', { timeout: 30_000 }, () => {
  it('makes a profile of each agent found once: deleted ones do not come back at the next start', async () => {
    const db = await memoryDatabase()
    await mirrorDefinitions(db)
    const writes = new Writes((line) => expect.fail(line))
    const open = () => ConfigStore.open({ db, writes, intervalMs: 1000, onChange: () => {}, warn: (line) => expect.fail(line) })
    const start = (configStore: ConfigStore) =>
      seedProfiles({ configStore, homes: { list: () => [{ agent: 'claude' }, { agent: 'codex' }] }, stateDb: { db }, writes } as unknown as Parameters<typeof seedProfiles>[0])

    const first = await open()
    await start(first)
    const { profiles, profile } = first.current
    expect(profiles.map((each) => each.name)).toEqual(['Claude | opus', 'Codex'])
    expect(profile).toBe(profiles[0]!.id)

    for (const each of profiles) first.removeLaunchProfile(each.id, null)
    await writes.settled()
    const second = await open()
    await start(second)
    await writes.settled()
    expect(second.current).toMatchObject({ profiles: [], profile: null })
  })
})

describe('shutdown', () => {
  it('closes the MCP gateway with Tally and the state database: under systemd and launchd its servers outlive node', async () => {
    const order: string[] = []
    await shutdown(contextOf(order))
    expect(order).toEqual(expect.arrayContaining(['cliChecks', 'packages', 'tally', 'backups', 'writes', 'stateDb']))
    expect(order.indexOf('stateDb')).toBeGreaterThan(order.indexOf('writes'))
    // The backup reads the database: its copy is stopped before the database closes.
    expect(order.indexOf('stateDb')).toBeGreaterThan(order.indexOf('backups'))
    // The hub's end of the machine link writes to it as well.
    expect(order.indexOf('stateDb')).toBeGreaterThan(order.indexOf('machineLink'))
  })

  it('still closes the rest when the gateway fails to close', async () => {
    const order: string[] = []
    await shutdown(contextOf(order, () => Promise.reject(new Error('boom'))))
    expect(order).toEqual(expect.arrayContaining(['tally', 'stateDb']))
  })
})
