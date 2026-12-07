import { nextMonthStart, type LimitWindow } from './model.js'

/**
 * A Claude seat's monthly spend limit (EKR-193): a usage-billed Enterprise seat has no plan windows, only
 * `extra_usage` in the CLI's `usage_report.rate_limits` — `is_enabled`, `monthly_limit`, `used_credits`, `utilization`
 * and `currency` (CLI 2.1.339), the amounts in the currency's minor units. With a limit it is the seat's month, used of
 * the limit, resetting at the next calendar month in UTC (the answer names no reset); `is_enabled: false` says extra
 * usage cannot cover sends, so the month is spent, and short of it the share stays under 100 %. Without a limit only
 * what was spent, while it is on. `spent` — the seat cannot send. `undefined` — no such month to read.
 */
export function claudeSpendMonth(extra: unknown, at: string): { month: LimitWindow; spent: boolean } | undefined {
  if (!isRecord(extra) || typeof extra.is_enabled !== 'boolean') return undefined
  const used = amountOf(extra.used_credits)
  if (used === undefined) return undefined
  const cap = amountOf(extra.monthly_limit)
  const spent = !extra.is_enabled
  const money = currencyOf(extra.currency)
  const resetsAt = nextMonthStart(at)
  if (cap === undefined || cap === 0) {
    if (spent) return undefined
    return { month: { usedPercentage: 0, resetsAt, ...(money !== undefined && { used: used / 10 ** money.digits, currency: money.code }) }, spent }
  }
  const share = Math.round((used / cap) * 1000) / 10
  const month: LimitWindow = { usedPercentage: spent ? 100 : Math.min(share, 99), resetsAt }
  if (money === undefined) return { month, spent }
  return { month: { ...month, used: used / 10 ** money.digits, limit: cap / 10 ** money.digits, currency: money.code }, spent }
}

function amountOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** The currency's code and its minor unit's digits; `undefined` — not a currency `Intl` knows. */
function currencyOf(value: unknown): { code: string; digits: number } | undefined {
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value)) return undefined
  try {
    const code = value.toUpperCase()
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits
    return typeof digits === 'number' ? { code, digits } : undefined
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
