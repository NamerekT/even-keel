import { claudeOverage, type Overage } from './overage.js'

export interface LimitWindow {
  usedPercentage: number
  resetsAt: string
  /** What is left of a counted allowance (Copilot's monthly requests): the page shows it instead of the percentage. */
  left?: number
  /** What a counted allowance of unknown size has spent so far (Copilot's billing, BTN-341). */
  used?: number
  /** The size of the allowance `used` counts against (a ChatGPT seat's monthly credits, EKR-132): the page shows both. */
  limit?: number
  /**
   * The ISO 4217 currency `used` and `limit` are money of, in its major units (a Claude seat's monthly spend limit,
   * EKR-193); absent — a count, not money.
   */
  currency?: string
}

/** The first moment of the calendar month after `at`, in UTC: the reset of a monthly cap whose answer names none. */
export function nextMonthStart(at: string): string {
  const now = new Date(at)
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
}

export interface RateLimits {
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
  /**
   * The monthly window — Codex's free plan's 30 days, Copilot's allowance to the 1st: absent for a plan without one,
   * `null` when it has one with no data.
   */
  month?: LimitWindow | null
  /**
   * Windows `/usage` has no line for, so the plan has none (BTN-729): a verified Ultra has no five hours, a Team seat no
   * all-models week. Their value is `null`; without this mark a `null` is a window with no data, or not started.
   */
  absent?: SessionSpan[]
  /** The models' own weeks (BTN-805); absent — not known from this source, `weeks: []` — the plan has none. */
  models?: ModelWeeks
  updatedAt: string
  /**
   * `sdk` — a `rate_limit_event` of a Claude session run through the SDK (`limitsOfRateLimitInfo`); `api` — asked of the
   * provider's own API (ChatGPT's usage, GitHub's Copilot allowance, BTN-341).
   */
  source: 'usage' | 'statusline' | 'sdk' | 'api'
  /**
   * The subscription the limits are of (`chatgpt:<account id>`, `copilot:<GitHub login>`): two folders with the same one
   * share their limits.
   */
  pool?: string
  /** The provider's answer named its free plan (Copilot Free, BTN-574): OpenCode cannot run on it. Absent — not told. */
  freePlan?: true
  /** Subscription extras with an independent timestamp; fresh evidence may stop managed paid usage. */
  overage?: Overage
  /**
   * ChatGPT's answer says whether the account may send now (`rate_limit.allowed` and not `limit_reached`, BTN-530; and
   * no reached `spendCap`).
   */
  open?: boolean
  /**
   * A ChatGPT workspace seat's monthly credit cap set by its owner (`spend_control`, EKR-132): `reached` spends the
   * `month` until a poll says otherwise. It and that month outlive newer snapshots of other sources, which lack both.
   */
  spendCap?: { reached: boolean; updatedAt: string }
  /** Limit resets the ChatGPT account has banked (BTN-1269); only a usage poll reads them, so they carry their own time. */
  resets?: LimitResets
}

/**
 * `wham/usage`'s `rate_limit_reset_credits`: `available` is the count Codex itself shows, `applicable` the answer's
 * `applicable_available_count` (its meaning is not documented; `null` — absent). Expiry is not in this answer: it is
 * only in the separate `wham/rate-limit-reset-credits`, which Even Keel does not ask. The user spends a reset, never us.
 */
export interface LimitResets {
  available: number
  applicable: number | null
  updatedAt: string
}

/**
 * A model's own weekly limit beside the all-models week (Fable on Max, Ultra and Team), from the structured rows of a
 * Claude `/usage` answer (`modelWeeksOf`). Shown only: a spent one does not hold the chain.
 */
export interface ModelWeek {
  /** The server's label: which models get a week is not known ahead. */
  model: string
  usedPercentage: number
  /** `null` — the answer gave none. */
  resetsAt: string | null
}

/** Only a `/usage` poll reads them, so they carry their own time and outlive newer snapshots of other sources. */
export interface ModelWeeks {
  weeks: ModelWeek[]
  updatedAt: string
}

/**
 * The windows a session reported: one it did not name stays as it was known. A Codex session (BTN-1320) also names its
 * month, its ChatGPT `pool` and, with `absent`, the windows its rollout has none of: those are `null`, not the polled ones.
 */
export type SessionLimits = Partial<Pick<RateLimits, SessionSpan | 'month' | 'pool' | 'absent'>> & { overage?: Omit<Overage, 'updatedAt'> }

export type SessionSpan = 'fiveHour' | 'sevenDay'

const SESSION_WINDOWS = { five_hour: 'fiveHour', seven_day: 'sevenDay' } as const

