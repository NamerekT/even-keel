import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { UsageAnswer } from './usage.js'
import { LimitsWatcher } from './watcher.js'

const HOME: AccountHome = { key: 'global', dir: '/home/john/.claude', global: true, agent: 'claude' }
const LIMITS: UsageAnswer = {
  kind: 'limits',
  limits: { fiveHour: { usedPercentage: 16, resetsAt: 2_000_000_000 }, sevenDay: { usedPercentage: 36, resetsAt: 2_000_000_000 } },
} as unknown as UsageAnswer

function watcherOf(
  answers: (() => UsageAnswer)[],
  online: () => boolean = () => true,
  accounts: { ready: () => boolean; apiKey: () => boolean; needsLogin?: () => boolean; limitsHidden?: () => boolean } = {
    ready: () => true,
    apiKey: () => false,
  },
) {
  const errors: string[] = []
  const asked: string[] = []
  const watcher = new LimitsWatcher({
    file: '/nonexistent/limits.json',
    intervalMs: 60_000,
    homes: () => [HOME],
    ownerOf: () => undefined,
    usage: (home) => async () => {
      asked.push(home.key)
      return answers.shift()!()
    },
    usageIntervalMs: 300_000,
    online: async () => online(),
    offlineRetryMs: 30_000,
    notBefore: () => null,
    accessExpired: () => false,
    ready: accounts.ready,
    apiKey: accounts.apiKey,
    needsLogin: accounts.needsLogin ?? (() => false),
    ...(accounts.limitsHidden === undefined ? {} : { limitsHidden: accounts.limitsHidden }),
    onChange: () => {},
    onError: (error) => errors.push(String(error)),
  })
  const poll = async () => {
    watcher.refresh()
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
  }
  return { watcher, errors, asked, poll }
}

const failing = () => {
  throw new Error('exit code 1 / network down')
}

