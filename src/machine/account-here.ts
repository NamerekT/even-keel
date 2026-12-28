import { linkRefusal, type LinkSide } from '../link/account-links.js'

/**
 * Whose a hub's account folder is, as the hub tells its machines in the brief (BTN-1311): its agent, and the claude.ai
 * account (`oauthAccount.accountUuid`, or the account a long token was said to be of) or the e-mail of its sign-in; a
 * folder of a key, the key's fingerprint (`keyPrint`, EKR-159).
 */
export interface BriefAccount {
  agent: string
  /** The claude.ai account; of Copilot and OpenCode's `github-copilot`, the numeric GitHub user id (EKR-171). */
  account?: string
  email: string | null
  /** The fingerprint of the folder's API key or token (`keyPrint` on the brief's `keySalt`): the key is its account. */
  keyPrint?: string
  /**
   * An OpenCode folder with no sign-in at all, on OpenCode's own free models (EKR-170): one and the same "free account"
   * on every machine.
   */
  free?: true
  /** A Claude folder on a cloud: the non-secret part of its connection (`CloudMark.account`, EKR-172), `<cloud>:…`. */
  cloudAccount?: string
}

/** An account folder of this machine as the matching reads it. */
export interface FolderHere {
  key: string
  agent: string
  /**
   * The claude.ai account of the folder's full sign-in; of another agent, the account its status names, a GitHub user
   * id (EKR-171). Folders are compared only within one agent.
   */
  signed?: string
  /** The claude.ai account the folder's long token was said to be of (`LongToken.account`). */
  token?: string
  email: string | null
  /** The fingerprint of the key the folder holds, on the hub's salt; none — it holds none, or no salt is known. */
  keyPrint?: string
  /** No sign-in at all: OpenCode's free models (`BriefAccount.free`). */
  free?: true
  /** A signed-out shared folder whose account another folder here runs (`AccountWatcher.worksIn`, BTN-2587). */
  replaced?: true
  /** The cloud a Claude folder connects to, its mark read or not. */
  cloud?: string
  /** The cloud folder's mark (`BriefAccount.cloudAccount`); none — not read. */
  cloudAccount?: string
  /** The sign-in here does not work (`AccountWatcher.signInBroken`); a folder not read yet is not marked. */
  broken?: true
}

/** The hub's folders as the brief names their accounts: a folder whose account nothing tells is left out. */
export function briefAccounts(folders: readonly FolderHere[]): Record<string, BriefAccount> {
  const accounts: Record<string, BriefAccount> = {}
  for (const folder of folders) {
    const account = folder.signed ?? folder.token
    if (account === undefined && folder.email === null && folder.keyPrint === undefined && folder.free !== true && folder.cloudAccount === undefined) continue
    accounts[folder.key] = {
      agent: folder.agent,
      ...(account !== undefined && { account }),
      email: folder.email,
      ...(folder.keyPrint !== undefined && { keyPrint: folder.keyPrint }),
      ...(folder.free === true && { free: true as const }),
      ...(folder.cloudAccount !== undefined && { cloudAccount: folder.cloudAccount }),
    }
  }
  return accounts
}

/**
 * The folder of this machine that runs what the hub's folder `key` runs (`docs/machines/pool.md`, "The pool"): the one of
 * the same name when it is of the same account, else a full sign-in of that account, else a long token of it; `null` —
 * none here. A folder of a key is the folder holding the same key, the one of the same name first, and no other
 * (EKR-159): two keys of one person are two accounts. When the hub told nothing that names the account, the folder of
 * the same name (and agent, if told) or `null` (BTN-1512): a key with no folder here is the account absent from this
 * machine, not a folder to switch from.
 *
 * Of several folders of the account, those whose sign-in works go first, in the order above (EKR-267); when none works
 * the order alone decides, so the refusal names the same folder.
 *
 * The hub's `link` for this machine (EKR-170) goes first: the folder the user linked the hub's folder to by hand, while
 * it is here, of the same agent, and not signed in since to another account than the hub folder's (`linkRefusal`,
 * EKR-202) — such a link is passed over until the hub drops it. A free OpenCode folder is any free folder of the agent, the one of the same name first.
 * A cloud folder (EKR-172) is a folder of the same cloud mark, the one of the same name first; else the one of the same
 * name on the same cloud whose mark is not read here.
 */
