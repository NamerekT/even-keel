import { createRequire } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { LAST_RUN_REPORT, type lastRunReport } from './vitest-last-run.js'

/** More red files than this are counted, not named: the command would be no shortcut to read or to run. */
const MAX_NAMED_RED_FILES = 20

const END_TO_END = /^src\/e2e(?:-cli|-trackers)?\//
/** A quoted relative path up to its first glob or template part: `'../docs/**'` is `../docs/`. */
const RELATIVE_PATH = /['"`](\.{1,2}(?:\/[^'"`?*{$\s]*)?)/g

/** vitest's command file as Node finds it from `root`: a worktree without its own `node_modules` takes the main checkout's. */
export function vitestEntry(root: string): string {
  return join(dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')), 'vitest.mjs')
}

/** The branch of the main checkout, out of `git worktree list --porcelain`: the branch a task merges into. */
export function mainCheckoutBranch(worktrees: string): string | undefined {
  return /^branch refs\/heads\/(.+)$/m.exec(worktrees.split(/\r?\n\r?\n/)[0]!)?.[1]
}

/**
 * What to print instead of a run while files are left in conflict: the tests would run over conflict markers.
 * A merge whose conflicts are resolved and not committed yet is none.
 */
export function unfinishedMerge(git: (...args: string[]) => string): string | undefined {
  const files = git('diff', '--name-only', '--diff-filter=U', '-z').split('\0').filter((path) => path !== '')
  if (files.length === 0) return undefined
  const count = `${files.length} file${files.length === 1 ? '' : 's'}`
  return [...files.map((file) => `  ${file}`), `test:changed: no tests ran, unresolved conflicts in ${count} above: resolve them, \`git add\` and start again`].join('\n')
}

/** The line after a failed run that repeats its red files alone, out of its report: one an earlier run left says nothing. */
export function redFilesLine(report: ReturnType<typeof lastRunReport>, startedAt: number): string | undefined {
  if (report.reason !== 'failed' || Date.parse(report.finishedAt) < startedAt) return undefined
  const files = [...new Set(report.failed.map((failure) => failure.file))]
  if (files.length === 0) return undefined
  if (files.length > MAX_NAMED_RED_FILES) return `${files.length} test files are red: too many to name, they are in ${LAST_RUN_REPORT}`
  return `Again, the red files only: npx vitest run ${files.join(' ')} (no need to repeat the whole run unless the fix touched other code)`
}

/**
 * Whether a test names a changed file, or a folder it is in, by a relative path: it reads the file from the disk, so
 * vitest's module graph does not tie the two (docs/tests.md, "The tests of a change").
 */
export function readsChanged(test: string, source: string, changed: readonly string[]): boolean {
  const named = new Set([...source.matchAll(RELATIVE_PATH)].map((found) => posix.join(posix.dirname(test), found[1]!).replace(/\/$/, '')))
  return [...named].some((path) => path === '.' || changed.some((file) => file === path || file.startsWith(`${path}/`)))
}

/** What `vitest related` is given: the changed files and the tests that read one of them, `sources` — every test's text by its path. */
export function relatedArgs(changed: readonly string[], sources: ReadonlyMap<string, string>): string[] {
  const readers = [...sources].filter(([test, source]) => readsChanged(test, source, changed)).map(([test]) => test)
  return [...new Set([...changed, ...readers])].filter((file) => !END_TO_END.test(file))
}
