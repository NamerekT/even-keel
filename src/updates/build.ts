import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** What `dist/` was built from; not part of the npm package. */
export const BUILD_FILE = join('dist', 'build.json')

export interface Build {
  /** HEAD as the build began; `null` — no git checkout. */
  commit: string | null
  /** The build ran to its end: otherwise `dist/` may hold files of two commits. */
  whole: boolean
}

/** The build's first step (`scripts/build-mark.ts`): from here on `dist/` is of no commit until `endBuild`. */
export function beginBuild(root: string, commit: string | null): void {
  write(root, { commit, whole: false })
}

/** The build's last step; the commit stays the one the build began at. */
export function endBuild(root: string): void {
  write(root, { commit: readBuild(root)?.commit ?? null, whole: true })
}

function write(root: string, build: Build): void {
  const file = join(root, BUILD_FILE)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, `${JSON.stringify(build)}\n`)
  renameSync(`${file}.tmp`, file)
}

/** `null` — no mark: nothing was built, or by a version before it. */
export function readBuild(root: string): Build | null {
  let text: string
  try {
    text = readFileSync(join(root, BUILD_FILE), 'utf8')
  } catch {
    return null
  }
  try {
    const { commit, whole } = JSON.parse(text) as { commit?: unknown; whole?: unknown }
    return { commit: typeof commit === 'string' ? commit : null, whole: whole === true }
  } catch {
    return { commit: null, whole: false }
  }
}

/**
 * `dist/` is not of the checkout's HEAD: an update was cut off between its checkout and the end of its build (BTN-2439),
 * or the code was moved by hand and not built. A service of a checkout runs `src/` through tsx, so its own code is new
 * all the same; the sessions' hooks, the update process and the page come from `dist/`.
 */
export function unfinishedBuild(build: Build | null, head: string | null): boolean {
  if (build === null || head === null) return false
  return !build.whole || (build.commit !== null && build.commit !== head)
}

/**
 * The commit of the code this process runs: `compiled` code is of its build, sources are of HEAD as the process
 * started. Without a whole build with a commit the compiled code is taken for HEAD's.
 */
export function runningCommit(head: string | null, build: Build | null, compiled: boolean): string | null {
  return compiled && head !== null && build?.whole === true && build.commit !== null ? build.commit : head
}
