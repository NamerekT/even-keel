import { CODEX_ACCOUNT, GLOBAL_ACCOUNT, namedAfter, type AccountEntry, type AccountView } from '../../src/account/model.js'
import { accountNameOf, emailOf, globalFolder, tokenAccountOf } from '../../src/account/name.js'
import { hubFolderOf } from '../../src/account/same-account.js'
import type { EvenKeelState, MachineAccount } from '../../src/state.js'
import { t } from './i18n/index.js'
import { tokenTip } from './longToken.js'

export { globalFolder }

/** An account folder as a person reads it: a shared one by its path, not by its key. */
export function folderName(agent: string, key: string): string {
  return key === GLOBAL_ACCOUNT || key === CODEX_ACCOUNT ? globalFolder(agent) : key
}

/** The agent of an account as the page names it; one the page does not know yet by its registry name. */
export function agentLabel(agent: string): string {
  return (t.account.agents as Record<string, string>)[agent] ?? agent
}

/** The one name the page shows an account by (`accountNameOf`, shared with the notifications). */
export function accountName(entry: AccountEntry, accounts: AccountEntry[] = [entry]): string {
  return accountNameOf(entry, accounts, agentLabel)
}

/** `accountName` where there is little room: of an e-mail its local part only. */
export function shortAccountName(entry: AccountEntry, accounts: AccountEntry[] = [entry]): string {
  const name = accountName(entry, accounts)
  const token = tokenAccountOf(entry, accounts)
  const email = entry.name === null && (token === undefined ? name === entry.status?.email : token.name === null)
  return email ? name.split('@')[0]! : name
}

/** The name of the account folder `key`; a key no longer listed as it is. */
export function folderLabel(view: AccountView | undefined, key: string): string {
  const entry = view?.accounts.find((account) => account.key === key)
  return entry === undefined ? key : accountName(entry, view!.accounts)
}

/** The account a session names: by folder key, else by e-mail within its agent when known; undefined once gone. */
export function accountOf(view: AccountView | undefined, account: string, agent?: string): AccountEntry | undefined {
  return view?.accounts.find((entry) => entry.key === account)
    ?? view?.accounts.find((entry) => entry.status?.email === account && (agent === undefined || entry.agent === agent))
}

/** An account folder by its key on its machine (`SignInCard`'s pair); no `machine` — the hub's own. */
export interface FolderPlace {
  account: string
  machine?: string
}

/** A Tally account of a machine elsewhere is `<key>@<machine id>` (BTN-1280): its folder there; undefined — the hub's own. */
export function tallyPlace(state: Pick<EvenKeelState, 'machineNames'> | null | undefined, account: string): Required<FolderPlace> | undefined {
  const at = account.lastIndexOf('@')
  const machine = account.slice(at + 1)
  return at < 0 || state?.machineNames?.[machine] === undefined ? undefined : { account: account.slice(0, at), machine }
}

/**
 * The hub's folders a machine elsewhere's folder stands for, the first the one whose name and colour it takes (BTN-1584):
 * the one linked by hand (EKR-170), then those its chain runs there (`hubKeys`, EKR-159), else, from a machine that told
 * none, the one of its e-mail or key (`hubFolderOf`). Never the hub's folder of the same key.
 */
export function hubFoldersOf(hub: readonly AccountEntry[], folder: MachineAccount): AccountEntry[] {
  const keys = [...new Set([...(folder.linked === undefined ? [] : [folder.linked]), ...(folder.hubKeys ?? [])])]
  if (keys.length > 0) return keys.flatMap((each) => hub.filter((entry) => entry.key === each))
  const same = hubFolderOf(hub, folder.agent, folder.email, folder.heldKey?.print)
  return same === undefined ? [] : [same]
}

/** A signed-out folder of a machine alone, no name or e-mail: its folder's name, never the view's `codex:…` key (EKR-155). */
const rawName = (folder: MachineAccount): string | null => (!folder.signedIn && folder.email === null ? folderName(folder.agent, folder.key) : null)

