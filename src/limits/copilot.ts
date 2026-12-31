import { notice } from '../notice/notice.js'
import type { LimitWindow, RateLimits } from './model.js'
import { answerShape } from './shape.js'
import type { UsageAnswer } from './usage.js'
import { copilotOverage, githubOverage, isCopilotBillingProduct } from './overage.js'

/** GitHub's own answer about a Copilot sign-in, the one its editors show the allowance by; internal, not documented. */
export const COPILOT_USER_URL = 'https://api.github.com/copilot_internal/user'
const GITHUB_API = 'https://api.github.com'
/** The quota the CLI spends, first; completions are the editors' and never stop a session. */
const PREFERRED_QUOTA = 'premium_interactions'
const SKIPPED_QUOTA = 'completions'

/**
 * The monthly allowance of a Copilot answer (BTN-341): the first limited `quota_snapshots` entry — premium requests, else
 * another one such as AI credits — or the free plan's `limited_user_quotas.chat` out of `monthly_quotas.chat`, as one
 * month window that counts what is left. AI credits without `remaining` use `entitlement - credits_used`.
 * Premium requests with no allowance mean the account has none, except on Free, which is read from the other quotas.
 * `unlimited` — every quota is, by a flag nothing contradicts (`spentDespiteFlag`); `no-quota` — the provider gives no allowance; `undefined` — nothing readable.
 */
export function copilotLimits(body: unknown, at: string): RateLimits | 'unlimited' | 'no-quota' | undefined {
  const limits = allowanceOf(body, at)
  if (typeof limits !== 'object') return limits
  const pool = copilotPool((body as Record<string, unknown>).login)
  const free = isFree(body as Record<string, unknown>) || limits.freePlan === true
  return { ...limits, ...(pool !== undefined && { pool }), ...(free && { freePlan: true }) }
}

/**
 * The pool of a GitHub user's Copilot (BTN-574): a Copilot folder and an OpenCode one signed in to the same user spend
 * one allowance. By the login, the one field both `copilot_internal/user` and `/user` carry; GitHub's logins ignore case.
 */
export function copilotPool(login: unknown): string | undefined {
  return typeof login === 'string' && login !== '' ? `copilot:${login.toLowerCase()}` : undefined
}

/** The answer names Copilot Free: its plan, its SKU (`free_limited_copilot`). */
function isFree(body: Record<string, unknown>): boolean {
  return body.copilot_plan === 'free' || (typeof body.access_type_sku === 'string' && body.access_type_sku.startsWith('free'))
}

function allowanceOf(body: unknown, at: string): RateLimits | 'unlimited' | 'no-quota' | undefined {
  if (!isRecord(body)) return undefined
  const resetsAt = resetOf(body.quota_reset_date_utc ?? body.quota_reset_date ?? body.limited_user_reset_date, at)
  const snapshots = isRecord(body.quota_snapshots) ? body.quota_snapshots : undefined
  const premium = snapshots?.[PREFERRED_QUOTA]
  const noPremium = isRecord(premium) && (premium.has_quota === false ||
    (premium.token_based_billing === true && !(nonnegative(premium.entitlement) && premium.entitlement > 0)))
  // Free on token billing has no premium requests at all, its allowance is another quota (BTN-2732).
  if (noPremium && !isFree(body)) return 'no-quota'
  if (snapshots !== undefined) {
    const quotas = Object.entries(snapshots).filter((entry): entry is [string, Record<string, unknown>] =>
      entry[0] !== SKIPPED_QUOTA && !(noPremium && entry[0] === PREFERRED_QUOTA) && isRecord(entry[1]))
    const limited = quotas.filter(([, quota]) => quota.unlimited !== true || spentDespiteFlag(quota))
      .sort(([a], [b]) => Number(b === PREFERRED_QUOTA) - Number(a === PREFERRED_QUOTA))
    for (const [, quota] of limited) {
      if (quota.has_quota === false) continue
      const left = quota.remaining === undefined && nonnegative(quota.entitlement) && nonnegative(quota.credits_used)
        ? Math.max(0, quota.entitlement - quota.credits_used) : quota.remaining
      const window = spentDespiteFlag(quota) || overAllowance(quota) ? { usedPercentage: 100, resetsAt, left: 0 } : counted(quota.entitlement, left, resetsAt)
      if (window !== undefined) {
        const overage = copilotOverage(quota, at)
        return { ...monthOnly(window, at), ...(overage !== undefined && { overage }) }
      }
    }
    if (quotas.length > 0 && limited.length === 0) return 'unlimited'
  }
  const left = isRecord(body.limited_user_quotas) ? body.limited_user_quotas.chat : undefined
  const total = isRecord(body.monthly_quotas) ? body.monthly_quotas.chat : undefined
  const window = counted(total, left, resetsAt)
  if (window === undefined) return noPremium ? 'no-quota' : undefined
  return { ...monthOnly(window, at), freePlan: true }
}

