import type { AccountEntry } from '../account/model.js'
import type { LimitWindow, RateLimits } from '../limits/model.js'

/** A window of an account as one poll gave it: `fiveHour`, `sevenDay`, `month`, `model:<name>`, `key`, `balance`. */
export interface LimitReading {
  account: string
  window: string
  /** In `unit`; of a balance, the money left with a minus: it grows as the money goes. */
  used: number
  size: number | null
  /** `%`, an ISO 4217 currency, `''` — a count. */
  unit: string
  resetsAt: number | null
}

export interface LimitSample extends LimitReading {
  at: number
}

/** How far a window's reset moves between two answers about the same window. */
const SAME_WINDOW_MS = 60 * 60_000

/**
 * What names the account a limit is of: the same on every machine it is signed in on, and one for two folders of one
 * subscription (`RateLimits.pool`). A folder signed in to nobody, or on a key, is named by its folder.
 */
export function accountIdOf(entry: Pick<AccountEntry, 'key' | 'agent' | 'status' | 'lastEmail'>, limits: RateLimits | null = (entry as AccountEntry).limits): string {
  if (limits?.pool !== undefined) return limits.pool
  return `${entry.agent}:${(entry.status?.email ?? entry.lastEmail ?? entry.key).toLowerCase()}`
}

export function readingsOf(entry: AccountEntry, limits: RateLimits | null = entry.limits): LimitReading[] {
  const account = accountIdOf(entry, limits)
  const percent = (window: string, value: { usedPercentage: number; resetsAt: string | null } | null | undefined): LimitReading[] =>
    value == null ? [] : [{ account, window, used: value.usedPercentage, size: null, unit: '%', resetsAt: value.resetsAt === null ? null : Date.parse(value.resetsAt) }]
  const month = (value: LimitWindow | null | undefined): LimitReading[] =>
    value?.used === undefined
      ? percent('month', value)
      : [{ account, window: 'month', used: value.used, size: value.limit ?? null, unit: value.currency ?? '', resetsAt: Date.parse(value.resetsAt) }]
  const key = entry.keyLimit
  const balance = entry.balance
  return [
    ...percent('fiveHour', limits?.fiveHour),
    ...percent('sevenDay', limits?.sevenDay),
    ...(limits?.models?.weeks ?? []).flatMap((week) => percent(`model:${week.model}`, week)),
    ...month(limits?.month),
    // The key's own limit tells its spend; without one the account's balance does.
    ...(key !== undefined
      ? [{ account, window: 'key', used: key.limit - key.remaining, size: key.limit, unit: 'USD', resetsAt: null }]
      : balance !== undefined && 'usd' in balance
        ? [{ account, window: 'balance', used: -balance.usd, size: null, unit: 'USD', resetsAt: null }]
        : []),
  ]
}

const sameWindow = (a: LimitReading, b: LimitReading) => a.resetsAt === b.resetsAt || (a.resetsAt !== null && b.resetsAt !== null && Math.abs(a.resetsAt - b.resetsAt) < SAME_WINDOW_MS)

/** Whether a reading says something the last kept one does not: an empty window that only moves on does not. */
export function isNews(last: LimitReading | undefined, next: LimitReading): boolean {
  if (last === undefined || last.used !== next.used || last.size !== next.size || last.unit !== next.unit) return true
  return next.used !== 0 && !sameWindow(last, next)
}

export interface Spent {
  spent: number
  /** At the end of the period; 0 — the window was over by then. */
  now: number
  size: number | null
  unit: string
}

/**
 * What one window of an account spent from `from` to `to`, by its samples, oldest first: the growth between two of the
 * same window, the whole of a new one. The last sample before the period is where it starts; without one the first
 * inside is, so what was spent before Even Keel looked is not counted. `null` — no sample by the end of the period.
 */
export function spentOver(samples: readonly LimitSample[], from: number, to: number): Spent | null {
  let last: LimitSample | undefined
  let spent = 0
  for (const sample of samples) {
    if (sample.at >= to) break
    if (last !== undefined && sample.at >= from) {
      const grown = sample.used - last.used
      if (sample.window === 'balance') spent += Math.max(0, grown)
      else spent += grown >= 0 && sameWindow(last, sample) ? grown : sample.used
    }
    last = sample
  }
  if (last === undefined) return null
  const over = last.resetsAt !== null && last.resetsAt <= to
  return { spent: round(spent), now: over ? 0 : last.used, size: last.size, unit: last.unit }
}

const round = (value: number) => Math.round(value * 100) / 100

/**
 * The time covered by stretches cut to a period, what lies over one another counted once, and in how many pieces;
 * two no further apart than `near` are one piece.
 */
export function unionMs(stretches: readonly (readonly [from: number, to: number])[], from: number, to: number, near = 0): { ms: number; times: number } {
  let ms = 0
  let times = 0
  let end = -Infinity
  for (const [start, stop] of stretches.map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as const).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
    if (start > end + near) times++
    ms += Math.max(0, stop - Math.max(start, end))
    end = Math.max(end, stop)
  }
  return { ms, times }
}