/**
 * The account's windows out of a `rate_limit_event`'s `rate_limit_info`, sent by the CLI at each response: the
 * utilization is a share, the reset is in seconds. `unifiedWindows` (CLI 2.1.308, not in `sdk.d.ts`) holds both windows;
 * without it only the documented `rateLimitType` window is read, and a refused one without utilization is spent.
 * Model-specific windows are not shown. Extra usage keeps only the availability and use the event actually reports.
 */
export function limitsOfRateLimitInfo(raw: unknown): SessionLimits | undefined {
  if (!isRecord(raw)) return undefined
  const limits: SessionLimits = {}
  const overage = claudeOverage(raw)
  if (overage !== undefined) limits.overage = overage
  if (isRecord(raw.unifiedWindows)) {
    for (const [type, span] of Object.entries(SESSION_WINDOWS)) {
      const window = sessionWindow(raw.unifiedWindows[type])
      if (window !== undefined) limits[span] = window
    }
  }
  const span = SESSION_WINDOWS[raw.rateLimitType as keyof typeof SESSION_WINDOWS]
  if (span !== undefined) {
    const utilization = raw.utilization ?? (raw.status === 'rejected' ? 1 : undefined)
    const window = sessionWindow({ utilization, resetsAt: raw.resetsAt })
    if (window !== undefined) limits[span] = window
  }
  return Object.keys(limits).length === 0 ? undefined : limits
}

/**
 * The reported windows over what was known. A session cannot tell an early reset (`open: true` stays the poll's), so
 * an account a poll found closed stays closed until the next poll.
 */
export function withSessionLimits(known: RateLimits | undefined, reported: SessionLimits, at: string): RateLimits {
  const absent = reported.absent ?? known?.absent?.filter((span) => reported[span] == null) ?? []
  const windowOf = (span: SessionSpan) => (reported.absent?.includes(span) ? null : (reported[span] ?? known?.[span] ?? null))
  const month = reported.month !== undefined ? reported.month : known?.month
  const pool = reported.pool ?? known?.pool
  return {
    fiveHour: windowOf('fiveHour'),
    sevenDay: windowOf('sevenDay'),
    ...(month !== undefined && { month }),
    ...(absent.length > 0 && { absent }),
    ...(known?.models !== undefined && { models: known.models }),
    updatedAt: at,
    source: 'sdk',
    ...(pool !== undefined && { pool }),
    ...(known?.freePlan === true && { freePlan: true }),
    ...(known?.open === false && { open: false }),
    ...(reported.overage !== undefined ? { overage: { ...reported.overage, updatedAt: at } } : known?.overage !== undefined ? { overage: known.overage } : {}),
  }
}

function sessionWindow(raw: unknown): LimitWindow | undefined {
  if (!isRecord(raw) || !isFiniteNumber(raw.utilization) || !isFiniteNumber(raw.resetsAt)) return undefined
  return { usedPercentage: Math.round(raw.utilization * 1000) / 10, resetsAt: new Date(raw.resetsAt * 1000).toISOString() }
}

export type LimitSpan = 'fiveHour' | 'sevenDay' | 'month'

/**
 * The windows the account's plan has, in the order they are shown: five hours and a week unless the plan is monthly. The
 * provider's own answer (`api`) lists every window the plan has, so one it left out while giving another is not there
 * (ChatGPT Pro has no five hours), rather than a window with no data; so is one `/usage` marked `absent`.
 */
export function limitSpans(limits: RateLimits | null | undefined): LimitSpan[] {
  if (limits?.month === undefined) {
    const spans = (['fiveHour', 'sevenDay'] as const).filter((span) => limits?.absent?.includes(span) !== true)
    const given = spans.filter((span) => limits?.[span] != null)
    return limits?.source === 'api' && given.length > 0 ? given : [...spans]
  }
  return [...(['fiveHour', 'sevenDay'] as const).filter((span) => limits[span] !== null), 'month']
}

export function parseLimitsFile(raw: unknown): RateLimits | undefined {
  if (!isRecord(raw) || !isRecord(raw.rate_limits)) return undefined
  const { receivedAt } = raw
  if (typeof receivedAt !== 'string' || Number.isNaN(Date.parse(receivedAt))) return undefined
  return {
    fiveHour: parseWindow(raw.rate_limits.five_hour),
    sevenDay: parseWindow(raw.rate_limits.seven_day),
    updatedAt: new Date(receivedAt).toISOString(),
    source: 'statusline',
  }
}

