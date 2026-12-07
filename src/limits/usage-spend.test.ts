import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { parseUsage } from './usage.js'

const AT = '2026-09-27T15:00:00.000Z'
const NEXT_MONTH = '2026-10-01T00:00:00.000Z'
// What CLI 2.1.339 prints for a seat without plan windows: the subscription line alone.
const TEXT = 'You are currently using your subscription to power your Claude Code usage'

const sample = JSON.parse(readFileSync(new URL('../../test/fixtures/limits/claude-enterprise-usage-billed-oauth-usage.json', import.meta.url), 'utf8')) as {
  limits: unknown[]
  extra_usage: Record<string, unknown>
}

/** The `extra_usage` the CLI passes into its `usage_report` (seen on 2.1.339): five fields of the server's object. */
function reported(extra: Record<string, unknown>): Record<string, unknown> {
  const { is_enabled, monthly_limit, used_credits, utilization, currency } = extra
  return { is_enabled, monthly_limit, used_credits, utilization, currency }
}

function stream(rateLimits: unknown): string {
  return [
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: TEXT }] }, local_command_source: 'usage', usage_report: { session: {}, rate_limits: rateLimits } }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, result: TEXT }),
  ].join('\n')
}

const seat = (extra: Record<string, unknown> = {}, limits: unknown[] = sample.limits) =>
  stream({ limits, extra_usage: { ...reported(sample.extra_usage), ...extra } })

describe('parseUsage of a usage-billed seat without plan windows (EKR-193)', () => {
  it('reads its monthly spend limit as the month: the money used of the limit, no plan windows', () => {
    expect(parseUsage(seat(), AT)).toEqual({
      kind: 'limits',
      limits: {
        fiveHour: null,
        sevenDay: null,
        absent: ['fiveHour', 'sevenDay'],
        month: { usedPercentage: 3.1, resetsAt: NEXT_MONTH, used: 12.5, limit: 400, currency: 'USD' },
        models: { weeks: [], updatedAt: AT },
        updatedAt: AT,
        source: 'usage',
      },
    })
  })

  it('takes the minor units of the currency', () => {
    const month = (currency: string) => {
      const parsed = parseUsage(seat({ currency, monthly_limit: 40000, used_credits: 1250 }), AT)
      return parsed.kind === 'limits' ? parsed.limits.month : undefined
    }
    expect(month('JPY')).toMatchObject({ used: 1250, limit: 40000, currency: 'JPY' })
    expect(month('EUR')).toMatchObject({ used: 12.5, limit: 400, currency: 'EUR' })
  })

  it('shows only the share without a currency it knows', () => {
    for (const currency of [undefined, null, 'not money']) {
      const parsed = parseUsage(seat({ currency }), AT)
      expect(parsed.kind === 'limits' && parsed.limits.month).toEqual({ usedPercentage: 3.1, resetsAt: NEXT_MONTH })
    }
  })

  it('spends the month once extra usage cannot cover sends, and says why', () => {
    expect(parseUsage(seat({ is_enabled: false, used_credits: 40000, utilization: 100 }), AT)).toMatchObject({
      kind: 'limits',
      limits: { month: { usedPercentage: 100, resetsAt: NEXT_MONTH, used: 400, limit: 400 } },
      reason: notice('usage.claudeSpendLimit', {}),
    })
    const short = parseUsage(seat({ is_enabled: false }), AT)
    expect(short.kind === 'limits' && short.limits.month?.usedPercentage).toBe(100)
  })

  it('keeps the count under 100 % while extra usage still covers sends', () => {
    const parsed = parseUsage(seat({ used_credits: 40500, utilization: 101.25 }), AT)
    expect(parsed.kind === 'limits' && parsed.limits.month).toMatchObject({ usedPercentage: 99, used: 405 })
    expect(parsed).not.toHaveProperty('reason')
  })

  it('shows only what was spent when the seat has no limit', () => {
    const parsed = parseUsage(seat({ monthly_limit: null, utilization: null }), AT)
    expect(parsed.kind === 'limits' && parsed.limits.month).toEqual({ usedPercentage: 0, resetsAt: NEXT_MONTH, used: 12.5, currency: 'USD' })
  })

  it('keeps a model week of the rows beside the month', () => {
    const parsed = parseUsage(seat({}, [{ kind: 'weekly_scoped', percent: 7, scope: { model: { display_name: 'Fable' } } }]), AT)
    expect(parsed.kind === 'limits' && parsed.limits.models?.weeks).toEqual([{ model: 'Fable', usedPercentage: 7, resetsAt: null }])
    expect(parsed.kind === 'limits' && parsed.limits.month).toMatchObject({ used: 12.5 })
  })

  it('leaves the answer to the text when extra usage is off without a limit, or its numbers do not read', () => {
    const noLimits = { kind: 'missing', reason: notice('usage.noLimits', {}) }
    expect(parseUsage(seat({ is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: null }), AT)).toEqual(noLimits)
    expect(parseUsage(seat({ used_credits: 'many' }), AT)).toEqual(noLimits)
    expect(parseUsage(seat({ monthly_limit: 0, is_enabled: false }), AT)).toEqual(noLimits)
    expect(parseUsage(stream({ limits: [] }), AT)).toEqual(noLimits)
  })

  it('never takes the month over the plan windows of the rows', () => {
    const rows = [{ kind: 'session', percent: 10, resets_at: '2026-09-27T18:00:00.000000+00:00' }]
    const parsed = parseUsage(seat({}, rows), AT)
    expect(parsed.kind === 'limits' && parsed.limits).not.toHaveProperty('month')
    expect(parsed.kind === 'limits' && parsed.limits.fiveHour).toEqual({ usedPercentage: 10, resetsAt: '2026-09-27T18:00:00.000Z' })
  })
})
