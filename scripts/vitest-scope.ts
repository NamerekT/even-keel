import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Every test file of the repository, end-to-end scenarios included. */
export const TESTS = ['src/**/*.test.ts', 'web/src/**/*.test.ts', 'desktop/src/**/*.test.ts', 'tally/src/**/*.test.ts', 'plugins/**/*.test.mjs', 'scripts/**/*.test.ts', 'deploy/*/src/**/*.test.ts', 'test/**/*.test.ts']

const FOLDERS = ['src/e2e', 'src/e2e-cli', 'src/e2e-trackers']
// From the start of a line, so that an import written inside a test's string does not count.
const ENGINE_IMPORT = /^import\s*\{[^}]*\b(testEngine|launchEngine)\b[^}]*\}\s*from\s*'[^'\n]*\/engine\.fixture\.js'/m
const MODULE_MOCK = /\bvi\.(mock|doMock|unmock|doUnmock)\(/
const PAGE = /@vitest-environment\s+happy-dom\b/
const END_TO_END = new RegExp(`(^|/)(${FOLDERS.join('|')})/`)

/**
 * Whether a test file keeps a worker of its own (`isolate`) instead of sharing one with its neighbours (docs/tests.md,
 * "The unit suite's speed"). A shared worker keeps the module cache between files: a module mock reaches only the modules
 * evaluated after it, and the modules it reached keep it for the next file. It keeps the page too: its prototypes, its
 * document, its frame loops. So every file that mocks a module or runs on happy-dom, and every end-to-end scenario, stays
 * isolated; the rest share.
 */
export function needsIsolation(path: string, source: string): boolean {
  return END_TO_END.test(path.replaceAll('\\', '/')) || MODULE_MOCK.test(source) || PAGE.test(source)
}

/** Whether a test file runs on the real Chromium of `src/browser/engine.fixture.ts`; `site` alone needs none. */
export function needsBrowser(source: string): boolean {
  return ENGINE_IMPORT.test(source)
}

/** The test files under `root` that `needsIsolation` keeps apart, as paths relative to it for `vitest.config.ts`'s globs. */
export function isolatedFiles(root: string, include: readonly string[], exclude: readonly string[]): string[] {
  return filesWhere(root, include, exclude, needsIsolation)
}

/**
 * CI runs the unit tests in two parts (docs/ci/workflows.md): the mode `browser` takes the files that `needsBrowser`,
 * `no-browser` all the others, any other mode everything.
 */
export function partOfRun(root: string, include: readonly string[], exclude: readonly string[], mode: string): { include: string[]; exclude: string[] } {
  if (mode !== 'browser' && mode !== 'no-browser') return { include: [...include], exclude: [...exclude] }
  const browser = filesWhere(root, include, exclude, (_, source) => needsBrowser(source))
  return mode === 'browser' ? { include: browser, exclude: [...exclude] } : { include: [...include], exclude: [...exclude, ...browser] }
}

function filesWhere(root: string, include: readonly string[], exclude: readonly string[], holds: (path: string, source: string) => boolean): string[] {
  return globSync(include, { cwd: root, exclude })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => holds(path, readFileSync(join(root, path), 'utf8')))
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
