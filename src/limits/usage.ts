import { notice, type Notice } from '../notice/notice.js'
import { claudeSpendMonth } from './claude-spend.js'
import type { LimitWindow, ModelWeek, RateLimits } from './model.js'
import { resetTimeOf } from './reset.js'

export type UsageAnswer =
  /** `reason` — why limits that were read still hold the account (a ChatGPT seat's reached cap, EKR-132). */
  | { kind: 'limits'; limits: RateLimits; reason?: Notice }
  | { kind: 'spent'; reason: Notice }
  | { kind: 'missing'; reason: Notice }
  /** `shape` — the field names of a JSON answer that could not be read (`answerShape`), for the log only. */
  | { kind: 'unknown'; reason: Notice; shape?: string }

export interface UsageHealth {
  state: 'waiting' | 'ok' | 'unread' | 'stale' | 'off'
  reason: Notice | null
  since: string | null
}

const BROKEN_SIGN_INS: ReadonlySet<Notice['code']> = new Set<Notice['code']>(['usage.chatGptExpired', 'usage.chatGptRevoked', 'usage.copilotSignIn'])

/** A folder that reads signed in while its limits say the sign-in no longer works: only a new one is the fix. */
export const signInBroken = (usage: UsageHealth | undefined): boolean => usage?.reason != null && BROKEN_SIGN_INS.has(usage.reason.code)

/** An OpenCode Go key expired or revoked: the folder reads signed in too, the fix is a new key, not a new sign-in. */
export const goKeyExpired = (usage: UsageHealth | undefined): boolean => usage?.reason?.code === 'usage.goKeyExpired'

const SUBSCRIPTION_LINE = /^You are currently using your subscription\b/m
const LIMIT_LINE = /^Current (session|week)\b/m
const SESSION_START = /^Current session\b/m
const WEEK_START = /^Current week \(all models\)/m
const SESSION_LINE = /^Current session:\s*(\d+(?:\.\d+)?)% used\b(.*)$/m
const WEEK_LINE = /^Current week \(all models\):\s*(\d+(?:\.\d+)?)% used\b(.*)$/m

/**
 * The answer of `claude -p /usage --output-format stream-json --verbose`: a message a line, the last one the `result`
 * with the text. One JSON value — `--output-format json`, or the messages as one array — is read too.
 */
export function parseUsage(stdout: string, at: string): UsageAnswer {
  const messages = messagesOf(stdout)
  if (messages === undefined) return { kind: 'unknown', reason: notice('usage.notJson', {}) }
  const body = messages.findLast((message) => isRecord(message) && message.type === 'result') ?? (messages.length === 1 ? messages[0] : undefined)
  if (!isRecord(body)) return { kind: 'unknown', reason: notice('usage.notObject', {}) }
  const report = rateLimitsOf(messages)
  const rows = report?.limits
  const answer = spentOrFailed(body) ?? planWindowsOf(rows, at) ?? spendMonthOf(report, at) ?? parseResult(body, at)
  if (answer.kind !== 'limits') return answer
  const weeks = modelWeeksOf(rows)
  return weeks === undefined ? answer : { ...answer, limits: { ...answer.limits, models: { weeks, updatedAt: at } } }
}

/**
 * The plan's windows from the rows of a usage answer (EKR-131): the `session` row is the five hours, `weekly_all` the
 * all-models week, and a plan without one has no such row — a verified Ultra no `session`, a Team seat no `weekly_all`.
 * Every row counts, whatever its `is_active`: that marks the one limit holding the account now, not the ones that apply.
 * `undefined` — neither row, or one a window cannot be made of, so the text decides.
 */
function planWindowsOf(rows: unknown, at: string): UsageAnswer | undefined {
  if (!Array.isArray(rows)) return undefined
  const rowOf = (kind: string) => rows.find((row): row is Record<string, unknown> => isRecord(row) && row.kind === kind)
  const session = rowOf('session')
  const week = rowOf('weekly_all')
  if (session === undefined && week === undefined) return undefined
  const fiveHour = session === undefined ? null : rowWindowOf(session)
  const sevenDay = week === undefined ? null : rowWindowOf(week)
  if (fiveHour === undefined || sevenDay === undefined) return undefined
  const absent = [...(session === undefined ? ['fiveHour' as const] : []), ...(week === undefined ? ['sevenDay' as const] : [])]
  return { kind: 'limits', limits: { fiveHour, sevenDay, ...(absent.length > 0 && { absent }), updatedAt: at, source: 'usage' } }
}

/** A row's window; `null` — unused and without a reset, so not started; `undefined` — no window can be made of it. */
function rowWindowOf(row: Record<string, unknown>): LimitWindow | null | undefined {
  const { percent, resets_at: resets } = row
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return undefined
  const reset = typeof resets === 'string' ? Date.parse(resets) : Number.NaN
  if (!Number.isNaN(reset)) return { usedPercentage: percent, resetsAt: new Date(reset).toISOString() }
  return percent === 0 && (resets === null || resets === undefined) ? null : undefined
}

/**
 * The models' own weeks among the rows of a usage answer: `usage_report.rate_limits.limits[]` of the CLI's `/usage`
 * message, the same rows as `limits[]` of `/api/oauth/usage` (`test/fixtures/limits/`). A row is classified by its
 * `kind`, never its label. `undefined` — no rows, so nothing is known; `[]` — the plan has no model week.
 */