describe('LimitsWatcher', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('does not ask a signed-out account, and starts polling after sign-in', async () => {
    let needsLogin = true
    const { watcher, asked, errors, poll } = watcherOf([() => LIMITS], () => true, {
      ready: () => true, apiKey: () => false, needsLogin: () => needsLogin,
    })
    await poll()
    expect(asked).toEqual([])
    expect(errors).toEqual([])
    needsLogin = false
    await poll()
    expect(asked).toEqual(['global'])
    expect(watcher.usage('global').state).toBe('ok')
  })

  it('keeps the reason limits that were read give for holding the account, and drops it with the next answer', async () => {
    const capped = { ...LIMITS, reason: { code: 'usage.chatGptSpendCap', params: {} } } as UsageAnswer
    const { watcher, poll } = watcherOf([() => capped, () => LIMITS])
    await poll()
    expect(watcher.usage('global')).toMatchObject({ state: 'ok', reason: { code: 'usage.chatGptSpendCap' } })
    await vi.advanceTimersByTimeAsync(300_000)
    await poll()
    expect(watcher.usage('global')).toMatchObject({ state: 'ok', reason: null })
  })

  it('logs the structure of an unreadable answer once, with the line that says so (BTN-2724)', async () => {
    const unread: UsageAnswer = { kind: 'unknown', reason: { code: 'usage.noSession', params: {} }, shape: '{plan: string}' }
    const { errors, asked, poll } = watcherOf([() => unread, () => unread, () => unread])
    await poll()
    await vi.advanceTimersByTimeAsync(300_000)
    await poll()
    expect(asked.length).toBeGreaterThan(1)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/answered without readable limits: .+; its fields: \{plan: string\}$/)
  })

  it('hides and forgets an unreadable poll when the account needs sign-in', async () => {
    let needsLogin = false
    const unread: UsageAnswer = { kind: 'unknown', reason: { code: 'usage.noSession', params: {} } }
    const { watcher, asked, poll } = watcherOf([() => unread], () => true, {
      ready: () => true, apiKey: () => false, needsLogin: () => needsLogin,
    })
    await poll()
    expect(watcher.usage('global').state).toBe('unread')
    needsLogin = true
    expect(watcher.usage('global').state).toBe('waiting')
    await poll()
    needsLogin = false
    expect(watcher.usage('global').state).toBe('waiting')
    expect(asked).toEqual(['global'])
  })

  describe('when the /usage calls fail (BTN-2285)', () => {
    const START = Date.parse('2026-12-22T20:35:14Z')
    const MINUTE = 60_000

    beforeEach(() => {
      vi.useRealTimers()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: START })
    })

    it('keeps two failures within one short outage to the log', async () => {
      const { watcher, errors, poll } = watcherOf([() => LIMITS, failing, failing])
      await poll()
      await poll()
      vi.setSystemTime(START + 37_000)
      await poll()
      expect(watcher.usage('global').state).toBe('ok')
      expect(errors).toHaveLength(2)
      expect(errors[1]).toContain('retrying at the next poll: exit code 1 / network down')
    })

    it('shows the failure once the calls have failed for 15 minutes', async () => {
      const { watcher, poll } = watcherOf([failing, failing, failing])
      await poll()
      vi.setSystemTime(START + 15 * MINUTE - 1)
      await poll()
      expect(watcher.usage('global').state).toBe('waiting')
      vi.setSystemTime(START + 15 * MINUTE)
      await poll()
      expect(watcher.usage('global').state).toBe('unread')
      expect(watcher.usage('global').reason?.detail).toBe('exit code 1 / network down')
    })

    it('counts the 15 minutes anew after a poll that answers', async () => {
      const { watcher, poll } = watcherOf([failing, () => LIMITS, failing, failing])
      await poll()
      vi.setSystemTime(START + 10 * MINUTE)
      await poll()
      vi.setSystemTime(START + 20 * MINUTE)
      await poll()
      expect(watcher.usage('global').state).toBe('ok')
      vi.setSystemTime(START + 35 * MINUTE)
      await poll()
      expect(watcher.usage('global').state).toBe('unread')
    })

    it('counts the 15 minutes anew once another machine has polled the account', async () => {
      const { watcher, poll } = watcherOf([failing, failing])
      await poll()
      watcher.plan({ skip: ['global'] })
      watcher.plan({ skip: [] })
      vi.setSystemTime(START + 60 * MINUTE)
      await poll()
      expect(watcher.usage('global').state).toBe('waiting')
    })

    it('shows an answer that cannot be read at once', async () => {
      const { watcher, poll } = watcherOf([() => ({ kind: 'unknown', reason: { code: 'usage.noSession', params: {} } })])
      await poll()
      expect(watcher.usage('global')).toMatchObject({ state: 'unread', reason: { code: 'usage.noSession' } })
    })

    it('counts the account read once its polls have failed for 15 minutes, so a chain does not wait for ever', async () => {
      const { watcher, poll } = watcherOf([failing, failing])
      await poll()
      expect(watcher.unread('global')).toBe(true)
      vi.setSystemTime(START + 15 * MINUTE)
      await poll()
      expect(watcher.unread('global')).toBe(false)
    })
  })

  it('does not ask /usage while the network is down, and asks again soon after', async () => {
    let up = false
    const { watcher, errors, asked, poll } = watcherOf([() => LIMITS], () => up)
    await poll()
    expect(asked).toEqual([])
    expect(errors).toEqual([])
    expect(watcher.usage('global').state).toBe('waiting')
    up = true
    vi.advanceTimersByTime(30_000)
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
    expect(asked).toEqual(['global'])
    expect(watcher.usage('global').state).toBe('ok')
  })

  it('counts the account unread until a poll answers, even past a lone failure', async () => {
    const { watcher, poll } = watcherOf([failing, () => LIMITS])
    expect(watcher.unread('global')).toBe(true)
    await poll()
    expect(watcher.unread('global')).toBe(true)
    await poll()
    expect(watcher.unread('global')).toBe(false)
  })

  it('tells when the next poll is due, for a chain that waits for it', async () => {
    const { watcher, poll } = watcherOf([failing])
    expect(watcher.nextPoll()).toBeNull()
    await poll()
    const due = Date.parse(watcher.nextPoll()!) - Date.now()
    expect(due).toBeGreaterThan(290_000)
    expect(due).toBeLessThanOrEqual(300_000)
  })

  it('does not count unread an account that is never polled', () => {
    expect(watcherOf([], () => true, { ready: () => true, apiKey: () => true }).watcher.unread('global')).toBe(false)
    expect(watcherOf([], () => true, { ready: () => true, apiKey: () => false, needsLogin: () => true }).watcher.unread('global')).toBe(false)
    expect(watcherOf([]).watcher.unread('other')).toBe(false)
  })

  it('does not count unread from the start an account with nothing to read, and still tells the page why', async () => {
    const none: UsageAnswer = { kind: 'missing', reason: { code: 'usage.openCodeNone', params: {} } }
    const { watcher, asked, poll } = watcherOf([() => none], () => true, { ready: () => true, apiKey: () => false, limitsHidden: () => true })
    expect(watcher.unread('global')).toBe(false)
    expect(watcher.outdated('global')).toBe(false)
    await poll()
    expect(asked).toEqual(['global'])
    expect(watcher.usage('global')).toMatchObject({ state: 'stale', reason: none.reason })
  })

  it('does not ask /usage before the accounts are read, so an API account is not asked at the start', async () => {
    let ready = false
    const { watcher, errors, asked, poll } = watcherOf([], () => true, { ready: () => ready, apiKey: () => ready })
    await poll()
    expect(asked).toEqual([])
    expect(watcher.deferred).toBe(true)
    vi.advanceTimersByTime(300_000)
    expect(asked).toEqual([])
    ready = true
    await poll()
    expect(watcher.deferred).toBe(false)
    expect(asked).toEqual([])
    expect(errors).toEqual([])
  })
})

