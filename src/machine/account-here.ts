/**
 * Whose a hub's account folder is, as the hub tells its machines in the brief (BTN-1311): its agent, and the claude.ai
 * account (`oauthAccount.accountUuid`, or the account a long token was said to be of) or the e-mail of its sign-in; a
 * folder of a key, the key's fingerprint (`keyPrint`, EKR-159).
 */
export interface BriefAccount {
  agent: string
  account?: string
  email: string | null
  /** The fingerprint of the folder's API key or token (`keyPrint` on the brief's `keySalt`): the key is its account. */
  keyPrint?: string
}

/** An account folder of this machine as the matching reads it. */
export interface FolderHere {
  key: string
  agent: string
  /** The claude.ai account of the folder's full sign-in. */
  signed?: string
  /** The claude.ai account the folder's long token was said to be of (`LongToken.account`). */
  token?: string
  email: string | null
  /** The fingerprint of the key the folder holds, on the hub's salt; none — it holds none, or no salt is known. */
  keyPrint?: string
}

/** The hub's folders as the brief names their accounts: a folder whose account nothing tells is left out. */
export function briefAccounts(folders: readonly FolderHere[]): Record<string, BriefAccount> {
  const accounts: Record<string, BriefAccount> = {}
  for (const folder of folders) {
    const account = folder.signed ?? folder.token
    if (account === undefined && folder.email === null && folder.keyPrint === undefined) continue
    accounts[folder.key] = {
      agent: folder.agent,
      ...(account !== undefined && { account }),
      email: folder.email,
      ...(folder.keyPrint !== undefined && { keyPrint: folder.keyPrint }),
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
 */
export function folderHere(wanted: BriefAccount | undefined, key: string, folders: readonly FolderHere[]): string | null {
  if (wanted?.keyPrint !== undefined) {
    const same = folders.filter((folder) => folder.agent === wanted.agent && folder.keyPrint === wanted.keyPrint)
    return (same.find((folder) => folder.key === key) ?? same[0])?.key ?? null
  }
  if (wanted === undefined || (wanted.account === undefined && wanted.email === null)) {
    return folders.some((folder) => folder.key === key && (wanted === undefined || folder.agent === wanted.agent)) ? key : null
  }
  const own = folders.filter((folder) => folder.agent === wanted.agent)
  const email = wanted.email?.toLowerCase()
  const signedIn = (folder: FolderHere) =>
    wanted.account === undefined ? folder.email?.toLowerCase() === email : folder.signed === wanted.account && folder.token === undefined
  const ofToken = (folder: FolderHere) => wanted.account !== undefined && folder.token === wanted.account
  const same = own.find((folder) => folder.key === key && (signedIn(folder) || ofToken(folder)))
  return (same ?? own.find(signedIn) ?? own.find(ofToken))?.key ?? null
}

/** By each hub folder the brief names, this machine's folder of its account (`folderHere`); one with none here is left out. */
export function accountsHere(brief: Readonly<Record<string, BriefAccount>>, folders: readonly FolderHere[]): Record<string, string> {
  const here: Record<string, string> = {}
  for (const [key, wanted] of Object.entries(brief)) {
    const folder = folderHere(wanted, key, folders)
    if (folder !== null) here[key] = folder
  }
  return here
}