export function folderHere(wanted: BriefAccount | undefined, key: string, folders: readonly FolderHere[], link?: string): string | null {
  const linked = link === undefined ? undefined : folders.find((folder) => folder.key === link && folder.replaced !== true && (wanted === undefined || linkRefusal(wanted, sideOf(folder)) === null))
  if (linked !== undefined) return linked.key
  const named = (list: readonly FolderHere[]) => list.find((folder) => folder.key === key) ?? list[0]
  if (wanted?.cloudAccount !== undefined) {
    const cloud = wanted.cloudAccount.split(':')[0]
    const own = folders.filter((folder) => folder.agent === wanted.agent && folder.cloud === cloud)
    const same = own.filter((folder) => folder.cloudAccount === wanted.cloudAccount)
    return (workingFirst(same, named) ?? own.find((folder) => folder.key === key && folder.cloudAccount === undefined))?.key ?? null
  }
  if (wanted?.free === true) {
    const free = folders.filter((folder) => folder.agent === wanted.agent && folder.free === true)
    return workingFirst(free, named)?.key ?? null
  }
  if (wanted?.keyPrint !== undefined) {
    const same = folders.filter((folder) => folder.agent === wanted.agent && folder.keyPrint === wanted.keyPrint)
    return workingFirst(same, named)?.key ?? null
  }
  if (wanted === undefined || (wanted.account === undefined && wanted.email === null)) {
    return folders.some((folder) => folder.key === key && (wanted === undefined || folder.agent === wanted.agent)) ? key : null
  }
  const own = folders.filter((folder) => folder.agent === wanted.agent && folder.replaced !== true)
  const email = wanted.email?.toLowerCase()
  const signedIn = (folder: FolderHere) =>
    wanted.account === undefined ? folder.email?.toLowerCase() === email : folder.signed === wanted.account && folder.token === undefined
  const ofToken = (folder: FolderHere) => wanted.account !== undefined && folder.token === wanted.account
  const choose = (list: readonly FolderHere[]) =>
    list.find((folder) => folder.key === key && (signedIn(folder) || ofToken(folder))) ?? list.find(signedIn) ?? list.find(ofToken)
  return workingFirst(own, choose)?.key ?? null
}

/** What `choose` takes of the folders whose sign-in works, else of all of them. */
function workingFirst(folders: readonly FolderHere[], choose: (list: readonly FolderHere[]) => FolderHere | undefined): FolderHere | undefined {
  return choose(folders.filter((folder) => folder.broken !== true)) ?? choose(folders)
}

/** What a folder here tells of its account, as a link's side (`linkRefusal`). */
function sideOf(folder: FolderHere): LinkSide {
  const account = folder.signed ?? folder.token
  return { agent: folder.agent, ...(account !== undefined && { account }), email: folder.email }
}

/**
 * By each hub folder the brief names or `links` links, this machine's folder of its account (`folderHere`); one with
 * none here is left out.
 */
export function accountsHere(
  brief: Readonly<Record<string, BriefAccount>>,
  folders: readonly FolderHere[],
  links: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const here: Record<string, string> = {}
  for (const key of new Set([...Object.keys(brief), ...Object.keys(links)])) {
    const wanted = brief[key]
    const folder = folderHere(wanted, key, folders, links[key])
    // A hub folder the brief tells nothing of is here only by its link, never by a folder of its name.
    if (folder !== null && (wanted !== undefined || folder === links[key])) here[key] = folder
  }
  return here
}

/** A Claude folder's claude.ai account and organization, as far as each is known. */
export interface FolderAccount {
  id?: string
  org?: string
}

/**
 * The long-token folders that only wait here (BTN-2695): a hub folder in `used` runs in the shared `~/.claude` now, and
 * `folderHere` takes this one once that sign-in ends, of the same account and organization. A label only: no link and no
 * choice reads it. `shared` — the shared folder while it is on a working full sign-in.
 */
export function spareFolders(
  used: readonly string[],
  brief: Readonly<Record<string, BriefAccount>>,
  links: Readonly<Record<string, string>>,
  folders: readonly FolderHere[],
  shared: string | undefined,
  accountOf: (key: string) => FolderAccount,
): Set<string> {
  const spare = new Set<string>()
  if (shared === undefined) return spare
  const ended = folders.map((folder) => (folder.key === shared ? { ...folder, broken: true as const } : folder))
  const own = accountOf(shared)
  for (const key of used) {
    if (folderHere(brief[key], key, folders, links[key]) !== shared) continue
    const next = ended.find((folder) => folder.key === folderHere(brief[key], key, ended, links[key]))
    if (next?.token === undefined || next.broken === true) continue
    const its = accountOf(next.key)
    if (own.id !== undefined && own.org !== undefined && its.id === own.id && its.org === own.org) spare.add(next.key)
  }
  return spare
}

/** The hub has a free OpenCode folder and this machine none of that agent: one is made here, no sign-in needed (EKR-170). */
export function freeMissing(brief: Readonly<Record<string, BriefAccount>>, folders: readonly FolderHere[]): boolean {
  return Object.values(brief).some((wanted) => wanted.free === true && !folders.some((folder) => folder.agent === wanted.agent && folder.free === true))
}
