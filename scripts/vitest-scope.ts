import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const FOLDERS = ['src/e2e', 'src/e2e-cli', 'src/e2e-trackers']
const MODULE_MOCK = /\bvi\.(mock|doMock|unmock|doUnmock)\(/
const END_TO_END = new RegExp(`(^|/)(${FOLDERS.join('|')})/`)

/**
 * Whether a test file keeps a worker of its own (`isolate`) instead of sharing one with its neighbours (docs/tests.md,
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
 * unless an argument of the run names it (`vitest run src/e2e/ci-fix`), the mode is its own (`includedTests`) or `all`
 * (`npm run test:all`). So a bare `vitest run` runs what `npm test` does, while `test:e2e` and the CI jobs still reach their files.
 */
export function excludedEndToEnd(args: readonly string[], mode: string): string[] {
  if (mode === 'all') return []
  const paths = args.map(arg => arg.replaceAll('\\', '/'))
  return FOLDERS
    .filter(folder => folder !== folderOf(mode) && !paths.some(path => new RegExp(`(^|/)${folder}(/|$)`).test(path)))
    .map(folder => `${folder}/**`)
}

/**
 * The files a run may take: under the mode of an end-to-end folder (`--mode e2e` of `test:e2e`) that folder alone.
 * The scripts name it so and not by a path: vitest adds the paths of a run up, and a file after the folder's would narrow nothing.
 */
export function includedTests(include: readonly string[], mode: string): string[] {
  const folder = folderOf(mode)
  return folder === undefined ? [...include] : [`${folder}/**/*.test.ts`]
}

function folderOf(mode: string): string | undefined {
  return FOLDERS.find((folder) => folder === `src/${mode}`)
}
