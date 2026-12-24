import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pushTaskBranch } from '../git/push.js'
import { runGit } from '../git/run.js'
import { copyRepository, gitSteps } from '../git/template.fixture.js'
import { pushPullBranch } from './open.js'
import { guardedFiles } from './outsider.js'

const WORKFLOW = 'name: ci\non: push\njobs: {}\n'

let repo: string

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), 'ek-outsider-push-'))
  await copyRepository('outsider-push', repo, (path) => {
    mkdirSync(join(path, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(path, '.github', 'workflows', 'ci.yml'), WORKFLOW)
    gitSteps(path, [
      ['init', '-q', '--template=', '-b', 'main'],
      ['config', 'user.email', 'john.doe@example.com'],
      ['config', 'user.name', 'John Doe'],
      ['config', 'core.hooksPath', join(path, 'no-hooks')],
      ['add', '.'],
      ['commit', '-q', '-m', 'base'],
      ['init', '-q', '--bare', '--template=', join(path, '.git', 'remote.git')],
      ['remote', 'add', 'origin', './.git/remote.git'],
      ['push', '-q', 'origin', 'main'],
      ['switch', '-q', '-c', 'abc-1/task'],
    ])
  })
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('an outsider’s guarded file, by real git (EKR-263)', { timeout: 30_000 }, () => {
  const cases = [
    {
      name: 'with a non-ASCII name',
      change: () => writeFileSync(join(repo, '.github', 'workflows', 'é.yml'), WORKFLOW),
      file: '.github/workflows/é.yml',
    },
    {
      name: 'moved out of its folder',
      change: () => renameSync(join(repo, '.github', 'workflows', 'ci.yml'), join(repo, 'ci.yml')),
      file: '.github/workflows/ci.yml',
    },
  ]

  it.each(cases)('keeps the branch off the remote: a workflow $name', async ({ change, file }) => {
    change()
    gitSteps(repo, [['add', '-A'], ['commit', '-q', '-m', 'work']])
    writeFileSync(join(repo, 'pull.md'), 'Fix the parser\n\nQuotes kept.\n')

    expect(await pushTaskBranch(runGit, repo, 'ABC-1', { main: 'main', held: guardedFiles })).toEqual({ skipped: 'held', files: [file] })
    await expect(pushPullBranch(runGit, repo, 'pull.md', 'origin', 'main', 'ABC-1')).rejects.toMatchObject({
      notice: { code: 'review.outsiderFiles', params: { files: [file] } },
    })
    expect((await runGit(repo, ['ls-remote', '--heads', 'origin', 'refs/heads/abc-1/task'])).out).toBe('')
  })
})