export function limitsFileDir(raw: unknown): string | null {
  if (!isRecord(raw) || typeof raw.configDir !== 'string' || raw.configDir === '') return null
  return raw.configDir
}

export function currentLimits(limits: RateLimits | undefined, now: Date, notBefore: string | null = null): RateLimits | null {
  if (limits === undefined) return null
  if (notBefore !== null && Date.parse(limits.updatedAt) < Date.parse(notBefore)) return null
  const live = (window: LimitWindow | null) => (window !== null && Date.parse(window.resetsAt) > now.getTime() ? window : null)
  const current = { ...limits, fiveHour: live(limits.fiveHour), sevenDay: live(limits.sevenDay) }
  if (notBefore !== null && current.overage !== undefined && Date.parse(current.overage.updatedAt) < Date.parse(notBefore)) delete current.overage
  if (notBefore !== null && current.resets !== undefined && Date.parse(current.resets.updatedAt) < Date.parse(notBefore)) delete current.resets
  if (current.models !== undefined) {
    const weeks = current.models.weeks.filter((week) => week.resetsAt === null || Date.parse(week.resetsAt) > now.getTime())
    if (notBefore !== null && Date.parse(current.models.updatedAt) < Date.parse(notBefore)) delete current.models
    else if (weeks.length < current.models.weeks.length) current.models = { ...current.models, weeks }
  }
  return limits.month === undefined ? current : { ...current, month: live(limits.month) }
}

export function newestLimits(a: RateLimits | undefined, b: RateLimits | undefined): RateLimits | undefined {
  if (a === undefined || b === undefined) return a ?? b
  const latest = Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a
  const older = latest === a ? b : a
  const extra = newer(a.overage, b.overage)
  const models = newer(a.models, b.models)
  const resets = newer(a.resets, b.resets)
  const seat = latest.spendCap === undefined && older.spendCap !== undefined
  return {
    ...latest,
    ...(extra !== undefined && { overage: extra }),
    ...(models !== undefined && { models }),
    ...(resets !== undefined && { resets }),
    ...(seat && { spendCap: older.spendCap, ...(latest.month === undefined && older.month !== undefined && { month: older.month }) }),
  }
}

/** Of two parts with their own time, the newer one, or whichever is there. */
function newer<T extends { updatedAt: string }>(a: T | undefined, b: T | undefined): T | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a
}

/** A refusal that names the month's allowance spent: Copilot's `quota_exceeded` says "You have exceeded your monthly quota". */
export function isMonthQuota(text: string | undefined): boolean {
  return text !== undefined && /\bmonthly\b.*\b(?:quota|allowance|limit)\b/i.test(text)
}

/**
 * The limits with their month spent by a refusal at `at` (BTN-647): the poll before it may still count requests left.
 * `undefined` — no month known, or a poll at or after the refusal already tells.
 */
export function withMonthSpent(limits: RateLimits | undefined, at: string): RateLimits | undefined {
  if (limits?.month == null || Date.parse(limits.updatedAt) >= Date.parse(at)) return undefined
  const month = { ...limits.month, usedPercentage: 100, ...(limits.month.left !== undefined && { left: 0 }) }
  return { ...limits, month, updatedAt: at }
}

export function exhaustedReset(limits: RateLimits | null): string | null {
  const resets = [limits?.fiveHour, limits?.sevenDay, limits?.month].flatMap((window) =>
    window !== null && window !== undefined && window.usedPercentage >= 100 ? [window.resetsAt] : [],
  )
  return resets.sort().at(-1) ?? null
}

/**
 * The model's own week used up for the model a session of `model` runs on (BTN-816): the server names that week by its
 * `display_name` ("Fable"), the task's model is what the CLI takes ("fable", "claude-fable-5"), and the two are matched
 * by the family they name. `null` — the plan has no week of that model, or its week is not used up.
 */
export function spentModelWeek(limits: RateLimits | null, model: string | null): ModelWeek | null {
  if (limits === null || model === null) return null
  return limits.models?.weeks.find((week) => week.usedPercentage >= 100 && modelWeekMatches(week.model, model)) ?? null
}

/**
 * Whether the model's own week the server names `name` is the week of `model`: the name's family word is a word of the
 * model ("Fable" in "claude-fable-5"). The name is not known ahead of the server's answer, so the words of the name are
 * compared with the words of the model; a word that names no family ("claude") is left out.
 */
export function modelWeekMatches(name: string, model: string): boolean {
  const family = wordsOf(name).filter((word) => !GENERIC_WORDS.has(word))
  if (family.length === 0) return false
  const given = new Set(wordsOf(model))
  return family.some((word) => given.has(word))
}

