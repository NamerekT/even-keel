import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { askChatGpt, chatGptAccountIn, chatGptAccountOf, chatGptLimits, chatGptSignInIn, CHATGPT_RESETS_URL, CHATGPT_USAGE_URL } from './chatgpt.js'
import { notice } from '../notice/notice.js'

const AT = '2026-10-23T10:00:00.000Z'
const RESET_5H = Date.parse('2026-10-23T12:30:00.000Z') / 1000
const RESET_WEEK = Date.parse('2026-10-28T08:00:00.000Z') / 1000

const window = (used: number, minutes: number, resetAt: number) => ({
  used_percent: used,
  limit_window_seconds: minutes * 60,
  reset_after_seconds: 0,
  reset_at: resetAt,
})

const PLUS = {
  plan_type: 'plus',
  rate_limit: { allowed: true, limit_reached: false, primary_window: window(42, 300, RESET_5H), secondary_window: window(17, 10080, RESET_WEEK) },
  credits: null,
}

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'none' })}.${part(claims)}.sig`
}

function answering(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

describe('chatGptLimits', () => {
  it('reads the five-hour and the weekly window by their length', () => {
    expect(chatGptLimits(PLUS, AT)).toEqual({
      fiveHour: { usedPercentage: 42, resetsAt: '2026-10-23T12:30:00.000Z' },
      sevenDay: { usedPercentage: 17, resetsAt: '2026-10-28T08:00:00.000Z' },
      updatedAt: AT,
      source: 'api',
      open: true,
    })
  })

  it('is open only while the answer both allows a request and has not reached the limit', () => {
    const spent = (allowed: unknown, reached: unknown) => ({ ...PLUS, rate_limit: { ...PLUS.rate_limit, allowed, limit_reached: reached } })
    expect(chatGptLimits(spent(false, true), AT)?.open).toBe(false)
    expect(chatGptLimits(spent(true, true), AT)?.open).toBe(false)
    expect(chatGptLimits(spent(false, false), AT)?.open).toBe(false)
  })

  it('reads the free plan’s 30 days as the month and takes the reset from the seconds left when there is no time', () => {
    const free = { plan_type: 'free', rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 43200 * 60, reset_after_seconds: 3600 } } }
    expect(chatGptLimits(free, AT)).toEqual({
      fiveHour: null,
      sevenDay: null,
      month: { usedPercentage: 5, resetsAt: '2026-10-23T11:00:00.000Z' },
      updatedAt: AT,
      source: 'api',
    })
  })

  it('has nothing to read without a rate limit', () => {
    expect(chatGptLimits({ plan_type: 'plus', rate_limit: null }, AT)).toBeUndefined()
    expect(chatGptLimits('nope', AT)).toBeUndefined()
  })

  it('reads the Pro plan’s only window, the weekly one in primary_window, with no five-hour window', () => {
    const pro: unknown = JSON.parse(readFileSync('test/fixtures/limits/chatgpt-pro-wham-usage.json', 'utf8'))
    const limits = chatGptLimits(pro, '2030-01-07T10:00:00.000Z')
    expect(limits).toMatchObject({
      fiveHour: null,
      sevenDay: { usedPercentage: 31, resetsAt: '2030-01-13T08:00:00.000Z' },
      open: true,
      overage: { available: true, unlimited: false, balance: 120.5 },
    })
    expect(limits).not.toHaveProperty('month')
  })

  it('reads the banked limit resets, zero too, with the applicable count only when the answer has it', () => {
    const pro: unknown = JSON.parse(readFileSync('test/fixtures/limits/chatgpt-pro-wham-usage.json', 'utf8'))
    expect(chatGptLimits(pro, AT)?.resets).toEqual({ available: 0, applicable: 0, updatedAt: AT })
    expect(chatGptLimits({ ...PLUS, rate_limit_reset_credits: { available_count: 2, applicable_available_count: 1 } }, AT)?.resets)
      .toEqual({ available: 2, applicable: 1, updatedAt: AT })
    expect(chatGptLimits({ ...PLUS, rate_limit_reset_credits: { available_count: 3 } }, AT)?.resets).toEqual({ available: 3, applicable: null, updatedAt: AT })
  })

  it('reads no resets from an answer without a count it can trust', () => {
    for (const credits of [undefined, null, {}, { available_count: '2' }, { available_count: -1 }, { available_count: 1.5 }]) {
      expect(chatGptLimits({ ...PLUS, rate_limit_reset_credits: credits }, AT)).not.toHaveProperty('resets')
    }
  })
})

describe('chatGptAccountOf', () => {
  it('takes the account id out of the access token', () => {
    expect(chatGptAccountOf(jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acc-1' } }))).toBe('acc-1')
    expect(chatGptAccountOf('not-a-jwt')).toBeNull()
  })
})

describe('chatGptAccountIn', () => {
  it("reads the account of a Codex folder's sign-in, from its token when the id is not written", () => {
    expect(chatGptAccountIn(JSON.stringify({ tokens: { account_id: 'acc-2', access_token: 'x' } }))).toBe('acc-2')
    const access = jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acc-3' } })
    expect(chatGptAccountIn(JSON.stringify({ tokens: { access_token: access } }))).toBe('acc-3')
  })

  it('has none for an API key or no file', () => {
    expect(chatGptAccountIn(JSON.stringify({ OPENAI_API_KEY: 'sk-x', tokens: null }))).toBeNull()
    expect(chatGptAccountIn(undefined)).toBeNull()
  })
})

describe('chatGptSignInIn', () => {
  it('reads the access token expiry from its JWT, in milliseconds', () => {
    const expires = Date.parse(AT) / 1000 + 3600
    const token = jwt({ exp: expires })
    expect(chatGptSignInIn(JSON.stringify({ tokens: { access_token: token } }))).toEqual({ token, accountId: null, expiresAt: expires * 1000 })
  })

  it.each([undefined, 'tomorrow', 0, -1])('leaves an unreadable expiry unknown: %s', (exp) => {
    expect(chatGptSignInIn(JSON.stringify({ tokens: { access_token: jwt({ exp }) } }))).toMatchObject({ expiresAt: null })
  })
})

describe('askChatGpt', () => {
  it('asks with the token and the account, and names the pool by the account', async () => {
    const fetchImpl = answering(200, PLUS)
    const answer = await askChatGpt({ token: 'tok', accountId: 'acc-1', expiresAt: null }, AT, 1000, fetchImpl)
    expect(answer).toMatchObject({ kind: 'limits', limits: { pool: 'chatgpt:acc-1', source: 'api' } })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(CHATGPT_USAGE_URL)
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'ChatGPT-Account-Id': 'acc-1' })
  })

  it('does not ask with an expired token', async () => {
    const fetchImpl = answering(200, PLUS)
    const answer = await askChatGpt({ token: 'tok', accountId: 'acc-1', expiresAt: Date.parse(AT) - 1 }, AT, 1000, fetchImpl)
    expect(answer).toEqual({ kind: 'missing', reason: notice('usage.chatGptExpired', {}) })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([401, 403])('distinguishes a refusal (%s) before the token expires', async (status) => {
    expect(await askChatGpt({ token: 'tok', accountId: null, expiresAt: Date.parse(AT) + 3600_000 }, AT, 1000, answering(status, {}))).toEqual({
      kind: 'missing',
      reason: { code: 'usage.chatGptRevoked', params: {} },
    })
  })

  it('does not claim expiry when a refused token has no known expiry', async () => {
    expect(await askChatGpt({ token: 'tok', accountId: null, expiresAt: null }, AT, 1000, answering(401, {}))).toMatchObject({
      kind: 'missing', reason: { code: 'usage.chatGptRevoked' },
    })
  })

  it('throws on any other error, for the watcher to retry', async () => {
    await expect(askChatGpt({ token: 'tok', accountId: null, expiresAt: null }, AT, 1000, answering(502, {}))).rejects.toThrow('502')
  })

  it('says so when the answer has no windows', async () => {
    expect(await askChatGpt({ token: 'tok', accountId: null, expiresAt: null }, AT, 1000, answering(200, { rate_limit: null }))).toEqual({
      kind: 'unknown',
      reason: notice('usage.chatGptUnread', {}),
      shape: '{rate_limit: null}',
    })
  })
})

describe('the dates of the banked resets', () => {
  const later = (hours: number) => new Date(Date.parse(AT) + hours * 3600_000).toISOString()
  const credit = (expires_at: string | null, status = 'available') => ({ id: 'example', reset_type: 'codex_rate_limits', status, granted_at: AT, expires_at })
  const provider = (state: { count: number; credits?: unknown[]; status?: number }) =>
    vi.fn(async (url: string) =>
      url === CHATGPT_USAGE_URL
        ? new Response(JSON.stringify({ ...PLUS, rate_limit_reset_credits: { available_count: state.count } }))
        : new Response(JSON.stringify({ credits: state.credits, available_count: state.count }), { status: state.status ?? 200 }))
  const read = async (account: string, at: string, fetchImpl: ReturnType<typeof provider>) => {
    const answer = await askChatGpt({ token: 'tok', accountId: account, expiresAt: null }, at, 1000, fetchImpl as unknown as typeof fetch)
    return answer.kind === 'limits' ? answer.limits.resets : undefined
  }
  const datesAsked = (fetchImpl: ReturnType<typeof provider>) => fetchImpl.mock.calls.filter(([url]) => url === CHATGPT_RESETS_URL).length
  const full = (expiresAt: string | null) => ({ clears: ['fiveHour', 'sevenDay'], expiresAt })

  it('asks nothing while the count is zero', async () => {
    const fetchImpl = provider({ count: 0 })
    expect(await read('dates-0', AT, fetchImpl)).toMatchObject({ available: 0 })
    expect(datesAsked(fetchImpl)).toBe(0)
  })

  it('lists the available ones by their end and asks again only on another count or after six hours', async () => {
    const state = { count: 2, credits: [credit(later(500)), credit(later(1), 'redeemed'), credit(later(72))] }
    const fetchImpl = provider(state)
    expect(await read('dates-1', AT, fetchImpl)).toEqual({ available: 2, applicable: null, list: [full(later(72)), full(later(500))], updatedAt: AT })
    await read('dates-1', later(5), fetchImpl)
    expect(datesAsked(fetchImpl)).toBe(1)
    state.count = 1
    state.credits = [credit(later(500))]
    expect((await read('dates-1', later(5.1), fetchImpl))?.list).toEqual([full(later(500))])
    await read('dates-1', later(12), fetchImpl)
    expect(datesAsked(fetchImpl)).toBe(3)
  })

  it('keeps the count with no dates on a refusal, asks again in an hour, and never fails the poll', async () => {
    const fetchImpl = provider({ count: 2, status: 429 })
    expect((await read('dates-2', AT, fetchImpl))?.list).toEqual([full(null), full(null)])
    await read('dates-2', later(0.9), fetchImpl)
    expect(datesAsked(fetchImpl)).toBe(1)
    await read('dates-2', later(1), fetchImpl)
    expect(datesAsked(fetchImpl)).toBe(2)
  })
})

describe('pollChatGpt', () => {
  beforeEach(() => vi.resetModules())

  it('keeps different accounts separate, including those named only by a token claim', async () => {
    const { pollChatGpt } = await import('./chatgpt.js')
    const fetchImpl = answering(200, PLUS)
    const signIn = (id: string) => ({ token: jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: id } }), accountId: null, expiresAt: null })
    const first = await pollChatGpt(signIn('example-1'), AT, 1000, fetchImpl)
    const second = await pollChatGpt(signIn('example-2'), AT, 1000, fetchImpl)
    expect(first).toMatchObject({ kind: 'limits', limits: { pool: 'chatgpt:example-1' } })
    expect(second).toMatchObject({ kind: 'limits', limits: { pool: 'chatgpt:example-2' } })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('shares network failures until the next poll, without serving an older successful answer', async () => {
    const { pollChatGpt } = await import('./chatgpt.js')
    const fetchImpl = answering(200, PLUS)
    const signIn = { token: 'fake-access', accountId: 'example-1', expiresAt: null }
    await pollChatGpt(signIn, AT, 1000, fetchImpl)
    fetchImpl.mockRejectedValue(new Error('network unavailable'))
    const later = new Date(Date.parse(AT) + 300_000).toISOString()
    await expect(pollChatGpt(signIn, later, 1000, fetchImpl)).rejects.toThrow('network unavailable')
    await expect(pollChatGpt({ ...signIn, token: 'other-fake-access' }, later, 1000, fetchImpl)).rejects.toThrow('network unavailable')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('does not retry a refused token, but shares a new request from other sign-ins', async () => {
    const { pollChatGpt } = await import('./chatgpt.js')
    const fetchImpl = answering(401, {})
    const signIn = { token: 'fake-access', accountId: 'example-1', expiresAt: null }
    await pollChatGpt(signIn, AT, 1000, fetchImpl)
    await pollChatGpt(signIn, AT, 1000, fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    fetchImpl.mockImplementation(async () => new Response(JSON.stringify(PLUS), { status: 200 }))
    const answers = await Promise.all(['second', 'third'].map((token) => pollChatGpt({ ...signIn, token }, AT, 1000, fetchImpl)))
    expect(answers[0]).toMatchObject({ kind: 'limits' })
    expect(answers[0]).toEqual(answers[1])
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
