import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { catchUp, dropRemoteBranch, ensureIgnored, finishWorktree, leftBehind, parseWorktrees, prepareWorktree, requireBranch, requireCheckedOut, taskPlace, type GitResult } from './worktree.js'
import { englishOf, notice } from '../notice/notice.js'

// The folders this file makes on disk sit under its own folder: other test files name paths under `tmpdir()/abc`, and
// on NTFS a folder being deleted resolves to `C:\$Extend\$Deleted\…`, so their path keys would miss (BTN-1121).
const sandbox = join(tmpdir(), `even-keel-worktree-test-${process.pid}`)
const repo = join(sandbox, 'abc')
const place = join(repo, '.claude', 'worktrees', 'abc-7')
const porcelainPath = place.replaceAll('\\', '/')

function fakeGit(answers: Record<string, Partial<GitResult> | Partial<GitResult>[]> = {}) {
  const calls: string[] = []
  const git = async (cwd: string, args: string[]): Promise<GitResult> => {
    expect(cwd).toBe(repo)
    const command = args.join(' ')
    calls.push(command)
    const answer = answers[command]
    const next = Array.isArray(answer) ? (answer.length > 1 ? answer.shift() : answer[0]) : answer
    return { code: 0, out: '', ...next }
  }
  return { git, calls }
}

const listing = (...trees: [string, string | null][]) => ({
  out: trees
    .map(([path, branch]) => [`worktree ${path}`, 'HEAD 25064bcf', branch === null ? 'detached' : `branch refs/heads/${branch}`].join('\n'))
    .join('\n\n'),
})

const main: [string, string] = [repo.replaceAll('\\', '/'), 'main']

describe('requireBranch', () => {
  it('passes a repository that has the main branch and names the project when it has not', async () => {
    await expect(requireBranch(fakeGit().git, repo, 'ABC', 'master')).resolves.toBeUndefined()
    const { git } = fakeGit({ 'rev-parse --verify --quiet refs/heads/master': { code: 1 } })
    await expect(requireBranch(git, repo, 'ABC', 'master')).rejects.toMatchObject({ notice: notice('git.noBranch', { project: 'ABC', branch: 'master', repo }) })
  })

  it('says git gone from the machine as missing, not as a branch the repository lacks (BTN-731)', async () => {
    const { git } = fakeGit({ 'rev-parse --verify --quiet refs/heads/master': { code: -1, missing: true } })
    await expect(requireBranch(git, repo, 'ABC', 'master')).rejects.toMatchObject({ notice: notice('git.missing', {}) })
  })
})

describe('requireCheckedOut', () => {
  const symbolicRef = 'symbolic-ref --quiet --short HEAD'

  it('passes a checkout that stands on the main branch', async () => {
    const { git } = fakeGit({ [symbolicRef]: { out: 'master\n' } })
    await expect(requireCheckedOut(git, repo, 'ABC', 'master')).resolves.toBeUndefined()
  })

  it('names the branch the checkout stands on, or a detached head', async () => {
    const onMain = fakeGit({ [symbolicRef]: { out: 'main' } }).git
    await expect(requireCheckedOut(onMain, repo, 'ABC', 'master')).rejects.toMatchObject({
      notice: notice('git.wrongBranch', { project: 'ABC', branch: 'master', current: 'main', repo }),
    })
    const detached = fakeGit({ [symbolicRef]: { code: 1 } }).git
    await expect(requireCheckedOut(detached, repo, 'ABC', 'master')).rejects.toMatchObject({
      notice: notice('git.wrongBranch', { project: 'ABC', branch: 'master', current: null, repo }),
    })
  })
})

describe('taskPlace', () => {
  it('names the worktree and the branch after the task in lower case', () => {
    expect(taskPlace(repo, 'ABC-7')).toEqual({ path: place, branch: 'abc-7/task' })
  })
})

describe('parseWorktrees', () => {
  it('reads paths and branches, a detached tree has none', () => {
    expect(parseWorktrees(listing(main, [porcelainPath, 'abc-7/task'], ['C:/x', null]).out)).toEqual([
      { path: main[0], branch: 'main' },
      { path: porcelainPath, branch: 'abc-7/task' },
      { path: 'C:/x', branch: null },
    ])
  })
})

