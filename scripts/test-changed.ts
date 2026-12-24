/**
 * `npm run test:changed`: the unit tests a branch's changes can reach (docs/tests.md, "The tests of a change"), with
 * the uncommitted ones. `-- --base <ref>` — against another base than the main checkout's branch; other arguments go to vitest.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { mainCheckoutBranch, relatedArgs } from './changed-tests.js'

/** Windows takes a command line of 32,767 characters. */
const MAX_ARGS_LENGTH = 25_000

const root = join(import.meta.dirname, '..')
const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
const paths = (...args: string[]): string[] => git(...args).split('\0').filter((path) => path !== '' && existsSync(join(root, path)))

const { values, tokens } = parseArgs({ options: { base: { type: 'string' } }, strict: false, tokens: true })
const passed = tokens.flatMap((token) => token.kind === 'option' && token.name !== 'base' ? [token.value === undefined ? token.rawName : `${token.rawName}=${token.value}`] : [])

function defaultBase(): string {
  const branch = mainCheckoutBranch(git('worktree', 'list', '--porcelain'))
  if (branch === undefined) throw new Error('The main checkout stands on no branch: name the base, `npm run test:changed -- --base <ref>`')
  // In the main checkout itself the work is what is not pushed yet.
  return git('branch', '--show-current').trim() === branch ? '@{upstream}' : branch
}

const base = typeof values.base === 'string' ? values.base : defaultBase()
const changed = [
  ...paths('diff', '--name-only', '--no-renames', '-z', git('merge-base', 'HEAD', base).trim()),
  ...paths('ls-files', '--others', '--exclude-standard', '-z'),
]
const tests = paths('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.test.ts', '*.test.mjs')
const related = relatedArgs(changed, new Map(tests.map((path) => [path, readFileSync(join(root, path), 'utf8')])))
const whole = related.join(' ').length > MAX_ARGS_LENGTH

console.log(`${changed.length} changed files against ${base}${whole ? ': too many to name, the whole suite runs' : ''}`)
const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const { status } = spawnSync(process.execPath, [vitest, ...(whole ? ['run'] : ['related', '--run', ...related]), ...passed], { cwd: root, stdio: 'inherit' })
process.exit(status ?? 1)
