import { describe, expect, it } from 'vitest'
import { parseConfig } from '../config.js'
import { notice, type Notice } from '../notice/notice.js'
import { NO_PROFILE } from '../sessions/profiles.js'
import type { RunLevel } from '../sessions/runs.js'
import { hubRunSettings, runLevelsView, saveRunLevel } from './run-levels.js'

const OPUS = { id: 'opus', name: 'Opus', ...NO_PROFILE, provider: 'claude', model: 'opus' }
const PAIR = { task: 'ABC', agent: 'Codex', account: 'Work', accountAgent: 'Claude Code' }

type Context = Parameters<typeof saveRunLevel>[0]

/** A hub with the machines `pc` (its own), `srv` and `away`, off the link; `blocks` — by machine, its launch block of any project. */
function hub(blocks: Record<string, Notice> = {}, varies = false) {
  const saved: Array<[string, string | null, RunLevel]> = []
  const config = parseConfig({ profiles: [OPUS], accounts: { claude: 'global' }, projects: [{ id: 'p', key: 'ABC', repo: '/hub/one', tracker: 'huly' }] })
  const ctx = {
    configStore: { current: config },
    hasAccount: (provider: string, key: string) => provider === 'claude' && key === 'global',
    machineLink: {
      machines: { own: () => 'pc' },
      runLevels: { all: () => ({ srv: { own: { profile: 'opus', account: null }, projects: {} } }), varies: (_project: string, machines: string[]) => varies && machines.includes('srv') },
      network: {
        listedOf: () => ['pc', 'srv', 'away'],
        connected: (machine: string) => machine !== 'away',
        names: () => ({ srv: 'Home server' }),
        port: (machine: string) => ({ launchBlock: () => blocks[machine] }),
        signIns: () => [{ machine: 'srv', accounts: [{ key: 'only-srv', agent: 'claude', email: null, signedIn: true }] }],
        setLevel: async (...call: [string, string | null, RunLevel]) => void saved.push(call),
      },
    },
  } as unknown as Context
  return { ctx, saved }
}

describe("a machine's launch levels on the hub (BTN-2106)", () => {
  it('saves a level of a known profile and an account folder of the hub', async () => {
    const { ctx, saved } = hub()
    const account = { provider: 'claude', key: 'global' }
    await saveRunLevel(ctx, 'srv', 'p', { profile: 'opus', account })
    await saveRunLevel(ctx, 'srv', null, { profile: null, account: null })
    expect(saved).toEqual([['srv', 'p', { profile: 'opus', account }], ['srv', null, { profile: null, account: null }]])
  })

  it('refuses a profile and an account the hub does not know', async () => {
    const { ctx, saved } = hub()
    await expect(saveRunLevel(ctx, 'srv', null, { profile: 'gone', account: null })).rejects.toMatchObject({ notice: { code: 'profile.unknown' } })
    await expect(saveRunLevel(ctx, 'srv', null, { profile: null, account: { provider: 'codex', key: 'gone' } })).rejects.toMatchObject({ notice: { code: 'account.unknown' } })
    expect(saved).toEqual([])
  })

  it('saves an account folder only that machine has, not one of another machine (BTN-2617)', async () => {
    const { ctx, saved } = hub()
    const account = { provider: 'claude', key: 'only-srv' }
    await saveRunLevel(ctx, 'srv', null, { profile: null, account })
    await expect(saveRunLevel(ctx, 'away', null, { profile: null, account })).rejects.toMatchObject({ notice: { code: 'account.unknown' } })
    await expect(saveRunLevel(ctx, 'srv', null, { profile: null, account: { provider: 'codex', key: 'only-srv' } })).rejects.toMatchObject({ notice: { code: 'account.unknown' } })
    expect(saved).toEqual([['srv', null, { profile: null, account }]])
  })

  it('says by machine and project why a connected machine elsewhere takes none of its tasks', () => {
    const mismatch = notice('chain.profileAgent', PAIR)
    const { ctx } = hub({ pc: mismatch, srv: mismatch, away: mismatch })
    expect(runLevelsView(ctx)).toEqual({
      runLevels: { srv: { own: { profile: 'opus', account: null }, projects: {} } },
      runBlocks: { srv: { p: notice('machines.profileAgent', { ...PAIR, machine: 'srv', name: 'Home server' }) } },
    })
    expect(runLevelsView(hub({ srv: notice('account.signedOut', { account: 'Work' }) }).ctx).runBlocks).toEqual({})
  })

  it("marks a project's settings while a machine of its list has a level", () => {
    expect(hubRunSettings(hub({}, true).ctx, 'p').varies).toBe(true)
    expect(hubRunSettings(hub().ctx, 'p')).not.toHaveProperty('varies')
  })
})