describe('prepareWorktree', () => {
  it('adds a new worktree on a new branch off main', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main), 'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 } })
    expect(await prepareWorktree(git, repo, 'ABC-7')).toEqual({ path: place, branch: 'abc-7/task' })
    expect(calls).toContain(`worktree add -b abc-7/task ${place} main`)
  })

  it('branches off the project’s main branch when it is not main', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main), 'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 } })
    await prepareWorktree(git, repo, 'ABC-7', 'master')
    expect(calls).toContain(`worktree add -b abc-7/task ${place} master`)
  })

  it('takes an existing worktree as it is, with its own branch', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main, [porcelainPath, 'abc-7/by-hand']) })
    expect(await prepareWorktree(git, repo, 'ABC-7')).toEqual({ path: place, branch: 'abc-7/by-hand' })
    expect(calls.some((call) => call.startsWith('worktree add'))).toBe(false)
  })

  it('puts an existing branch back into a new worktree', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main) })
    expect(await prepareWorktree(git, repo, 'ABC-7')).toEqual({ path: place, branch: 'abc-7/task' })
    expect(calls).toContain(`worktree add ${place} abc-7/task`)
  })

  it('leaves a worktree made ahead of the launch detached at main, without the task branch', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main), 'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 } })
    expect(await prepareWorktree(git, repo, 'ABC-7', 'master', true)).toEqual({ path: place, branch: null })
    expect(calls).toContain(`worktree add --detach ${place} master`)
    expect(calls.some((call) => call.includes('switch'))).toBe(false)
  })

  it('puts the branch a task already has into a worktree made ahead', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main) })
    expect(await prepareWorktree(git, repo, 'ABC-7', 'main', true)).toEqual({ path: place, branch: 'abc-7/task' })
    expect(calls).toContain(`worktree add ${place} abc-7/task`)
  })

  it('makes the task branch at the launch in the worktree made ahead', async () => {
    const { git, calls } = fakeGit({
      'worktree list --porcelain': listing(main, [porcelainPath, null]),
      'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 },
    })
    expect(await prepareWorktree(git, repo, 'ABC-7')).toEqual({ path: place, branch: 'abc-7/task' })
    expect(calls).toContain(`-C ${place} switch -c abc-7/task`)
    expect(calls.some((call) => call.startsWith('worktree add'))).toBe(false)
  })

  it('keeps a worktree made ahead detached when it is asked for ahead again', async () => {
    const { git, calls } = fakeGit({
      'worktree list --porcelain': listing(main, [porcelainPath, null]),
      'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 },
    })
    expect(await prepareWorktree(git, repo, 'ABC-7', 'main', true)).toEqual({ path: place, branch: null })
    expect(calls.some((call) => call.includes('switch') || call.startsWith('worktree add'))).toBe(false)
  })

  it('prunes stale worktrees before looking', async () => {
    const { git, calls } = fakeGit({ 'worktree list --porcelain': listing(main) })
    await prepareWorktree(git, repo, 'ABC-7')
    expect(calls.indexOf('worktree prune')).toBeLessThan(calls.indexOf('worktree list --porcelain'))
  })

  it('fails with the output of git when the worktree cannot be added', async () => {
    const { git } = fakeGit({
      'worktree list --porcelain': listing(main),
      [`worktree add ${place} abc-7/task`]: { code: 128, out: "fatal: 'abc-7/task' is already used by worktree" },
    })
    await expect(prepareWorktree(git, repo, 'ABC-7')).rejects.toThrow(/already used by worktree/)
  })
})