describe('LimitsWatcher.report', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  const window = (usedPercentage: number) => ({ usedPercentage, resetsAt: '2099-01-01T00:00:00.000Z' })
  const polled: UsageAnswer = {
    kind: 'limits',
    limits: { fiveHour: window(16), sevenDay: window(36), updatedAt: '2026-01-01T12:00:00.000Z', source: 'usage' },
  }

  it('shows a session\'s windows over the last poll until a newer poll', async () => {
    const answers = [() => polled, () => ({ ...polled, limits: { ...polled.limits, updatedAt: '2026-01-01T12:10:00.000Z' } }) as UsageAnswer]
    const { watcher, poll } = watcherOf(answers)
    await poll()
    watcher.report('global', { fiveHour: window(18) }, '2026-01-01T12:01:00.000Z')
    expect(watcher.limits('global')).toEqual({ fiveHour: window(18), sevenDay: window(36), updatedAt: '2026-01-01T12:01:00.000Z', source: 'sdk' })
    watcher.report('global', { sevenDay: window(37) }, '2026-01-01T12:02:00.000Z')
    expect(watcher.limits('global')).toMatchObject({ fiveHour: window(18), sevenDay: window(37), source: 'sdk' })
    await poll()
    expect(watcher.limits('global')).toMatchObject({ fiveHour: window(16), source: 'usage' })
  })

  it('keeps the newer windows when a poll answers with older ones', async () => {
    const newer = { ...polled.limits, sevenDay: window(100), updatedAt: '2026-01-01T12:10:00.000Z' }
    const { watcher, poll } = watcherOf([() => ({ kind: 'limits', limits: newer }), () => polled])
    await poll()
    await poll()
    expect(watcher.limits('global')).toMatchObject({ sevenDay: window(100), updatedAt: '2026-01-01T12:10:00.000Z' })
    expect(watcher.usage('global').state).toBe('ok')
  })

  it('passes over a report older than what is known, so a session read late does not roll back a poll or a newer report', async () => {
    const { watcher, poll } = watcherOf([() => polled])
    await poll()
    watcher.report('global', { fiveHour: window(10) }, '2026-01-01T11:59:00.000Z')
    expect(watcher.limits('global')).toMatchObject({ fiveHour: window(16), source: 'usage' })
    watcher.report('global', { fiveHour: window(30) }, '2026-01-01T12:05:00.000Z')
    watcher.report('global', { fiveHour: window(20) }, '2026-01-01T12:04:00.000Z')
    expect(watcher.limits('global')).toMatchObject({ fiveHour: window(30), updatedAt: '2026-01-01T12:05:00.000Z' })
  })

  it("shares a Codex session's report with a folder of the same ChatGPT account", () => {
    const homes: AccountHome[] = [
      { key: 'codex', dir: '/home/john/.codex', global: false, agent: 'codex' },
      { key: 'opencode', dir: '/home/john/.opencode', global: false, agent: 'opencode' },
    ]
    const watcher = new LimitsWatcher({
      file: '/nonexistent/limits.json', intervalMs: 60_000, homes: () => homes, ownerOf: () => undefined, usage: () => undefined,
      usageIntervalMs: 300_000, online: async () => true, offlineRetryMs: 30_000, notBefore: () => null, accessExpired: () => false,
      ready: () => true, apiKey: () => false, needsLogin: () => false, onChange: () => {}, onError: () => {},
    })
    watcher.report('opencode', { fiveHour: window(40), pool: 'chatgpt:acct-1' }, '2026-01-01T12:00:00.000Z')
    watcher.report('codex', { fiveHour: window(97), pool: 'chatgpt:acct-1' }, '2026-01-01T12:01:00.000Z')
    expect(watcher.limits('opencode')).toMatchObject({ fiveHour: window(97), pool: 'chatgpt:acct-1' })
  })

  it('shares the allowance of one GitHub user between a Copilot and an OpenCode folder (BTN-574)', () => {
    const homes: AccountHome[] = [
      { key: 'github', dir: '/home/john/.copilot', global: false, agent: 'copilot' },
      { key: 'opencode', dir: '/home/john/.opencode', global: false, agent: 'opencode' },
      { key: 'other', dir: '/home/john/.copilot-2', global: false, agent: 'copilot' },
    ]
    const watcher = new LimitsWatcher({
      file: '/nonexistent/limits.json', intervalMs: 60_000, homes: () => homes, ownerOf: () => undefined, usage: () => undefined,
      usageIntervalMs: 300_000, online: async () => true, offlineRetryMs: 30_000, notBefore: () => null, accessExpired: () => false,
      ready: () => true, apiKey: () => false, needsLogin: () => false, onChange: () => {}, onError: () => {},
    })
    watcher.report('opencode', { month: window(40), pool: 'copilot:octocat' }, '2026-01-01T12:00:00.000Z')
    watcher.report('github', { month: window(70), pool: 'copilot:octocat' }, '2026-01-01T12:01:00.000Z')
    watcher.report('other', { month: window(99), pool: 'copilot:janedoe' }, '2026-01-01T12:02:00.000Z')
    expect(watcher.limits('opencode')).toMatchObject({ month: window(70), pool: 'copilot:octocat' })
  })

  it('shows nothing for an API account', () => {
    const { watcher } = watcherOf([], () => true, { ready: () => true, apiKey: () => true })
    watcher.report('global', { fiveHour: window(18) }, '2026-01-01T12:01:00.000Z')
    expect(watcher.limits('global')).toBeNull()
  })
})

