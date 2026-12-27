/**
 * The limit resets as the page tells of them (BTN-981, `docs/sessions/resets.md`): the account row's line and list, the
 * last day in the header and the chain a reset would let go. Even Keel only shows a reset; a person presses it on the
 * provider's site.
 */
import type { AccountEntry } from '../../../src/account/model.js'
import type { ActiveChain } from '../../../src/chain/model.js'
import { exhaustedReset, spentModelWeek } from '../../../src/limits/model.js'
import {
  resetClearing,
  resetGives,
  resetKind,
  resetList,
  resetMinute,
  resetStage,
  RESET_DAYS,
  spentSpans,
  type LimitReset,
  type ResetStage,
} from '../../../src/limits/resets.js'
import type { EvenKeelState, MachineCard } from '../../../src/state.js'
import { accountOf, shortAccountName } from '../accountName.js'
import { formatMoment, formatSpan, formatStamp } from '../format.js'
import { resetTexts } from '../i18n/reset-texts.js'
import { placeAccount } from '../machineAccountView.js'
import { noticeId, notDismissed } from './NoticeButtons.js'

const LISTED = 5

/** Days before its end a reset turns blue, as the notification's setting has it. */
export const resetDaysOf = (state: EvenKeelState | null): number => state?.config.shared.notifications?.resetDays ?? RESET_DAYS

function dayOf(at: string, now: Date): 'today' | 'tomorrow' | null {
  const day = new Date(at).toDateString()
  if (day === now.toDateString()) return 'today'
  return day === new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString() ? 'tomorrow' : null
}

/** "today at 23:59", "tomorrow at 08:59", "Dec 26, 08:59". */
function endText(at: string, now: Date): string {
  const texts = resetTexts()
  const day = dayOf(at, now)
  return day === null ? formatMoment(at, now) : texts.dayAt(texts.days[day], formatMoment(at, new Date(at)))
}

export interface ResetLine {
  long: string
  /** Without the time, for a narrower window. */
  short: string
  stage: ResetStage
}

/** The line under the account's name; `null` — no reset known. */
export function resetLine(entry: AccountEntry, now: Date, days: number): ResetLine | null {
  const list = resetList(entry.limits?.resets)
  const first = list[0]
  if (first === undefined) return null
  const texts = resetTexts()
  const what = list.length === 1 ? texts.kinds[resetKind(first)] : texts.count(list.length)
  const at = first.expiresAt
  if (at === null) return { long: what, short: what, stage: 'far' }
  const day = dayOf(at, now)
  return {
    long: (list.length === 1 ? texts.ends : texts.firstEnds)(what, endText(at, now)),
    short: `${what}, ${day === null ? formatStamp(at, now) : texts.days[day]}`,
    stage: resetStage(first, now, days),
  }
}

export interface ResetRow {
  title: string
  until: string
  left: string | null
  /** Within the days of the setting: its end is drawn blue. */
  near: boolean
  gives: { name: string; percent: number }[]
  /** Said in place of `gives` when they are empty. */
  none: string
}

/** The list a press on the line opens: the nearest few, `more` — how many are left out and until when. */
export function resetRows(entry: AccountEntry, now: Date, days: number): { rows: ResetRow[]; more: string | null } {
  const texts = resetTexts()
  const list = resetList(entry.limits?.resets)
  const rows = list.slice(0, LISTED).map((reset): ResetRow => {
    const kind = resetKind(reset)
    const at = reset.expiresAt
    return {
      title: texts.kinds[kind],
      until: at === null ? texts.noDate : texts.until(endText(at, now)),
      left: at === null ? null : texts.left(formatSpan(at, now)),
      near: resetStage(reset, now, days) !== 'far',
      gives: resetGives(entry.limits, reset).map((gift) => ({ name: texts.gift(gift), percent: gift.percent })),
      none: kind === 'fable' ? texts.nothingOnFable : texts.nothing,
    }
  })
  const left = list.length - rows.length
  const last = list.at(-1)?.expiresAt ?? null
  return { rows, more: left === 0 ? null : texts.more(left, last === null ? null : endText(last, now)) }
}

