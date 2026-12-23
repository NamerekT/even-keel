import type { AccountEntry } from '../account/model.js'
import { accountNameOf } from '../account/name.js'
import { isUntouched, RESET_DAYS, resetGives, resetKind, resetList, resetMinute, resetStage, type LimitReset, type ResetGift, type ResetKind } from '../limits/resets.js'
import type { ResetAccount } from '../notice/en-notify.js'
import { notice } from '../notice/notice.js'
import type { EventDraft } from './model.js'

/** The limit resets of the event log (BTN-981): one that ends soon, one used, one that expired. */
export interface ResetsInput {
  config: { shared: { notifications?: { resetDays: number } } }
  account: { accounts: AccountEntry[] }
}

/** A reset as the log remembers it; `at` — its end to the minute, `null` — not known. */
export interface ResetMark {
  kind: ResetKind
  at: string | null
}

/** An account's resets now; `marks: null` — not known. */
export interface ResetsNow {
  name: string
  marks: ResetMark[] | null
}

const PREFIX = 'reset|'

/** The end written in the key of a reset's condition; `null` — another condition's key. */
export function resetKeyEnd(key: string): number | null {
  return key.startsWith(PREFIX) ? Date.parse(key.slice(key.lastIndexOf('|') + 1)) : null
}

/** The accounts, one for each subscription: folders of the same one share its resets. */
function ownersOf(accounts: AccountEntry[]): AccountEntry[] {
  const taken = new Set<string>()
  return accounts.filter((entry) => {
    const pool = entry.limits?.pool
    if (pool === undefined || entry.limits?.resets === undefined) return true
    if (taken.has(pool)) return false
    taken.add(pool)
    return true
  })
}

/**
 * The resets that end soon by their keys, one for all the accounts whose resets end in the same minute: first within
 * `notifications.resetDays`, only of accounts with something to give back, then within the last day, of all.
 */
export function resetConditions(state: ResetsInput, now: Date): [string, EventDraft][] {
  const days = state.config.shared.notifications?.resetDays ?? RESET_DAYS
  const groups = new Map<string, { at: string; last: boolean; accounts: ResetAccount[] }>()
  for (const entry of ownersOf(state.account.accounts)) {
    for (const reset of resetList(entry.limits?.resets)) {
      const at = resetMinute(reset)
      const stage = resetStage(reset, now, days)
      if (at === null || stage === 'far' || Date.parse(reset.expiresAt!) <= now.getTime()) continue
      if (stage === 'soon' && isUntouched(entry.limits, reset)) continue
      const key = `${PREFIX}${stage}|${at}`
      const group = groups.get(key) ?? { at, last: stage === 'last', accounts: [] }
      group.accounts.push({ key: entry.key, name: accountNameOf(entry, state.account.accounts), kind: resetKind(reset), used: usedOf(entry, reset) })
      groups.set(key, group)
    }
  }
  return [...groups].map(([key, params]) => [key, { level: 'info', notice: notice('eventLog.resetEnds', params), place: { view: 'accounts' } }])
}

function usedOf(entry: AccountEntry, reset: LimitReset): ResetGift | null {
  const span = (['sevenDay', 'model', 'fiveHour'] as const).find((each) => reset.clears.includes(each))
  return resetGives(entry.limits, reset)[0] ?? (span === undefined ? null : { span, percent: 0 })
}

export function resetsNow(accounts: AccountEntry[]): Record<string, ResetsNow> {
  return Object.fromEntries(
    ownersOf(accounts).map((entry) => {
      const resets = entry.limits?.resets
      const marks = resets === undefined ? null : resetList(resets).map((reset) => ({ kind: resetKind(reset), at: resetMinute(reset) }))
      return [entry.key, { name: accountNameOf(entry, accounts), marks }]
    }),
  )
}

/**
 * The resets gone since the last look and what to remember now. Gone past its end — expired, before it — used, but only
 * as many as the count dropped by: a provider that names a reset's date anew has not taken it. While an account's
 * resets are not known they are kept, and one that ends meanwhile is let go: nobody knows whether it was used.
 */
export function resetChanges(before: Record<string, ResetMark[]>, current: Record<string, ResetsNow>, now: Date): { drafts: EventDraft[]; resets: Record<string, ResetMark[]> } {
  const time = now.getTime()
  const over = (mark: ResetMark) => mark.at !== null && Date.parse(mark.at) <= time
  const drafts: EventDraft[] = []
  const resets: Record<string, ResetMark[]> = {}
  for (const [key, { name, marks }] of Object.entries(current)) {
    const known = before[key]
    if (marks === null) {
      const kept = (known ?? []).filter((mark) => !over(mark))
      if (kept.length > 0) resets[key] = kept
      continue
    }
    if (marks.length > 0) resets[key] = marks
    if (known === undefined) continue
    const left = [...marks]
    const gone = known.filter((mark) => {
      const place = left.findIndex((each) => each.at === mark.at && each.kind === mark.kind)
      if (place >= 0) left.splice(place, 1)
      return place < 0
    })
    const used = Math.max(0, known.filter((mark) => !over(mark)).length - marks.filter((mark) => !over(mark)).length)
    const entry = (code: 'eventLog.resetExpired' | 'eventLog.resetUsed', { kind }: ResetMark): EventDraft => ({ level: 'info', notice: notice(code, { key: name, kind }), place: { view: 'accounts' } })
    drafts.push(...gone.filter(over).map((mark) => entry('eventLog.resetExpired', mark)))
    drafts.push(...gone.filter((mark) => !over(mark)).slice(0, used).map((mark) => entry('eventLog.resetUsed', mark)))
  }
  return { drafts, resets }
}
