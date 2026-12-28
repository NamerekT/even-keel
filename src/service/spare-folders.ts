import { CLAUDE } from '../claude/name.js'
import { projectsByAccount, runSettings } from '../config.js'
import type { AccountHomes } from '../account/homes.js'
import type { AccountEntry } from '../account/model.js'
import { folderOrg } from '../account/own-folder.js'
import { fullSignIn } from '../account/sign-in-run.js'
import type { AccountIdentities } from '../limits/identity.js'
import { spareFolders, type FolderAccount } from '../machine/account-here.js'
import type { BriefCopy } from '../machine/brief.js'
import { foldersHere, type FoldersHereContext } from './folders-here.js'

/** What `withSpare` reads besides the folders: what Even Keel launches with and whose each folder is. */
export interface SpareContext extends FoldersHereContext {
  /** A machine elsewhere (`MachineHost.planFirst`). */
  planFirst?: boolean
  homes: AccountHomes
  brief: Pick<BriefCopy, 'accounts' | 'links' | 'keySalt' | 'levelsOf'>
  configStore: { current: Parameters<typeof projectsByAccount>[0] & { projects: Record<string, unknown> } }
}

const signedIn = (entry: AccountEntry): boolean => entry.status?.loggedIn === true && !entry.needsLogin

/** The hub's folders Even Keel launches with here: the shared one's and each project's. */
function usedAccounts(ctx: SpareContext): string[] {
  const config = ctx.configStore.current
  const shared = runSettings(config, undefined, ctx.brief.levelsOf(undefined))
  const projects = projectsByAccount(config, Object.keys(config.projects), (project) => ctx.brief.levelsOf(project))
  return [...new Set([shared.accounts[shared.provider], ...Object.keys(projects)])].filter((key) => key !== undefined)
}

function accountOf(homes: AccountHomes, key: string): FolderAccount {
  const home = homes.find(key)
  if (home === undefined) return {}
  const id = homes.accountMark(home).id ?? homes.longTokenOf(home)?.account?.account
  const org = folderOrg(homes, home)
  return { ...(id !== undefined && { id }), ...(org !== undefined && { org }) }
}

/**
 * The machine's account entries with the spare folders marked (BTN-2695, `docs/accounts/folders.md`, "One folder per
 * account"). Only on a machine elsewhere: the hub runs the folder its config names and moves to no other by itself.
 */
export function withSpare(ctx: SpareContext, entries: AccountEntry[], identities: AccountIdentities): AccountEntry[] {
  if (ctx.planFirst !== true) return entries
  const shared = entries.find((entry) => entry.global && entry.agent === CLAUDE && !entry.needsLogin && fullSignIn(entry, entry.status))
  const tokens = new Set(entries.filter((entry) => entry.longToken !== undefined && signedIn(entry)).map((entry) => entry.key))
  if (shared === undefined || tokens.size === 0) return entries
  const folders = foldersHere(ctx, identities, ctx.brief.keySalt())
  const spare = spareFolders(usedAccounts(ctx), ctx.brief.accounts(), ctx.brief.links(), folders, shared.key, (key) => accountOf(ctx.homes, key))
  return entries.map((entry) => (spare.has(entry.key) && tokens.has(entry.key) ? { ...entry, spare: true } : entry))
}
