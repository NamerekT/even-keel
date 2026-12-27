import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mainCheckoutBranch, readsChanged, redFilesLine, relatedArgs, unfinishedMerge, vitestEntry } from './changed-tests.js'
import { lastRunReport, type RunFile } from './vitest-last-run.js'

describe('unfinishedMerge', () => {
  let repo: string
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', ...args], { cwd: repo, encoding: 'utf8', stdio: 'pipe' })
  const commit = (content: string) => {
    for (const file of ['a.txt', 'b c.txt']) writeFileSync(join(repo, file), content)
    git('add', '-A')
    git('commit', '-qm', content)
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'unfinished-merge-'))
    git('init', '-q', '-b', 'main')
    commit('base')
    git('checkout', '-qb', 'task')
    commit('theirs')
    git('checkout', '-q', 'main')
    commit('ours')
    expect(() => git('merge', '--no-edit', 'task')).toThrow()
  })
  afterEach(() => rmSync(repo, { recursive: true, force: true }))

  it('names the files left in conflict and says that no test ran', () => {
    const lines = unfinishedMerge(git)!.split('\n')
    expect(lines.slice(0, -1)).toEqual(['  a.txt', '  b c.txt'])
    expect(lines.at(-1)).toMatch(/no tests ran.*unresolved conflicts in 2 files/)
  })

  it('lets a merge with its conflicts resolved run before the commit', () => {
    git('add', '-A')
    expect(unfinishedMerge(git)).toBeUndefined()
  })
})

describe('redFilesLine', () => {
  const STARTED = Date.parse('2026-12-27T10:00:00.000Z')
  const failed = (file: string): RunFile => ({ file, errors: [], tests: [{ name: 'one', state: 'failed', errors: [] }, { name: 'two', state: 'failed', errors: [] }] })
  const report = (files: RunFile[], reason: 'failed' | 'passed' | 'interrupted' = 'failed', finishedAt = '2026-12-27T10:05:00.000Z') =>
    lastRunReport({ reason, files, unhandled: [] }, finishedAt)

  it('is the command for the red files alone, each named once', () => {
    const broken: RunFile = { file: 'web/src/b.test.ts', errors: [{ message: 'Cannot find module' }], tests: [] }
    const green: RunFile = { file: 'src/c.test.ts', errors: [], tests: [{ name: 'one', state: 'passed', errors: [] }] }
    expect(redFilesLine(report([failed('src/a.test.ts'), broken, green]), STARTED))
      .toBe('Again, the red files only: npx vitest run src/a.test.ts web/src/b.test.ts (no need to repeat the whole run unless the fix touched other code)')
  })

  it('counts the files instead of naming too many', () => {
    const files = Array.from({ length: 21 }, (_, n) => failed(`src/f${n}.test.ts`))
    expect(redFilesLine(report(files.slice(1)), STARTED)).toContain('npx vitest run src/f1.test.ts ')
    expect(redFilesLine(report(files), STARTED)).toBe('21 test files are red: too many to name, they are in .temp/vitest-last.json')
  })

  it('is nothing for a report an earlier run left', () => {
    expect(redFilesLine(report([failed('src/a.test.ts')], 'failed', '2026-12-27T09:59:59.000Z'), STARTED)).toBeUndefined()
  })

  it('is nothing for a run that did not fail, was cut short or failed outside any file', () => {
    expect(redFilesLine(report([], 'passed'), STARTED)).toBeUndefined()
    expect(redFilesLine(report([failed('src/a.test.ts')], 'interrupted'), STARTED)).toBeUndefined()
    expect(redFilesLine(report([]), STARTED)).toBeUndefined()
  })
})

describe('mainCheckoutBranch', () => {
  it("is the branch of the first folder of `git worktree list`, whatever the worktree's own is", () => {
    const list = 'worktree C:/src/acme\nHEAD 1111\nbranch refs/heads/release/v0.4\n\nworktree C:/src/acme/.claude/worktrees/abc-1\nHEAD 2222\nbranch refs/heads/abc-1/task\n'
    expect(mainCheckoutBranch(list)).toBe('release/v0.4')
  })

  it('is unknown when the main checkout stands on no branch', () => {
    expect(mainCheckoutBranch('worktree /src/acme\nHEAD 1111\ndetached\n\nworktree /src/acme/wt\nHEAD 2222\nbranch refs/heads/x\n')).toBeUndefined()
  })
})