/**
 * Copilot requests or AI credits by GitHub's billing: what was spent, the allowance not known,
 * so the window is never shown as full — it only tells when the month resets. `undefined` — no readable Copilot items.
 */
export function billingLimits(body: unknown, at: string): RateLimits | undefined {
  if (!isRecord(body) || !Array.isArray(body.usageItems)) return undefined
  const items = body.usageItems.filter((item): item is Record<string, unknown> => isRecord(item) && isCopilotBillingProduct(item.product))
  const unknown = [...new Set(body.usageItems.flatMap((item) => isRecord(item) && typeof item.product === 'string' &&
    !isCopilotBillingProduct(item.product) ? [item.product] : []))]
  for (const product of unknown) console.warn(`Copilot billing: ignored unknown product ${JSON.stringify(product.slice(0, 160))}`)
  if (items.length === 0 || !items.every((item) => nonnegative(item.grossQuantity))) return undefined
  const used = items.reduce((sum, item) => sum + (item.grossQuantity as number), 0)
  if (!Number.isFinite(used)) return undefined
  const overage = githubOverage(items, at)
  return { ...monthOnly({ usedPercentage: 0, resetsAt: nextMonth(at), used: Math.round(used * 100) / 100 }, at), ...(overage !== undefined && { overage }) }
}

