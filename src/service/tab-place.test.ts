import { describe, expect, it } from 'vitest'
import type { TabTarget } from '../browser/live.js'
import type { LaunchEntry } from '../chain/model.js'
import { API_VERSION } from '../link/protocol.js'
import type { MachineAbout } from '../link/view.js'
import { sessionPlace, tabOfSession, tabPlace, type TabPlaceDeps } from './tab-place.js'

const CHAT = 'chat-0123456789ab'
const launch = (sessionId: string, task: string): LaunchEntry => ({ at: '2026-12-22T10:00:00.000Z', project: 'p1', task, sessionId })

function bench(over: Partial<TabPlaceDeps> = {}) {
  const opened: Array<{ where: string; tab: TabTarget }> = []
  const open = (where: string) => async (tab: TabTarget) => {
    opened.push({ where, tab })
    return { input: () => {}, upload: async () => '', choose: async () => {}, close: () => {} }
  }
  const deps: TabPlaceDeps = {
    launches: [launch('s1', 'ABC-1'), launch('s2', 'ABC-2')],
    sessions: () => [{ task: CHAT, sessionId: 's3' }, { task: 'ABC-9', sessionId: 'stranger' }],
    chatProject: async (sessionId) => (sessionId === 's3' ? 'p2' : undefined),
    closed: async (_, task) => task === 'ABC-2',
    own: () => 'hub',
    machineOf: async () => 'hub',
    watchOwn: open('hub'),
    inApp: (_machine, { name }) => name === 'taken',
    fromApp: (_machine, tab, viewer) => (viewer === 'phone' ? { app: 'a1', open: () => open('app a1')(tab) } : undefined),
    elsewhere: {
      connected: (machine) => machine === 'laptop',
      record: async (machine) => ({ name: `name of ${machine}`, about: { api: machine === 'old' ? API_VERSION - 1 : API_VERSION } as MachineAbout }),
      watchTab: (machine, tab) => open(machine)(tab),
    },
    ...over,
  }
  const sink = { frame: async () => {}, files: () => {}, page: () => {}, ended: () => {} }
  return { deps, opened, sink }
}
const refused = (code: string, params: object = {}) => ({ notice: { code, params } })

describe('tabPlace', () => {
  it("opens the tab of a task's session on the hub's own machine", async () => {
    const { deps, opened, sink } = bench()
    await (await tabPlace(deps, 's1', 'main')).open(sink)
    expect(opened).toEqual([{ where: 'hub', tab: { project: 'p1', task: 'ABC-1', name: 'main' } }])
  })

  it("opens the tab of a project chat's session under its chat", async () => {
    const { deps, opened, sink } = bench()
    await (await tabPlace(deps, 's3', 'main')).open(sink)
    expect(opened).toEqual([{ where: 'hub', tab: { project: 'p2', chat: CHAT, name: 'main' } }])
  })

  it('opens the tab on the connected machine of the session', async () => {
    const { deps, opened, sink } = bench({ machineOf: async () => 'laptop' })
    await (await tabPlace(deps, 's1', 'main')).open(sink)
    expect(opened.map(({ where }) => where)).toEqual(['laptop'])
  })

  it('opens a tab that stands in the desktop app from there, and says so', async () => {
    const { deps, opened, sink } = bench()
    const place = await tabPlace(deps, 's1', 'taken', 'phone')
    expect(place).toMatchObject({ name: 'taken', app: true })
    await place.open(sink)
    expect(opened).toEqual([{ where: 'app a1', tab: { project: 'p1', task: 'ABC-1', name: 'taken' } }])
    expect(place.key).not.toBe((await tabPlace({ ...deps, inApp: () => false }, 's1', 'taken', 'phone')).key)
  })

  it('says that a tab stands in the app where it is not for this device, or the app cannot show it', async () => {
    await expect(tabPlace(bench().deps, 's1', 'taken', 'colleague')).rejects.toMatchObject(refused('browser.inApp', { name: 'taken' }))
  })

  it('gives one key to one tab and another to another tab, task or machine', async () => {
    const key = async (session: string, name: string, machine = 'hub') => (await tabPlace(bench({ machineOf: async () => machine }).deps, session, name)).key
    expect(await key('s1', 'main')).toBe(await key('s1', 'main'))
    expect(new Set([await key('s1', 'main'), await key('s1', 'two'), await key('s3', 'main'), await key('s1', 'main', 'laptop')]).size).toBe(4)
  })

  it('refuses a session Even Keel did not start and one of a closed task', async () => {
    const { deps, opened } = bench()
    await expect(tabPlace(deps, 'stranger', 'main')).rejects.toMatchObject(refused('browser.noSession'))
    await expect(tabPlace(deps, 'nobody', 'main')).rejects.toMatchObject(refused('browser.noSession'))
    await expect(tabPlace(deps, 's2', 'main')).rejects.toMatchObject(refused('answer.closed', { task: 'ABC-2' }))
    expect(opened).toEqual([])
  })

  it('names a machine of another build and one that is away, instead of waiting for it', async () => {
    await expect(tabPlace(bench({ machineOf: async () => 'old' }).deps, 's1', 'main')).rejects.toMatchObject(refused('browser.machineOld', { name: 'name of old' }))
    await expect(tabPlace(bench({ machineOf: async () => 'away' }).deps, 's1', 'main')).rejects.toMatchObject(refused('browser.machineOffline', { name: 'name of away' }))
  })
})

describe('sessionPlace', () => {
  it("names the machine of the session and the tab there, opening nothing", async () => {
    const { deps, opened } = bench({ machineOf: async (session) => (session === 's1' ? 'laptop' : undefined) })
    expect(await sessionPlace(deps, 's1', 'main')).toEqual({ machine: 'laptop', tab: { project: 'p1', task: 'ABC-1', name: 'main' } })
    expect(await sessionPlace(deps, 's3', '')).toEqual({ machine: 'hub', tab: { project: 'p2', chat: CHAT, name: '' } })
    expect(opened).toEqual([])
  })

  it('names the tab of a machine that is away, asking nothing that waits for it (BTN-2623)', async () => {
    // Whether the task is closed is a question to its machine.
    const { deps } = bench({ machineOf: async () => 'away', closed: () => new Promise(() => {}) })
    expect(await tabOfSession(deps, 's1', 'main')).toEqual({ machine: 'away', tab: { project: 'p1', task: 'ABC-1', name: 'main' } })
    await expect(tabOfSession(deps, 'nobody', 'main')).rejects.toMatchObject(refused('browser.noSession'))
  })

  it('refuses what a tab to watch is refused', async () => {
    await expect(sessionPlace(bench().deps, 's2', 'main')).rejects.toMatchObject(refused('answer.closed', { task: 'ABC-2' }))
    await expect(sessionPlace(bench({ machineOf: async () => 'away' }).deps, 's1', 'main')).rejects.toMatchObject(refused('browser.machineOffline', { name: 'name of away' }))
  })
})