export function modelWeeksOf(rows: unknown): ModelWeek[] | undefined {
  if (!Array.isArray(rows)) return undefined
  return rows.flatMap((row): ModelWeek[] => {
    if (!isRecord(row) || row.kind !== 'weekly_scoped' || typeof row.percent !== 'number' || !Number.isFinite(row.percent)) return []
    const model = isRecord(row.scope) && isRecord(row.scope.model) ? row.scope.model.display_name : undefined
    if (typeof model !== 'string' || model.trim() === '') return []
    const reset = typeof row.resets_at === 'string' ? Date.parse(row.resets_at) : Number.NaN
    return [{ model: model.trim(), usedPercentage: row.percent, resetsAt: Number.isNaN(reset) ? null : new Date(reset).toISOString() }]
  })
}

/** Every line a JSON value, or the whole output one; `undefined` — neither. */
function messagesOf(stdout: string): unknown[] | undefined {
  try {
    const whole: unknown = JSON.parse(stdout)
    return Array.isArray(whole) && whole.length > 0 ? whole : [whole]
  } catch {
    const lines = stdout.split(/\r?\n/).filter((line) => line.trim() !== '')
    try {
      return lines.length > 1 ? lines.map((line) => JSON.parse(line) as unknown) : undefined
    } catch {
      return undefined
    }
  }
}

/** `usage_report.rate_limits` of the newest message with a `usage_report`; `undefined` — the CLI could not fetch them. */
function rateLimitsOf(messages: unknown[]): Record<string, unknown> | undefined {
  for (const message of messages.toReversed()) {
    if (!isRecord(message) || !isRecord(message.usage_report)) continue
    const { rate_limits: limits } = message.usage_report
    return isRecord(limits) ? limits : undefined
  }
  return undefined
}

/**
 * A seat with no plan window row but a monthly spend limit (`claudeSpendMonth`, EKR-193): the month alone, both plan
 * windows absent. A plan window row there, readable or not, leaves the answer to the rows and the text.
 */
function spendMonthOf(report: Record<string, unknown> | undefined, at: string): UsageAnswer | undefined {
  const rows = report?.limits
  if (!Array.isArray(rows) || rows.some((row) => isRecord(row) && (row.kind === 'session' || row.kind === 'weekly_all'))) return undefined
  const spend = claudeSpendMonth(report?.extra_usage, at)
  if (spend === undefined) return undefined
  const limits: RateLimits = { fiveHour: null, sevenDay: null, month: spend.month, absent: ['fiveHour', 'sevenDay'], updatedAt: at, source: 'usage' }
  return { kind: 'limits', limits, ...(spend.spent && { reason: notice('usage.claudeSpendLimit', {}) }) }
}

/** An answer that took a model turn, cost money or failed; `undefined` — a clean local answer. */
function spentOrFailed(body: Record<string, unknown>): UsageAnswer | undefined {
  const { num_turns: turns, total_cost_usd: cost, is_error: failed } = body
  if (turns !== 0) return { kind: 'spent', reason: notice('usage.turns', { value: JSON.stringify(turns) ?? 'missing' }) }
  if (cost !== 0) return { kind: 'spent', reason: notice('usage.cost', { value: JSON.stringify(cost) ?? 'missing' }) }
  if (failed !== false) return { kind: 'unknown', reason: notice('usage.isError', {}) }
  return undefined
}

/** The plan's windows from the text of the `result`: the way for an answer without the rows. */
function parseResult(body: Record<string, unknown>, at: string): UsageAnswer {
  const { result } = body
  if (typeof result !== 'string') return { kind: 'unknown', reason: notice('usage.noResult', {}) }

  if (SUBSCRIPTION_LINE.test(result) && !LIMIT_LINE.test(result)) return { kind: 'missing', reason: notice('usage.noLimits', {}) }
  const hasSession = SESSION_START.test(result)
  const hasWeek = WEEK_START.test(result)
  // A plan may lack a window (BTN-729): a verified Ultra has no session line, a Team seat no all-models week. A line
  // that is there but does not parse is a new format, not an absent window.
  if (!hasSession && !hasWeek) return { kind: 'unknown', reason: notice('usage.noSession', {}) }
  const fiveHour = hasSession ? windowOf(SESSION_LINE.exec(result), at) : null
  if (fiveHour === undefined) return { kind: 'unknown', reason: notice('usage.noSession', {}) }
  const sevenDay = hasWeek ? windowOf(WEEK_LINE.exec(result), at) : null
  if (sevenDay === undefined) return { kind: 'unknown', reason: notice('usage.noWeek', {}) }
  const absent = [...(hasSession ? [] : ['fiveHour' as const]), ...(hasWeek ? [] : ['sevenDay' as const])]
  return { kind: 'limits', limits: { fiveHour, sevenDay, ...(absent.length > 0 && { absent }), updatedAt: at, source: 'usage' } }
}

function windowOf(match: RegExpExecArray | null, at: string): LimitWindow | null | undefined {
  if (match === null) return undefined
  const usedPercentage = Number(match[1])
  const resetsAt = resetTimeOf(match[2]!, at)
  if (resetsAt !== null) return { usedPercentage, resetsAt }
  return usedPercentage === 0 && match[2]!.trim() === '' ? null : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