describe('LimitsWatcher on a long token (BTN-1005)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  const window = (usedPercentage: number) => ({ usedPercentage, resetsAt: '2099-01-01T00:00:00.000Z' })
  const FULL: AccountHome = { key: 'full', dir: '/home/john/.claude-accounts/full', global: false, agent: 'claude' }
  const TOKEN: AccountHome = { key: 'token', dir: '/home/john/.claude-accounts/token', global: false, agent: 'claude' }

  function tokenWatcher(sameAs: string | undefined) {
    const asked: string[] = []
    const watcher = new LimitsWatcher({
      file: '/nonexistent/limits.json',
      intervalMs: 60_000,
      homes: () => [FULL, TOKEN],
      ownerOf: () => undefined,
      usage: (home) => async () => {
        asked.push(home.key)
        return { kind: 'limits', limits: { fiveHour: window(16), sevenDay: window(36), updatedAt: '2026-01-01T12:00:00.000Z', source: 'usage' } }
      },
      usageIntervalMs: 300_000,
      online: async () => true,
      offlineRetryMs: 30_000,
      notBefore: () => null,
      accessExpired: () => false,
      ready: () => true,
      apiKey: () => false,
      needsLogin: () => false,
      longToken: (key) => (key === TOKEN.key ? { sameAs } : undefined),
      onChange: () => {},
      onError: () => {},
    })
    const poll = async () => {
      watcher.refresh()
      for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
    }
    return { watcher, asked, poll }
  }

  it('never asks /usage of the token folder, keeps what its sessions told across polls and counts it read', async () => {
    const { watcher, asked, poll } = tokenWatcher(undefined)
    expect(watcher.usage('token').state).toBe('ok')
    expect(watcher.unread('token')).toBe(false)
    watcher.report('token', { fiveHour: window(22), sevenDay: window(34) }, '2026-01-01T12:01:00.000Z')
    await poll()
    expect(asked).toEqual(['full'])
    expect(watcher.limits('token')).toMatchObject({ fiveHour: window(22), sevenDay: window(34), source: 'sdk' })
    expect(watcher.limits('full')).toMatchObject({ fiveHour: window(16), source: 'usage' })
  })

  it("shows the limits of the folder the token is of, and puts its sessions' windows there", async () => {
    const { watcher, asked, poll } = tokenWatcher('full')
    await poll()
    expect(asked).toEqual(['full'])
    expect(watcher.limits('token')).toEqual(watcher.limits('full'))
    expect(watcher.usage('token')).toEqual(watcher.usage('full'))
    watcher.report('token', { fiveHour: window(30) }, '2026-01-01T12:05:00.000Z')
    expect(watcher.limits('full')).toMatchObject({ fiveHour: window(30), sevenDay: window(36), source: 'sdk' })
  })
})

