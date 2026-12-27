import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../account/model.js'
import type { CiView } from '../ci/model.js'
import { notice } from '../notice/notice.js'
import { holdClosing, holdsOf, NO_HOLDS, type Hold, type Holds, type HoldsInput } from './holds.js'

const lane = (fields: object = {}) => ({ project: 'p1', current: null, paused: false, error: null, ...fields })
const view = (status: 'failure' | 'success' | 'running', commit = 'abc1234'): CiView =>
  ({ kind: 'forgejo', remote: 'origin', current: { commit, title: '', manual: false, tasks: [], runs: [{ run: { id: 7, commit, status }, jobs: [] }] } }) as unknown as CiView
const account = (key: string, fields: Partial<AccountEntry> = {}): AccountEntry =>
  ({ key, agent: 'claude', name: null, status: { loggedIn: true, email: `${key}@example.com` }, needsLogin: false, loginExpiresAt: '2026-12-10T00:00:00.000Z', ...fields }) as AccountEntry
const accounts = (active: string, list: AccountEntry[]): AccountView => ({ active, accounts: list }) as AccountView

function input(fields: Partial<Omit<HoldsInput, 'chain'>> & { lanes?: object[] } = {}): HoldsInput {
  const { lanes = [], ...rest } = fields
  return {
    config: { shared: { ci: { guard: true, kinds: ['forgejo'] } }, projects: { p1: { ci: { guard: true, kinds: ['forgejo'] }, branch: 'dev' } } },
    chain: { active: lanes, projects: {}, leftovers: {}, skipped: {} },
    ci: {},
    mainCi: {},
    fixes: {},
    sessions: [],
    tasks: [],
    forwards: {},
    works: {},
    account: accounts('', []),
    ...rest,
  } as unknown as HoldsInput
}

const holds = (fields: Partial<Holds> = {}): Holds => ({ ...NO_HOLDS, projects: new Set(['p1']), branches: { p1: 'dev' }, ...fields })
const none = new Set<string>()
const p1 = new Set(['p1'])

describe('holdsOf', () => {
  it("tells a project's lanes held on an error, on the limit, going", () => {
    const held = lane({ paused: true, error: notice('chain.launchFailed', {}) })
    expect(holdsOf(input({ lanes: [held, lane()] })).chains.p1).toEqual({ held: true, limit: false, going: true })
    expect(holdsOf(input({ lanes: [lane({ paused: true, error: notice('chain.limitSpent', {}) })] })).chains.p1).toEqual({ held: true, limit: true, going: false })
    expect(holdsOf(input({ lanes: [lane({ limitUntil: '2026-12-09T15:00:00.000Z' })] })).chains.p1).toEqual({ held: false, limit: true, going: true })
    expect(holdsOf(input()).chains).toEqual({})
  })

  it("tells a project's main red, green on its counted CI, pending while judged, clear with no counted CI", () => {
    expect(holdsOf(input({ ci: { p1: [view('failure')] } })).main.p1).toBe('red')
    expect(holdsOf(input({ ci: { p1: [view('success')] } })).main.p1).toBe('green')
    expect(holdsOf(input({ ci: { p1: [view('running')] } })).main.p1).toBe('pending')
    expect(holdsOf(input({ ci: { p1: [view('failure')] }, mainCi: { p1: { pushes: {}, judging: 'abc1234' } } })).main.p1).toBe('pending')
    expect(holdsOf(input({ ci: { p1: [{ ...view('success'), kind: 'github' } as CiView] } })).main.p1).toBe('clear')
    const paused = lane({ paused: true, error: notice('ci.failed', { commit: 'abc1234' }) })
    expect(holdsOf(input({ lanes: [paused], ci: { p1: [view('success', 'def5678')] } })).main.p1).toBe('red')
    expect(holdsOf(input()).branches).toEqual({ p1: 'dev' })
  })
})

describe('holdsOf: secret requests (BTN-2156)', () => {
  it("keys each open request by its chat or task and the secret's name", () => {
    const requests = [{ task: 'ABC-1', chat: null, fields: [{ name: 'MAIL' }] }, { task: null, chat: 'c1', fields: [{ name: 'KEY' }, { name: 'PIN' }] }]
    expect([...holdsOf(input({ secretRequests: requests })).secrets]).toEqual(['ABC-1|MAIL', 'c1|KEY, PIN'])
    expect(holdsOf(input()).secrets.size).toBe(0)
  })

  it("keys a browser's open card by its id (BTN-2209)", () => {
    expect([...holdsOf(input({ browserConsents: [{ id: 'c1', task: 'ABC-1', chat: null }, { id: 'c2', task: null, chat: 'chat-1' }] })).secrets]).toEqual(['ABC-1|consent|c1', 'chat-1|consent|c2'])
  })
})

