import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

export interface GitLaunch {
  command: string
  env: NodeJS.ProcessEnv
}

/** The folder of the real programs in Git for Windows, by its architecture. */
const SYSTEMS = ['mingw64', 'clangarm64', 'mingw32']

interface Found {
  /** The real `git.exe`. */
  real: string
  /** The PATH entry that led to it. */
  entry: string
}

let held: { path: string; found: Found } | undefined

/**
 * How to start git. On Windows the `git` of `PATH` is `cmd\git.exe`, a wrapper that starts a second process, and every
 * process costs a Defender check (BTN-2546): the real `git.exe` behind it is started instead. An install that is not a
 * full Git for Windows (scoop, MinGit, one's own build) is started as `git`. It lives here because the update process
 * imports only its own folder.
 *
 * The real git adds its `bin` folders to `PATH` itself, but not with `MSYSTEM` set: without those folders it then crashes
 * as soon as it needs `sh`, so the variable is dropped.
 */
export function gitLaunch(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (file: string) => boolean = existsSync): GitLaunch {
  const found = platform === 'win32' ? find(env, exists) : null
  if (found === null) return { command: 'git', env }
  return { command: found.real, env: Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== 'MSYSTEM')) }
}

/** `PATH` with the real git's folder ahead of the wrapper's; `null` — nothing to change. For the test run (`test/git-path.ts`). */
export function directGitPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, exists: (file: string) => boolean = existsSync): string | null {
  const found = platform === 'win32' ? find(env, exists) : null
  if (found === null) return null
  const folder = win32.dirname(found.real)
  if (win32.relative(folder, found.entry) === '') return null
  const entries = pathOf(env).split(';')
  entries.splice(entries.indexOf(found.entry), 0, folder)
  return entries.join(';')
}

function pathOf(env: NodeJS.ProcessEnv): string {
  // Windows matches names without case, and Node gives a child the first of them in sorted order.
  const key = Object.keys(env).sort().find((name) => name.toUpperCase() === 'PATH')
  return (key === undefined ? undefined : env[key]) ?? ''
}

/** A found git is held while it is on disk; nothing else is, so that a git installed or moved meanwhile is picked up. */
function find(env: NodeJS.ProcessEnv, exists: (file: string) => boolean): Found | null {
  const path = pathOf(env)
  if (held !== undefined && held.path === path && exists(held.found.real)) return held.found
  const found = search(path, exists)
  held = found === null ? undefined : { path, found }
  return found
}

/** Only the first `git.exe` of `PATH` counts: it is what `git` would start. */
function search(path: string, exists: (file: string) => boolean): Found | null {
  for (const entry of path.split(';')) {
    const folder = entry.replaceAll('"', '')
    if (!win32.isAbsolute(folder)) continue
    const git = win32.join(folder, 'git.exe')
    if (!exists(git)) continue
    const real = behind(git, exists)
    return real === null ? null : { real, entry }
  }
  return null
}

function behind(git: string, exists: (file: string) => boolean): string | null {
  const folder = win32.dirname(git)
  const name = win32.basename(folder).toLowerCase()
  const parent = win32.dirname(folder)
  const system = win32.basename(parent).toLowerCase()
  const itself = name === 'bin' && SYSTEMS.includes(system)
  if (!itself && name !== 'cmd' && name !== 'bin') return null
  const root = itself ? win32.dirname(parent) : parent
  // MinGit and other cut-down installs have no Git Bash.
  if (!exists(win32.join(root, 'git-bash.exe'))) return null
  if (itself) return git
  return SYSTEMS.map((each) => win32.join(root, each, 'bin', 'git.exe')).find(exists) ?? null
}