/** What a row of a machine's view has of an `AccountEntry` while nothing of it is told. */
export const BLANK_ENTRY = {
  global: false, error: null, loginExpiresAt: null, needsLogin: false, sessions: [], projects: [], removing: false,
  configPending: false, apiKey: false, limits: null, usage: { state: 'ok', reason: null, since: null },
} satisfies Partial<AccountEntry>

/**
 * A machine elsewhere's folder as an account of the machine's view, named by `accountName` among the view's others:
 * after `match`, the hub's folder it stands for, else by itself. The key is the view's own, so no control of the hub's
 * rows reaches a folder of the hub from it; limits, sessions and the like are the view's to add.
 */
export function machineEntry(folder: MachineAccount, match: AccountEntry | undefined): AccountEntry {
  return {
    ...BLANK_ENTRY,
    key: `${folder.agent}:${folder.key}`,
    name: match !== undefined ? match.name : folder.name ?? rawName(folder),
    agent: folder.agent,
    status: {
      loggedIn: folder.signedIn,
      email: folder.email ?? match?.status?.email ?? null,
      orgName: match?.status?.orgName ?? null,
      // How an OpenCode folder is signed in is the machine's own: the hub's folder of the e-mail may hold other providers (BTN-1982).
      ...(folder.openCode === undefined
        ? { authMethod: match?.status?.authMethod ?? null, subscriptionType: match?.status?.subscriptionType ?? null }
        : { authMethod: folder.openCode.authMethod, subscriptionType: folder.openCode.providers }),
    },
  }
}

/** A session's folder as the page shows it; `entry` — the hub's account it stands for, `token` — what to say of a long token. */
export interface FolderAccount {
  name: string
  email: string | null
  entry?: AccountEntry
  token?: string
}

/**
 * The folder by the name the accounts page gives it on its machine, signed in or not (BTN-2116, BTN-2570). Its folder's
 * name alone only while nothing else is known of it.
 */
export function folderAccount(state: Pick<EvenKeelState, 'account' | 'machineSignIns' | 'ownMachine'> | null | undefined, { account, machine }: FolderPlace): FolderAccount {
  const view = state?.account
  if (machine === undefined || machine === state?.ownMachine) {
    const entry = view?.accounts.find((each) => each.key === account)
    return {
      name: folderLabel(view, account),
      email: entry?.status?.email ?? entry?.lastEmail ?? null,
      ...(entry !== undefined && { entry }),
      ...(entry?.longToken !== undefined && { token: tokenTip(entry.longToken) }),
    }
  }
  const listed = (state?.machineSignIns?.find((each) => each.machine === machine)?.accounts ?? []).map((folder) => {
    const match = hubFoldersOf(view?.accounts ?? [], folder)[0]
    return { folder, match, entry: machineEntry(folder, match) }
  })
  const found = listed.find(({ folder }) => folder.key === account)
  if (found === undefined) return { name: account, email: null }
  return {
    name: accountName(found.entry, listed.map((each) => each.entry)),
    email: found.entry.status?.email ?? null,
    ...(found.match !== undefined && { entry: found.match }),
    // Of a machine's long token only the fact is told, not its last day.
    ...(found.folder.longToken === true && { token: t.account.longTokenTip(null) }),
  }
}

/**
 * The account `entry` is signed in to that another folder of its agent holds as well, the one that holds it rightly:
 * global or named after its e-mail, else the first of `accounts`. Null for that one, and for a folder alone with its
 * account (BTN-528).
 */
export function sameAccountAs(entry: AccountEntry, accounts: AccountEntry[]): AccountEntry | null {
  const email = signedInEmail(entry)
  if (email === null) return null
  const same = accounts.filter((each) => each.agent === entry.agent && signedInEmail(each) === email)
  if (same.length < 2) return null
  const holder = same.find((each) => each.global || namedAfter(each.key, email)) ?? same[0]!
  return holder.key === entry.key ? null : holder
}

function signedInEmail(entry: AccountEntry): string | null {
  if (entry.needsLogin || entry.apiKey || entry.status?.loggedIn !== true) return null
  return emailOf(entry)?.toLowerCase() ?? null
}
