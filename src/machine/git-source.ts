/**
 * The git server of a project's folder on the machine that has it (BTN-2726): what it holds already, whether an address
 * typed for it is empty, and the send of the main branch there, with this machine's git access. No force, ever.
 */
import type { Remote } from '../ci/remote.js'
import { remoteFailure, remoteShaped, sameRemote } from '../git/clone-progress.js'
import type { RemoteGit } from '../git/remote-run.js'
import type { Git } from '../git/types.js'
import type { AddressState } from '../link/view.js'
import { fail, NoticeError } from '../notice/notice.js'
import { folderRemotes, mainRemote, type FolderSpec } from './folder-check.js'

export type SourceSpec = Pick<FolderSpec, 'project' | 'folder' | 'branch'>

export interface FolderSource {
  /** The folder's remotes by their names. */
  remotes: Remote[]
  /** The main one has the project's main branch; absent — no remote, or it was not reached. */
  published?: boolean
}

/** `url` — the address of an empty repository for a folder without a remote; absent — the folder's main one. */
export type SendSpec = SourceSpec & { url?: string }

/** Git with no one to ask, answering in English. */
const UNATTENDED = { GCM_INTERACTIVE: 'never', LC_ALL: 'C' }

/** An address as a person may read it: an HTTP one without the login and the token written into it. */
export const shownAddress = (url: string): string => url.replace(/^(https?:\/\/)[^/@]*@/i, '$1')

const branchRef = (branch: string): string => `refs/heads/${branch}`

/** Whether `remote` has the branch; `undefined` — it was not reached. */
async function hasBranch(git: Git, folder: string, remote: string, branch: string): Promise<boolean | undefined> {
  const listed = await git(folder, ['ls-remote', '--heads', remote, branchRef(branch)], UNATTENDED)
  return listed.code === 0 ? listed.out.trim() !== '' : undefined
}

export async function readSource(git: Git, spec: SourceSpec): Promise<FolderSource> {
  const remotes = await folderRemotes(git, spec.folder)
  const main = mainRemote(remotes)
  if (main === undefined) return { remotes }
  const published = await hasBranch(git, spec.folder, main.name, spec.branch)
  return published === undefined ? { remotes } : { remotes, published }
}

/**
 * What the address holds, asked from the project's folder: nothing, or only this project's own branch not ahead of the
 * folder's (an earlier send) — `empty`.
 */
async function askAddress(git: Git, remote: RemoteGit, spec: SourceSpec, url: string): Promise<{ state: AddressState; out: string }> {
  if (!remoteShaped(url)) return { state: 'invalid', out: '' }
  const listed = await remote(['ls-remote', '--', url], { timeoutMs: 30_000 })
  if (listed.code !== 0) return { state: 'denied', out: listed.out }
  const refs = listed.out.split(/\r?\n/).flatMap((line) => {
    const found = /^([0-9a-f]{40,64})\t(\S+)$/.exec(line.trim())
    return found === null ? [] : [{ sha: found[1]!, ref: found[2]! }]
  })
  if (refs.length === 0) return { state: 'empty', out: '' }
  const own = branchRef(spec.branch)
  if (refs.some((each) => each.ref !== own && each.ref !== 'HEAD')) return { state: 'taken', out: '' }
  const sent = refs.find((each) => each.ref === own)
  if (sent === undefined) return { state: 'taken', out: '' }
  const behind = await git(spec.folder, ['merge-base', '--is-ancestor', sent.sha, own])
  return { state: behind.code === 0 ? 'empty' : 'taken', out: '' }
}

export const checkAddress = async (git: Git, remote: RemoteGit, spec: SourceSpec, url: string): Promise<AddressState> =>
  (await askAddress(git, remote, spec, url.trim())).state

/**
 * Sends the folder's main branch to the git server: to the remote the folder has, or to `url`, added as `origin` first.
 * A send that fails takes the remote it added away, so that a retry starts clean; one already made passes.
 */
export async function sendFolder(git: Git, remote: RemoteGit, spec: SendSpec): Promise<void> {
  const { folder, branch } = spec
  if ((await git(folder, ['rev-parse', '--verify', '--quiet', branchRef(branch)])).code !== 0) throw fail('pool.noBranch', { folder, branch })
  const remotes = await folderRemotes(git, folder)
  const url = spec.url?.trim()
  if (url === undefined || url === '') {
    const main = mainRemote(remotes)
    if (main === undefined) throw fail('pool.hubNoRemote', {})
    if ((await hasBranch(git, folder, main.name, branch)) === true) return
    return push(git, folder, branch, main)
  }
  const asked = await askAddress(git, remote, spec, url)
  if (asked.state === 'invalid') throw fail('git.remoteShape', {})
  if (asked.state === 'denied') throw new NoticeError(remoteFailure(asked.out, shownAddress(url)))
  if (asked.state === 'taken') throw fail('pool.addressTaken', { remote: shownAddress(url) })
  const there = remotes.find((each) => sameRemote(each.url, url))
  if (there !== undefined) return push(git, folder, branch, there)
  const added = await git(folder, ['remote', 'add', '--', 'origin', url])
  if (added.code !== 0) throw fail('pool.sendFailed', { remote: shownAddress(url) }, { detail: added.out.trim() })
  try {
    await push(git, folder, branch, { name: 'origin', url })
  } catch (error) {
    await git(folder, ['remote', 'remove', 'origin'])
    throw error
  }
}

async function push(git: Git, folder: string, branch: string, to: Remote): Promise<void> {
  const pushed = await git(folder, ['push', '--set-upstream', to.name, `${branchRef(branch)}:${branchRef(branch)}`], UNATTENDED)
  if (pushed.code === 0) {
    console.log(`machine folder: ${folder} sent the branch ${branch} to the remote ${to.name} (${shownAddress(to.url)})`)
    return
  }
  const shown = shownAddress(to.url)
  console.warn(`machine folder: ${folder} did not send the branch ${branch} to ${shown}: ${pushed.out.trim()}`)
  const known = remoteFailure(pushed.out, shown)
  if (known.code !== 'git.remoteFailed') throw new NoticeError(known)
  throw fail('pool.sendFailed', { remote: shown }, { detail: pushed.out.trim() })
}