describe('vitestEntry', () => {
  let checkout: string
  beforeEach(() => { checkout = realpathSync.native(mkdtempSync(join(tmpdir(), 'vitest-entry-'))) })
  afterEach(() => rmSync(checkout, { recursive: true, force: true }))

  const install = (folder: string): string => {
    const vitest = join(folder, 'node_modules', 'vitest')
    mkdirSync(vitest, { recursive: true })
    writeFileSync(join(vitest, 'package.json'), '{ "name": "vitest", "exports": { "./package.json": "./package.json" } }')
    return join(vitest, 'vitest.mjs')
  }

  it("is the main checkout's vitest for a worktree without dependencies of its own", () => {
    const entry = install(checkout)
    const worktree = join(checkout, '.claude', 'worktrees', 'abc-1')
    mkdirSync(worktree, { recursive: true })
    expect(vitestEntry(worktree)).toBe(entry)
  })

  it("is the worktree's own vitest when it has one", () => {
    install(checkout)
    const worktree = join(checkout, '.claude', 'worktrees', 'abc-1')
    const own = install(worktree)
    expect(vitestEntry(worktree)).toBe(own)
  })
})

describe('readsChanged', () => {
  const reads = (source: string, ...changed: string[]) => readsChanged('web/src/pages/a.test.ts', source, changed)

  it('sees a file the test names by a relative path', () => {
    expect(reads("readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')", 'web/src/pages/App.tsx')).toBe(true)
    expect(reads("import css from '../styles.css?raw'", 'web/src/styles.css')).toBe(true)
    expect(reads("readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')", 'web/src/pages/Other.tsx')).toBe(false)
  })

  it('sees a folder, a glob and a template the changed file is under', () => {
    expect(reads("new URL('../../../docs/', import.meta.url)", 'docs/chain/e2e.md')).toBe(true)
    expect(reads("import.meta.glob('../../../docs/**/*.md')", 'docs/chain.md')).toBe(true)
    expect(reads('new URL(`../../../${path}`, import.meta.url)', 'CLAUDE.md')).toBe(true)
    expect(reads("fileURLToPath(new URL('.', import.meta.url))", 'web/src/pages/deep/B.tsx')).toBe(true)
    expect(reads("new URL('../../../docs/', import.meta.url)", 'docs-old/a.md')).toBe(false)
  })

  it('leaves a plain import to the module graph', () => {
    expect(reads("import { b } from './b.js'", 'web/src/pages/b.ts')).toBe(false)
  })
})

describe('the setup files', () => {
  it.each(['pglite.ts', 'shared-worker.ts'])('test/%s ties no test to the product code: a change there would run the whole suite', (file) => {
    const setup = readFileSync(new URL(`../test/${file}`, import.meta.url), 'utf8')
    const imported = [...setup.matchAll(/^import (?!type\b).*from '([^']+)'|(?<!typeof )\bimport\('([^']+)'\)/gm)].map((found) => found[1] ?? found[2])
    expect(imported.filter((path) => /^\.\.\/(src|web)\//.test(path!))).toEqual([])
  })
})

describe('relatedArgs', () => {
  const sources = new Map([
    ['src/a.test.ts', "import { a } from './a.js'"],
    ['scripts/docs-size.test.ts', "new URL('../docs/', import.meta.url)"],
    ['src/e2e/chain.test.ts', "new URL('../../docs/', import.meta.url)"],
  ])

  it('is the changed files and the tests that read one of them from the disk', () => {
    expect(relatedArgs(['src/a.ts', 'docs/chain.md'], sources)).toEqual(['src/a.ts', 'docs/chain.md', 'scripts/docs-size.test.ts'])
  })

  it('leaves the end-to-end folders to a run that names them, as `npm test` does', () => {
    expect(relatedArgs(['src/e2e/chain.test.ts', 'src/e2e-cli/x.test.ts', 'src/a.ts'], sources)).toEqual(['src/a.ts'])
  })

  it('names a file once', () => {
    expect(relatedArgs(['scripts/docs-size.test.ts', 'docs/chain.md'], sources)).toEqual(['scripts/docs-size.test.ts', 'docs/chain.md'])
  })
})