describe('holdClosing: the chain held', () => {
  const hold: Hold = { kind: 'chain', project: 'p1' }

  it('says resumed once no lane is held and one goes, not while it is held or paused by hand', () => {
    expect(holdClosing(hold, holds({ chains: { p1: { held: false, limit: false, going: true } } }), p1)).toEqual({ how: 'resumed' })
    expect(holdClosing(hold, holds({ chains: { p1: { held: true, limit: false, going: true } } }), p1)).toBeNull()
    expect(holdClosing(hold, holds({ chains: { p1: { held: false, limit: false, going: false } } }), p1)).toBeNull()
  })

  it('says no longer current once a chain seen since the start stopped or its project was removed', () => {
    expect(holdClosing(hold, holds(), p1)).toEqual({ how: 'stale' })
    expect(holdClosing(hold, holds(), none)).toBeNull()
    expect(holdClosing(hold, holds({ projects: new Set(['p2']) }), none)).toEqual({ how: 'stale' })
  })
})

describe('holdClosing: a session that stopped and waits (BTN-2137)', () => {
  const at = '2026-12-14T10:00:10.000Z'
  const hold: Hold = { kind: 'stop', project: 'p1', session: 's1', at }
  const current = { task: 'ABC-1', sessionId: 's1', since: at }
  const session = (over: object = {}) => ({ task: 'ABC-1', sessionId: 's1', lamp: 'waiting', apiError: null, feed: [{ at, kind: 'text', text: 'Which one?' }], ...over })
  const now = (lanes: object[], sessions: object[]) => holdClosing(hold, holdsOf(input({ lanes, sessions } as never)), p1)

  it('stays while the session rests at the same stop, its chain paused too, and before the session is read', () => {
    expect(now([lane({ current })], [session()])).toBeNull()
    expect(now([lane({ current, paused: true })], [session()])).toBeNull()
    expect(now([lane({ current })], [])).toBeNull()
  })

  it('says answered once the session goes on or stopped anew', () => {
    expect(now([lane({ current })], [session({ lamp: 'working' })])).toEqual({ how: 'answered' })
    expect(now([lane({ current })], [session({ feed: [{ at: '2026-12-14T10:30:00.000Z', kind: 'text', text: 'Next?' }] })])).toEqual({ how: 'answered' })
  })

  it('says ended for a session gone, no longer current for a task closed, skipped or handed to a new session', () => {
    expect(now([lane({ current })], [session({ lamp: 'finished' })])).toEqual({ how: 'ended' })
    expect(now([lane({ current: null })], [session()])).toEqual({ how: 'stale' })
    expect(now([lane({ current: { ...current, sessionId: 's2' } })], [session()])).toEqual({ how: 'stale' })
    expect(now([], [session()])).toEqual({ how: 'stale' })
  })

  describe('of a task unattended mode skipped (BTN-2139)', () => {
    const skip: Hold = { kind: 'skip', project: 'p1', task: 'ABC-1', session: 's1', at }
    const after = (skipped: string[], sessions: object[], lanes: object[] = []) => {
      const state = input({ lanes, sessions } as never)
      return holdClosing(skip, holdsOf({ ...state, chain: { ...state.chain, skipped: { p1: skipped } } }), p1)
    }

    it('stays while the session rests there, though the chain went on or ended, and before the session is read', () => {
      expect(after(['ABC-1'], [session()], [lane({ current: { task: 'ABC-2', sessionId: 's2', since: at } })])).toBeNull()
      expect(after(['ABC-1'], [session()])).toBeNull()
      expect(after(['ABC-1'], [])).toBeNull()
      expect(after([], [session()], [lane({ current })])).toBeNull()
    })

    it('says answered once the session goes on, ended once it is gone, no longer current once the task is out of the skipped', () => {
      expect(after(['ABC-1'], [session({ lamp: 'working' })])).toEqual({ how: 'answered' })
      expect(after(['ABC-1'], [session({ lamp: 'finished' })])).toEqual({ how: 'ended' })
      expect(after([], [session()])).toEqual({ how: 'stale' })
    })
  })
})

describe('holdClosing: the limit with no other account', () => {
  const hold: Hold = { kind: 'limit', project: 'p1', account: 'one' }
  const going = { p1: { held: false, limit: false, going: true } }

  it('says the limit reset once the chain is off it on the same account, switched once another is active', () => {
    expect(holdClosing(hold, holds({ chains: { p1: { held: false, limit: true, going: false } }, account: accounts('one', [account('one')]) }), p1)).toBeNull()
    expect(holdClosing(hold, holds({ chains: going, account: accounts('one', [account('one')]) }), p1)).toEqual({ how: 'reset' })
    expect(holdClosing(hold, holds({ chains: going, account: accounts('two', [account('one'), account('two', { name: 'Work' })]) }), p1)).toEqual({ how: 'switched', name: 'Work' })
  })

  it('waits for the accounts to be read', () => {
    expect(holdClosing(hold, holds({ chains: going }), p1)).toBeNull()
  })
})

