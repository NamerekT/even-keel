import { stdoutOf } from '../agent/oneturn.js'
import { limitRefusalIn } from '../changelog/limit.js'
import { CLAUDE } from '../claude/name.js'
import { fail } from '../notice/notice.js'
import type { AccountHome, AccountHomes } from './homes.js'
import type { CheckSpent, TokenAccountOf } from './model.js'
import { assertLongToken, writeLongToken, type TokenTie } from './longToken.js'
import { folderMark, folderOrg, onlyShared, pickedFolderOf, tokenFolder, type OwnFolders } from './own-folder.js'

export interface TokenAccounts extends OwnFolders {
  /**
   * One short turn on the folder (`Agent.write`): `auth status` takes any token, so only a request tells a working one.
   * `organization` is called with the token's when the turn names it (`OneTurn.organization`).
   */
  check: (home: AccountHome, organization: (id: string) => void) => Promise<unknown>
  now: () => Date
  /** The plan the folder's sign-in names (`status.subscriptionType`). */
  plan?: (key: string) => string | null
  log?: (line: string) => void
}

/** The CLI's own words in the answer it printed (`--output-format json`). */
function saidIn(printed: string): string | undefined {
  try {
    const { result } = JSON.parse(printed) as { result?: unknown }
    return typeof result === 'string' && result.trim() !== '' ? result.trim() : undefined
  } catch {
    return undefined
  }
}

/** The error's text less the tail of a printed JSON answer, which `runWithInput` puts there. */
function withoutAnswer(message: string, printed: string): string {
  const tail = printed.slice(-500)
  return printed.startsWith('{') && message.endsWith(tail) ? message.slice(0, -tail.length).replace(/:\s*$/, '') : message
}

const hidden = (text: string, token: string) => text.replaceAll(token, '<token>').replace(/sk-ant-[\w-]+/g, '<token>')

/** A Claude folder on a subscription: a full sign-in or a token. */
const subscription = (homes: AccountHomes, home: AccountHome) => home.agent === CLAUDE && homes.apiKeyOf(home) === null && homes.cloudOf(home) === null

/** Whose the shared `~/.claude` is right now: an app may sign it in to another account later (BTN-2707). */
function sharedAccount(accounts: OwnFolders, shared: AccountHome): TokenAccountOf | undefined {
  const { id, email, org } = folderMark(accounts, shared)
  return id === undefined || email === null ? undefined : { account: id, email, ...(org !== undefined && { org }) }
}

/** The folder the token is said to be of. */
function picked(homes: AccountHomes, key: string | null | undefined): AccountHome | undefined {
  if (key === undefined || key === null || key === '') return undefined
  const home = homes.find(key)
  if (home === undefined || !subscription(homes, home)) throw fail('account.unknown', { key })
  return home
}

/** The account a token is said to be of, as far as its organization is known, named as a person knows it. */
interface Expected {
  org: string
  name: string
}

function folderExpected(accounts: TokenAccounts, home: AccountHome | undefined): Expected | undefined {
  if (home === undefined) return undefined
  const org = folderOrg(accounts.homes, home)
  if (org === undefined) return undefined
  const token = accounts.homes.longTokenOf(home)
  const same = pickedFolderOf(accounts, token)
  return { org, name: accounts.lastEmail(home.key) ?? token?.account?.email ?? (same && accounts.lastEmail(same.key)) ?? home.key }
}

/** Throws for a token of an organization that must not be kept. */
type Admits = (organization: string) => void

/** A token of another organization than the account it is said to be of is not kept (BTN-2679). */
function ofExpected(accounts: TokenAccounts, expected: Expected | undefined): Admits {
  return (organization) => {
    if (expected === undefined || organization.toLowerCase() === expected.org.toLowerCase()) return
    accounts.log?.(`accounts: a long token is of another organization than the account of ${expected.name}, it is not kept`)
    throw fail('account.tokenOtherAccount', { expected: expected.name })
  }
}

/** The plans whose organization is many people's, so it names no account. */
const SHARED_PLANS = new Set(['team', 'enterprise'])

/**
 * The folder here of the account of `organization`, the one to put its token into: a signed-out one first, then one on a
 * token, then a working one, the shared `~/.claude` last.
 */
function accountHere(accounts: TokenAccounts, organization: string): { key: string; name: string } | undefined {
  const { homes } = accounts
  const found = homes.list().filter((home) => subscription(homes, home) && folderOrg(homes, home)?.toLowerCase() === organization.toLowerCase())
  const planOf = (key: string | undefined) => (key === undefined ? null : (accounts.plan?.(key) ?? null))
  if (found.some((home) => SHARED_PLANS.has(planOf(home.key) ?? planOf(pickedFolderOf(accounts, homes.longTokenOf(home))?.key) ?? ''))) return undefined
  const rank = (home: AccountHome) => (home.global ? 3 : homes.longTokenOf(home) !== null ? 1 : accounts.needsLogin(home.key) ? 0 : 2)
  const [first] = found.sort((a, b) => rank(a) - rank(b))
  return first === undefined ? undefined : { key: first.key, name: folderExpected(accounts, first)!.name }
}

