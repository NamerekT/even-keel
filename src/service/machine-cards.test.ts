import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../account/model.js'
import type { MachineRecord } from '../link/hub-store.js'
import { API_VERSION } from '../link/protocol.js'
import type { MachineAbout } from '../link/view.js'
import type { MachineFacts } from '../machine/facts.js'
import { pageReads } from '../machine/page.js'
import type { RateLimits } from '../limits/model.js'
import { notice } from '../notice/notice.js'
import { cardAccountFacts, machineCards, type MachineCardsDeps } from './machine-cards.js'

const NOW = Date.parse('2026-11-17T16:00:00.000Z')
const ABOUT: MachineAbout = { host: 'example-host', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: { claude: '2.1.0' }, gitUser: true, root: '/home/example/projects' }

const record = (id: string, patch: Partial<MachineRecord> = {}): MachineRecord => ({
  id, name: id, secretHash: '', createdAt: 0, revokedAt: null, host: null, lastEvent: 0, inviteExpires: null, joinedAt: 1, about: ABOUT, capacity: 1, color: null, ...patch,
})

const spent = (resetsAt: string): RateLimits => ({ fiveHour: { usedPercentage: 100, resetsAt }, sevenDay: null, updatedAt: '2026-11-17T15:00:00.000Z', source: 'usage' }) as RateLimits
const half: RateLimits = { fiveHour: { usedPercentage: 50, resetsAt: '2026-11-17T18:00:00.000Z' }, sevenDay: null, updatedAt: '2026-11-17T15:00:00.000Z', source: 'usage' } as RateLimits

const entry = (key: string, agent: string, limits: RateLimits | null, loggedIn = true) =>
  ({ key, agent, status: { loggedIn, email: `${key}@example.com` }, needsLogin: false, limits }) as unknown as AccountEntry

function mirror(accounts: AccountEntry[], projects: Record<string, boolean> = {}) {
  const facts = {
    sessions: {},
    panel: { accounts: accounts.map((each) => ({ ...each, limits: null })), missing: [] } as unknown as AccountView,
    limits: Object.fromEntries(accounts.map((each) => [each.key, each.limits])),
    projects: Object.fromEntries(Object.entries(projects).map(([project, blocked]) => [project, { packagesBlocked: blocked, run: {}, tasks: {}, reported: {} }])),
  } as unknown as MachineFacts
  return { facts: () => facts, page: pageReads(() => facts) }
}

function deps(patch: Partial<MachineCardsDeps> = {}): MachineCardsDeps {
  return {
    own: () => 'pc',
    records: async () => [record('pc', { joinedAt: null }), record('laptop'), record('gone', { revokedAt: 5 }), record('invited', { joinedAt: null, inviteExpires: NOW + 1 })],
    online: (machine) => machine === 'laptop',
    offlineSince: () => undefined,
    colors: () => ({ pc: '#111111', laptop: '#222222' }),
    tooLarge: () => undefined,
    held: () => undefined,
    folders: async (machine) => (machine === 'laptop' ? [{ project: 'p1', folder: '/x', enabled: true }] : [{ project: 'p1', folder: '/y', enabled: false }]),
    mirror: () => undefined,
    ownAccounts: () => ({ accounts: [], active: '' }),
    ownGit: () => ({ name: 'John Doe', email: 'john@example.com' }),
    version: '0.4.0',
    now: () => NOW,
    ...patch,
  }
}

