import { PGlite } from '@electric-sql/pglite'
import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { MACHINE_PALETTE } from '../link/colors.js'
import { DatabaseHubStore } from '../link/hub-store.js'
import { hubIdentity } from '../link/identity.js'
import { MemoryMachineStore } from '../link/link.fixture.js'
import { MachineEnd, type FolderOwner } from '../link/machine.js'
import { httpsTransport, joinHub } from '../link/machine-transport.js'
import { API_VERSION, ASSIGN_COMMAND, MAX_BODY_BYTES, isRefusal, parseToken, type MachineAbout, type NumberedCommand } from '../link/protocol.js'
import { RunLevelStore } from '../link/run-levels.js'
import type { MachineProjectSettings } from '../link/view.js'
import { LIMITS_PLAN_COMMAND } from '../limits/polls.js'
import { BRIEF_COMMAND, type HubBrief } from '../machine/brief.js'
import { SELECTION_EVENT } from '../machine/config.js'
import { CLONE_PROGRESS_EVENT } from '../machine/services.js'
import { DONE_EVENT, type FactsSnapshot } from '../machine/runner.js'
import { MAX_KEEP_WARM_HOURS } from '../sessions/keepwarm.js'
import type { Mail } from '../sessions/mail.js'
import { saveMailboxChange } from '../sessions/mailbox-store.js'
import { saveWarmPing, type WarmPing } from '../sessions/warm-pings.js'
import { saveSessionWindows } from '../storage/context-windows.js'
import { ABC, fixture } from '../storage/database.fixture.js'
import { KEPT_WRITE_EVENT, type KeptWrite } from '../taskmcp/machine.js'
import { folderUnder, MachineNetwork, type MachineNetworkOptions, type NetworkPeers } from './machine-network.js'

const OWN = '88888888-8888-4888-8888-888888888888'
const ABOUT: MachineAbout = { host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: {}, gitUser: true, root: '/home/example/projects' }