/** Asks GitHub for the allowance of a Copilot sign-in's OAuth token (OpenCode's `github-copilot`). */
export async function askCopilot(token: string, at: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<UsageAnswer> {
  const response = await get(COPILOT_USER_URL, `token ${token}`, timeoutMs, fetchImpl)
  if (response.status === 401) return { kind: 'missing', reason: notice('usage.copilotSignIn', {}) }
  if (!response.ok) throw new Error(`GitHub's Copilot answer was ${response.status}`)
  return quotaAnswer(await response.json().catch(() => undefined), at)
}

/**
 * Asks GitHub about a Copilot account's own token (a fine-grained one, `COPILOT_GITHUB_TOKEN`): the allowance if GitHub
 * gives it to such a token, else the month's requests or AI credits by billing, which needs "Plan" read permission.
 */
export async function askCopilotToken(token: string, at: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<UsageAnswer> {
  const auth = `Bearer ${token}`
  const quota = await get(COPILOT_USER_URL, auth, timeoutMs, fetchImpl)
  if (quota.ok) {
    const answer = quotaAnswer(await quota.json().catch(() => undefined), at)
    if (answer.kind !== 'unknown') return answer
  }
  const user = await get(`${GITHUB_API}/user`, auth, timeoutMs, fetchImpl)
  if (user.status === 401) return { kind: 'missing', reason: notice('usage.copilotSignIn', {}) }
  if (!user.ok) throw new Error(`GitHub's user answer was ${user.status}`)
  const profile: unknown = await user.json().catch(() => undefined)
  const login: unknown = isRecord(profile) ? profile.login : undefined
  if (typeof login !== 'string' || login === '') return unread(profile)
  const base = `${GITHUB_API}/users/${encodeURIComponent(login)}/settings/billing`
  for (const report of ['premium_request', 'ai_credit']) {
    const usage = await get(`${base}/${report}/usage`, auth, timeoutMs, fetchImpl)
    if (usage.status === 404 && report === 'premium_request') continue
    if (usage.status === 403 || usage.status === 404) return { kind: 'missing', reason: notice('usage.planRead', {}) }
    if (!usage.ok) throw new Error(`GitHub's billing answer was ${usage.status}`)
    const body: unknown = await usage.json().catch(() => undefined)
    const limits = billingLimits(body, at)
    const pool = copilotPool(login)
    if (limits !== undefined) return { kind: 'limits', limits: { ...limits, ...(pool !== undefined && { pool }) } }
    const empty = isRecord(body) && Array.isArray(body.usageItems) &&
      !body.usageItems.some((item) => isRecord(item) && isCopilotBillingProduct(item.product))
    if (!empty) return unread(body)
  }
  return { kind: 'missing', reason: notice('usage.copilotBillingEmpty', {}) }
}

/**
 * A 200 answer that says there is no Copilot to use (BTN-2729): the chat switched off together with the CLI or with no
 * sign-up yet. Only explicit fields, so a failed or cut answer never closes a working account.
 */
function saysNoCopilot(body: unknown): boolean {
  return isRecord(body) && body.chat_enabled === false && (body.cli_enabled === false || body.can_signup_for_limited === true)
}

function quotaAnswer(body: unknown, at: string): UsageAnswer {
  const limits = copilotLimits(body, at)
  if (typeof limits !== 'object' && saysNoCopilot(body)) return { kind: 'missing', reason: notice('account.copilotOff', {}) }
  if (limits === 'unlimited') return { kind: 'missing', reason: notice('usage.copilotUnlimited', {}) }
  if (limits === 'no-quota') return { kind: 'missing', reason: notice('usage.copilotNoQuota', {}) }
  return limits === undefined ? unread(body) : { kind: 'limits', limits }
}

function unread(body: unknown): UsageAnswer {
  return { kind: 'unknown', reason: notice('usage.copilotUnread', {}), shape: answerShape(body) }
}

function get(url: string, authorization: string, timeoutMs: number, fetchImpl: typeof fetch): Promise<Response> {
  const headers = { Authorization: authorization, Accept: 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'even-keel' }
  return fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
}

/**
 * `unlimited: true` that the quota itself contradicts (EKR-133): nothing left or no allowance, something spent and no
 * overage. A spent Business seat answers so; the same shape with overage permitted stays unlimited.
 */
function spentDespiteFlag(quota: Record<string, unknown>): boolean {
  return quota.unlimited === true && (quota.remaining === 0 || quota.entitlement === 0) &&
    nonnegative(quota.credits_used) && quota.credits_used > 0 && quota.overage_permitted === false
}

/** A chosen allowance gone over: a negative `remaining`, or more credits used than the entitlement. */
function overAllowance(quota: Record<string, unknown>): boolean {
  if (quota.unlimited === true) return false
  if (typeof quota.remaining === 'number' && quota.remaining < 0) return true
  return quota.remaining === undefined && nonnegative(quota.entitlement) && quota.entitlement > 0 &&
    nonnegative(quota.credits_used) && quota.credits_used > quota.entitlement
}

function counted(total: unknown, left: unknown, resetsAt: string): LimitWindow | undefined {
  if (!nonnegative(total) || !nonnegative(left) || !(total > 0)) return undefined
  const remaining = Math.max(0, Math.min(left, total))
  return { usedPercentage: Math.round(((total - remaining) / total) * 1000) / 10, resetsAt, left: remaining }
}

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function monthOnly(month: LimitWindow, at: string): RateLimits {
  return { fiveHour: null, sevenDay: null, month, updatedAt: at, source: 'api' }
}

/** A reset date of the answer, a day (`2026-11-01`, UTC midnight) or a time; else the 1st of the next month. */
function resetOf(raw: unknown, at: string): string {
  const time = typeof raw === 'string' ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw) : NaN
  return Number.isNaN(time) ? nextMonth(at) : new Date(time).toISOString()
}

function nextMonth(at: string): string {
  const now = new Date(at)
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
