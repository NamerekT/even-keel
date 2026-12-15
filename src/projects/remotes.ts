import { fileURLToPath } from 'node:url'
import { remotesOf, type Remote } from '../ci/remote.js'
import { remoteUrls } from '../git/remote-urls.js'
import type { Git } from '../git/types.js'
import { pathKey, pathsOf } from '../paths.js'
import type { RemoteRef } from '../state.js'

const SERVER = /^(?:[^@/\\]+@)?([^:/\\]{2,}):(?!\/\/)(.+)$/

/**
 * One repository however a checkout names it: the remote's name, credentials, the port, `.git` and the case do not
 * count. A local remote (a bare repository on disk) is its resolved path, relative ones from `repo`.
 */
export function remoteRef(url: string, repo: string, platform: NodeJS.Platform = process.platform): RemoteRef | null {
  let host: string
  let path: string
  const scp = url.includes('://') ? null : SERVER.exec(url)
  if (scp !== null) {
    host = scp[1]!
    path = scp[2]!
  } else if (url.includes('://')) {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return null
    }
    if (parsed.protocol === 'file:') return localRef(fileURLToPath(parsed, { windows: platform === 'win32' }), repo, platform)
    host = parsed.hostname
    path = decodeURIComponent(parsed.pathname)
  } else return url.trim() === '' ? null : localRef(url, repo, platform)
  const parts = path.replace(/\/+$/, '').replace(/\.git$/, '').split('/').filter(Boolean)
  if (host === '' || parts.length === 0) return null
  return { id: `${host}/${parts.join('/')}`.toLowerCase(), path: parts.slice(-2).join('/') }
}

/** The folder a remote's address names on this computer, a path or a `file:` URL, resolved from `repo`; `null` — a server's. */
export function localRemotePath(url: string, repo: string, platform: NodeJS.Platform = process.platform): string | null {
  const paths = pathsOf(platform)
  if (url.includes('://')) {
    try {
      const parsed = new URL(url)
      return parsed.protocol === 'file:' ? paths.resolve(repo, fileURLToPath(parsed, { windows: platform === 'win32' })) : null
    } catch {
      return null
    }
  }
  return url.trim() === '' || SERVER.test(url) ? null : paths.resolve(repo, url)
}

function localRef(path: string, repo: string, platform: NodeJS.Platform): RemoteRef {
  const paths = pathsOf(platform)
  const resolved = paths.resolve(repo, path)
  return { id: pathKey(resolved, platform), path: paths.basename(resolved).replace(/\.git$/, '') }
}

/** A checkout's remotes by name and address; none when git cannot read the folder. */
export async function remotesIn(git: Git, repo: string): Promise<Remote[]> {
  const urls = await remoteUrls(git, repo)
  return urls.code === 0 ? remotesOf(urls.out) : []
}

/** A checkout's remotes; `null` — `repo` is no repository at all (absent, or not a work tree), so none can be read (BTN-1554). */
export async function repositoryRemotes(git: Git, repo: string): Promise<Remote[] | null> {
  const top = await git(repo, ['rev-parse', '--is-inside-work-tree'])
  if (top.code !== 0 || top.out.trim() !== 'true') return null
  return remotesIn(git, repo)
}

/** The repositories a checkout's remotes point at, each once; none when git cannot read the folder. */
export async function checkoutRemotes(git: Git, repo: string): Promise<RemoteRef[]> {
  return refsOf(await remotesIn(git, repo), repo)
}

function refsOf(remotes: Remote[], repo: string): RemoteRef[] {
  const refs = new Map<string, RemoteRef>()
  for (const { url } of remotes) {
    const ref = remoteRef(url, repo)
    if (ref !== null && !refs.has(ref.id)) refs.set(ref.id, ref)
  }
  return [...refs.values()]
}

/**
 * The other projects that push the same main branch to the same repository (BTN-217): a remote in common, however each
 * checkout names it, and the same `branch`. A release clone on its own branch of the same remote is not one of them.
 */
export function remotePeers(view: Readonly<Record<string, RemoteRef[]>>, branchOf: (project: string) => string, project: string): string[] {
  const own = new Set((view[project] ?? []).map((ref) => ref.id))
  if (own.size === 0) return []
  const branch = branchOf(project)
  return Object.entries(view)
    .filter(([other, refs]) => other !== project && branchOf(other) === branch && refs.some((ref) => own.has(ref.id)))
    .map(([other]) => other)
}

/** What makes a checkout one repository with another (BTN-285): the repositories of its remotes and its own folder. */
export function repositoryIds(refs: readonly RemoteRef[], repo: string, platform: NodeJS.Platform = process.platform): string[] {
  return [...refs.map((ref) => ref.id), pathKey(repo, platform)]
}

/**
 * Whether two checkouts are of one repository, by their `repositoryIds`: a remote in common, or a remote of one at the
 * other's folder (a clone of a local checkout). Unrelated histories would only fetch every object and refuse to merge.
 */
export function sameRepository(a: readonly string[], b: readonly string[]): boolean {
  return a.some((id) => b.includes(id))
}

/** The name of the first remote of a checkout at `repo` that points at one of `refs`' repositories; `null` — none does. */
export function sharedRemote(remotes: readonly Remote[], repo: string, refs: readonly RemoteRef[], platform: NodeJS.Platform = process.platform): string | null {
  const ids = new Set(refs.map((ref) => ref.id))
  return remotes.find(({ url }) => {
    const ref = remoteRef(url, repo, platform)
    return ref !== null && ids.has(ref.id)
  })?.name ?? null
}

/** The remotes of each project's checkout, read again when the config changes and on the CI's interval. */
export class ProjectRemotes {
  /** For the page. */
  view: Record<string, RemoteRef[]> = {}
  /** By name and address, for PR mode's check before a launch (EKR-12); a project not read yet is missing. */
  urls: Record<string, Remote[]> = {}
  /** The `repositoryIds` of each project; a project not read yet is missing. */
  repositories: Record<string, string[]> = {}
  private reading = new Set<Promise<boolean>>()

  constructor(private readonly git: Git) {}

  /** Reads the remotes of `projects` (folder by key); true when they changed. */
  apply(projects: Record<string, string>): Promise<boolean> {
    const read = this.read(projects)
    this.reading.add(read)
    const done = () => void this.reading.delete(read)
    read.then(done, done)
    return read
  }

  /**
   * Resolves once every read under way has kept what it found: until the first one does, a project's `urls` is
   * missing and PR mode's check before a launch lets it through (BTN-1551).
   */
  async settled(): Promise<void> {
    await Promise.allSettled([...this.reading])
  }

  private async read(projects: Record<string, string>): Promise<boolean> {
    const entries = await Promise.all(
      Object.entries(projects).map(async ([key, repo]) => [key, repo, await remotesIn(this.git, repo).catch(() => [])] as const),
    )
    const urls = Object.fromEntries(entries.map(([key, , remotes]) => [key, remotes]))
    const view = Object.fromEntries(entries.map(([key, repo, remotes]) => [key, refsOf(remotes, repo)]))
    const repositories = Object.fromEntries(entries.map(([key, repo]) => [key, repositoryIds(view[key]!, repo)]))
    if (JSON.stringify([view, urls, repositories]) === JSON.stringify([this.view, this.urls, this.repositories])) return false
    this.view = view
    this.urls = urls
    this.repositories = repositories
    return true
  }
}
