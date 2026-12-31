import { CLAUDE } from '../claude/name.js'
import type { AccountHome, AccountHomes } from './homes.js'
import { heldLongToken, type TokenTie } from './longToken.js'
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
 * The organization a folder's account is of (BTN-2679): by the full sign-in on disk there, else by the account its
 * token was said to be of; the folder picked speaks only for a token kept without one, as it may be signed in to
 * another account since (BTN-2739). `undefined` — unknown.
 */
export function folderOrg(homes: AccountHomes, home: AccountHome): string | undefined {
  const own = homes.accountMark(home).org
  if (own !== undefined) return own
  const token = homes.longTokenOf(home)
  if (token?.account !== undefined) return token.account.org
  const same = token?.sameAs === undefined ? undefined : homes.find(token.sameAs)
  return same === undefined ? undefined : homes.accountMark(same).org
}

/** The folders that may hold a long token. */
function tokenHomes(homes: AccountHomes): AccountHome[] {
  return homes.list().filter((home) => home.agent === CLAUDE && !home.global && homes.apiKeyOf(home) === null && homes.cloudOf(home) === null)
}

const markOf = ({ account, email, org }: TokenAccountOf): AccountMark => ({ id: account, email, ...(org !== undefined && { org }) })

/**
 * The folder picked for a kept token, while it still speaks for it: for a token kept with its account only while the
 * folder is signed in to that account, as the apps sign `~/.claude` in to another one (BTN-2740).
 */
export function pickedFolderOf(folders: OwnFolders, token: TokenTie | null): AccountHome | undefined {
  if (token?.sameAs === undefined) return undefined
  const same = folders.homes.find(token.sameAs)
  if (same === undefined || token.account === undefined) return same
  return sameAccountMark(folderMark(folders, same), markOf(token.account)) ? same : undefined
}

/** Whose a token is said to be: the picked folder's account, else the one named; `undefined` — nobody's known. */
function tokenOwner(folders: OwnFolders, sameAs: AccountHome | undefined, account: TokenAccountOf | undefined): AccountMark | undefined {
  if (sameAs !== undefined) return folderMark(folders, sameAs)
  return account === undefined ? undefined : markOf(account)
}

/** The account's folders that may hold its token. */
function ownedHomes(folders: OwnFolders, sameAs: AccountHome | undefined, signed: AccountMark): AccountHome[] {
  const pickedFor = (home: AccountHome) => sameAs !== undefined && pickedFolderOf(folders, folders.homes.longTokenOf(home))?.key === sameAs.key
  return tokenHomes(folders.homes).filter((home) => pickedFor(home) || sameAccountMark(folderMark(folders, home), signed))
}

/** A token of the account gets a new folder only because its one here is the shared `~/.claude` (BTN-2695). */
export function onlyShared(folders: OwnFolders, sameAs: AccountHome | undefined, account: TokenAccountOf | undefined): boolean {
  if (sameAs !== undefined && !sameAs.global) return false
  const signed = tokenOwner(folders, sameAs, account)
  if (signed === undefined || ownedHomes(folders, sameAs, signed).length > 0) return false
  return sameAs !== undefined || folders.homes.list().some((home) => home.agent === CLAUDE && home.global && sameAccountMark(folderMark(folders, home), signed))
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
  const held = tokenHomes(homes).find((home) => heldLongToken(home.dir)?.token === token)
  if (held !== undefined) return held
  const signed = tokenOwner(folders, sameAs, account)
  if (signed === undefined) return undefined
  const found = ownedHomes(folders, sameAs, signed)
  // Two organizations of one person are two accounts, and nothing tells whose the token is: neither takes it.
  if (new Set(found.flatMap((home) => folderMark(folders, home).org ?? [])).size > 1) return undefined
  const full = found.filter((home) => homes.longTokenOf(home) === null)
  return full.find((home) => folders.needsLogin(home.key)) ?? found.find((home) => homes.longTokenOf(home) !== null) ?? full[0]
}
