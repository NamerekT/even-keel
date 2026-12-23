import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../account/model.js'
import type { LimitReset, ResetSpan } from '../limits/resets.js'
import { notice } from '../notice/notice.js'
import { observe, watchedOf, type EventMemory, type WatchInput } from './watch.js'

const NOW = '2030-01-01T10:00:00.000Z'
const END = '2030-01-03T08:59:59.000Z'
const MINUTE = '2030-01-03T08:59:00.000Z'
const FULL: ResetSpan[] = ['fiveHour', 'sevenDay']
const full = (expiresAt: string | null = END): LimitReset => ({ clears: FULL, expiresAt })

interface Fields {
  week?: number
  pool?: string
}

/** `list: null` — the account's resets are not known. */
const account = (key: string, list: LimitReset[] | null, { week = 64, pool }: Fields = {}): AccountEntry =>
  ({
    key,
    agent: 'claude',
    name: `${key}.doe`,
    needsLogin: false,
    loginExpiresAt: null,
    usage: { state: 'ok' },
    limits: {
      fiveHour: null,
      sevenDay: { usedPercentage: week, resetsAt: '2030-01-05T00:00:00.000Z' },
      updatedAt: NOW,
      source: 'usage',
      ...(pool !== undefined && { pool }),
      ...(list !== null && { resets: { available: list.length, applicable: null, list, updatedAt: NOW } }),
    },
  }) as unknown as AccountEntry

const stateOf = (accounts: AccountEntry[], resetDays?: number): WatchInput =>
  ({
    config: { shared: { ci: { guard: true, kinds: [] }, ...(resetDays !== undefined && { notifications: { resetDays } }) }, projects: {}, feeds: {} },
    chain: { active: [], projects: {}, leftovers: {}, skipped: {} },
    ci: {},
    mainCi: {},
    fixes: {},
    sessions: [],
    tasks: [],
    forwards: {},
    works: {},
    cliVersions: [],
    packages: { gateway: null, projects: {} },
    account: { accounts, pool: [] },
    configError: null,
    trackers: [],
  }) as unknown as WatchInput

/** The log over the looks given, after a first one with no accounts: what each look wrote. */
function log(memory: EventMemory | null = null) {
  let kept = memory ?? observe(null, watchedOf(stateOf([]), undefined, new Date(NOW)), new Date(NOW)).memory
  return {
    look(accounts: AccountEntry[], at = NOW, resetDays?: number) {
      const now = new Date(at)
      const step = observe(kept, watchedOf(stateOf(accounts, resetDays), undefined, now), now)
      kept = step.memory
      return step.drafts.map((draft) => draft.notice)
    },
    memory: () => kept,
  }
}

const row = (key: string, percent = 64) => ({ key, name: `${key}.doe`, kind: 'full' as const, used: { span: 'sevenDay' as const, percent } })
const ends = (accounts: ReturnType<typeof row>[], last = false, at = MINUTE) => notice('eventLog.resetEnds', { at, last, accounts })

describe('a limit reset that ends soon (BTN-981)', () => {
  it('writes one entry for the accounts whose resets end in the same minute, as information', () => {
    const accounts = [account('jane', [full()]), account('john', [full('2030-01-03T08:59:10.000Z')]), account('far', [full('2030-01-09T00:00:00.000Z')]), account('none', [full(null)])]
    expect(log().look(accounts)).toEqual([ends([row('jane'), row('john')])])
    const [draft] = watchedOf(stateOf(accounts), undefined, new Date(NOW)).conditions.values()
    expect(draft).toMatchObject({ level: 'info', place: { view: 'accounts' } })
  })

  it('leaves an account with almost nothing used out of the first message, not out of the last day', () => {
    const { look } = log()
    expect(look([account('jane', [full()], { week: 9 })])).toEqual([])
    expect(look([account('jane', [full()], { week: 9 })], '2030-01-02T10:00:00.000Z')).toEqual([ends([row('jane', 9)], true)])
  })

  it('takes the days of the setting', () => {
    expect(log().look([account('jane', [full('2030-01-06T08:00:00.000Z')])], NOW, 7)).toEqual([ends([row('jane')], false, '2030-01-06T08:00:00.000Z')])
  })

  it('tells of the folders of one subscription once', () => {
    expect(log().look([account('jane', [full()], { pool: 'chatgpt:1' }), account('copy', [full()], { pool: 'chatgpt:1' })])).toEqual([ends([row('jane')])])
  })

  it('does not tell again after a reading that failed for hours or a week that emptied', () => {
    const { look } = log()
    expect(look([account('jane', [full()])])).toHaveLength(1)
    expect(look([account('jane', null)], '2030-01-01T13:00:00.000Z')).toEqual([])
    expect(look([account('jane', [full()], { week: 0 })], '2030-01-01T14:00:00.000Z')).toEqual([])
    expect(look([account('jane', [full()])], '2030-01-01T15:00:00.000Z')).toEqual([])
  })
})

describe('a limit reset gone', () => {
  const FAR = '2030-01-20T00:00:00.000Z'
  const used = notice('eventLog.resetUsed', { key: 'jane.doe', kind: 'full' })
  const expired = notice('eventLog.resetExpired', { key: 'jane.doe', kind: 'full' })

  it('is used when it goes before its end and expired when after', () => {
    const { look } = log()
    look([account('jane', [full('2030-01-01T11:00:00.000Z'), full(FAR)], { week: 0 })])
    expect(look([account('jane', [full('2030-01-01T11:00:00.000Z')], { week: 0 })], '2030-01-01T10:30:00.000Z')).toEqual([used])
    expect(look([account('jane', [], { week: 0 })], '2030-01-01T11:05:00.000Z')).toEqual([expired])
    expect(look([account('jane', [], { week: 0 })], '2030-01-01T11:10:00.000Z')).toEqual([])
  })

  it('waits for a reading, and says nothing of one that ended while there was none', () => {
    const { look } = log()
    look([account('jane', [full('2030-01-01T11:00:00.000Z'), full(FAR)], { week: 0 })])
    expect(look([account('jane', null)], '2030-01-01T10:30:00.000Z')).toEqual([])
    expect(look([account('jane', null)], '2030-01-01T11:30:00.000Z')).toEqual([])
    expect(look([account('jane', [], { week: 0 })], '2030-01-01T12:00:00.000Z')).toEqual([used])
  })

  it('counts only a drop in the number: a date that came, went or moved is no use', () => {
    const { look } = log()
    look([account('jane', [full(null), full(null)])])
    expect(look([account('jane', [full(FAR), full(FAR)])])).toEqual([])
    expect(look([account('jane', [full(null), full(null)])])).toEqual([])
    expect(look([account('jane', [full('2030-01-21T00:00:00.000Z')])])).toEqual([used])
  })

  it('says nothing the first time an account is read, and is saved', () => {
    const first = observe(log().memory(), watchedOf(stateOf([account('jane', [full(FAR)])]), undefined, new Date(NOW)), new Date(NOW))
    expect([first.drafts, first.changed]).toEqual([[], true])
    expect(first.memory.resets).toEqual({ jane: [{ kind: 'full', at: FAR }] })
  })
})
