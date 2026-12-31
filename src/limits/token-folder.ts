import type { AccountHome } from '../account/homes.js'
import type { LongToken } from '../account/model.js'
import { sameAccountMark } from '../account/sign-in-check.js'
import { CLAUDE } from '../claude/name.js'
import type { ClaudeAccount } from './identity.js'

export interface TokenLimitsFolders {
  homes: () => AccountHome[]
  /** The account the folder is signed in to now; undefined — it tells none. */
  signed: (home: AccountHome) => ClaudeAccount | undefined
  onToken: (key: string) => boolean
  apiKey: (key: string) => boolean
  needsLogin: (key: string) => boolean
}

/**
 * The folder with a full sign-in whose limits a long token's folder shows and feeds: the one picked for it (`sameAs`).
 * That one may be signed in since to another account than the token's (the apps change `~/.claude`, BTN-2722): then
 * another folder signed in to the token's account, else none. A token whose account is not known keeps the picked one.
 */
export function tokenLimitsFolder(folders: TokenLimitsFolders, token: Pick<LongToken, 'sameAs' | 'account'>): string | undefined {
  const { sameAs, account: of } = token
  const homes = folders.homes()
  // A folder since removed or put on a token itself is no source of limits any more.
  const picked = homes.find((home) => home.key === sameAs && !folders.onToken(home.key))
  if (picked === undefined || of === undefined) return picked?.key
  const isOf = ({ account, email, org }: ClaudeAccount) =>
    sameAccountMark({ id: account, email, ...(org !== undefined && { org }) }, { id: of.account, email: of.email, ...(of.org !== undefined && { org: of.org }) })
  const signed = folders.signed(picked)
  if (signed === undefined || isOf(signed)) return picked.key
  return homes.find((home) => {
    if (home.agent !== CLAUDE || folders.onToken(home.key) || folders.apiKey(home.key) || folders.needsLogin(home.key)) return false
    const its = folders.signed(home)
    return its !== undefined && isOf(its)
  })?.key
}