describe('catchUp', () => {
  function placeGit(answers: Record<string, Partial<GitResult>>) {
    const calls: string[] = []
    const git = async (cwd: string, args: string[]): Promise<GitResult> => {
      expect(cwd).toBe(place)
      calls.push(args.join(' '))
      return { code: 0, out: '', ...answers[args.join(' ')] }
    }
    return { git, calls }
  }
  const fresh = { 'rev-list --count main..HEAD': { out: '0\n' }, 'rev-list --count HEAD..main': { out: '2\n' }, 'status --porcelain': { out: '' } }

  it('moves a place with nothing of its own up to main', async () => {
    const { git, calls } = placeGit(fresh)
    expect(await catchUp(git, place)).toBe(true)
    expect(calls).toContain('merge --ff-only main')
  })

  it('moves a place up to the project’s main branch when it is not main', async () => {
    const { git, calls } = placeGit({ 'rev-list --count master..HEAD': { out: '0\n' }, 'rev-list --count HEAD..master': { out: '1\n' } })
    expect(await catchUp(git, place, 'master')).toBe(true)
    expect(calls).toContain('merge --ff-only master')
  })

  it('leaves a place with its own commits, with changes or already at main alone', async () => {
    for (const change of [{ 'rev-list --count main..HEAD': { out: '1\n' } }, { 'status --porcelain': { out: ' M a.ts\n' } }, { 'rev-list --count HEAD..main': { out: '0\n' } }]) {
      const { git, calls } = placeGit({ ...fresh, ...change })
      expect(await catchUp(git, place)).toBe(false)
      expect(calls).not.toContain('merge --ff-only main')
    }
  })

  it('says it did not move when git fails', async () => {
    expect(await catchUp(placeGit({ ...fresh, 'merge --ff-only main': { code: 128, out: 'fatal: Not possible to fast-forward' } }).git, place)).toBe(false)
    expect(await catchUp(placeGit({ ...fresh, 'status --porcelain': { code: 128 } }).git, place)).toBe(false)
  })
})

describe('ensureIgnored', () => {
  let dir: string | undefined
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('adds the worktrees folder to the exclude file when git does not ignore it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-exclude-'))
    const exclude = join(dir, 'exclude')
    writeFileSync(exclude, '# git ls-files --others --exclude-from=.git/info/exclude')
    const { git } = fakeGit({ 'check-ignore -q --no-index .claude/worktrees/probe': { code: 1 }, 'rev-parse --git-path info/exclude': { out: exclude } })
    await ensureIgnored(git, repo)
    expect(readFileSync(exclude, 'utf8')).toBe('# git ls-files --others --exclude-from=.git/info/exclude\n.claude/worktrees/\n')
  })

  it('adds the scratch folder and the Codex deny rules too, so neither makes a worktree dirty or lands in a commit', async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-exclude-'))
    const exclude = join(dir, 'exclude')
    const { git } = fakeGit({
      'check-ignore -q --no-index .claude/worktrees/probe': { code: 1 },
      'check-ignore -q --no-index .temp/probe': { code: 1 },
      'check-ignore -q --no-index .codex/rules/even-keel.generated.rules': { code: 1 },
      'rev-parse --git-path info/exclude': { out: exclude },
    })
    await ensureIgnored(git, repo)
    expect(readFileSync(exclude, 'utf8')).toBe('.claude/worktrees/\n.temp/\n/.codex/rules/even-keel.generated.rules\n')
  })

  it('leaves the exclude file alone when everything is already ignored', async () => {
    const { git, calls } = fakeGit()
    await ensureIgnored(git, repo)
    expect(calls).toEqual([
      'check-ignore -q --no-index .claude/worktrees/probe',
      'check-ignore -q --no-index .temp/probe',
      'check-ignore -q --no-index .codex/rules/even-keel.generated.rules',
    ])
  })
})

describe('leftBehind', () => {
  it('blames a process only for a lock', () => {
    for (const out of ['error: failed to delete: Permission denied', 'Device or resource busy', 'EBUSY: resource busy or locked', 'EPERM: operation not permitted']) {
      expect(leftBehind(place, out).code).toBe('cleanup.folderLeft')
    }
  })

  it('names any other reason neutrally and keeps it in the detail', () => {
    const left = leftBehind(place, 'error: failed to delete: Filename too long')
    expect(left.code).toBe('cleanup.folderNotDeleted')
    expect(englishOf(left)).not.toMatch(/process/)
    expect(englishOf(left)).toMatch(/Filename too long/)
  })
})

