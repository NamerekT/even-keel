import type { MachineAccount } from '../link/view.js'
import { paysPerToken, type AccountEntry } from './model.js'

/**
 * How a folder that is no subscription's signs in again (BTN-2600): a new long token or key put in the place of its own.
 * A browser sign-in would put some subscription into it. `outside` — its key is not replaced from Even Keel: a cloud's
 * credentials, a script's key, the agent's own folder.
 */
export type SignInWay = 'token' | 'key' | 'outside'

export function hubFolderWay(entry: Pick<AccountEntry, 'apiKey' | 'cloud' | 'longToken' | 'keyReplaceable'>): SignInWay | undefined {
  if (entry.longToken !== undefined) return entry.keyReplaceable === true ? 'token' : 'outside'
  if (entry.keyReplaceable === true) return 'key'
  return entry.apiKey || entry.cloud !== undefined ? 'outside' : undefined
}

/** `hub` — the hub's folders: one of the same key tells of a machine's folder that no longer tells it itself. */
export function machineFolderWay(folder: MachineAccount, hub: readonly AccountEntry[]): SignInWay | undefined {
  if (folder.longToken === true) return 'token'
  if (folder.keyReplaceable === true) return 'key'
  if (folder.paysPerToken === true) return 'outside'
  if (folder.email !== null) return undefined
  const same = hub.find((entry) => entry.agent === folder.agent && entry.key === folder.key)
  return same !== undefined && (same.longToken !== undefined || same.apiKey || paysPerToken(same.status)) ? 'outside' : undefined
}