/** The provider's page a reset is pressed on: only Claude and ChatGPT have them, the latter under Codex or OpenCode. */
export function resetSite(entry: AccountEntry): { name: string; url: string } {
  return entry.agent === 'claude'
    ? { name: 'claude.ai', url: 'https://claude.ai/settings/usage' }
    : { name: 'chatgpt.com', url: 'https://chatgpt.com/codex/settings/usage' }
}

export interface LastReset {
  id: string
  stamp: string
  text: string
}

/** The accounts with a reset on its last day the person has not seen yet, for the header's icon; `stamp` — the reset's end. */
export function lastResets(accounts: AccountEntry[], state: EvenKeelState | null, now: Date): LastReset[] {
  const texts = resetTexts()
  return accounts.flatMap((entry) => {
    const first = resetList(entry.limits?.resets)[0]
    const stamp = first === undefined || resetStage(first, now, 0) !== 'last' ? null : resetMinute(first)
    if (first === undefined || stamp === null) return []
    const id = noticeId(`reset.last:${entry.key}`)
    if (!notDismissed(state, id, stamp)) return []
    return [{ id, stamp, text: texts.burns(shortAccountName(entry, accounts), texts.inline[resetKind(first)], dayOf(stamp, now) ?? 'today') }]
  })
}

/** Polls give the same end a second or a minute apart (BTN-530): the ends are compared, and marked, to ten minutes. */
const JITTER_MS = 10 * 60_000
const roughly = (at: string | null): string => (at === null ? 'unknown' : String(Math.round(Date.parse(at) / JITTER_MS)))

export interface ResetHold {
  entry: AccountEntry
  reset: LimitReset
  /** When the limit opens by itself; `null` — not known. */
  until: string | null
  /** The same through one wait, for "Got it". */
  stamp: string
}

/**
 * The account a chain of the project waits for whose reset would open just that window; `null` — no such wait. A paused
 * chain is left out: it would not go on by itself.
 */
export function resetHold(state: EvenKeelState, project: string, cards: readonly MachineCard[] = [], now = new Date()): ResetHold | null {
  for (const lane of state.chain.active) {
    if (lane.project !== project || lane.paused) continue
    const wait = waitOf(state, lane, cards, now)
    if (wait === null) continue
    for (const entry of wait.accounts) {
      const limits = entry.limits
      // The chain names no account it waits for: it is the one whose spent window ends when the wait does.
      const end = wait.week !== undefined ? spentModelWeek(limits, wait.week)?.resetsAt : (exhaustedReset(limits) ?? undefined)
      if (end === undefined || roughly(end) !== roughly(wait.until)) continue
      const reset = resetClearing(limits?.resets, spentSpans(limits, wait.model))
      if (reset !== undefined) return { entry, reset, until: wait.until, stamp: `${entry.key} ${roughly(wait.until)}` }
    }
  }
  return null
}

interface LaneWait {
  accounts: AccountEntry[]
  until: string | null
  /** The model of the session or of the week waited for. */
  model: string | null
  /** The model whose own week is waited for. */
  week?: string
}

function waitOf(state: EvenKeelState, lane: ActiveChain, cards: readonly MachineCard[], now: Date): LaneWait | null {
  const hold = lane.current?.limit
  if (hold !== undefined) {
    if (hold.acted !== null || hold.account === null || hold.resetsAt === null || hold.credit || hold.transient) return null
    // `accountId`: the folder on the lane's machine, after a slash the e-mail it ran as.
    const folder = hold.account.split('/')[0]!
    const entry = lane.machine && lane.machine !== state.ownMachine
      ? placeAccount(state, cards, { account: folder, machine: lane.machine }, now)?.entry
      : accountOf(state.account, folder)
    const model = state.sessions.find((session) => session.sessionId === lane.current!.sessionId)?.model ?? null
    return entry === undefined ? null : { accounts: [entry], until: hold.resetsAt, model }
  }
  const levels = state.account.headerLevels?.[lane.project]?.map((level) => level.account) ?? [state.account.active]
  const accounts = levels.flatMap((key) => state.account.accounts.find((entry) => entry.key === key) ?? [])
  if (lane.limitUntil !== undefined) return { accounts, until: lane.limitUntil, model: null }
  return lane.modelWeek === undefined ? null : { accounts, until: lane.modelWeek.until, model: lane.modelWeek.model, week: lane.modelWeek.model }
}