const until = async (holds: () => boolean, what: string) => {
  for (let waited = 0; !holds(); waited += 10) {
    if (waited > 10_000) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const freePort = () => new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

describe("the hub's door for machines", { timeout: 60_000 }, () => {
  const closing: Array<() => Promise<void>> = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  const started = async (peers?: NetworkPeers, log: (line: string) => void = () => {}, takeOverOwn?: (project: string, owner: string) => Promise<void>, inContainer = false, extra: Partial<MachineNetworkOptions> = {}) => {
    const db = await PGlite.create()
    await db.exec(fixture(85))
    const settings = { address: null as string | null }
    const changes: number[] = []
    const counted: number[] = []
    const levels = new RunLevelStore(db)
    const network = new MachineNetwork({
      poolCounted: () => void counted.push(1),
      ...extra,
      ...(peers === undefined ? {} : { peers }),
      ...(takeOverOwn === undefined ? {} : { takeOverOwn }),
      db,
      store: new DatabaseHubStore(db),
      levels,
      certificate: () => hubIdentity(db),
      own: () => OWN,
      address: () => settings.address,
      saveAddress: (address) => void (settings.address = address),
      port: await freePort(),
      repoOf: (project) => (project === ABC ? 'D:\\repos\\example' : undefined),
      allowedHosts: () => ['box.example.com'],
      serviceHost: '0.0.0.0',
      inContainer,
      version: '0.4.0',
      changed: () => void changes.push(1),
      projectSettings: (project) => (project === ABC ? { beforeStart: [], check: [], afterGreen: ['npm run deploy'] } : undefined),
      servers: (project) => (project === ABC ? [{ package: 'files', server: 'files', command: 'files-mcp', args: [] }] : []),
      hubAccount: (key) => (key === 'hub-folder' ? { account: 'uuid-1', email: 'john.doe@example.com' } : undefined),
      hubLongToken: (key) => ({
        'hub-token': { token: 'sk-ant-oat01-hub-hub-hub-hub-hub-hub', sameAs: 'hub-folder' },
        'bare-token': { token: 'sk-ant-oat01-bare-bare-bare-bare-bare' },
        'told-token': { token: 'sk-ant-oat01-told-told-told-told-told', account: { account: 'uuid-2', email: 'jane.roe@example.com' } },
        // Its picked folder is signed in to another account since (BTN-2739).
        'moved-token': { token: 'sk-ant-oat01-moved-moved-moved-moved', sameAs: 'hub-folder', account: { account: 'uuid-3', email: 'jim.poe@example.com' } },
      } as Record<string, { token: string; sameAs?: string; account?: { account: string; email: string | null } }>)[key],
      log,
    })
    closing.push(async () => {
      await network.close()
      await db.close()
    })
    return { db, network, settings, changes, counted, levels }
  }

  it('names a project folder inside the machine folder of projects the way the machine writes paths', () => {
    expect(folderUnder('/home/example/projects', 'D:\\repos\\example')).toBe('/home/example/projects/example')
    expect(folderUnder('C:\\projects', '/srv/repos/example/')).toBe('C:\\projects\\example')
  })

  it('offers no network card of a hub in a container: those addresses are the container\'s, not the Docker host\'s', async () => {
    const { network } = await started(undefined, undefined, undefined, true)
    expect(network.addresses()).toEqual([{ address: 'box.example.com', from: 'allowedHosts' }])
  })

  it('compares the build of a machine refused for its API version, which sends no snapshot (BTN-2834)', async () => {
    const seen: Array<{ machine: string; about: MachineAbout }> = []
    const { network } = await started(undefined, undefined, undefined, false, { seen: (machine, about) => void seen.push({ machine, about }) })
    const { machine, secret } = await network.hub.admit()
    const joined = await network.hub.join(`Bearer ${machine}.${secret}`, { api: API_VERSION, about: ABOUT })
    if (isRefusal(joined)) throw new Error(joined.refused)
    const follow = { to: '0.4.0', stuck: 'manual' as const }
    const hello = { api: API_VERSION - 1, host: 'example-laptop', lastCommand: 0, about: { ...ABOUT, follow } }
    await network.hub.open(`Bearer ${machine}.${joined.secret}`, hello, { send: () => {}, close: () => {} })
    expect(seen.map((each) => [each.machine, each.about.api, each.about.follow])).toEqual([[machine, API_VERSION - 1, follow]])
  })

  it('listens only while the address is set, and a machine joins, reports itself and gets a project inside its root', async () => {
    const { db, network, settings } = await started()
    await expect(network.invite('Example laptop')).rejects.toThrow(/Hub address for machines/)
    expect(network.addresses()).toContainEqual({ address: 'box.example.com', from: 'allowedHosts' })
    expect(network.addresses().some((choice) => choice.address.startsWith('127.') || choice.from === 'service')).toBe(false)

    settings.address = '127.0.0.1'
    await network.apply()
    const invite = await network.invite('Example laptop')
    const string = parseToken(invite.line)!
    expect(new URL(string.hub).hostname).toBe('127.0.0.1')
    expect(invite.command).toBe(`npx even-keel@0.4.0 install --machine ${invite.line}`)
    expect(invite.docker).toEqual({ env: 'EVEN_KEEL_IMAGE_TAG=0.4.0', join: `docker compose run --rm machine even-keel join ${invite.line}` })
    const joined = await joinHub(string, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)

    const listed = await network.list()
    expect(listed.map((machine) => machine.id)).not.toContain(OWN)
    expect(listed.find((machine) => machine.id === string.machine)).toMatchObject({ name: 'Example laptop', about: ABOUT, inviteExpires: null, online: false, projects: [] })

    await expect(network.attach(OWN, [ABC])).rejects.toThrow(/no such machine/)
    await expect(network.attach(string.machine, ['no-such-project'])).rejects.toThrow(/no such project/)
    await network.attach(string.machine, [ABC])
    expect((await network.list()).find((machine) => machine.id === string.machine)?.projects).toEqual([ABC])
    const { rows } = await db.query<{ command: string }>('select command from machine_commands where machine_id = $1', [string.machine])
    expect(rows.map((row) => JSON.parse(row.command))).toEqual([{ type: ASSIGN_COMMAND, project: ABC, folder: '/home/example/projects/example' }])

    const pending = parseToken((await network.invite('Pending')).line)!
    await expect(network.attach(pending.machine, [ABC])).rejects.toThrow(/has not joined yet/)
    await network.revoke(string.machine)
    expect((await network.list()).find((machine) => machine.id === string.machine)?.revokedAt).not.toBeNull()

    settings.address = null
    await network.apply()
    await expect(joinHub(pending, ABOUT, 2_000)).rejects.toThrow()
  })

  it("gives each machine its own colour or the palette's, and names the folders of its pool (BTN-1272)", async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { network } = await started()
    await network.refresh()
    expect(network.colors()).toEqual({ [OWN]: '#6f8f7f', [LAPTOP]: MACHINE_PALETTE[1] })
    await network.setColor(LAPTOP, ' #8A8F5C ')
    await network.setColor(OWN, '#123456')
    expect(network.colors()).toEqual({ [OWN]: '#123456', [LAPTOP]: '#8a8f5c' })
    expect(network.paletteColors()).toEqual({ [OWN]: MACHINE_PALETTE[0], [LAPTOP]: MACHINE_PALETTE[1] })
    await network.setColor(OWN, null)
    expect(network.colors()[OWN]).toBe(MACHINE_PALETTE[0])
    await expect(network.setColor(LAPTOP, 'teal')).rejects.toMatchObject({ notice: { code: 'request.required' } })

    expect(await network.foldersOf(OWN)).toEqual([{ project: ABC, folder: 'D:\\repos\\example', enabled: true }])
    expect(await network.foldersOf(LAPTOP)).toEqual([{ project: ABC, folder: '/home/example/work/abc', enabled: false }])
  })

  it('leaves the folder of a project removed from the settings out, its row kept (BTN-2410)', async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { db, network } = await started()
    await db.query("insert into project_machines (project_id, machine_id, folder) values ('removed-project', $1, '/home/example/work/removed')", [LAPTOP])
    expect((await network.foldersOf(LAPTOP)).map(({ project }) => project)).toEqual([ABC])
    expect((await db.query("select folder from project_machines where project_id = 'removed-project'")).rows).toEqual([{ folder: '/home/example/work/removed' }])
  })

  it("names the projects' folders on the machines elsewhere without a query, off the link and after a revoke too (EKR-260)", async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { db, network } = await started()
    expect(network.projectFolders()).toEqual([])
    await network.refresh()
    expect(network.connected(LAPTOP)).toBe(false)
    expect(network.projectFolders()).toEqual([{ machine: LAPTOP, project: ABC, folder: '/home/example/work/abc' }])
    await db.query('update project_machines set folder = null where machine_id = $1', [LAPTOP])
    await db.query('update machines set about = $2, revoked_at = 1 where id = $1', [LAPTOP, JSON.stringify(ABOUT)])
    await network.refresh()
    expect(network.projectFolders()).toEqual([{ machine: LAPTOP, project: ABC, folder: '/home/example/projects/example' }])
  })

  it("keeps the address the window issues a string with, and names a machine issued without a name by its host at the join", async () => {
    const { network, settings } = await started()
    const invite = await network.invite('  ', '127.0.0.1')
    expect(settings.address).toBe('127.0.0.1')
    const string = parseToken(invite.line)!
    expect(new URL(string.hub).hostname).toBe('127.0.0.1')
    expect((await network.list()).find((machine) => machine.id === string.machine)?.name).toBe('')
    const joined = await joinHub(string, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    expect((await network.list()).find((machine) => machine.id === string.machine)?.name).toBe('example-laptop')

    const named = parseToken((await network.invite('Example desktop', '127.0.0.1')).line)!
    await joinHub(named, ABOUT, 5_000)
    expect((await network.list()).find((machine) => machine.id === named.machine)?.name).toBe('Example desktop')
  })

  it('tells the live machines apart from those it ever had: the own one and the joined ones not revoked (BTN-1552)', async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { db, network } = await started()
    await network.refresh()
    expect(Object.keys(network.names()).sort()).toEqual([OWN, LAPTOP].sort())
    expect(network.live()).toEqual([OWN])

    await db.query('update machines set joined_at = 1794653000000, invite_expires = null where id = $1', [LAPTOP])
    await network.refresh()
    expect(network.live()).toEqual([OWN, LAPTOP])

    expect(network.revokedAt()).toEqual({})
    await network.revoke(LAPTOP)
    expect(network.live()).toEqual([OWN])
    expect(Object.keys(network.names())).toContain(LAPTOP)
    expect(Object.keys(network.revokedAt())).toEqual([LAPTOP])
    expect(network.revokedAt()[LAPTOP]).toBeGreaterThan(0)
  })

  it("counts the project's machines for its width: every one of its list, turned on or off, the revoked ones apart (BTN-1571)", async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { db, network, counted } = await started()
    expect(network.machinesIn(ABC)).toBeUndefined()
    await network.refresh()
    // The sample's laptop never joined: the own machine alone.
    expect(network.machinesIn(ABC)).toBe(1)
    expect(network.machinesIn('no-machines-named')).toBe(1)

    await db.query('update machines set joined_at = 1794653000000, invite_expires = null where id = $1', [LAPTOP])
    await network.refresh()
    // The laptop is turned off in the pool and counts all the same.
    expect(network.poolOf(ABC)).toEqual([OWN])
    expect(network.machinesIn(ABC)).toBe(2)
    expect(counted.length).toBe(2)

    await network.revoke(LAPTOP)
    expect(network.machinesIn(ABC)).toBe(1)
    expect(counted.length).toBe(3)
  })

  it("leaves a revoked machine out of the project's pool, its row turned on all the same (BTN-1848)", async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { db, network } = await started()
    await db.query('update machines set joined_at = 1794653000000, invite_expires = null where id = $1', [LAPTOP])
    await db.query('update project_machines set enabled = true where project_id = $1 and machine_id = $2', [ABC, LAPTOP])
    await network.refresh()
    expect(network.poolOf(ABC)).toEqual([OWN, LAPTOP])

    await network.revoke(LAPTOP)
    expect(network.poolOf(ABC)).toEqual([OWN])
    await network.refresh()
    expect(network.poolOf(ABC)).toEqual([OWN])
  })

  it('keeps the launch levels of a machine elsewhere, of the projects of its list, until it is revoked (BTN-2106)', async () => {
    const LAPTOP = '99999999-9999-4999-8999-999999999999'
    const { db, network, changes, levels } = await started()
    await db.query('update machines set joined_at = 1794653000000, invite_expires = null where id = $1', [LAPTOP])
    await network.refresh()
    const own = { profile: 'opus', account: null }
    const there = { profile: null, account: { provider: 'codex', key: 'codex' } }
    await expect(network.setLevel(OWN, null, own)).rejects.toMatchObject({ notice: { code: 'pool.ownMachine' } })
    await expect(network.setLevel(LAPTOP, 'no-such-project', own)).rejects.toMatchObject({ notice: { code: 'machines.unknownProject' } })
    expect(levels.all()).toEqual({})

    const before = changes.length
    await network.setLevel(LAPTOP, null, own)
    await network.setLevel(LAPTOP, ABC, there)
    expect(changes.length).toBe(before + 2)
    expect(levels.all()).toEqual({ [LAPTOP]: { own, projects: { [ABC]: there } } })
    // The laptop is turned off in the project: its level counts all the same.
    expect(network.listedOf(ABC)).toEqual([OWN, LAPTOP])

    await db.query('delete from project_machines where machine_id = $1', [LAPTOP])
    await network.refresh()
    expect(levels.all()).toEqual({ [LAPTOP]: { own, projects: {} } })
    await expect(network.setLevel(LAPTOP, ABC, there)).rejects.toMatchObject({ notice: { code: 'pool.notInPool' } })
    await network.revoke(LAPTOP)
    expect(levels.all()).toEqual({})
  })

  it('gives the machine the colour the window picked with its string', async () => {
    const { network } = await started()
    await expect(network.invite('Example desktop', '127.0.0.1', 'teal')).rejects.toThrow()
    const invite = await network.invite('Example desktop', '127.0.0.1', '#A08060')
    expect(network.colors()[invite.machine]).toBe('#a08060')
  })

  it('issues a string without the fingerprint for a hub behind a proxy that ends TLS, at the port 443 unless the address names one (BTN-1286)', async () => {
    const { db, network } = await started()
    const pinned = parseToken((await network.invite('Example desktop', 'hub.example.com')).line)!
    expect(pinned.fingerprint).toBe((await hubIdentity(db)).fingerprint)
    expect(new URL(pinned.hub).port).not.toBe('')

    const proxied = parseToken((await network.invite('Example desktop', 'hub.example.com', undefined, true)).line)!
    expect(proxied).toMatchObject({ hub: 'https://hub.example.com', fingerprint: '' })
    const ported = parseToken((await network.invite('Example desktop', 'hub.example.com:8443', undefined, true)).line)!
    expect(ported).toMatchObject({ hub: 'https://hub.example.com:8443', fingerprint: '' })
  })

  it('shows a folder another machine holds, frees the mark of a machine it revoked, and takes a folder over only from the machine shown', async () => {
    const owned: [string, string][] = []
    const { db, network, settings } = await started(undefined, () => {}, async (project, owner) => void owned.push([project, owner]))
    settings.address = '127.0.0.1'
    await network.apply()
    const join = async (name: string) => {
      const joined = await joinHub(parseToken((await network.invite(name)).line)!, ABOUT, 5_000)
      if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
      return joined.machine
    }
    const laptop = await join('Example laptop')
    const desktop = await join('Example desktop')
    await network.attach(laptop, [ABC])

    expect(await network.holds(laptop, ABC, { machine: desktop, name: 'desktop-host' })).toBe(false)
    expect(await network.holds(laptop, 'project-2', { machine: 'machine-elsewhere', name: 'other-host' })).toBe(false)
    expect((await network.list()).find((machine) => machine.id === laptop)?.taken).toEqual([
      { project: ABC, machine: desktop, name: 'Example desktop' },
      { project: 'project-2', machine: 'machine-elsewhere', name: 'other-host' },
    ])

    await expect(network.takeOver(laptop, ABC, 'machine-elsewhere')).rejects.toThrow(/nothing to take over/)
    await network.takeOver(laptop, ABC, desktop)
    const { rows } = await db.query<{ command: string }>('select command from machine_commands where machine_id = $1 order by seq', [laptop])
    expect(JSON.parse(rows.at(-1)!.command)).toEqual({ type: ASSIGN_COMMAND, project: ABC, folder: '/home/example/projects/example', payload: { takeOver: desktop } })
    expect((await network.list()).find((machine) => machine.id === laptop)?.taken.map((taken) => taken.project)).toEqual(['project-2'])
    await expect(network.takeOver(laptop, ABC, desktop)).rejects.toThrow(/nothing to take over/)

    await network.revoke(desktop)
    expect(await network.holds(laptop, ABC, { machine: desktop, name: 'desktop-host' })).toBe(true)
    expect(await network.holds(OWN, ABC, { machine: laptop, name: 'laptop-host' })).toBe(false)
    await network.takeOver(OWN, ABC, laptop)
    expect(owned).toEqual([[ABC, laptop]])
  })

  it('tells a machine whose folder has the mark of a machine revoked here to take it over, and the machine goes on posting (BTN-1555)', async () => {
    const lines: string[] = []
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: (line) => lines.push(line) }),
      brief: () => ({ config: { projects: {} } }) as unknown as HubBrief,
      changed: () => {},
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const { network, settings } = await started(peers, (line) => lines.push(line))
    settings.address = '127.0.0.1'
    await network.apply()
    const join = async (name: string) => {
      const joined = await joinHub(parseToken((await network.invite(name)).line)!, ABOUT, 5_000)
      if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
      return joined
    }
    const laptop = await join('Example laptop')
    const moved = await join('Example old desktop')
    await network.attach(laptop.machine, [ABC])
    await network.revoke(moved.machine)

    // The folder still has the mark the machine left before it moved and was revoked.
    const folder = '/home/example/projects/example'
    const held = new Map<string, FolderOwner>([[folder, { machine: moved.machine, name: 'old-desktop' }]])
    const store = new MemoryMachineStore()
    store.rootFolders = ['/home/example/projects']
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(laptop, { log: () => {}, timeoutMs: 5_000 }),
      store,
      marks: {
        claim: async (path, takeOver) => {
          const owner = held.get(path)
          if (owner !== undefined && owner.machine !== laptop.machine && owner.machine !== takeOver) return owner
          held.set(path, { machine: laptop.machine, name: 'example-laptop' })
          return undefined
        },
        release: async () => {},
      },
      snapshot: () => ({ boot: 'boot-1', rev: 1, facts: { sessionsRead: false, tasks: {}, sessions: {} } }),
      command: async (command) => void (await end.emit(DONE_EVENT, { seq: command.seq, value: null })),
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()

    await until(() => held.get(folder)?.machine === laptop.machine, 'the folder taken over')
    expect(lines.some((line) => line.includes('revoked here: it is taken over'))).toBe(true)
    await end.flushed()
    await end.emit(SELECTION_EVENT, { kind: 'cli', provider: 'claude', value: 'system' })
    await end.flushed()
    await until(() => lines.some((line) => line.includes('chose cli system for claude')), 'the next event taken')
  })

  it("keeps a machine elsewhere in its own mirror, briefs it on its pool's folders and carries its limits, writes and choices", async () => {
    const briefed: Record<string, string>[] = []
    const connected: string[] = []
    const writes: [string, KeptWrite][] = []
    const lines: string[] = []
    let steered = 0
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: (line) => lines.push(line) }),
      brief: (folders) => {
        briefed.push(folders)
        return { config: { projects: folders } } as unknown as HubBrief
      },
      changed: () => void (steered += 1),
      connected: (machine) => void connected.push(machine),
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async (machine, write) => void writes.push([machine, write]),
    }
    const { network, settings } = await started(peers, (line) => lines.push(line))
    settings.address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    await network.attach(joined.machine, [ABC])

    const ran: NumberedCommand[] = []
    const snapshot: FactsSnapshot = {
      boot: 'boot-1',
      rev: 1,
      facts: {
        sessionsRead: false, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {},
        sessions: { 's-1': { task: 'ABC-5', sessionId: 's-1', copyOf: 's-0', lamp: 'waiting' } },
        limits: { '/home/example/.claude': null },
        identities: { '/home/example/.claude': { account: 'account-1', email: 'john.doe@example.com', polls: true } },
      } as unknown as FactsSnapshot['facts'],
    }
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store: new MemoryMachineStore(),
      snapshot: () => snapshot,
      command: async (command) => {
        ran.push(command)
        if (command.type !== ASSIGN_COMMAND) await end.emit(DONE_EVENT, { seq: command.seq, value: null })
      },
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()

    await until(() => ran.some((command) => command.type === BRIEF_COMMAND), 'the brief')
    expect(briefed.at(-1)).toEqual({ [ABC]: '/home/example/projects/example' })
    expect(connected).toEqual([joined.machine])
    expect(steered).toBeGreaterThan(0)
    expect(network.remote(OWN)).toBeUndefined()
    expect(network.remote(joined.machine)?.facts()?.accountsRead).toBe(true)
    expect(network.accounts()).toEqual([{ machine: joined.machine, online: true, identities: snapshot.facts.identities, limits: snapshot.facts.limits }])
    // The page's state reads the sessions of the machine elsewhere from its mirror (BTN-1314).
    expect(network.pages().flatMap((page) => page.sessions()).map((view) => [view.task, view.lamp])).toEqual([['ABC-5', 'waiting']])
    // The pictures of the session a resume copied are read where its copy runs (EKR-238).
    expect(['s-1', 's-0', 's-9'].map((id) => network.holderOf(id))).toEqual([joined.machine, joined.machine, undefined])

    await network.tellLimits(joined.machine, { skip: [] })
    expect(ran.find((command) => command.type === LIMITS_PLAN_COMMAND)?.payload).toEqual({ skip: [] })
    await expect(network.tellLimits(OWN, { skip: [] })).rejects.toThrow(/no mirror/)

    // An unchanged brief is not sent again.
    const briefs = ran.filter((command) => command.type === BRIEF_COMMAND).length
    await network.catchUp()
    expect(ran.filter((command) => command.type === BRIEF_COMMAND)).toHaveLength(briefs)

    const write: KeptWrite = { path: `/tasks/${ABC}`, message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'task_comment' } } as KeptWrite['message'] }
    await end.emit(KEPT_WRITE_EVENT, write)
    await end.emit(SELECTION_EVENT, { kind: 'cli', provider: 'claude', value: 'system' })
    await end.flushed()
    await until(() => lines.some((line) => line.includes('chose cli system for claude')), 'the choice logged')
    expect(writes).toEqual([[joined.machine, write]])
  })

  // BTN-1699: a machine elsewhere restarted with an empty mailbox, and its next letter took a number the session had seen.
  // BTN-1803: and its launch journal, which its restart emptied.
  it("hands a machine elsewhere the messages, chats' sessions, launches and keep-warm pings the hub keeps for it at each connection, never those of another machine", async () => {
    const launch = { at: '2026-11-25T15:00:00.000Z', project: ABC, task: 'ABC-1', sessionId: 's-1', machine: '' }
    const asked: string[] = []
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: () => ({ config: { projects: {} } }) as unknown as HubBrief,
      changed: () => {},
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
      launches: (machine) => {
        asked.push(machine)
        return [{ ...launch, machine }]
      },
    }
    const { db, network, settings } = await started(peers)
    settings.address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    const mail = (id: number, text: string): Mail => ({
      id, task: 'chat-1', sessionId: 's-1', text, files: [], postedAt: '2026-11-25T15:26:01.000Z', fate: 'delivered', event: 'inbox', reason: null, settledAt: '2026-11-25T15:26:01.000Z',
    })
    await saveMailboxChange(db, { mails: [mail(1, 'Why the loader?'), mail(3, 'And the chat?')] }, joined.machine)
    await saveMailboxChange(db, { mails: [mail(2, "The own machine's")] }, OWN)
    const chat = (id: string, sessionId: string, machine: string) =>
      db.query("insert into chats (id, project_id, agent, account, session_id, machine_id, created_at, last_at) values ($1, $2, 'claude', 'global', $3, $4, 1, 1)", [id, ABC, sessionId, machine])
    await chat('chat-000000000001', 's-1', joined.machine)
    await chat('chat-000000000002', 's-2', OWN)
    // BTN-1886: and its keep-warm pings of the window a restart could cut, with the sessions' windows, as the own machine's.
    const ping = (sessionId: string, hoursAgo: number): WarmPing => ({
      at: new Date(Date.now() - hoursAgo * 60 * 60_000).toISOString(), sessionId, task: 'ABC-1', project: ABC, account: 'global', model: null,
      input: 2, cacheWrite5m: 0, cacheWrite1h: 100, cacheRead: 30_000, output: 1,
    })
    const recent = ping('s-1', 1)
    await saveWarmPing(db, joined.machine, recent)
    await saveWarmPing(db, joined.machine, ping('s-1', MAX_KEEP_WARM_HOURS + 2))
    await saveWarmPing(db, OWN, ping('s-2', 1))
    await saveSessionWindows(db, [['s-1', 200_000]], 1)

    const ran: NumberedCommand[] = []
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store: new MemoryMachineStore(),
      snapshot: () => ({ boot: 'boot-1', rev: 1, facts: { sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: {} } as unknown as FactsSnapshot['facts'] }),
      command: async (command) => {
        ran.push(command)
        await end.emit(DONE_EVENT, { seq: command.seq, value: null })
      },
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()

    await until(() => ran.some((command) => command.type === 'records.restore'), 'the mail handed back')
    expect(asked).toEqual([joined.machine])
    expect(ran.find((command) => command.type === 'records.restore')?.payload).toEqual({
      args: [{
        launches: [{ ...launch, machine: joined.machine }], mail: [mail(1, 'Why the loader?'), mail(3, 'And the chat?')], chats: [['chat-000000000001', 's-1']],
        warm: [{ ...recent, machine: joined.machine }], windows: expect.arrayContaining([['s-1', 200_000]]),
      }],
    })

    // A launch the hub's chain made there reaches the machine's journal at once, not at its next connection.
    const next = { ...launch, sessionId: 's-2', at: '2026-11-25T16:00:00.000Z', machine: joined.machine }
    network.launched(joined.machine, next)
    await until(() => ran.some((command) => command.type === 'records.launched'), 'the launch handed over')
    expect(ran.find((command) => command.type === 'records.launched')?.payload).toEqual({ args: [next] })
    // A machine never connected learns of it at its connection.
    network.launched('machine-unknown', { ...next, machine: 'machine-unknown' })
  })

  it("puts a machine into a project's pool turned off in a folder of its own, checks it there and turns it on", async () => {
    const briefed: Record<string, string>[] = []
    const briefedSettings: Record<string, MachineProjectSettings>[] = []
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: (folders, settings) => {
        briefed.push({ ...folders })
        briefedSettings.push(settings)
        return { config: { projects: folders }, servers: settings } as unknown as HubBrief
      },
      changed: () => {},
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const hubFolders = new Set<string>()
    const { db, network, settings } = await started(peers, undefined, undefined, undefined, { exists: (folder) => hubFolders.has(folder) })
    settings.address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    const laptop = joined.machine
    const pending = parseToken((await network.invite('Pending')).line)!.machine

    // The sample's machine that never joined is left out; the own one shows the project's repository.
    expect(await network.pool(ABC)).toEqual({
      machines: [{ id: OWN, name: 'Example server', own: true, online: true, folder: 'D:\\repos\\example', enabled: true, settings: {}, afterGreen: ['npm run deploy'] }],
      others: [{ id: laptop, name: 'Example laptop', own: false, online: false, folder: '/home/example/projects/example', root: '/home/example/projects', roots: [{ folder: '/home/example/projects' }] }],
      servers: [{ package: 'files', server: 'files', command: 'files-mcp', args: [] }],
      commands: { beforeStart: [], check: [], afterGreen: ['npm run deploy'] },
    })
    await expect(network.target(OWN)).rejects.toThrow(/hub's own machine/)
    await expect(network.target(pending)).rejects.toThrow(/has not joined yet/)
    const target = await network.target(laptop)
    expect(target).toEqual({ id: laptop, name: 'Example laptop', root: '/home/example/projects', roots: ['/home/example/projects'] })
    expect(() => network.folders(target)).toThrow(/not connected to the hub now/)

    await expect(network.place(target, ABC, '/srv/elsewhere/abc')).rejects.toThrow(/outside the machine's folder of projects/)
    expect(await network.place(target, ABC, '/home/example/projects/abc-work')).toBe(true)
    expect(await network.place(target, ABC, '/home/example/projects/abc-work')).toBe(false)
    const { rows } = await db.query<{ command: string }>('select command from machine_commands where machine_id = $1 order by seq', [laptop])
    expect(JSON.parse(rows.at(-1)!.command)).toEqual({ type: ASSIGN_COMMAND, project: ABC, folder: '/home/example/projects/abc-work' })
    expect((await network.pool(ABC)).machines.find((machine) => machine.id === laptop)).toMatchObject({ folder: '/home/example/projects/abc-work', enabled: false })
    expect(network.poolOf(ABC)).toEqual([OWN])

    const ran: NumberedCommand[] = []
    const store = new MemoryMachineStore()
    store.rootFolders = ['/home/example/projects']
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store,
      snapshot: () => ({ boot: 'boot-1', rev: 1, facts: { sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: {} } as unknown as FactsSnapshot['facts'] }),
      command: async (command) => {
        ran.push(command)
        if (command.type === 'folders.clone') await end.emit(CLONE_PROGRESS_EVENT, { project: ABC, folder: command.folder, progress: { stage: 'receiving', percent: 40 } })
        if (command.type === 'folders.check') await end.emit(DONE_EVENT, { seq: command.seq, value: { code: 'pool.noPush', params: { remote: 'https://forge.example.com/abc' } } })
        else if (command.type !== ASSIGN_COMMAND) await end.emit(DONE_EVENT, { seq: command.seq, value: null })
      },
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()
    // A machine turned off is still briefed on the project, in its own folder: its packages install before the checks.
    await until(() => briefed.some((folders) => folders[ABC] === '/home/example/projects/abc-work'), 'the brief of the folder')

    const shown: unknown[] = []
    const stop = network.watchClone(laptop, ABC, (progress) => shown.push(progress))
    const spec = { project: ABC, folder: '/home/example/projects/abc-work', remotes: [], branch: 'main', claude: false }
    await network.folders(target).clone(spec, { name: 'origin', url: 'https://forge.example.com/abc.git' }, [])
    await until(() => shown.length > 0, 'the progress of the clone')
    stop()
    expect(shown).toEqual([{ stage: 'receiving', percent: 40 }])
    expect(await network.folders(target).check('push', spec)).toEqual({ code: 'pool.noPush', params: { remote: 'https://forge.example.com/abc' } })

    await expect(network.setEnabled(ABC, pending, true)).rejects.toThrow(/not in this project's pool/)
    await network.setEnabled(ABC, laptop, true)

    // The machine's own values (BTN-994): the brief carries them, the pool shows them and what runs after a green main.
    await expect(network.setSettings(ABC, OWN, { check: ['make check'] })).rejects.toThrow(/hub's own machine/)
    await expect(network.setSettings(ABC, pending, { check: ['make check'] })).rejects.toThrow(/not in this project's pool/)
    const own = { afterGreen: ['./deploy.sh'], servers: { files: { files: { command: '/opt/example/files-mcp' } } } }
    await network.setSettings(ABC, laptop, own)
    await until(() => briefedSettings.some((each) => each[ABC]?.afterGreen?.[0] === './deploy.sh'), "the brief of the machine's own values")
    expect((await network.pool(ABC)).machines.find((machine) => machine.id === laptop)).toMatchObject({ settings: own, afterGreen: ['./deploy.sh'] })
    const sampleGreen = 'c'.repeat(40)
    expect(await network.afterGreenPool(ABC)).toEqual(
      [{ machine: OWN, commands: ['npm run deploy'], ran: sampleGreen }, { machine: laptop, commands: ['./deploy.sh'], ran: null }].sort((a, b) => a.machine.localeCompare(b.machine)),
    )
    await network.markAfterGreen(ABC, laptop, 'd'.repeat(40))
    expect(await network.afterGreenPool(ABC, laptop)).toEqual([{ machine: laptop, commands: ['./deploy.sh'], ran: 'd'.repeat(40) }])
    expect(await network.projectsOf(laptop)).toEqual([ABC])
    // "Do not run" the project's commands after a green main (BTN-1597): the machine is left out of the runs.
    await network.setSettings(ABC, laptop, { afterGreenOff: true })
    expect((await network.pool(ABC)).machines.find((machine) => machine.id === laptop)).toMatchObject({ settings: { afterGreenOff: true }, afterGreen: [] })
    expect(await network.afterGreenPool(ABC, laptop)).toEqual([{ machine: laptop, commands: [], ran: 'd'.repeat(40) }])
    await network.setSettings(ABC, laptop, {})
    expect((await network.pool(ABC)).machines.find((machine) => machine.id === laptop)).toMatchObject({ settings: {}, afterGreen: ['npm run deploy'] })
    // "Copy from": the sample's row of the hub's machine has values of its own, which the laptop takes at its place.
    await expect(network.place(target, ABC, '/home/example/projects/abc-work', pending)).rejects.toThrow(/not in this project's pool/)
    await network.place(target, ABC, '/home/example/projects/abc-work', OWN)
    expect((await network.pool(ABC)).machines.find((machine) => machine.id === laptop)?.settings).toMatchObject({ beforeStart: ['npm ci'], afterGreen: ['npm run deploy:server'] })
    await network.setSettings(ABC, laptop, {})

    await network.setEnabled(ABC, OWN, false)
    expect(network.poolOf(ABC)).toEqual([laptop])

    // The project's folder is on no disk of the hub (BTN-2466): it lives on the laptop, and the hub is not turned on.
    const home = { id: laptop, name: 'Example laptop', folder: '/home/example/projects/abc-work' }
    expect((await network.pool(ABC)).home).toEqual(home)
    await expect(network.setEnabled(ABC, OWN, true)).rejects.toMatchObject({ notice: { code: 'pool.hubNoFolder', params: { name: 'Example laptop' } } })
    expect(network.poolOf(ABC)).toEqual([laptop])
    await network.setEnabled(ABC, laptop, false)
    expect(network.homeOf(ABC)).toEqual(home)
    hubFolders.add('D:\\repos\\example')
    expect((await network.pool(ABC)).home).toBeUndefined()
    await network.setEnabled(ABC, OWN, true)
    expect(network.poolOf(ABC)).toEqual([OWN])
    await network.setEnabled(ABC, OWN, false)
    hubFolders.clear()

    await network.unplace(laptop, ABC)
    expect(network.homeOf(ABC)).toBeUndefined()
    expect(network.poolOf(ABC)).toEqual([])
    expect((await network.pool(ABC)).others.map((machine) => machine.id)).toEqual([laptop])
  })

  it('keeps the close of a tab for a machine off the link and gives it at the next connection (BTN-2623)', async () => {
    const { network, settings } = await started()
    settings.address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    const tab = { project: ABC, task: 'ABC-1', name: 'main' }
    await network.closeTab(joined.machine, tab)

    const taken: NumberedCommand[] = []
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store: new MemoryMachineStore(),
      snapshot: () => ({ boot: 'boot-1', rev: 1, facts: {} }),
      command: (command) => void taken.push(command),
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()
    await until(() => taken.length === 1, 'the close kept for it')
    expect(taken[0]).toMatchObject({ type: 'browser.closeTab', payload: { args: [tab] } })
  })

  it("marks a machine whose snapshot is over the link's limit, lets its waiting calls of the page go and clears the mark at the next snapshot (BTN-1560)", async () => {
    const snapshots: string[] = []
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: (folders) => ({ config: { projects: folders } }) as unknown as HubBrief,
      changed: () => {},
      connected: (machine) => void snapshots.push(machine),
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const logged: string[] = []
    const { network, settings, changes } = await started(peers, (line) => logged.push(line))
    settings.address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    const laptop = joined.machine
    const target = await network.target(laptop)
    await network.place(target, ABC, '/home/example/projects/abc-work')

    let large = false
    const facts = { sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: {} }
    const store = new MemoryMachineStore()
    store.rootFolders = ['/home/example/projects']
    // The machine takes the commands and answers none: a check of a folder waits for it.
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store,
      snapshot: () => ({ boot: 'boot-1', rev: 1, facts: large ? { ...facts, filler: 'x'.repeat(MAX_BODY_BYTES) } : facts }),
      command: () => {},
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()
    await until(() => snapshots.length === 1, 'the first snapshot')
    const spec = { project: ABC, folder: '/home/example/projects/abc-work', remotes: [], branch: 'main', claude: false }
    const check = network.folders(target).check('push', spec)
    const checked = check.catch((error: unknown) => error)
    expect(network.stateTooLarge(laptop)).toBeUndefined()

    large = true
    end.stop()
    const counted = changes.length
    await end.start()
    expect(await checked).toMatchObject({ notice: { code: 'machines.tooLarge', params: { name: 'Example laptop' } } })
    expect(network.stateTooLarge(laptop)).toEqual({ bytes: expect.any(Number), since: expect.any(Number) })
    expect(network.stateTooLarge(laptop)!.bytes).toBeGreaterThan(MAX_BODY_BYTES)
    expect(changes.length).toBeGreaterThan(counted)
    expect(() => network.folders(target)).toThrow(/cannot send its state to the hub/)
    // The calls let go say it too: the messages handed back at the connection (BTN-1699) among them.
    expect(logged.filter((line) => line.includes(') cannot send its state'))).toEqual([
      expect.stringMatching(new RegExp(`^machines: machine ${laptop} \\(Example laptop\\) cannot send its state to the hub: 8\\.0 MB is over the link's limit; its largest parts: body`)),
    ])

    large = false
    end.stop()
    await end.start()
    await until(() => snapshots.length === 2, 'the snapshot under the limit')
    expect(network.stateTooLarge(laptop)).toBeUndefined()
    expect(logged.filter((line) => line.includes('sends its state to the hub again'))).toHaveLength(1)
  })

  it("shows a machine's accounts and its sign-in, and starts the sign-in, its code and its cancel on that machine", async () => {
    let republished = 0
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: () => ({ config: { projects: {} } }) as unknown as HubBrief,
      changed: () => void (republished += 1),
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const lines: string[] = []
    const { network, settings } = await started(peers, (line) => void lines.push(line), undefined, false, { linked: (_machine, folder) => (folder === 'token' ? 'hub-folder' : undefined) })
    settings.address = '127.0.0.1'
    await network.apply()
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, ABOUT, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    await expect(network.login(joined.machine, 'claude')).rejects.toThrow(/not connected/)

    const signedOut = { key: 'john.doe@example.com', agent: 'claude', status: { loggedIn: false, email: null }, lastEmail: 'john.doe@example.com', needsLogin: true }
    const signedIn = { key: 'codex', agent: 'codex', status: { loggedIn: true, email: 'jane.doe@example.com' }, needsLogin: false }
    const onToken = { key: 'token', agent: 'claude', status: { loggedIn: true, email: null }, needsLogin: false, longToken: { until: null, account: { account: 'uuid-2', email: 'jane.roe@example.com' } } }
    const login = { agent: 'claude', target: null, startedAt: '2026-11-17T10:00:00.000Z', urls: ['https://claude.ai/oauth/authorize?code=true'], deviceCode: null, output: 'Paste code here', error: null, codeSent: false }
    const snapshot: FactsSnapshot = {
      boot: 'boot-1',
      rev: 1,
      facts: {
        sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: {},
        identities: { 'john.doe@example.com': { account: 'uuid-9', email: 'john.doe@example.com', polls: false } },
        panel: { active: 'codex', accounts: [signedOut, signedIn, onToken], login, loginBlock: null, apps: [], pool: [], missing: ['opencode'], globals: [{ key: 'global', agent: 'claude', email: 'john.doe@example.com' }] },
      } as unknown as FactsSnapshot['facts'],
    }
    const ran: NumberedCommand[] = []
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store: new MemoryMachineStore(),
      snapshot: () => snapshot,
      command: async (command) => {
        ran.push(command)
        await end.emit(DONE_EVENT, { seq: command.seq, value: null })
      },
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()
    await until(() => network.signIns().length > 0, 'the machine in the sign-ins')

    expect(network.signIns()).toEqual([{
      machine: joined.machine,
      name: 'Example laptop',
      online: true,
      accounts: [
        { key: 'john.doe@example.com', agent: 'claude', email: 'john.doe@example.com', signedIn: false },
        { key: 'codex', agent: 'codex', email: 'jane.doe@example.com', signedIn: true },
        { key: 'token', agent: 'claude', email: 'jane.roe@example.com', signedIn: true, longToken: true, linked: 'hub-folder' },
      ],
      login,
      missing: ['opencode'],
      globals: [{ key: 'global', agent: 'claude', email: 'john.doe@example.com' }],
      active: 'codex',
    }])
    expect(republished).toBeGreaterThan(0)

    const sent = (type: string) => ran.filter((command) => command.type === type).map((command) => command.payload)
    await network.login(joined.machine, 'claude', 'john.doe@example.com')
    await network.login(joined.machine, 'claude', 'someone.else@example.com')
    await network.login(joined.machine, 'codex', undefined, 'device')
    await network.login(joined.machine, 'codex', 'codex', 'device')
    await network.code(joined.machine, 'one-time-code')
    await network.cancel(joined.machine)
    // The way goes with a sign-in in an existing folder too (BTN-2601).
    expect(sent('account.renew')).toEqual([{ args: ['john.doe@example.com'] }, { args: ['codex', 'device'] }])
    expect(sent('account.add')).toEqual([{ args: ['claude'] }, { args: ['codex', 'device'] }])
    expect(sent('account.code')).toEqual([{ args: ['one-time-code'] }])
    expect(sent('account.cancel')).toEqual([{ args: [] }])
    // The machine's CLI folder signed in as the hub's account, added there with no new sign-in (BTN-1568).
    await network.useGlobal(joined.machine, 'claude')
    expect(sent('account.useGlobal')).toEqual([{ args: ['claude'] }])
    await expect(network.useGlobal(joined.machine, 'codex')).rejects.toThrow(/codex/)
    // Whose a pasted token is (BTN-2561): the hub's folder, the machine's own by its facts, else no one.
    const pasted = 'sk-ant-oat01-fake'
    await network.token(joined.machine, pasted, { account: 'hub-folder', name: 'Laptop' })
    await network.token(joined.machine, pasted, { folder: 'john.doe@example.com' })
    await network.token(joined.machine, pasted, { name: 'Spare' })
    await network.token(joined.machine, pasted, { account: 'nowhere' })
    await network.token(joined.machine, pasted, { folder: 'codex' })
    expect(sent('account.addLongToken')).toEqual([
      { args: ['Laptop', pasted, null, { account: 'uuid-1', email: 'john.doe@example.com' }] },
      // The folder picked goes with it, so the machine puts the token into that one (BTN-2564).
      { args: ['', pasted, 'john.doe@example.com', { account: 'uuid-9', email: 'john.doe@example.com' }] },
      { args: ['Spare', pasted, null, null] },
      { args: ['nowhere', pasted, null, null] },
      { args: ['codex', pasted, 'codex', null] },
    ])
    // The hub's own long token (BTN-1501): the page names only the folder, the hub reads the token and ties it.
    await network.sharedToken(joined.machine, 'hub-token')
    await network.sharedToken(joined.machine, 'bare-token')
    await network.sharedToken(joined.machine, 'told-token')
    await network.sharedToken(joined.machine, 'moved-token')
    expect(sent('account.addLongToken').slice(5)).toEqual([
      { args: ['hub-token', 'sk-ant-oat01-hub-hub-hub-hub-hub-hub', null, { account: 'uuid-1', email: 'john.doe@example.com' }] },
      { args: ['bare-token', 'sk-ant-oat01-bare-bare-bare-bare-bare', null, null] },
      { args: ['told-token', 'sk-ant-oat01-told-told-told-told-told', null, { account: 'uuid-2', email: 'jane.roe@example.com' }] },
      // Whose the token file says it is, not who is in the picked folder now.
      { args: ['moved-token', 'sk-ant-oat01-moved-moved-moved-moved', null, { account: 'uuid-3', email: 'jim.poe@example.com' }] },
    ])
    await expect(network.sharedToken(joined.machine, 'hub-folder')).rejects.toThrow(/hub-folder/)
    // A token the machine's CLI issues (BTN-2562): whose it is goes as a pasted one's does, and no token through the hub.
    await network.setupToken(joined.machine, { account: 'hub-folder', name: 'Laptop' })
    await network.setupToken(joined.machine, { folder: 'john.doe@example.com' })
    await network.setupToken(joined.machine, { folder: 'token', replace: true })
    expect(sent('account.issueToken')).toEqual([
      { args: [{ name: 'Laptop', sameAs: null, account: { account: 'uuid-1', email: 'john.doe@example.com' }, asked: { account: 'hub-folder', name: 'Laptop' } }] },
      { args: [{ name: '', sameAs: 'john.doe@example.com', account: { account: 'uuid-9', email: 'john.doe@example.com' }, asked: { folder: 'john.doe@example.com' } }] },
      { args: [{ name: '', replace: 'token', asked: { folder: 'token', replace: true } }] },
    ])
    expect(lines.join(' ')).not.toContain('sk-ant-oat01')
    await expect(network.login(OWN, 'claude')).rejects.toThrow(/no such machine/)
  })

  it("sets git's name and e-mail on a machine elsewhere and keeps what git read back there in its report (BTN-1503)", async () => {
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: () => ({ config: { projects: {} } }) as unknown as HubBrief,
      changed: () => {},
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const { network, settings, changes } = await started(peers)
    settings.address = '127.0.0.1'
    await network.apply()
    const unset: MachineAbout = { ...ABOUT, gitUser: false }
    const joined = await joinHub(parseToken((await network.invite('Example laptop')).line)!, unset, 5_000)
    if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
    await expect(network.gitIdentity(joined.machine, 'John Doe', 'john@example.com')).rejects.toThrow(/not connected/)

    const ran: NumberedCommand[] = []
    const end: MachineEnd = new MachineEnd({
      transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
      store: new MemoryMachineStore(),
      snapshot: () => ({ boot: 'boot-1', rev: 1, facts: { sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: {} } as unknown as FactsSnapshot['facts'] }),
      command: async (command) => {
        ran.push(command)
        await end.emit(DONE_EVENT, { seq: command.seq, value: { name: 'John Doe', email: 'john@example.com' } })
      },
      log: () => {},
    })
    closing.push(async () => end.stop())
    await end.start()
    // The stream counts as connected before the snapshot makes the machine's mirror, and its services need the mirror.
    await until(() => network.connected(joined.machine) && network.remote(joined.machine) !== undefined, 'the machine online, its snapshot taken')

    const before = changes.length
    await network.gitIdentity(joined.machine, 'John Doe', 'john@example.com')
    expect(ran.filter((command) => command.type === 'git.identity').map((command) => command.payload)).toEqual([{ args: ['John Doe', 'john@example.com'] }])
    expect((await network.record(joined.machine))?.about).toEqual({ ...unset, gitUser: true, gitName: 'John Doe', gitEmail: 'john@example.com' })
    expect(changes.length).toBeGreaterThan(before)
    await expect(network.gitIdentity(OWN, 'John Doe', 'john@example.com')).rejects.toThrow(/no such machine/)
  })

  it("pulls tasks to a machine of another build on the hub's protocol, telling each report it took (BTN-1609)", async () => {
    const peers: NetworkPeers = {
      remote: () => ({ projectOf: () => undefined, projectOfSession: () => undefined, lastSession: () => undefined, saveSnapshot: () => {}, log: () => {} }),
      brief: () => ({ config: { projects: {} } }) as unknown as HubBrief,
      changed: () => {},
      connected: () => {},
      mcp: () => Promise.resolve({ status: 200, headers: {}, body: '' }),
      hook: () => Promise.resolve({ status: 200, body: '' }),
      write: async () => {},
    }
    const seen: Array<[string, string]> = []
    const { network, settings } = await started(peers, () => {}, undefined, false, { seen: (machine, about) => void seen.push([machine, about.evenKeel]) })
    settings.address = '127.0.0.1'
    await network.apply()
    const connect = async (name: string, about: MachineAbout) => {
      const joined = await joinHub(parseToken((await network.invite(name)).line)!, about, 5_000)
      if (isRefusal(joined)) throw new Error(`refused: ${joined.refused}`)
      const end: MachineEnd = new MachineEnd({
        transport: httpsTransport(joined, { log: () => {}, timeoutMs: 5_000 }),
        store: new MemoryMachineStore(),
        snapshot: () => ({ boot: 'boot-1', rev: 1, facts: { sessionsRead: true, accountsRead: true, tasks: {}, projects: {}, ledger: {}, resets: {}, limits: {} } as unknown as FactsSnapshot['facts'] }),
        command: async (command) => void (await end.emit(DONE_EVENT, { seq: command.seq, value: null })),
        log: () => {},
        about: () => Promise.resolve(about),
      })
      closing.push(async () => end.stop())
      await end.start()
      return joined.machine
    }
    const same = await connect('Example laptop', ABOUT)
    const older = await connect('Example desktop', { ...ABOUT, host: 'example-desktop', evenKeel: '0.3.9' })
    await until(() => network.remote(older)?.facts()?.sessionsRead === true && network.remote(same)?.facts()?.sessionsRead === true, 'both snapshots')

    // The handshake refuses another API: a machine connected speaks the hub's, so another version still takes tasks.
    expect(network.takers()).toEqual(expect.arrayContaining([{ id: same, capacity: 1 }, { id: older, capacity: 1 }]))
    expect(seen).toEqual(expect.arrayContaining([[same, '0.4.0'], [older, '0.3.9']]))
  })
})
