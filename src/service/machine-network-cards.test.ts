import { PGlite } from '@electric-sql/pglite'
import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountView } from '../account/model.js'
import { DatabaseHubStore } from '../link/hub-store.js'
import { hubIdentity } from '../link/identity.js'
import { MemoryMachineStore } from '../link/link.fixture.js'
import { MachineEnd } from '../link/machine.js'
import { httpsTransport, joinHub } from '../link/machine-transport.js'
import { isRefusal, parseToken, type MachineAbout } from '../link/protocol.js'
import { RunLevelStore } from '../link/run-levels.js'
import type { HubBrief } from '../machine/brief.js'
import { patchOf, type FactsPatch, type MachineFacts } from '../machine/facts.js'
import { DONE_EVENT, FACTS_EVENT } from '../machine/runner.js'
import { fixture } from '../storage/database.fixture.js'
import { machineCards } from './machine-cards.js'
import { MachineNetwork, type NetworkPeers } from './machine-network.js'

const OWN = '88888888-8888-4888-8888-888888888888'
const ABOUT: MachineAbout = { host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: {}, gitUser: true, root: '/home/example/projects' }

const freePort = () => new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

const entry = (key: string) => ({ key, agent: 'claude', name: null, status: { loggedIn: true, email: `${key}@example.com` }, needsLogin: false, sessions: [], projects: [], removing: false, usage: { state: 'ok', reason: null, since: null } })

const FACTS = {
  sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: { john: null, jane: null },
  panel: { active: 'john', accounts: [entry('john'), entry('jane')], login: null, loginBlock: null, apps: [{ app: 'vscode', account: 'john' }], pool: [], missing: [] },
} as unknown as MachineFacts

describe("the page's word of a machine's accounts (EKR-232)", { timeout: 60_000 }, () => {
  const closing: Array<() => Promise<void>> = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  /** A machine on the link whose commands change its panel, posted before the command's answer as `MachineRunner` does. */
  const connected = async () => {
    const db = await PGlite.create()
    await db.exec(fixture(85))
    let events = 0
    let address: string | null = null
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: () => ({ config: { projects: {} } }) as unknown as HubBrief,
      changed: () => {},
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const network = new MachineNetwork({
      db, peers, store: new DatabaseHubStore(db), levels: new RunLevelStore(db), certificate: () => hubIdentity(db), own: () => OWN,
      address: () => address, saveAddress: (next) => void (address = next), port: await freePort(), repoOf: () => undefined,
      allowedHosts: () => [], serviceHost: '0.0.0.0', version: '0.4.0', changed: () => void (events += 1), log: () => {},
    })
    closing.push(async () => {
      await network.close()
      await db.close()
    })
    address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    let facts = FACTS
    let rev = 1
    const commands: string[] = []
    const post = async (next: MachineFacts) => {
      const patch: FactsPatch | undefined = patchOf(facts, next)
      facts = next
      if (patch !== undefined) await end.emit(FACTS_EVENT, { boot: 'boot-1', rev: ++rev, patch })
    }
    const panel = (change: (panel: AccountView) => AccountView) => post({ ...facts, panel: change(facts.panel!) })
    const removing = (key: string, on: boolean) =>
      panel((was) => ({ ...was, accounts: was.accounts.map((each) => (each.key === key ? { ...each, removing: on } : each)) }))
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store: new MemoryMachineStore(),
      snapshot: () => ({ boot: 'boot-1', rev, facts }),
      command: async (command) => {
        const args = (command.payload as { args?: string[] } | null)?.args ?? []
        if (command.type.startsWith('account.')) commands.push(command.type)
        if (command.type === 'account.switchApp') await panel((was) => ({ ...was, apps: [{ ...was.apps[0]!, account: args[1]! }] }))
        if (command.type === 'account.remove') await removing(args[0]!, true)
        if (command.type === 'account.keep') await removing(args[0]!, false)
        await end.emit(DONE_EVENT, { seq: command.seq, value: null })
      },
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()
    await expect.poll(() => network.remote(joined.machine)?.facts()?.panel?.active, { timeout: 10_000 }).toBe('john')
    // The connection's own events are over once the machines were read anew.
    let settled = -1
    await expect.poll(() => {
      const still = settled === events
      settled = events
      return still
    }, { timeout: 10_000, interval: 200 }).toBe(true)
    const card = async () => (await machineCards({
      own: () => OWN, records: () => network.records(), online: (machine) => network.connected(machine), offlineSince: () => undefined, colors: () => ({}),
      tooLarge: () => undefined, held: () => undefined, folders: async () => [], mirror: (machine) => network.remote(machine),
      ownAccounts: () => ({ accounts: [], active: '' }), ownGit: () => null, version: '0.4.0', now: () => Date.now(),
    })).find((each) => each.id === joined.machine)!
    return { network, machine: joined.machine, end, post, panel, facts: () => facts, events: () => events, card, commands }
  }

  it('asks a machine to move its OpenCode, and names one whose build cannot', async () => {
    const { machine, network, panel, commands } = await connected()

    await panel((was) => ({ ...was, clis: { opencode: '1.18.8' } }))
    await expect.poll(() => network.remote(machine)?.facts()?.panel?.clis?.opencode).toBe('1.18.8')
    await expect(network.moveOpenCode(machine)).rejects.toThrow(/Update Even Keel on machine Example laptop first/)
    expect(commands).toEqual([])

    await panel((was) => ({ ...was, openCodeMove: { version: '1.18.8', commands: [], state: 'ready', output: '' } }))
    await expect.poll(() => network.remote(machine)?.facts()?.panel?.openCodeMove?.state).toBe('ready')
    await network.moveOpenCode(machine)
    expect(commands).toEqual(['account.moveOpenCode'])
  })

  it("tells the page once VS Code moved to another account, a removal began or was called off, and the card carries it", async () => {
    const { network, machine, events, card } = await connected()
    const accounts = await network.accountsOf(machine)

    let before = events()
    await accounts.switchApp('vscode', 'jane')
    expect(events()).toBe(before + 1)
    expect((await card()).apps).toEqual([{ app: 'vscode', account: 'jane' }])

    before = events()
    await accounts.remove('jane')
    expect(events()).toBe(before + 1)
    expect((await card()).accounts.map((each) => [each.key, each.removing])).toEqual([['john', undefined], ['jane', true]])

    before = events()
    await accounts.keep('jane')
    expect(events()).toBe(before + 1)
    expect((await card()).accounts.some((each) => each.removing)).toBe(false)
  })

  it("tells the page of a switch made on the machine itself, and of no facts the card's accounts do not show", async () => {
    const { machine, network, end, post, panel, facts, events } = await connected()
    const before = events()
    await post({ ...facts(), limits: { ...facts().limits, john: { updatedAt: '2026-12-22T10:00:00.000Z' } as unknown as MachineFacts['limits'][string] } })
    await panel((was) => ({ ...was, accounts: was.accounts.map((each) => ({ ...each, usage: { state: 'waiting', reason: null, since: null } })) }))
    await end.flushed()
    await expect.poll(() => network.remote(machine)?.facts()?.panel?.accounts[0]?.usage.state).toBe('waiting')
    expect(events()).toBe(before)

    await panel((was) => ({ ...was, apps: [{ ...was.apps[0]!, account: 'jane' }] }))
    await expect.poll(events).toBe(before + 1)
  })
})
