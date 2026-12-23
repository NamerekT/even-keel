/**
 * Limit resets a person may press on the provider's site (BTN-1269, BTN-981): what one gives back and until when. Even
 * Keel only reads them and never spends one. No imports from node: the page uses it too.
 */

/** What a reset empties: the five hours, the all-models week, a model's own week (Fable). */
export type ResetSpan = 'fiveHour' | 'sevenDay' | 'model'

export interface LimitReset {
  /** Empty — the provider named only limits unknown to Even Keel. */
  clears: ResetSpan[]
  /** `null` — the provider gave no date. */
  expiresAt: string | null
}

/**
 * `available` is the count the provider shows, `applicable` ChatGPT's `applicable_available_count` (its meaning is not
 * documented; `null` — absent). `list` — each reset, the soonest to end first and the dateless last; absent in a
 * snapshot kept before BTN-981.
 */
export interface LimitResets {
  available: number
  applicable: number | null
  list?: LimitReset[]
  updatedAt: string
}

export type ResetKind = 'full' | 'week' | 'fable' | 'fiveHour' | 'other'

/** A reading older than this is not shown: the provider stopped answering, and what it told may be spent by now. */
export const RESETS_STALE_MS = 2 * 60 * 60_000
/** Beyond any count seen; keeps a wrong answer from filling the page. */
const MOST = 50

/** The kind by what it empties: Claude's Fable reset may take the five hours along, a full one all three. */
export function resetKind({ clears }: Pick<LimitReset, 'clears'>): ResetKind {
  const has = (span: ResetSpan) => clears.includes(span)
  if (has('sevenDay')) return has('fiveHour') ? 'full' : 'week'
  if (has('model')) return 'fable'
  return has('fiveHour') ? 'fiveHour' : 'other'
}

/** Sorted by the end, the dateless last. */
export function resetsOfList(list: LimitReset[], updatedAt: string, applicable: number | null = null): LimitResets {
  const sorted = list.slice(0, MOST).sort((a, b) => endOf(a) - endOf(b))
  return { available: sorted.length, applicable, list: sorted, updatedAt }
}

/** The resets still there at `now`; `undefined` — none known, the reading too old or its time wrong. */
export function currentResets(resets: LimitResets | undefined, now: Date): LimitResets | undefined {
  if (resets === undefined || !(now.getTime() - Date.parse(resets.updatedAt) <= RESETS_STALE_MS)) return undefined
  if (resets.list === undefined) return resets
  const list = resets.list.filter((reset) => endOf(reset) > now.getTime())
  return list.length === resets.list.length ? resets : { ...resets, available: list.length, list }
}

/** Each reset; one known only by the count is a full one with no date, as ChatGPT's are. */
export function resetList(resets: LimitResets | undefined): LimitReset[] {
  if (resets === undefined) return []
  return resets.list ?? dateless(resets.available)
}

export function dateless(count: number): LimitReset[] {
  return Array.from({ length: Math.min(Math.max(0, count), MOST) }, () => ({ clears: ['fiveHour', 'sevenDay'], expiresAt: null }))
}

/** The first reset to end that empties every one of `spans`; `undefined` — none does. */
export function resetClearing(resets: LimitResets | undefined, spans: ResetSpan[]): LimitReset | undefined {
  if (spans.length === 0) return undefined
  return resetList(resets).find((reset) => spans.every((span) => reset.clears.includes(span)))
}

function endOf(reset: LimitReset): number {
  return reset.expiresAt === null ? Infinity : Date.parse(reset.expiresAt)
}
