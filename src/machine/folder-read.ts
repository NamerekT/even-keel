import { mkdirSync } from 'node:fs'
import type { ReadRemote } from '../git/remote-run.js'
import type { Git } from '../git/types.js'
import { checkRepo, isTrusted, sourcedDraft } from '../projects/check.js'
import { initRepository } from '../projects/creation.js'
import type { Folders } from '../projects/folder.js'
import { ownRepository } from '../projects/git-mode.js'
import { firstRemote } from '../projects/target-read.js'
import type { FolderRead, FolderReadSpec } from './services.js'

export interface FolderReadDeps {
  git: Git
  platform: NodeJS.Platform
  folders: Folders
  /** The `.claude.json` of every Claude account folder of the machine, read. */
  claudeConfigs: () => unknown[]
  readRemote?: ReadRemote
}

/**
 * The wizard's field of a project whose main machine this is (BTN-2091), read by the hub's own check with this
 * machine's folder of projects, home, platform and git; the folders of the hub's projects here are taken.
 */
export async function readFolder(deps: FolderReadDeps, spec: FolderReadSpec): Promise<FolderRead> {
  const { git, platform, folders } = deps
  const raw = { projects: spec.taken.map((each) => ({ id: each.project, repo: each.folder })) }
  const repo = await checkRepo(git, spec.draft, raw, platform, undefined, {}, folders, spec.root, deps.readRemote)
  const none = { repo, source: null, remote: null, platform, trusted: null }
  if (repo.root === null || repo.notice !== null) return none
  const draft = await sourcedDraft(git, spec.draft, raw, platform, folders, spec.root)
  const source = draft.source ?? 'existing'
  if (source === 'clone') return { ...none, source, remote: draft.remote?.trim() ?? null }
  if (source === 'new') return { ...none, source }
  const root = repo.root
  const remote = (await firstRemote(git, root))?.url ?? null
  return { ...none, source, remote, trusted: deps.claudeConfigs().some((config) => isTrusted(config, root, platform)) }
}

/** `MachineFolders.init`: the folder made, if absent, and made a repository unless it has commits already. */
export async function initFolder(git: Git, folder: string, branch: string): Promise<boolean> {
  mkdirSync(folder, { recursive: true })
  // A retry after the first commit went through makes no second one; a repository around the folder is not its own.
  if ((await ownRepository(git, folder)) && (await git(folder, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code === 0) return false
  await initRepository(git, folder, branch)
  return true
}
