import { CLAUDE } from '../claude/name.js'
import type { AccountHome, AccountHomes } from './homes.js'
import { heldLongToken } from './longToken.js'
import type { TokenAccountOf } from './model.js'
import { sameAccountMark, type AccountMark } from './sign-in-check.js'

/** What the folders here are told apart by (`docs/accounts/folders.md`, "One folder per account"). */
export interface OwnFolders {
  homes: AccountHomes
  /** The e-mail the ledger last saw signed in to the folder. */
  lastEmail: (key: string) => string | null
  needsLogin: (key: string) => boolean
}

/**
 * Whose a folder is by its files and the ledger; a long token's folder also by what the token was said to be of — the
 * hub's account, or the folder picked — as the CLI names no account for a token.
 */
export function folderMark(folders: OwnFolders, home: AccountHome): AccountMark {
  const token = folders.homes.longTokenOf(home)
  const files = folders.homes.accountMark(home)
  const id = files.id ?? token?.account?.account
  const mark: AccountMark = { ...files, ...(id !== undefined && { id }), email: folders.lastEmail(home.key) ?? token?.account?.email ?? null }
  if (mark.id !== undefined || mark.email !== null || token?.sameAs === undefined) return mark
  const same = folders.homes.find(token.sameAs)
  return same === undefined || folders.homes.longTokenOf(same) !== null ? mark : folderMark(folders, same)
}

/**
 * The organization a folder's account is of (BTN-2679): by the full sign-in on disk there, else by what its token was
 * said to be of — the hub's account, or the folder picked; `undefined` — unknown.
 */
export function folderOrg(homes: AccountHomes, home: AccountHome): string | undefined {
  const own = homes.accountMark(home).org
  if (own !== undefined) return own
  const token = homes.longTokenOf(home)
  const same = token?.sameAs === undefined ? undefined : homes.find(token.sameAs)
  return token?.account?.org ?? (same === undefined ? undefined : homes.accountMark(same).org)
}

/**
 * The folder here a long token belongs in, so that one account keeps one folder (BTN-2564): the one picked, else the one
 * holding this very token, else the folder of the account the token is said to be of — a signed-out one first, then one
 * on a token, then a working one. `sameAs` — the folder picked; the shared `~/.claude` holds no token (the apps share
 * it), so for it the account's other folder is looked for. Undefined — the account has no folder here, or none is known.
 */
export function tokenFolder(folders: OwnFolders, token: string, sameAs: AccountHome | undefined, account: TokenAccountOf | undefined): AccountHome | undefined {
  if (sameAs !== undefined && !sameAs.global) return sameAs
  const { homes } = folders
  const open = homes.list().filter((home) => home.agent === CLAUDE && !home.global && homes.apiKeyOf(home) === null && homes.cloudOf(home) === null)
  const held = open.find((home) => heldLongToken(home.dir)?.token === token)
  if (held !== undefined) return held
  const signed = sameAs !== undefined ? folderMark(folders, sameAs) : account === undefined ? undefined : { email: account.email, id: account.account, ...(account.org !== undefined && { org: account.org }) }
  if (signed === undefined) return undefined
  const found = open.filter((home) => (sameAs !== undefined && homes.longTokenOf(home)?.sameAs === sameAs.key) || sameAccountMark(folderMark(folders, home), signed))
  // Two organizations of one person are two accounts, and nothing tells whose the token is: neither takes it.
  if (new Set(found.flatMap((home) => folderMark(folders, home).org ?? [])).size > 1) return undefined
  const full = found.filter((home) => homes.longTokenOf(home) === null)
  return full.find((home) => folders.needsLogin(home.key)) ?? found.find((home) => homes.longTokenOf(home) !== null) ?? full[0]
}