const GENERIC_WORDS = new Set(['claude', 'anthropic'])

/** The words of a name, in lower case: the digits and the punctuation name no family. */
function wordsOf(name: string): string[] {
  return name.toLowerCase().split(/[^a-z]+/).filter((word) => word !== '')
}

const FIVE_HOURS_MS = 5 * 60 * 60_000
/** How near the named reset a window's own reset still counts as that window: a refusal names it to the hour or minute. */
const SAME_WINDOW_MS = 60 * 60_000
/** A reading this near the named reset is not an early one: `/usage` drops the window minutes before the CLI lets requests through. */
const REOPEN_MARGIN_MS = 10 * 60_000
/**
 * From how full a window ending at the named reset is still the refused one: `/usage` rounds and the CLI may refuse
 * short of 100 %. An early reset empties the meter and keeps the week's end, a Fable reset takes the model's share off.
 */
const STILL_SPENT_PERCENT = 90

/**
 * When a poll of the account, taken after the refusal at `at`, shows the account open before the reset the hold
 * named (BTN-530): providers now and then reset limits early. ChatGPT's answer says so itself; a Claude `/usage` reading
 * counts when no window is spent — the five hours, the week, the month and the own week of the task's `model` — and
 * none ending near `resetsAt` stays near full. A window started over ends later; an early reset of the week leaves its
 * end in place and empties the meter. So a task moved off Fable goes on while the week of Fable is spent. A statusline,
 * a session event, an answer that does not say or one taken within `REOPEN_MARGIN_MS` of `resetsAt` keep the wait.
 * `null` — not open again; otherwise the poll's time.
 */
export function limitReopenedAt(limits: RateLimits | null, at: string, resetsAt: string, model: string | null = null): string | null {
  if (limits === null || Date.parse(limits.updatedAt) <= Date.parse(at)) return null
  if (Date.parse(resetsAt) - Date.parse(limits.updatedAt) < REOPEN_MARGIN_MS) return null
  if (limits.source === 'api') return limits.open === true ? limits.updatedAt : null
  if (limits.source !== 'usage') return null
  const named = Date.parse(resetsAt)
  const ownWeeks = model === null ? [] : (limits.models?.weeks ?? []).filter((week) => modelWeekMatches(week.model, model))
  const windows = [limits.fiveHour, limits.sevenDay, limits.month, ...ownWeeks].filter((window) => window != null)
  const spent = windows.some((window) =>
    window.usedPercentage >= 100 ||
    (window.resetsAt !== null && Math.abs(Date.parse(window.resetsAt) - named) < SAME_WINDOW_MS && window.usedPercentage >= STILL_SPENT_PERCENT))
  return spent ? null : limits.updatedAt
}

/**
 * When a limit the account hit at `at` resets, for a limit whose text gave no time — the CLI's `wrap_up` warning
 * comes before the window shows 100%. Without an exhausted window it is the end of the five-hour window the limit
 * fell into, or the start of a newer one; `null` until the account's limits are newer than the limit. A statusline
 * snapshot may leave the five-hour window out, so only `/usage` saying it has not started counts as a reset.
 */
export function limitResetAfter(limits: RateLimits | null, at: string): string | null {
  const exhausted = exhaustedReset(limits)
  if (exhausted !== null) return exhausted
  if (limits === null || Date.parse(limits.updatedAt) <= Date.parse(at)) return null
  // A monthly plan with no five-hour window waits for the month: under 100% only means the snapshot lags behind, unless
  // the allowance is counted — then something left is something left.
  if (limits.month !== undefined && limits.fiveHour === null) {
    if (limits.month?.left !== undefined && limits.month.left > 0) return limits.updatedAt
    return limits.month?.resetsAt ?? null
  }
  // A plan without five hours (a verified Ultra) waits for the week the same way.
  if (limits.absent?.includes('fiveHour') === true) return limits.sevenDay?.resetsAt ?? null
  const window = limits.fiveHour
  if (window === null) return limits.source === 'usage' ? limits.updatedAt : null
  const start = Date.parse(window.resetsAt) - FIVE_HOURS_MS
  return start > Date.parse(at) ? new Date(start).toISOString() : window.resetsAt
}

function parseWindow(raw: unknown): LimitWindow | null {
  if (!isRecord(raw)) return null
  const { used_percentage: used, resets_at: resetsAt } = raw
  if (!isFiniteNumber(used) || !isFiniteNumber(resetsAt)) return null
  return { usedPercentage: used, resetsAt: new Date(resetsAt * 1000).toISOString() }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