describe('finishWorktree', () => {
  let onExit: string[] = []
  afterEach(() => {
    for (const dir of onExit) rmSync(dir, { recursive: true, force: true })
    onExit = []
  })
  const clean = {
    'worktree list --porcelain': listing(main, [porcelainPath, 'abc-7/task']),
    remote: { out: 'origin\n' },
  }

  it('removes the worktree and the branch here and on origin, then syncs', async () => {
    const { git, calls } = fakeGit(clean)
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null })
    expect(calls.filter((call) => !call.startsWith('worktree list') && call !== 'worktree prune')).toEqual([
      `-C ${place} status --porcelain -z --ignored`,
      `worktree remove ${place}`,
      'reflog show --format=%H %gs refs/heads/abc-7/task --',
      'branch --unset-upstream abc-7/task',
      'branch -d abc-7/task',
      'remote',
      'ls-remote --exit-code --heads origin refs/heads/abc-7/task',
      'push origin --delete abc-7/task',
      'config --get alias.sync',
      'rev-parse --quiet --verify MERGE_HEAD',
      'sync',
      'rev-parse --verify --quiet main',
      'rev-parse --verify --quiet main^{tree}',
    ])
  })

  it('returns the commit and the tree main went out at', async () => {
    const { git } = fakeGit({ ...clean, 'rev-parse --verify --quiet main': { out: 'abc123\n' }, 'rev-parse --verify --quiet main^{tree}': { out: 'tree9\n' } })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null, main: { commit: 'abc123', tree: 'tree9' } })
  })

  it('forces the branch of a pull request off, here and on the remote it was pushed to', async () => {
    const { git, calls } = fakeGit({ ...clean, remote: { out: 'origin\ngithub\n' } })
    expect(await finishWorktree(git, repo, 'ABC-7', 'main', { force: true, remote: 'github' })).toEqual({ warnings: [], syncError: null })
    expect(calls).toContain('branch -D abc-7/task')
    expect(calls).toContain('push github --delete abc-7/task')
    expect(calls).not.toContain('push origin --delete abc-7/task')
  })

  it('syncs the project’s main branch when it is not main', async () => {
    const { git, calls } = fakeGit({ ...clean, 'config --local --get alias.sync': { code: 1 }, 'branch --show-current': { out: 'master' } })
    expect(await finishWorktree(git, repo, 'ABC-7', 'master')).toEqual({ warnings: [], syncError: null })
    expect(calls).toContain('push origin master')
  })

  it('does not delete a branch origin does not have', async () => {
    const { git, calls } = fakeGit({ ...clean, 'ls-remote --exit-code --heads origin refs/heads/abc-7/task': { code: 2 } })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null })
    expect(calls).not.toContain('push origin --delete abc-7/task')
    expect(calls).toContain('sync')
  })

  it('tries a branch on the remote again, unless a local one of its name is back (BTN-2585)', async () => {
    const gone = fakeGit({ 'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 } })
    expect(await dropRemoteBranch(gone.git, repo, 'abc-7/task', 'origin')).toBeNull()
    expect(gone.calls).toContain('push origin --delete abc-7/task')

    const back = fakeGit()
    expect(await dropRemoteBranch(back.git, repo, 'abc-7/task', 'origin')).toBeNull()
    expect(back.calls).not.toContain('push origin --delete abc-7/task')
  })

  it('does not sync a project without remotes', async () => {
    const { git, calls } = fakeGit({ ...clean, remote: { out: '' } })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null })
    expect(calls).not.toContain('sync')
    expect(calls.some((call) => call.startsWith('ls-remote'))).toBe(false)
  })

  it('keeps a dirty worktree and its branch, warns and still syncs', async () => {
    const { git, calls } = fakeGit({
      ...clean,
      [`worktree remove ${place}`]: { code: 128, out: "fatal: '.claude/worktrees/abc-7' contains modified or untracked files" },
    })
    const outcome = await finishWorktree(git, repo, 'ABC-7')
    expect(outcome.syncError).toBeNull()
    expect(outcome.warnings.map(englishOf)).toEqual([expect.stringMatching(/abc-7.*contains modified or untracked files/)])
    expect(calls.some((call) => call.startsWith('branch -d'))).toBe(false)
    expect(calls).toContain('sync')
  })

  it('warns about a folder left behind by a busy process and still deletes the branch', async () => {
    const { git, calls } = fakeGit({
      ...clean,
      'worktree list --porcelain': [listing(main, [porcelainPath, 'abc-7/task']), listing(main)],
      [`worktree remove ${place}`]: { code: 255, out: 'error: failed to delete: Permission denied' },
    })
    const outcome = await finishWorktree(git, repo, 'ABC-7')
    expect(outcome.warnings.map(englishOf)).toEqual([expect.stringMatching(/left behind.*Permission denied/)])
    expect(calls).toContain('branch -d abc-7/task')
  })

  it('deletes a folder git left behind for another reason than a lock, without a warning', async () => {
    if (!existsSync(sandbox)) onExit.push(sandbox)
    mkdirSync(join(place, 'deep'), { recursive: true })
    writeFileSync(join(place, 'deep', 'file.txt'), 'x')
    const { git, calls } = fakeGit({
      ...clean,
      'worktree list --porcelain': [listing(main, [porcelainPath, 'abc-7/task']), listing(main)],
      [`worktree remove ${place}`]: { code: 255, out: `error: failed to delete '${porcelainPath}': Filename too long` },
    })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null })
    expect(existsSync(place)).toBe(false)
    expect(calls).toContain('branch -d abc-7/task')
  })

  it('warns about an unmerged branch and keeps it on origin too', async () => {
    const { git, calls } = fakeGit({ ...clean, 'branch -d abc-7/task': { code: 1, out: "error: the branch 'abc-7/task' is not fully merged" } })
    const outcome = await finishWorktree(git, repo, 'ABC-7')
    expect(outcome.warnings.map(englishOf)).toEqual([expect.stringMatching(/not fully merged/)])
    expect(calls).not.toContain('push origin --delete abc-7/task')
    expect(calls).toContain('sync')
  })

  it('deletes the task branch even when its worktree is already gone', async () => {
    const { git, calls } = fakeGit({ ...clean, 'worktree list --porcelain': listing(main) })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null })
    expect(calls).toContain('branch -d abc-7/task')
  })

  it('has nothing to remove when neither the worktree nor the branch is there', async () => {
    const { git, calls } = fakeGit({
      ...clean,
      'worktree list --porcelain': listing(main),
      'rev-parse --verify --quiet refs/heads/abc-7/task': { code: 1 },
    })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({ warnings: [], syncError: null })
    expect(calls.some((call) => call.startsWith('branch -d'))).toBe(false)
  })

  it('never deletes a branch that is not the task’s own', async () => {
    const { git, calls } = fakeGit({ ...clean, 'worktree list --porcelain': listing(main, [porcelainPath, 'main-copy']) })
    await finishWorktree(git, repo, 'ABC-7')
    expect(calls.some((call) => call.startsWith('branch -d'))).toBe(false)
  })

  describe('links in ignored folders', () => {
    const status = `-C ${place} status --porcelain -z --ignored`
    let made: string[] = []
    afterEach(() => {
      for (const dir of made) rmSync(dir, { recursive: true, force: true })
      made = []
    })

    function folders() {
      if (!existsSync(sandbox)) made.push(sandbox)
      const outside = mkdtempSync(join(tmpdir(), 'even-keel-outside-'))
      made.push(outside)
      writeFileSync(join(outside, 'keep.txt'), 'x')
      const scope = join(place, 'node_modules', '@scope')
      mkdirSync(scope, { recursive: true })
      writeFileSync(join(place, 'node_modules', 'real.txt'), 'x')
      symlinkSync(outside, join(scope, 'linked'), 'junction')
      symlinkSync(join(place, 'gone'), join(scope, 'dangling'), 'junction')
      return { outside, scope }
    }

    it('unlinks them before git removes a clean worktree, so git neither follows nor trips on them', async () => {
      const { outside, scope } = folders()
      const { git, calls } = fakeGit({ ...clean, [status]: { out: '!! node_modules/\0' } })
      await finishWorktree(git, repo, 'ABC-7')
      expect(calls.indexOf(status)).toBeLessThan(calls.indexOf(`worktree remove ${place}`))
      expect(readdirSync(scope)).toEqual([])
      expect(existsSync(join(place, 'node_modules', 'real.txt'))).toBe(true)
      expect(existsSync(join(outside, 'keep.txt'))).toBe(true)
    })

    it('leaves them in a dirty worktree, which git keeps', async () => {
      const { scope } = folders()
      const { git } = fakeGit({ ...clean, [status]: { out: ' M core/a.ts\0!! node_modules/\0' } })
      await finishWorktree(git, repo, 'ABC-7')
      expect(readdirSync(scope).sort()).toEqual(['dangling', 'linked'])
    })
  })

  it('reports a failed sync with its output', async () => {
    const { git } = fakeGit({ ...clean, sync: { code: 1, out: 'sync: origin/main does not merge cleanly into main, merge it by hand' } })
    expect(await finishWorktree(git, repo, 'ABC-7')).toEqual({
      warnings: [],
      syncError: notice('sync.alias', { exit: 1 }, { detail: 'sync: origin/main does not merge cleanly into main, merge it by hand' }),
    })
  })
})