describe('holdClosing: a red main', () => {
  const hold: Hold = { kind: 'red', project: 'p1' }

  it("says the project's own branch is green again on its CI, and nothing while red or judged", () => {
    expect(holdClosing(hold, holds({ main: { p1: 'green' } }), none)).toEqual({ how: 'green', branch: 'dev' })
    expect(holdClosing(hold, holds({ main: { p1: 'red' } }), p1)).toBeNull()
    expect(holdClosing(hold, holds({ main: { p1: 'pending' } }), p1)).toBeNull()
  })

  it('takes a project with no counted CI as green once it is not red, but only with its chain seen since the start', () => {
    expect(holdClosing(hold, holds({ main: { p1: 'clear' } }), p1)).toEqual({ how: 'green', branch: 'dev' })
    expect(holdClosing(hold, holds({ main: { p1: 'clear' } }), none)).toBeNull()
  })
})

describe('holdClosing: a sign-in ending', () => {
  const hold: Hold = { kind: 'signIn', account: 'one', at: '2026-12-10T00:00:00.000Z' }

  it('says signed in again once the sign-in ends later, not while it is the same or the account must sign in', () => {
    expect(holdClosing(hold, holds({ account: accounts('one', [account('one', { loginExpiresAt: '2027-01-09T00:00:00.000Z' })]) }), none)).toEqual({ how: 'signedIn' })
    expect(holdClosing(hold, holds({ account: accounts('one', [account('one')]) }), none)).toBeNull()
    expect(holdClosing(hold, holds({ account: accounts('one', [account('one', { needsLogin: true, loginExpiresAt: null })]) }), none)).toBeNull()
  })

  it('says no longer current once the account is gone, nothing before the accounts are read', () => {
    expect(holdClosing(hold, holds({ account: accounts('two', [account('two')]) }), none)).toEqual({ how: 'stale' })
    expect(holdClosing(hold, holds(), none)).toBeNull()
  })

  it("follows a machine's folder by what its machine told, never a hub folder of the same key (BTN-2602)", () => {
    const there: Hold = { ...hold, machine: 'm1' }
    const folder = (fields: object = {}) => ({ key: 'one', agent: 'claude', email: null, signedIn: true, loginExpiresAt: hold.at, ...fields })
    const told = (list: object[], live = ['hub', 'm1']) =>
      holdsOf(input({ account: accounts('one', [account('one', { loginExpiresAt: '2027-01-09T00:00:00.000Z' })]), machineSignIns: [{ machine: 'm1', accounts: list }], liveMachines: live } as unknown as Partial<HoldsInput>))
    const closed = (state: Holds) => holdClosing(there, state, none)
    expect(closed(told([folder({ loginExpiresAt: '2027-01-09T00:00:00.000Z' })]))).toEqual({ how: 'signedIn' })
    expect(closed(told([folder()]))).toBeNull()
    expect(closed(told([folder({ signedIn: false, loginExpiresAt: '2027-01-09T00:00:00.000Z' })]))).toBeNull()
    expect(closed(told([]))).toEqual({ how: 'stale' })
    // A machine the hub has not heard since it started says nothing; a revoked one ends it.
    expect(closed(holdsOf(input({ liveMachines: ['hub', 'm1'] } as unknown as Partial<HoldsInput>)))).toBeNull()
    expect(closed(holdsOf(input({ liveMachines: ['hub'] } as unknown as Partial<HoldsInput>)))).toEqual({ how: 'stale' })
  })
})

describe('holdClosing: a limit reset that ends (BTN-981)', () => {
  const at = '2026-12-10T08:59:00.000Z'
  const hold: Hold = { kind: 'reset', accounts: ['one', 'two'], at }
  const with_ = (key: string, ends: string[] | null) =>
    account(key, { limits: { ...(ends !== null && { resets: { available: ends.length, applicable: null, list: ends.map((expiresAt) => ({ clears: [], expiresAt })), updatedAt: at } }) } as never })
  const closing = (one: string[] | null, two: string[] | null, now: string) =>
    holdClosing(hold, holds({ account: accounts('one', [with_('one', one), with_('two', two)]) }), none, new Date(now))
  const before = '2026-12-09T00:00:00.000Z'
  const after = '2026-12-10T09:00:00.000Z'

  it('holds while an account has it, and is used once none does before its end', () => {
    expect(closing([], ['2026-12-10T08:59:59.000Z'], before)).toBeNull()
    expect(closing(['2026-12-20T00:00:00.000Z'], [], before)).toEqual({ how: 'resetUsed' })
    expect(closing([], [], after)).toEqual({ how: 'resetExpired' })
  })

  it('waits while a reading is missing, and only stops being current once the end passed without one', () => {
    expect(closing([], null, before)).toBeNull()
    expect(closing([], null, after)).toEqual({ how: 'stale' })
  })

  it('says no longer current once the accounts are gone, nothing before they are read', () => {
    expect(holdClosing(hold, holds({ account: accounts('x', [account('x')]) }), none, new Date(before))).toEqual({ how: 'stale' })
    expect(holdClosing(hold, holds(), none, new Date(after))).toBeNull()
  })
})
