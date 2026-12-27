/**
 * `npm run test:changed`: the unit tests a branch's changes can reach (docs/tests.md, "The tests of a change"), with
 * the uncommitted ones, then after a failure the command for the red files, then the command for the end-to-end scenarios
 * of the area. Over unresolved conflicts nothing runs. `-- --base <ref>` — against another base than the main checkout's
 * branch; other arguments go to vitest.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { changedE2e, e2eLine } from './changed-e2e.js'
import { mainCheckoutBranch, redFilesLine, relatedArgs, unfinishedMerge, vitestEntry } from './changed-tests.js'
import { LAST_RUN_REPORT } from './vitest-last-run.js'

/** Windows takes a command line of 32,767 characters. */
const MAX_ARGS_LENGTH = 25_000

const root = join(import.meta.dirname, '..')
const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
const paths = (...args: string[]): string[] => git(...args).split('\0').filter((path) => path !== '' && existsSync(join(root, path)))

// On stdout, not stderr: a run piped into `tail` still shows why nothing ran.
const unfinished = unfinishedMerge(git)
if (unfinished !== undefined) {
  console.log(unfinished)
  process.exit(1)
}

const { values, tokens } = parseArgs({ options: { base: { type: 'string' } }, strict: false, tokens: true })
const passed = tokens.flatMap((token) => token.kind === 'option' && token.name !== 'base' ? [token.value === undefined ? token.rawName : `${token.rawName}=${token.value}`] : [])

function defaultBase(): string {
  const branch = mainCheckoutBranch(git('worktree', 'list', '--porcelain'))
  if (branch === undefined) throw new Error('The main checkout stands on no branch: name the base, `npm run test:changed -- --base <ref>`')
  // In the main checkout itself the work is what is not pushed yet.
  return git('branch', '--show-current').trim() === branch ? '@{upstream}' : branch
}

const base = typeof values.base === 'string' ? values.base : defaultBase()
const from = git('merge-base', 'HEAD', base).trim()
const touched = [['diff', '--name-only', '--no-renames', '-z', from], ['ls-files', '--others', '--exclude-standard', '-z']]
  .flatMap((args) => git(...args).split('\0').filter((path) => path !== ''))
const changed = touched.filter((path) => existsSync(join(root, path)))
const scenarios = paths('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'src/e2e/*.test.ts')
const e2e = e2eLine(
  changedE2e(touched, git('diff', '-U0', '--no-renames', from, '--', 'src', ':(exclude)src/e2e*', ':(exclude)*.test.ts', ':(exclude)*.fixture.ts'), new Map(scenarios.map((path) => [path, readFileSync(join(root, path), 'utf8')]))),
  scenarios.length,
)
const tests = paths('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.test.ts', '*.test.mjs')
const related = relatedArgs(changed, new Map(tests.map((path) => [path, readFileSync(join(root, path), 'utf8')])))
const whole = related.join(' ').length > MAX_ARGS_LENGTH

console.log(`${changed.length} changed files against ${base}${whole ? ': too many to name, the whole suite runs' : ''}`)
const startedAt = Date.now()
const { status } = spawnSync(process.execPath, [vitestEntry(root), ...(whole ? ['run'] : ['related', '--run', ...related]), ...passed], { cwd: root, stdio: 'inherit' })
const report = join(root, LAST_RUN_REPORT)
const red = status !== 0 && existsSync(report) ? redFilesLine(JSON.parse(readFileSync(report, 'utf8')), startedAt) : undefined
if (red !== undefined) console.log(red)
console.log(e2e)
process.exit(status ?? 1)