/** A token nothing was said of does not get a second folder for an account that is here (BTN-2711). */
function ofNobodyHere(accounts: TokenAccounts): Admits {
  return (organization) => {
    const here = accountHere(accounts, organization)
    if (here === undefined) return
    accounts.log?.(`accounts: a long token is of the account of ${here.name}, which is here already, it is not kept`)
    throw fail('account.tokenAccountHere', { account: here.name, folder: here.key })
  }
}

/**
 * One check turn on a folder of its own holding the token, so a refusal touches no account's folder. A turn refused on a
 * spent limit passes, since the token was taken (BTN-2677): what it told of the limit; `null` — the turn went through.
 * The organization the turn names goes to `admits`; a turn that names none passes.
 */
async function proven(accounts: TokenAccounts, token: string, admits: Admits): Promise<CheckSpent | null> {
  let told: string | undefined
  const spent = await tried(accounts, token, (id) => (told = id))
  if (told !== undefined) admits(told)
  return spent
}

async function tried(accounts: TokenAccounts, token: string, organization: (id: string) => void): Promise<CheckSpent | null> {
  const scratch = accounts.homes.pending(accounts.now(), CLAUDE)
  try {
    writeLongToken(scratch.dir, token, accounts.now())
    await accounts.check(scratch, organization)
    return null
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason)
    const printed = stdoutOf(reason)?.trim() ?? ''
    const spent = limitRefusalIn(`${message}\n${printed}`)
    accounts.log?.(`accounts: the check turn on a long token failed${spent === null ? '' : ' on a spent limit, the token is kept'}: ${hidden(`${message}\n${printed}`, token)}`)
    const said = saidIn(printed)
    if (spent === null) throw fail('account.tokenRejected', { reason: hidden(said ?? withoutAnswer(message, printed), token).slice(0, 500) })
    const reset = /\bresets\s+([^"·\r\n]+)/i.exec(said ?? message)?.[1]?.trim()
    return { ...(spent.window !== undefined && { window: spent.window }), ...(reset !== undefined && { reset }) }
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
 * The folder a token about to be issued will go into, told to the page before there is a token (BTN-2678):
 * `addTokenAccount`'s own choice; null — a new one.
 */
export function intoFolder(accounts: OwnFolders, sameAs?: string | null, account?: TokenAccountOf | null): string | null {
  return tokenFolder(accounts, '', picked(accounts.homes, sameAs), account ?? undefined)?.key ?? null
}

/** Whether that new folder is made because the account's one here is the shared `~/.claude` (`onlyShared`). */
export function newBesideShared(accounts: OwnFolders, sameAs?: string | null, account?: TokenAccountOf | null): boolean {
  return onlyShared(accounts, picked(accounts.homes, sameAs), account ?? undefined)
}

/**
 * A subscription account on a long token (BTN-1005), after one short turn has run on the token: in the account's own
 * folder when it has one here (`tokenFolder`, BTN-2564), its sign-in left on disk under the token, else in a new folder
 * named `name` (`made`). `account` — the hub's account a machine's token is of (BTN-1002); `sameAs` may come as null
 * through the link. `wanted` is asked after the turn (BTN-2562): no — nothing is written, `null`. `spent` — the turn
 * was refused on a spent limit (`proven`).
 */
export async function addTokenAccount(
  accounts: TokenAccounts,
  name: string,
  token: string,
  sameAs?: string | null,
  account?: TokenAccountOf | null,
  wanted: () => boolean = () => true,
): Promise<{ home: AccountHome; made: boolean; spent: CheckSpent | null } | null> {
  const value = assertLongToken(token)
  const same = picked(accounts.homes, sameAs)
  const own = tokenFolder(accounts, value, same, account ?? undefined)
  const hub = account?.org === undefined ? undefined : { org: account.org, name: account.email ?? account.account }
  const unsaid = same === undefined && account == null && own === undefined
  const expected = folderExpected(accounts, same) ?? hub ?? folderExpected(accounts, own)
  const spent = await proven(accounts, value, unsaid ? ofNobodyHere(accounts) : ofExpected(accounts, expected))
  if (!wanted()) return null
  const whose = account ?? (same?.global === true ? sharedAccount(accounts, same) : undefined)
  const tie = { ...(same !== undefined && same.key !== own?.key && { sameAs: same.key }), ...(whose !== undefined && { account: whose }) }
  if (own === undefined) return { home: accounts.homes.addLongToken(name, value, accounts.now(), tie), made: true, spent }
  keep(accounts, own, value, tie)
  return { home: own, made: false, spent }
}

/** A new token in the folder of a long-token account, its name, roles and pools kept, checked as a first one is. */
export async function replaceToken(accounts: TokenAccounts, home: AccountHome, token: string, wanted: () => boolean = () => true): Promise<CheckSpent | null> {
  const value = assertLongToken(token)
  assertOnToken(accounts.homes, home)
  const spent = await proven(accounts, value, ofExpected(accounts, folderExpected(accounts, home)))
  if (!wanted()) return null
  keep(accounts, home, value, {})
  return spent
}

/** Only a folder of its own on a long token takes a new one in its place. */
export function assertOnToken(homes: AccountHomes, home: AccountHome): void {
  if (home.global || homes.longTokenOf(home) === null) throw fail('account.keyNotHeld', { agent: home.agent })
}
