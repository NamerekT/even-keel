import { expect, it, vi } from 'vitest'
import { emptyBrief, BriefCopy } from '../machine/brief.js'
import { laterTell, machineContext, type MachineHost } from './machine-context.js'
import { wireAccount, wireMonitor } from './accounts.js'

vi.mock('../account/watcher.js', () => ({ AccountWatcher: class { constructor(readonly options: unknown) {} } }))
vi.mock('../sessions/monitor.js', () => ({ SessionMonitor: class { constructor(readonly options: unknown) {} } }))

it('builds account and monitor reads from changing briefs and writes only to the machine', async () => {
  const read = emptyBrief()
  read.config.projects = { p: '/machine/repo' }
  read.config.keys = { p: 'ABC' }
  const brief = new BriefCopy()
  brief.take(read)
  const query = vi.fn(async () => ({ rows: [] }))
  const host = new Proxy({ machineDb: { query }, homes: { global: { dir: '/machine/global' }, find: () => ({ agent: 'claude' }) }, keyOrganizations: new Map(), managementKeys: new Map(), agents: [], sessions: [], journal: [] }, {
    get(target, name: string) {
      if (['db', 'configStore', 'dispatcher', 'hub', 'profiles'].includes(name)) throw new Error(`hub read: ${name}`)
      return Reflect.get(target, name)
    },
  }) as unknown as MachineHost
  const emit = vi.fn(async () => {})
  const tell = laterTell()
  tell.connect({ record: emit, changed: vi.fn(), leftover: vi.fn(), transcript: vi.fn() })
  const ctx = machineContext(host, brief, tell)
  const account = (wireAccount(ctx) as unknown as { options: { loginBlock(): unknown; activate(key: string): void; organizations: { note(key: string, organization: string): void } } }).options
  const monitor = (wireMonitor(ctx) as unknown as { options: { projectKeys(): string[]; onSessionWindows(windows: [string, number][]): void } }).options
  expect(account.loginBlock()).toBeNull()
  brief.take({ ...read, active: [{ project: 'p', paused: false }] })
  expect(account.loginBlock()).toMatchObject({ chains: ['p'] })
  account.activate('example')
  account.organizations.note('example', 'example-org')
  monitor.onSessionWindows([['session', 123]])
  await ctx.writes.settled()
  expect(query).toHaveBeenCalledWith(expect.stringContaining('insert into key_organizations'), expect.arrayContaining(['example', 'example-org']))
  expect(emit).toHaveBeenCalledWith('machine.selection', { kind: 'active', provider: 'claude', value: 'example' })
  expect(emit).toHaveBeenCalledWith('session.windows', expect.objectContaining({ windows: [['session', 123]] }))
  ctx.sessions = []
  expect(ctx.sessions).toBe(host.sessions)
})

/**
 * The account options of a machine whose folder `john`, named as the hub's, is signed out, and whose folders
 * `john-token` and `work-2` hold the long tokens of the accounts of the hub's folders `john` and `work`.
 */
function renamedFolders({ elsewhere = true, tokens = true } = {}) {
  const read = emptyBrief()
  read.config.projects = { p: '/machine/repo' }
  read.config.keys = { p: 'ABC' }
  read.config.accounts = { claude: 'john' }
  read.config.settings = { p: { accounts: { claude: 'work' } } }
  read.accounts = {
    john: { agent: 'claude', account: 'uuid-john', email: 'john.doe@example.com' },
    work: { agent: 'claude', account: 'uuid-work', email: 'jane.doe@example.com' },
  }
  const brief = new BriefCopy()
  brief.take(read)
  const held: Record<string, string> = tokens ? { 'john-token': 'uuid-john', 'work-2': 'uuid-work' } : {}
  const homes = ['john', 'john-token', 'work-2'].map((key) => ({ key, agent: 'claude', dir: `/machine/${key}`, global: false }))
  const host = {
    ...(elsewhere && { planFirst: true }),
    homes: { global: { dir: '/machine/global' }, list: () => homes, configFile: (home: { dir: string }) => `${home.dir}/.claude.json`, apiKeyOf: () => null, free: () => false, cloudMarkOf: () => null },
    account: {
      shownEmailOf: () => null,
      longToken: (key: string) => (held[key] === undefined ? undefined : { account: { account: held[key], email: null } }),
      accountOf: () => undefined,
      worksIn: () => undefined,
      signInBroken: (key: string) => key === 'john',
    },
    keyOrganizations: new Map(),
    managementKeys: new Map(),
    agents: [],
    sessions: [],
  } as unknown as MachineHost
  return (wireAccount(machineContext(host, brief, laterTell())) as unknown as { options: { active(): string; pool(): unknown[]; projectsOn(key: string): string[] } }).options
}

it('labels and guards on a machine elsewhere the folders its sessions run in (BTN-2568)', () => {
  const account = renamedFolders()
  expect(account.active()).toBe('john-token')
  expect(account.pool()).toEqual([
    { project: null, provider: 'claude', account: 'john-token' },
    { project: 'p', provider: 'claude', account: 'work-2' },
  ])
  expect(account.projectsOn('work-2')).toEqual(['p'])
})

it("names no folder as Even Keel's where a machine elsewhere has none of its account", () => {
  expect(renamedFolders({ tokens: false }).active()).toBe('')
})

it("names the hub's own folders on the hub's own machine", () => {
  const account = renamedFolders({ elsewhere: false })
  expect(account.active()).toBe('john')
  expect(account.projectsOn('work')).toEqual(['p'])
})

it("hands words for a session's hooks to the hub only from a link that takes them (BTN-1931)", () => {
  const tell = laterTell()
  expect(tell.mail).toBeUndefined()
  tell.connect({ record: vi.fn(), changed: vi.fn(), leftover: vi.fn(), transcript: vi.fn(), credentials: vi.fn() })
  expect(tell.mail).toBeUndefined()
  const mail = vi.fn()
  tell.connect({ record: vi.fn(), changed: vi.fn(), leftover: vi.fn(), transcript: vi.fn(), credentials: vi.fn(), mail })
  tell.mail!('ABC-1', 'session-1', 'Only the build folder.', [])
  expect(mail).toHaveBeenCalledWith('ABC-1', 'session-1', 'Only the build folder.', [])
})
