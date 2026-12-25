import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from './run.js'
import { isTestFile, taskLines } from './task-lines.js'
import { finishWorktree } from './worktree.js'

let repo: string
let base: string

const git = async (...args: string[]) => {
  const result = await runGit(repo, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`)
  return result.out
}

const commit = async (name: string, lines: number, message = name) => {
  mkdirSync(dirname(join(repo, name)), { recursive: true })
  writeFileSync(join(repo, name), Array.from({ length: lines }, (_, i) => `${message} ${i}\n`).join(''))
  await git('add', '--all')
  await git('commit', '-q', '-m', message)
}

beforeAll(async () => {
  base = repo = mkdtempSync(join(tmpdir(), 'even-keel-lines-'))
  await git('init', '-q', '--template=', '-b', 'main')
  await git('config', 'user.email', 'john.doe@example.com')
  await git('config', 'user.name', 'John Doe')
  await git('config', 'core.hooksPath', join(repo, 'no-hooks'))
  await commit('base.txt', 3)
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), 'even-keel-lines-'))
  await cp(base, repo, { recursive: true })
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('taskLines', { timeout: 30_000 }, () => {
  it('counts the lines of a branch after its merge, the tests apart', async () => {
    await git('switch', '-q', '-c', 'abc-7/task')
    await commit('src/cart.ts', 10)
    await commit('src/cart.test.ts', 4)
    await git('switch', '-q', 'main')
    await git('merge', '-q', '--ff-only', 'abc-7/task')
    expect(await taskLines(runGit, repo, 'abc-7/task')).toEqual({ added: 14, removed: 0, testAdded: 4, testRemoved: 0 })
  })

  it('leaves out what a merge of main brought into the branch', async () => {
    await git('switch', '-q', '-c', 'abc-7/task')
    await commit('one.ts', 2)
    await git('switch', '-q', 'main')
    await commit('foreign.ts', 50)
    await git('switch', '-q', 'abc-7/task')
    await git('merge', '-q', '--no-edit', 'main')
    await commit('two.ts', 3)
    expect(await taskLines(runGit, repo, 'abc-7/task')).toMatchObject({ added: 5, removed: 0 })
  })

  it('counts an amended commit once, by what the branch kept', async () => {
    await git('switch', '-q', '-c', 'abc-7/task')
    await commit('one.ts', 2)
    writeFileSync(join(repo, 'one.ts'), 'a\nb\nc\n')
    await git('add', '--all')
    await git('commit', '-q', '--amend', '--no-edit')
    expect(await taskLines(runGit, repo, 'abc-7/task')).toMatchObject({ added: 3, removed: 0 })
  })

  it('counts a renamed file by its changed lines, with a name that is not Latin', async () => {
    await commit('старый.ts', 20)
    await git('switch', '-q', '-c', 'abc-7/task')
    await git('mv', 'старый.ts', 'новый.test.ts')
    await git('commit', '-q', '-m', 'rename')
    expect(await taskLines(runGit, repo, 'abc-7/task')).toEqual({ added: 0, removed: 0, testAdded: 0, testRemoved: 0 })
  })

  it('says zero for a branch without commits of its own and null for one that is not there', async () => {
    await git('branch', 'abc-7/task')
    expect(await taskLines(runGit, repo, 'abc-7/task')).toEqual({ added: 0, removed: 0, testAdded: 0, testRemoved: 0 })
    expect(await taskLines(runGit, repo, 'abc-8/task')).toBeNull()
  })

  it('reaches the outcome of the cleanup, which deletes the branch', async () => {
    await git('switch', '-q', '-c', 'abc-7/task')
    await commit('one.ts', 2)
    await git('switch', '-q', 'main')
    await git('merge', '-q', '--no-edit', 'abc-7/task')
    const outcome = await finishWorktree(runGit, repo, 'ABC-7')
    expect(outcome.lines).toMatchObject({ added: 2, removed: 0 })
    expect(await taskLines(runGit, repo, 'abc-7/task')).toBeNull()
  })
})

describe('isTestFile', () => {
  it.each(['src/a.test.ts', 'src/a.spec.tsx', 'test/fixtures/a.json', 'tests/test_a.py', 'pkg/a_test.go', 'src/__tests__/a.js', 'e2e/a.ts', 'Shop.Tests/CartTests.cs', 'src/test/java/Cart.java', 'src/a.fixture.ts'])(
    'takes %s for a test',
    (path) => expect(isTestFile(path)).toBe(true),
  )
  it.each(['src/latest.ts', 'src/contest/a.ts', 'src/testimonials.tsx', 'docs/testing.md', 'src/attest.go'])('does not take %s for one', (path) => expect(isTestFile(path)).toBe(false))
})
