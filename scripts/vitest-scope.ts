import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const FOLDERS = ['src/e2e', 'src/e2e-cli', 'src/e2e-trackers']
const MODULE_MOCK = /\bvi\.(mock|doMock|unmock|doUnmock)\(/
const END_TO_END = new RegExp(`(^|/)(${FOLDERS.join('|')})/`)

/**
 * Whether a test file keeps a worker of its own (`isolate`) instead of sharing one with its neighbours (docs/chain/e2e.md,
 * "The unit suite's speed"). A shared worker keeps the module cache between files: a module mock reaches only the modules
 * evaluated after it, and the modules it reached keep it for the next file. So every file that mocks a module, and every
 * end-to-end scenario, stays isolated; the rest share.
 */
export function needsIsolation(path: string, source: string): boolean {
  return END_TO_END.test(path.replaceAll('\\', '/')) || MODULE_MOCK.test(source)
}

/** The test files under `root` that `needsIsolation` keeps apart, as paths relative to it for `vitest.config.ts`'s globs. */
export function isolatedFiles(root: string, include: readonly string[], exclude: readonly string[]): string[] {
  return globSync(include, { cwd: root, exclude })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => needsIsolation(path, readFileSync(join(root, path), 'utf8')))
    .sort()
}

/**
 * The end-to-end folders a vitest run leaves out, as globs for `test.exclude` (docs/chain/e2e.md): every one of them
 * unless an argument of the run names it (`vitest run src/e2e/ci-fix`) or the mode is `all` (`npm run test:all`).
 * So a bare `vitest run` runs what `npm test` does, while the folder filters of `test:e2e` and the CI jobs still reach their files.
 */
export function excludedEndToEnd(args: readonly string[], mode: string): string[] {
  if (mode === 'all') return []
  const paths = args.map(arg => arg.replaceAll('\\', '/'))
  return FOLDERS
    .filter(folder => !paths.some(path => new RegExp(`(^|/)${folder}(/|$)`).test(path)))
    .map(folder => `${folder}/**`)
}

/**
 * The pool of a run, `undefined` for vitest's default forks (docs/chain/e2e.md, "The unit suite's speed"). Threads start
 * a file's worker faster on Windows; the end-to-end scenarios stay on forks, since threads share one process's libuv
 * pool and the scenarios timed out on them in a full run.
 */
export function poolOf(args: readonly string[], mode: string, platform: NodeJS.Platform, ci: string | undefined): 'threads' | undefined {
  const unitOnly = excludedEndToEnd(args, mode).length === FOLDERS.length
  return platform === 'win32' && !ci && unitOnly ? 'threads' : undefined
}