describe('machineCards', () => {
  it('lists the own machine and the joined ones not revoked, the own one first', async () => {
    const cards = await machineCards(deps())
    expect(cards.map((card) => card.id)).toEqual(['pc', 'laptop'])
    expect(cards[0]).toMatchObject({ own: true, online: true, color: '#111111', gitUser: true, offlineSince: null, projects: [{ project: 'p1', enabled: false, packagesBlocked: false }] })
    expect(cards[1]).toMatchObject({ own: false, online: true, color: '#222222', gitUser: true })
  })

  it('says since when a machine is off the link', async () => {
    const cards = await machineCards(deps({ online: () => false, offlineSince: (machine) => (machine === 'laptop' ? NOW - 7_200_000 : undefined) }))
    expect(cards[1]).toMatchObject({ online: false, offlineSince: NOW - 7_200_000 })
  })

  it.each(['usage.chatGptRevoked', 'usage.chatGptExpired', 'usage.copilotSignIn', 'usage.goKeyExpired'] as const)('tells of %s of a folder, which reads signed in, and of no other trouble with its limits (BTN-2609, BTN-2625, BTN-2626)', async (code) => {
    const broken = { state: 'stale', reason: notice(code, {}), since: '2026-11-17T15:00:00.000Z' }
    const work = { ...entry('work', 'opencode', null), usage: broken } as AccountEntry
    const spare = { ...entry('spare', 'codex', null), usage: { state: 'stale', reason: notice('usage.callFailed', {}), since: null } } as AccountEntry
    const cards = await machineCards(deps({ mirror: () => mirror([work, spare]) }))
    expect(cards[1]!.accounts.map((each) => each.usage)).toEqual([broken, undefined])
    expect(cardAccountFacts(mirror([work]).facts())).not.toEqual(cardAccountFacts(mirror([{ ...work, usage: spare.usage }]).facts()))
  })

  it('takes git without a user from the report, and nothing before the first one', async () => {
    const records = async () => [record('pc'), record('laptop', { about: { ...ABOUT, gitUser: false } }), record('desk', { about: null })]
    const cards = await machineCards(deps({ records }))
    expect(cards.map((card) => card.gitUser)).toEqual([true, false, null])
  })

  it("names git's name and e-mail of each machine: the own one's as the hub's git reads them, another's from its report (BTN-1503)", async () => {
    const records = async () => [record('pc'), record('laptop', { about: { ...ABOUT, gitUser: false, gitName: 'Jane Doe' } }), record('desk', { about: null })]
    const cards = await machineCards(deps({ records, ownGit: () => ({ name: 'John Doe', email: 'john@example.com' }) }))
    expect(cards.map(({ gitUser, gitName, gitEmail }) => ({ gitUser, gitName, gitEmail }))).toEqual([
      { gitUser: true, gitName: 'John Doe', gitEmail: 'john@example.com' },
      { gitUser: false, gitName: 'Jane Doe', gitEmail: undefined },
      { gitUser: null, gitName: undefined, gitEmail: undefined },
    ])
    expect((await machineCards(deps({ records, ownGit: () => null })))[0]?.gitUser).toBeNull()
  })

  it('names the build of a machine elsewhere only where its protocol is not the hub\'s: another version on it works (BTN-1609)', async () => {
    const records = async () => [
      record('pc', { about: { ...ABOUT, evenKeel: '0.1.0', api: API_VERSION - 1 } }),
      record('laptop', { about: { ...ABOUT, evenKeel: '0.3.9', api: API_VERSION - 1 } }),
      record('desk', { about: { ...ABOUT, evenKeel: '0.3.9', api: API_VERSION } }),
      record('old', { about: { ...ABOUT, evenKeel: '0.3.9' } }),
      record('new', { about: null }),
    ]
    const cards = await machineCards(deps({ records }))
    expect(cards.map((card) => card.otherBuild)).toEqual([undefined, '0.3.9', undefined, undefined, undefined])
  })

  it('marks an agent limited only when every signed-in account of it is spent, until the first frees', async () => {
    const accounts = [entry('a', 'claude', spent('2026-11-17T18:40:00.000Z')), entry('b', 'claude', spent('2026-11-17T17:10:00.000Z')), entry('c', 'codex', half), entry('d', 'codex', spent('2026-11-17T19:00:00.000Z')), entry('e', 'codex', null, false)]
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? mirror(accounts, { p1: true }) : undefined) }))
    expect(cards[1]).toMatchObject({ agents: ['claude', 'codex'], limitedUntil: { claude: '2026-11-17T17:10:00.000Z' }, projects: [{ project: 'p1', enabled: true, packagesBlocked: true }] })
  })

  it("says why a project's packages are not ready on a machine elsewhere: the packages to fix and the tracker's server none brings (BTN-1300)", async () => {
    const base = mirror([], { p1: true })
    const facts = base.facts()
    facts.projects.p1 = { ...facts.projects.p1!, packagesPause: notice('chain.packagesNotReady', { project: 'P1', packages: ['forgejo', 'docs'] }), trackerMissing: 'huly' }
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? base : undefined) }))
    expect(cards[1]!.projects).toEqual([{ project: 'p1', enabled: true, packagesBlocked: true, packagesUnready: ['forgejo', 'docs'], trackerMissing: 'huly' }])
    expect(cards[0]!.projects).toEqual([{ project: 'p1', enabled: false, packagesBlocked: false, packagesUnready: [], trackerMissing: null }])
  })

  it('reads the own machine from its own accounts, a window gone by not counting', async () => {
    const ownAccounts = () => ({ accounts: [entry('main', 'claude', spent('2026-11-17T15:30:00.000Z'))], active: 'main' })
    const cards = await machineCards(deps({ ownAccounts }))
    expect(cards[0]).toMatchObject({ agents: ['claude'], limitedUntil: {} })
  })

  it('carries each machine its accounts with their limits and its launch choice', async () => {
    const ownAccounts = () => ({ accounts: [{ ...entry('main', 'claude', half), name: 'Work' } as AccountEntry], active: 'main' })
    const cards = await machineCards(deps({ ownAccounts, mirror: (machine) => (machine === 'laptop' ? mirror([entry('x', 'codex', half), entry('y', 'claude', null, false)]) : undefined) }))
    expect(cards[0]).toMatchObject({ active: 'main', accounts: [{ key: 'main', agent: 'claude', name: 'Work', email: 'main@example.com', signedIn: true, limits: half }] })
    expect(cards[1]!.accounts).toEqual([
      { key: 'x', agent: 'codex', name: null, email: 'x@example.com', signedIn: true, limits: half },
      { key: 'y', agent: 'claude', name: null, email: 'y@example.com', signedIn: false, limits: null },
    ])
    expect(cards[1]!.active).toBeNull()
  })

  it("carries an account's sessions there and how its sessions run, for the accounts page of the machine's view (BTN-1570)", async () => {
    const accounts = [{ ...entry('x', 'claude', half), sessions: ['s1', 's2'], transport: 'sdk' } as AccountEntry, { ...entry('y', 'codex', null), sessions: [] } as AccountEntry]
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? mirror(accounts) : undefined) }))
    expect(cards[1]!.accounts.map(({ key, sessions, transport }) => ({ key, sessions, transport }))).toEqual([
      { key: 'x', sessions: ['s1', 's2'], transport: 'sdk' },
      { key: 'y', sessions: undefined, transport: undefined },
    ])
  })

  it("carries a folder being removed there and the machine's apps, for the row menu of its view (BTN-1584)", async () => {
    const accounts = [{ ...entry('x', 'claude', half), removing: true } as AccountEntry, { ...entry('y', 'claude', null), removing: false } as AccountEntry]
    const apps = [{ app: 'vscode', account: 'y', dir: '/home/example/.claude-y', error: null, sessions: [] }]
    const page = mirror(accounts)
    const panel = page.facts().panel as unknown as Record<string, unknown>
    panel.apps = apps
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? page : undefined) }))
    expect(cards[1]!.accounts.map(({ key, removing }) => ({ key, removing }))).toEqual([{ key: 'x', removing: true }, { key: 'y', removing: undefined }])
    expect(cards[1]!.apps).toEqual(apps)
  })

  it("carries the machine's pool and the projects on each folder there, so its view's menu knows what the machine refuses to remove (EKR-168)", async () => {
    const accounts = [{ ...entry('x', 'opencode', null), projects: ['p1'] } as AccountEntry, { ...entry('y', 'claude', null), projects: [] } as AccountEntry]
    const page = mirror(accounts)
    const pool = [{ project: null, provider: 'opencode', account: 'x' }, { project: null, provider: 'claude', account: 'y', byDefault: true as const }]
    ;(page.facts().panel as unknown as Record<string, unknown>).pool = pool
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? page : undefined) }))
    expect(cards[1]!.pool).toEqual(pool)
    expect(cards[1]!.accounts.map(({ key, projects }) => ({ key, projects }))).toEqual([{ key: 'x', projects: ['p1'] }, { key: 'y', projects: undefined }])
    expect(cards[0]!.pool).toBeUndefined()
  })

  it("carries a folder's cloud and what is left of its key, the latter no news worth an event (BTN-2721)", async () => {
    const at = '2026-11-17T15:00:00.000Z'
    const money = { keyLimit: { remaining: 7, limit: 10, reset: 'monthly', at }, balance: { usd: 12, at } } as const
    const cloud = { cloud: 'bedrock', region: 'us-east-1', way: 'profile', models: {}, shortLived: false } as const
    const key = { ...entry('k', 'opencode', null), apiKey: true } as AccountEntry
    const page = mirror([{ ...key, ...money }, { ...entry('c', 'claude', null), cloud }])
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? page : undefined) }))
    expect(cards[1]!.accounts.map(({ keyLimit, balance, cloud }) => ({ keyLimit, balance, cloud }))).toEqual([
      { ...money, cloud: undefined },
      { keyLimit: undefined, balance: undefined, cloud },
    ])
    expect(cardAccountFacts(mirror([{ ...key, ...money }]).facts())).toEqual(cardAccountFacts(mirror([key]).facts()))
  })

  it("carries how an OpenCode folder there is signed in, and nothing of it for another agent (BTN-1982)", async () => {
    const gpt = entry('x', 'opencode', null) as AccountEntry
    gpt.status = { ...gpt.status!, authMethod: 'oauth', subscriptionType: 'openai, github-copilot' }
    const zen = entry('z', 'opencode', null) as AccountEntry
    zen.status = { ...zen.status!, authMethod: 'subscription_key', subscriptionType: null }
    const claude = entry('c', 'claude', half) as AccountEntry
    claude.status = { ...claude.status!, authMethod: 'claude.ai', subscriptionType: 'max' }
    const cards = await machineCards(deps({ mirror: (machine) => (machine === 'laptop' ? mirror([gpt, zen, claude]) : undefined) }))
    expect(cards[1]!.accounts.map(({ key, openCode }) => [key, openCode])).toEqual([
      ['x', { authMethod: 'oauth', providers: 'openai, github-copilot' }],
      ['z', { authMethod: 'subscription_key', providers: null }],
      ['c', undefined],
    ])
  })

  it('marks a machine elsewhere whose snapshot is over the link\'s limit (BTN-1560)', async () => {
    const cards = await machineCards(deps({ tooLarge: () => ({ bytes: 9_000_000, since: NOW - 60_000 }) }))
    expect(cards[0]!.stateTooLarge).toBeUndefined()
    expect(cards[1]!.stateTooLarge).toEqual({ bytes: 9_000_000, since: NOW - 60_000 })
    expect((await machineCards(deps()))[1]!.stateTooLarge).toBeUndefined()
  })

  it('marks a machine elsewhere whose stream a proxy holds, never the own one (BTN-1844)', async () => {
    const cards = await machineCards(deps({ held: () => NOW - 30_000 }))
    expect(cards[0]!.streamHeld).toBeUndefined()
    expect(cards[1]!.streamHeld).toBe(NOW - 30_000)
    expect((await machineCards(deps()))[1]!.streamHeld).toBeUndefined()
  })

  it('has no accounts on a machine elsewhere before its first snapshot', async () => {
    const cards = await machineCards(deps())
    expect(cards[1]).toMatchObject({ accounts: [], active: null })
  })
})
