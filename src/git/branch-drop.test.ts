import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { quietGit } from '../memory/git/quiet-git.fixture.js'
import { runGit } from './run.js'
import { finishSlot, slotPaths } from './slot.js'
import { copyRepository } from './template.fixture.js'
import { finishWorktree, type FinishOutcome } from './worktree.js'

// The main branch is not called `main`: the user's global `git sync` alias, written for main, would take the sync.
const MAIN = 'trunk'
const BRANCH = 'abc-7/task'

quietGit()

let root: string
let remote: string
let repo: string

const git = async (cwd: string, ...args: string[]) => {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`)
  return result.out.trim()
}

const commit = async (cwd: string, name: string) => {
  writeFileSync(join(cwd, name), name)
  await git(cwd, 'add', name)
  await git(cwd, 'commit', '-q', '-m', name)
}

async function checkoutWithRemote(folder: string): Promise<void> {
  await git(folder, 'init', '-q', '--bare', '-b', MAIN, join(folder, 'remote.git'))
  const path = join(folder, 'repo')
  await git(folder, 'clone', '-q', join(folder, 'remote.git'), path)
  await git(path, 'config', 'user.email', 'john.doe@example.com')
  await git(path, 'config', 'user.name', 'John Doe')
  await git(path, 'config', 'core.hooksPath', join(folder, 'no-hooks'))
  await git(path, 'checkout', '-q', '-b', MAIN)
  await commit(path, 'base.txt')
  await git(path, 'push', '-q', '-u', 'origin', MAIN)
}

interface Task {
  /** `git push -u`, as a session does by itself; without it the branch is pushed as Even Keel pushes it. */
  upstream: boolean
  merged: boolean
}

/**
 * The session's work on the task's branch checked out in `cwd`: a pushed commit, and for a merged task one more the
 * remote never got before the merge into main.
 */
async function workOnTask(cwd: string, { upstream, merged }: Task): Promise<void> {
  await commit(cwd, 'pushed.txt')
  await git(cwd, 'push', '-q', ...(upstream ? ['-u'] : []), 'origin', BRANCH)
  if (merged) await commit(cwd, 'later.txt')
}

const mergeTask = () => git(repo, 'merge', '-q', '--no-ff', '--no-edit', BRANCH)

const left = async () => ({
  local: (await git(repo, 'branch', '--list', BRANCH)) !== '',
  remote: (await git(remote, 'branch', '--list', BRANCH)) !== '',
})

const codes = (outcome: FinishOutcome) => outcome.warnings.map((warning) => warning.code)

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'even-keel-branch-drop-'))
  await copyRepository('branch-drop', root, checkoutWithRemote)
  remote = join(root, 'remote.git')
  repo = join(root, 'repo')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the task’s branch after Done (EKR-270)', { timeout: 60_000 }, () => {
  const task = async (how: Task) => {
    await git(repo, 'switch', '-q', '-c', BRANCH)
    await workOnTask(repo, how)
    await git(repo, 'switch', '-q', MAIN)
    if (how.merged) await mergeTask()
  }

  it.each([true, false])('takes a merged branch here and on the remote, upstream %s', async (upstream) => {
    await task({ upstream, merged: true })

    const outcome = await finishWorktree(runGit, repo, 'ABC-7', MAIN)

    expect(codes(outcome)).toEqual([])
    expect(await left()).toEqual({ local: false, remote: false })
  })

  it.each([true, false])('keeps an unmerged branch here and on the remote, upstream %s', async (upstream) => {
    await task({ upstream, merged: false })

    const outcome = await finishWorktree(runGit, repo, 'ABC-7', MAIN)

    expect(codes(outcome)).toEqual(['cleanup.branchKept'])
    expect(await left()).toEqual({ local: true, remote: true })
  })

  it('takes an unmerged branch with force', async () => {
    await task({ upstream: true, merged: false })

    const outcome = await finishWorktree(runGit, repo, 'ABC-7', MAIN, { force: true })

    expect(codes(outcome)).toEqual([])
    expect(await left()).toEqual({ local: false, remote: false })
  })

  it.each([true, false])('judges a slot’s branch the same way, merged %s', async (merged) => {
    const slot = slotPaths(repo, 1)[0]!
    await git(repo, 'worktree', 'add', '-q', '-b', BRANCH, slot, MAIN)
    await workOnTask(slot, { upstream: true, merged })
    if (merged) await mergeTask()

    const outcome = await finishSlot(runGit, repo, 'ABC-7', 1, MAIN)

    expect(codes(outcome)).toEqual(merged ? [] : ['cleanup.branchKept'])
    expect(await left()).toEqual({ local: !merged, remote: !merged })
  })
})
