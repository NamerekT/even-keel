import { CLAUDE } from '../claude/name.js'
import { fail } from '../notice/notice.js'
import type { AccountHome, AccountHomes } from './homes.js'
import type { TokenAccountOf } from './model.js'
import { assertLongToken, writeLongToken, type TokenTie } from './longToken.js'
import { tokenFolder, type OwnFolders } from './own-folder.js'

export interface TokenAccounts extends OwnFolders {
  /** One short turn on the folder (`Agent.write`): `auth status` takes any token, so only a request tells a working one. */
  check: (home: AccountHome) => Promise<unknown>
  now: () => Date
}

const reasonOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason)).slice(0, 500)

/** The folder the token is said to be of: a Claude folder on a full sign-in or on a token. */
function picked(homes: AccountHomes, key: string | null | undefined): AccountHome | undefined {
  if (key === undefined || key === null || key === '') return undefined
  const home = homes.find(key)
  if (home === undefined || home.agent !== CLAUDE || homes.apiKeyOf(home) !== null || homes.cloudOf(home) !== null) throw fail('account.unknown', { key })
  return home
}

/** One check turn on a folder of its own holding the token, so a refusal touches no account's folder. */
async function proven(accounts: TokenAccounts, token: string): Promise<void> {
  const scratch = accounts.homes.pending(accounts.now(), CLAUDE)
  try {
    writeLongToken(scratch.dir, token, accounts.now())
    await accounts.check(scratch)
  } catch (reason) {
    throw fail('account.tokenRejected', { reason: reasonOf(reason) })
  } finally {
    await accounts.homes.remove(scratch)
  }
}

/** The token into a folder that is there already, whom it was said to be of kept; running sessions are not touched. */
function keep(accounts: TokenAccounts, home: AccountHome, token: string, tie: TokenTie): void {
  const known = accounts.homes.longTokenOf(home)
  writeLongToken(home.dir, token, accounts.now(), {
    ...(known?.sameAs !== undefined && { sameAs: known.sameAs }),
    ...(known?.account !== undefined && { account: known.account }),
    ...tie,
  })
}

/**
 * A subscription account on a long token (BTN-1005), after one short turn has run on the token: in the account's own
 * folder when it has one here (`tokenFolder`, BTN-2564), its sign-in left on disk under the token, else in a new folder
 * named `name` (`made`). `account` — the hub's account a machine's token is of (BTN-1002); `sameAs` may come as null
 * through the link.
 */
export async function addTokenAccount(
  accounts: TokenAccounts,
  name: string,
  token: string,
  sameAs?: string | null,
  account?: TokenAccountOf | null,
): Promise<{ home: AccountHome; made: boolean }> {
  const value = assertLongToken(token)
  const same = picked(accounts.homes, sameAs)
  const own = tokenFolder(accounts, value, same, account ?? undefined)
  await proven(accounts, value)
  const tie = { ...(same !== undefined && same.key !== own?.key && { sameAs: same.key }), ...(account != null && { account }) }
  if (own === undefined) return { home: accounts.homes.addLongToken(name, value, accounts.now(), tie), made: true }
  keep(accounts, own, value, tie)
  return { home: own, made: false }
}

/** A new token in the folder of a long-token account, its name, roles and pools kept, checked as a first one is. */
export async function replaceToken(accounts: TokenAccounts, home: AccountHome, token: string): Promise<void> {
  const value = assertLongToken(token)
  if (home.global || accounts.homes.longTokenOf(home) === null) throw fail('account.keyNotHeld', { agent: home.agent })
  await proven(accounts, value)
  keep(accounts, home, value, {})
}