describe('LimitsWatcher.spendMonth', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  const month = { usedPercentage: 90.7, resetsAt: '2099-01-01T00:00:00.000Z', left: 28 }
  const polled: UsageAnswer = { kind: 'limits', limits: { fiveHour: null, sevenDay: null, month, updatedAt: '2026-01-01T12:00:00.000Z', source: 'api' } }

  it('shows the month spent from a refusal until a newer poll', async () => {
    const later = { ...polled, limits: { ...polled.limits, updatedAt: '2026-01-01T12:10:00.000Z' } } as UsageAnswer
    const { watcher, poll } = watcherOf([() => polled, () => later])
    await poll()
    watcher.spendMonth('global', '2026-01-01T12:02:00.000Z')
    expect(watcher.limits('global')).toMatchObject({ month: { usedPercentage: 100, left: 0, resetsAt: month.resetsAt }, updatedAt: '2026-01-01T12:02:00.000Z' })
    await poll()
    expect(watcher.limits('global')).toMatchObject({ month: { left: 28 }, updatedAt: '2026-01-01T12:10:00.000Z' })
  })

  it('leaves alone a poll newer than the refusal and an account with no month', async () => {
    const { watcher, poll } = watcherOf([() => polled])
    await poll()
    watcher.spendMonth('global', '2026-01-01T11:59:00.000Z')
    expect(watcher.limits('global')).toMatchObject({ month: { left: 28 }, updatedAt: '2026-01-01T12:00:00.000Z' })
    const { watcher: none } = watcherOf([])
    none.spendMonth('global', '2026-01-01T12:02:00.000Z')
    expect(none.limits('global')).toBeNull()
  })
})
