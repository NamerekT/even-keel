import type { AccountEntry, AccountLogin } from '../../../src/account/model.js'
import { sameEmail } from '../../../src/account/same-account.js'
import { SIGN_IN_PARAMS as PARAMS } from '../../../src/account/sign-in-address.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { paysPerToken } from '../accounts.js'
import type { Sign } from '../accountAdd.js'

/** The hub as the place of a sign-in, next to the ids of machines elsewhere. */
export const HUB_PLACE = 'hub'

/**
 * What a button knows of the sign-in it opens the window for (BTN-2599): the window asks only the rest. Nothing told —
 * "Add account" of any kind.
 */
export interface SignTarget {
  /** `HUB_PLACE` or a machine's id; absent — asked while there are machines, else the hub. */
  on?: string
  agent?: string
  /** The folder signed in again; absent — a new one, or the machine's folder of `account`. */
  folder?: string
  /** The account as the button or the notice names it, when it is a sign-in again with no folder known. */
  account?: string
  /** A way of `WAYS[agent]` already picked. */
  way?: string
  /** A Claude subscription's full sign-in or long token, already picked. */
  sign?: Sign
}

const query = (params: URLSearchParams): string => {
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

/** The page's search with the sign-in window open on `target`. */
export function withSignIn(search: string, target: SignTarget): string {
  const params = new URLSearchParams(search)
  for (const field of Object.keys(PARAMS) as (keyof typeof PARAMS)[]) {
    const value = target[field]
    if (value === undefined && field !== 'agent') params.delete(PARAMS[field])
    else params.set(PARAMS[field], value ?? '')
  }
  return query(params)
}

/** The page's search with the sign-in window closed. */
export function withoutSignIn(search: string): string {
  const params = new URLSearchParams(search)
  for (const name of Object.values(PARAMS)) params.delete(name)
  return query(params)
}

/** The sign-in window from the address of the page it is over, so a reload and the browser's Back keep it; null — closed. */
export function signInOf(search: URLSearchParams): SignTarget | null {
  if (!search.has(PARAMS.agent)) return null
  const target: Record<string, string> = {}
  for (const [field, name] of Object.entries(PARAMS)) {
    const value = search.get(name)
    if (value !== null && value !== '') target[field] = value
  }
  if (target.sign !== undefined && target.sign !== 'full' && target.sign !== 'token') delete target.sign
  return target as SignTarget
}

/** Whether a sign-in under way is the window's to show: of its agent, into its folder or a new one, at its place. */
export function ownsLogin(target: SignTarget, login: Pick<AccountLogin, 'agent' | 'target'>, machine?: string): boolean {
  const on = target.on === HUB_PLACE ? undefined : target.on
  return on === machine && login.agent === target.agent && (login.target === null || login.target === target.folder)
}

/**
 * "Sign in fully" (BTN-1266): the hub's Claude folder of the e-mail on a sign-in of its own signs in again, else a new
 * Claude folder signs in.
 */
export function fullSignInTarget(email: string | null, accounts: AccountEntry[]): SignTarget {
  const folder = accounts.find((each) => each.agent === CLAUDE && each.longToken === undefined && !paysPerToken(each) &&
    sameEmail(each.status?.email ?? each.lastEmail ?? null, email))
  return { on: HUB_PLACE, agent: CLAUDE, sign: 'full', ...(folder !== undefined && { folder: folder.key }), ...(folder !== undefined && email !== null && { account: email }) }
}
