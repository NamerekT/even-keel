import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TaskWork } from '../state.js'
import { CHECKOUT_KEY } from './checkout-key.js'
import { runGit } from './run.js'
import { slotPaths } from './slot.js'
import { copyRepository } from './template.fixture.js'
import { taskPlace } from './worktree.js'
import { FolderCache, TaskWorks, worksOf, type TaskFolders } from './work.js'

let repo: string

const git = async (cwd: string, ...args: string[]) => {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`)
  return result.out
}

const commit = async (cwd: string, name: string) => {
  writeFileSync(join(cwd, name), name)
  await git(cwd, 'add', name)
  await git(cwd, 'commit', '-q', '-m', name)
}

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), 'even-keel-work-'))
  await copyRepository('work', repo, async (path) => {
    await git(path, 'init', '-q', '--template=', '-b', 'trunk')
    await git(path, 'config', 'user.email', 'john.doe@example.com')
    await git(path, 'config', 'user.name', 'John Doe')
    await git(path, 'config', 'core.hooksPath', join(path, 'no-hooks'))
    writeFileSync(join(path, '.gitignore'), '.claude/worktrees/\n.temp/\n')
    await git(path, 'add', '.gitignore')
    await git(path, 'commit', '-q', '-m', 'base')
  })
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('worksOf', { timeout: 30_000 }, () => {
  it('finds the work of each task in its worktree or slot, against the main branch, and leaves the clean ones out', async () => {
    const own = taskPlace(repo, 'ABC-1')
    await git(repo, 'worktree', 'add', '-q', '-b', own.branch, own.path, 'trunk')
    writeFileSync(join(own.path, 'a.ts'), 'a')
    writeFileSync(join(own.path, 'b.ts'), 'b')
    mkdirSync(join(own.path, '.temp'))
    writeFileSync(join(own.path, '.temp', 'note.md'), 'scratch')

    const [slot] = slotPaths(repo, 1)
    await git(repo, 'worktree', 'add', '-q', '-b', 'abc-2/by-hand', slot!, 'trunk')
    await commit(slot!, 'one')
    await commit(slot!, 'two')

    const clean = taskPlace(repo, 'ABC-3')
    await git(repo, 'worktree', 'add', '-q', '-b', clean.branch, clean.path, 'trunk')
    const stranger = taskPlace(repo, 'ABC-9')
    await git(repo, 'worktree', 'add', '-q', '-b', stranger.branch, stranger.path, 'trunk')
    writeFileSync(join(stranger.path, 'c.ts'), 'c')

    const { works, diffs } = await worksOf(runGit, repo, 'trunk', ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4'])
    expect(works).toEqual({
      'ABC-1': { path: expect.stringMatching(/abc-1$/), branch: 'abc-1/task', files: 2, ahead: 0 },
      'ABC-2': { path: expect.stringMatching(/even-keel$/), branch: 'abc-2/by-hand', files: 0, ahead: 2 },
    })
    expect(diffs).toEqual({ 'ABC-1': { added: 2, removed: 0 }, 'ABC-2': { added: 2, removed: 0 }, 'ABC-3': { added: 0, removed: 0 } })
  })

  it('takes nothing from the main checkout, even on a task branch', async () => {
    await git(repo, 'switch', '-q', '-c', 'abc-1/task')
    writeFileSync(join(repo, 'a.ts'), 'a')
    expect(await worksOf(runGit, repo, 'trunk', ['ABC-1'])).toEqual({ works: {}, diffs: {} })
  })

  it('counts what the main checkout has not pushed to its upstream, uncommitted and untracked files with it', async () => {
    const origin = mkdtempSync(join(tmpdir(), 'even-keel-work-origin-'))
    try {
      await git(origin, 'init', '-q', '--bare', '--template=')
      await git(repo, 'remote', 'add', 'origin', origin)
      await git(repo, 'push', '-q', '-u', 'origin', 'trunk')
      expect((await worksOf(runGit, repo, 'trunk', [])).diffs).toEqual({ [CHECKOUT_KEY]: { added: 0, removed: 0 } })

      await commit(repo, 'one.ts')
      writeFileSync(join(repo, '.gitignore'), '.temp/\n')
      writeFileSync(join(repo, 'two.ts'), 'a\nb\n')
      mkdirSync(join(repo, '.temp'))
      writeFileSync(join(repo, '.temp', 'note.md'), 'scratch')
      expect((await worksOf(runGit, repo, 'trunk', [])).diffs).toEqual({ [CHECKOUT_KEY]: { added: 3, removed: 1 } })

      await git(repo, 'switch', '-q', '--detach')
      expect((await worksOf(runGit, repo, 'trunk', [])).diffs).toEqual({})
    } finally {
      rmSync(origin, { recursive: true, force: true })
    }
  })

  it('knows the main checkout and spells a worktree as the project does when the project is opened through a link', async () => {
    const link = `${repo}-link`
    symlinkSync(repo, link, 'junction')
    try {
      await git(link, 'switch', '-q', '-c', 'abc-1/task')
      writeFileSync(join(link, 'a.ts'), 'a')
      const tree = join(link, '.claude', 'worktrees', 'abc-2')
      await git(link, 'worktree', 'add', '-q', '-b', 'abc-2/task', tree, 'trunk')
      writeFileSync(join(tree, 'b.ts'), 'b')
      expect((await worksOf(runGit, link, 'trunk', ['ABC-1', 'ABC-2'])).works).toEqual({
        'ABC-2': { path: tree, branch: 'abc-2/task', files: 1, ahead: 0 },
      })
    } finally {
      rmSync(link, { force: true })
    }
  })

  it('asks git for the count of a clean folder only once its head or the main moved, and counts a dirty one at every read (BTN-2153)', async () => {
    const origin = mkdtempSync(join(tmpdir(), 'even-keel-work-origin-'))
    try {
      await git(origin, 'init', '-q', '--bare', '--template=')
      await git(repo, 'remote', 'add', 'origin', origin)
      await git(repo, 'push', '-q', '-u', 'origin', 'trunk')
      await commit(repo, 'local.ts')
      const [slot] = slotPaths(repo, 1)
      await git(repo, 'worktree', 'add', '-q', '-b', 'abc-2/task', slot!, 'trunk')
      await commit(slot!, 'one')
      const dirty = taskPlace(repo, 'ABC-3')
      await git(repo, 'worktree', 'add', '-q', '-b', dirty.branch, dirty.path, 'trunk')
      writeFileSync(join(dirty.path, 'a.ts'), 'a')

      const asked: string[] = []
      const counted: typeof runGit = (cwd, args, ...rest) => {
        if (['rev-list', 'merge-base', 'diff', 'ls-files'].includes(args[0]!)) asked.push(args[0]!)
        return runGit(cwd, args, ...rest)
      }
      const cache = new FolderCache()
      const first = await worksOf(counted, repo, 'trunk', ['ABC-2', 'ABC-3'], cache)
      expect(first.diffs).toEqual({ 'ABC-2': { added: 1, removed: 0 }, 'ABC-3': { added: 1, removed: 0 }, [CHECKOUT_KEY]: { added: 1, removed: 0 } })
      asked.length = 0

      writeFileSync(join(dirty.path, 'a.ts'), 'a\nb\n')
      const again = await worksOf(counted, repo, 'trunk', ['ABC-2', 'ABC-3'], cache)
      expect(again.works).toEqual(first.works)
      expect(again.diffs).toEqual({ ...first.diffs, 'ABC-3': { added: 2, removed: 0 } })
      // Only the dirty folder is counted again, its commits ahead not.
      expect(asked).toEqual(['merge-base', 'diff', 'ls-files'])

      asked.length = 0
      await commit(slot!, 'two')
      await commit(repo, 'more.ts')
      const moved = await worksOf(counted, repo, 'trunk', ['ABC-2', 'ABC-3'], cache)
      expect(moved.works['ABC-2']).toMatchObject({ ahead: 2 })
      expect(moved.diffs['ABC-2']).toEqual({ added: 2, removed: 0 })
      expect(moved.diffs[CHECKOUT_KEY]).toEqual({ added: 2, removed: 0 })
      expect(moved).toEqual(await worksOf(runGit, repo, 'trunk', ['ABC-2', 'ABC-3']))
    } finally {
      rmSync(origin, { recursive: true, force: true })
    }
  })

  it('does not take ABC-1 for ABC-12', async () => {
    const place = taskPlace(repo, 'ABC-12')
    await git(repo, 'worktree', 'add', '-q', '-b', place.branch, place.path, 'trunk')
    writeFileSync(join(place.path, 'a.ts'), 'a')
    expect(Object.keys((await worksOf(runGit, repo, 'trunk', ['ABC-1', 'ABC-12'])).works)).toEqual(['ABC-12'])
  })
})

describe('TaskWorks', () => {
  const work: TaskWork = { path: 'D:/work/abc/.claude/worktrees/abc-1', branch: 'abc-1/task', files: 3, ahead: 0 }

  /** A read's answer: the works alone, or with the diffs. */
  function setup(answers: (Record<string, TaskWork> | TaskFolders | Error)[]) {
    let now = 0
    let reads = 0
    const changes: number[] = []
    const logged: string[] = []
    const activity = new Map<string, number>()
    const busy = new Set<string>()
    const works = new TaskWorks({
      read: async () => {
        const answer = answers[Math.min(reads++, answers.length - 1)]!
        if (answer instanceof Error) throw answer
        return 'diffs' in answer ? (answer as TaskFolders) : { works: answer as Record<string, TaskWork>, diffs: {} }
      },
      ttlMs: 60_000,
      now: () => now,
      activity: (task) => activity.get(task) ?? null,
      busy: (task) => busy.has(task),
      onChange: () => changes.push(now),
      log: (line) => logged.push(line),
    })
    return { works, changes, logged, activity, busy, reads: () => reads, at: (ms: number) => (now = ms) }
  }

  it('keeps out the work read before the last activity of its task, and reads it again once the task is quiet', async () => {
    const context = setup([{ 'ABC-1': work }, {}])
    await context.works.poll('abc')
    context.at(10_000)
    context.activity.set('ABC-1', 5_000)
    context.busy.add('ABC-1')
    expect(context.works.view()).toEqual({})

    await context.works.poll('abc')
    expect(context.reads()).toBe(1)

    context.busy.delete('ABC-1')
    await context.works.poll('abc')
    expect(context.reads()).toBe(2)
    expect(context.works.view()).toEqual({})
  })

  it('keeps the lines of a branch through its session’s turn and tells of their change', async () => {
    const diff = { added: 720, removed: 89 }
    const context = setup([
      { works: { 'ABC-1': work }, diffs: { 'ABC-1': diff } },
      { works: { 'ABC-1': work }, diffs: { 'ABC-1': { added: 730, removed: 89 } } },
    ])
    await context.works.poll('abc')
    context.at(10_000)
    context.activity.set('ABC-1', 5_000)
    context.busy.add('ABC-1')
    expect(context.works.view()).toEqual({})
    expect(context.works.diffs()).toEqual({ abc: { 'ABC-1': diff } })

    context.at(70_000)
    await context.works.poll('abc')
    expect(context.works.diffs()).toEqual({ abc: { 'ABC-1': { added: 730, removed: 89 } } })
    expect(context.changes).toEqual([0, 70_000])

    context.works.keep([])
    expect(context.works.diffs()).toEqual({})
  })

  it('shows the work read after the last activity of its task', async () => {
    const context = setup([{ 'ABC-1': work }])
    context.activity.set('ABC-1', 0)
    context.at(1_000)
    await context.works.poll('abc')
    expect(context.works.view()).toEqual({ abc: { 'ABC-1': work } })
  })

  it('reads a project once a minute and tells only of a change', async () => {
    const context = setup([{ 'ABC-1': work }, { 'ABC-1': work }, {}])
    await context.works.poll('abc')
    expect(context.works.view()).toEqual({ abc: { 'ABC-1': work } })
    expect(context.changes).toEqual([0])

    context.at(30_000)
    await context.works.poll('abc')
    expect(context.reads()).toBe(1)

    context.at(60_000)
    await context.works.poll('abc')
    expect(context.reads()).toBe(2)
    expect(context.changes).toEqual([0])

    context.at(120_000)
    await context.works.poll('abc')
    expect(context.works.view()).toEqual({})
    expect(context.changes).toEqual([0, 120_000])
  })

  it('keeps what it saw when a read fails, and logs one failure once', async () => {
    const context = setup([{ 'ABC-1': work }, new Error('no repo'), new Error('no repo')])
    await context.works.poll('abc')
    context.at(60_000)
    await context.works.poll('abc')
    context.at(120_000)
    await context.works.poll('abc')
    expect(context.works.view()).toEqual({ abc: { 'ABC-1': work } })
    expect(context.logged).toEqual(['work: abc: the task worktrees were not read: no repo'])
  })

  it('reads again at once after a cleanup, past the minute and after a read already under way', async () => {
    let release = () => {}
    const answers = [{ 'ABC-1': work }, {}]
    let reads = 0
    const works = new TaskWorks({
      read: async () => {
        const answer = answers[Math.min(reads++, answers.length - 1)]!
        if (reads === 1) await new Promise<void>((resolve) => (release = resolve))
        return { works: answer, diffs: {} }
      },
      ttlMs: 60_000,
      now: () => 0,
      activity: () => null,
      busy: () => false,
      onChange: () => {},
      log: () => {},
    })
    const first = works.poll('abc')
    const fresh = works.refresh('abc')
    release()
    await Promise.all([first, fresh])
    expect(reads).toBe(2)
    expect(works.view()).toEqual({})
  })

  it('drops the projects no longer configured', async () => {
    const context = setup([{ 'ABC-1': work }])
    await context.works.poll('abc')
    context.works.keep(['other'])
    expect(context.works.view()).toEqual({})
    expect(context.changes).toHaveLength(2)
  })
})
