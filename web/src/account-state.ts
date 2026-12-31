import type { AccountEntry, AccountLogin, AccountView } from '../../src/account/model.js'
import { copilotOff } from '../../src/opencode/support.js'
import { accountName, shortAccountName } from './accountName.js'
import { formatMoment } from './format.js'
import { t } from './i18n/index.js'

export interface AccountBadge {
  kind: 'in' | 'out' | 'login' | 'unknown'
  label: string
}

/** The header's badge of the active account: a sign-in shows on it only when it is into that folder, not a new account's. */
export function accountBadge(view: AccountView): AccountBadge {
  const active = view.accounts.find((entry) => entry.key === view.active)
  return active === undefined ? { kind: 'unknown', label: 'Claude' } : entryBadge(active, view.login, view.accounts)
}

/** The badge of one account: only a sign-in into this very folder shows on it; its name is `shortAccountName`'s. */
export function entryBadge(entry: AccountEntry, login: AccountLogin | null, accounts: AccountEntry[] = [entry]): AccountBadge {
  if (login !== null && login.target === entry.key) {
    return login.error === null ? { kind: 'login', label: t.account.loggingIn } : { kind: 'out', label: t.account.loginFailed }
  }
  if (entry.status == null) return { kind: 'unknown', label: accountName(entry, accounts) }
  if (entry.needsLogin) return { kind: 'out', label: t.account.needsLogin }
  if (copilotOff(entry)) return { kind: 'out', label: t.account.copilotOff }
  if (entry.planLapsed !== undefined) return { kind: 'out', label: t.account.planLapsed }
  return { kind: 'in', label: shortAccountName(entry, accounts) }
}

/** The accounts the header shows: the one holding the Even Keel role, then every other one a project runs on. */
export function headerAccounts(view: AccountView): AccountEntry[] {
  const active = view.accounts.find((entry) => entry.key === view.active)
  const others = view.accounts.filter((entry) => entry.key !== view.active && entry.projects.length > 0)
  return active === undefined ? others : [active, ...others]
}

const DAY_MS = 24 * 60 * 60_000
const RENEW_WITHIN_DAYS = 7

/**
 * A Claude sign-in may end at any moment of the last three days before `refreshTokenExpiresAt`: `claude auth status --text`
 * says "Sign-in ends: between <early> and <late>" (https://code.claude.com/docs/en/authentication, "Check when a stored
 * login ends"), and the CLI warns from the early date. Use does not extend it.
 */
const LOGIN_WINDOW_MS = 3 * DAY_MS

/** The early end of a sign-in whose `loginExpiresAt` is the late one (BTN-1443). */
export function loginEndsFrom(expiresAt: string): string {
  return new Date(Date.parse(expiresAt) - LOGIN_WINDOW_MS).toISOString()
}

/** The time left to the early end of a sign-in — the day to renew it by; "expired" only past the late end. */
export function loginLeft(expiresAt: string | null, now: Date): { text: string; renew: boolean } {
  if (expiresAt === null) return { text: '—', renew: false }
  if (Date.parse(expiresAt) <= now.getTime()) return { text: t.account.expired, renew: true }
  const left = Date.parse(loginEndsFrom(expiresAt)) - now.getTime()
  if (left <= 0) return { text: t.account.anyMoment, renew: true }
  const days = Math.floor(left / DAY_MS)
  return { text: days === 0 ? t.account.underDay : t.account.days(days), renew: days < RENEW_WITHIN_DAYS }
}

/** The tip next to a sign-in's time left: the window it may end in. */
export function loginWindowTip(expiresAt: string, now: Date): string {
  return t.account.loginWindow(formatMoment(loginEndsFrom(expiresAt), now), formatMoment(expiresAt, now))
}

export function limitedUntil(entry: AccountEntry, now: Date): string | null {
  const spent = [entry.limits?.fiveHour, entry.limits?.sevenDay, entry.limits?.month]
    .filter((window) => window != null && window.usedPercentage >= 100 && Date.parse(window.resetsAt) > now.getTime())
    .map((window) => window!.resetsAt)
  return spent.length === 0 ? null : spent.reduce((later, each) => (Date.parse(each) > Date.parse(later) ? each : later))
}

export function canWork(entry: AccountEntry, now: Date): boolean {
  return entry.status?.loggedIn === true && !entry.needsLogin && entry.planLapsed === undefined && !copilotOff(entry) && !entry.removing && limitedUntil(entry, now) === null
}

export function accountOrder(entries: AccountEntry[], now: Date): AccountEntry[] {
  return [...entries.filter((entry) => canWork(entry, now)), ...entries.filter((entry) => !canWork(entry, now))]
}
