import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { CiTarget } from '../ci/remote.js'
import type { GitResult } from '../git/types.js'
import type { Forge } from './model.js'
import { notice } from '../notice/notice.js'
import { closingBody, closingOf, describedBy, openPull, pullReadiness, pullTarget, pushPullBranch } from './open.js'

describe('openPull', () => {
  const now = () => new Date('2026-10-19T12:00:00Z')

  /** `status` — what `git status` lists; `note` — whether the session wrote the pull request's note; `push` — what the push answers. */
  /** `outsider` — the task is an outsider's, `diff` — what git names as the branch's changed files (BTN-1207). */
  async function opening(
    ahead: GitResult,
    status = '',
    note = true,
    closes?: { issue: string; repo: string },
    push: GitResult = { code: 0, out: '' },
    { outsider, diff = { code: 0, out: '' }, remoteAt = { code: 2, out: '' } }: { outsider?: string; diff?: GitResult; remoteAt?: GitResult } = {},
  ) {
    const dir = await mkdtemp(join(tmpdir(), 'open-pull-'))
    if (note) await writeFile(join(dir, 'pull.md'), 'Fix the parser\n\nQuotes kept.\n')
    const asked: string[] = []
    const git = async (_cwd: string, args: string[]): Promise<GitResult> => {
      asked.push(args.join(' '))
      if (args[0] === 'symbolic-ref') return { code: 0, out: 'abc-7/task\n' }
      if (args[0] === 'push') return push
      if (args[0] === 'rev-list') return ahead
      if (args[0] === 'status') return { code: 0, out: status }
      if (args[0] === 'diff') return diff
      if (args[0] === 'ls-remote') return remoteAt
      if (args[0] === 'rev-parse') return { code: 0, out: 'c0ffee1\n' }
      return { code: 0, out: '' }
    }
    const created: string[] = []
    const bodies: string[] = []
    const forge: Forge = {
      kind: 'github',
      find: async () => null,
      create: async ({ branch, body }) => {
        created.push(branch)
        bodies.push(body)
        return { number: 3, url: 'https://github.com/john/abc/pull/3' }
      },
      state: async () => ({ state: 'open', mergeable: true, head: 'a1' }),
      changes: async () => [],
    }
    const result = openPull(git, dir, 'pull.md', 'origin', forge, 'trunk', now, closes, outsider)
    return { result, asked, created, bodies }
  }

  it('holds the push of an outsider’s branch that changes a workflow or the agent’s rules, and lets every other through (BTN-1207)', async () => {
    const changed = { code: 0, out: 'src/parser.ts\0.github/workflows/ci.yml\0web/CLAUDE.md\0.claude/settings.json\0package.json\0' }
    const held = await opening({ code: 0, out: '1\n' }, '', true, undefined, undefined, { outsider: 'ABC-7', diff: changed })
    await expect(held.result).rejects.toMatchObject({
      notice: { code: 'review.outsiderFiles', params: { task: 'ABC-7', files: ['.github/workflows/ci.yml', 'web/CLAUDE.md', '.claude/settings.json'], more: 1, pull: true } },
    })
    expect(held.asked).toContain('diff --name-only --no-renames -z refs/remotes/origin/trunk...HEAD')
    expect(held.asked.some((each) => each.startsWith('push'))).toBe(false)
    expect(held.created).toEqual([])
    const unread = await opening({ code: 0, out: '1\n' }, '', true, undefined, undefined, { outsider: 'ABC-7', diff: { code: 128, out: 'fatal' } })
    await expect(unread.result).rejects.toMatchObject({ notice: { code: 'review.outsiderFiles', params: { files: [], more: 0 } } })
    const plain = await opening({ code: 0, out: '1\n' }, '', true, undefined, undefined, { outsider: 'ABC-7', diff: { code: 0, out: 'src/parser.ts\0docs/ci.md\0' } })
    await expect(plain.result).resolves.toMatchObject({ number: 3 })
    const member = await opening({ code: 0, out: '1\n' }, '', true, undefined, undefined, { diff: changed })
    await expect(member.result).resolves.toMatchObject({ number: 3 })
    expect(member.asked.some((each) => each.startsWith('diff'))).toBe(false)
  })

  it('opens nothing for a branch with no commits beyond the remote base and a clean worktree, note or not, and pushes nothing', async () => {
    for (const note of [true, false]) {
      const { result, asked, created } = await opening({ code: 0, out: '0\n' }, '?? pull.md\n', note)
      await expect(result).resolves.toBeNull()
      expect(asked).toContain('fetch --quiet origin trunk')
      expect(asked).toContain('rev-list --count refs/remotes/origin/trunk..HEAD')
      expect(asked.some((each) => each.startsWith('push'))).toBe(false)
      expect(created).toEqual([])
    }
  })

  it('refuses a branch with no commits beyond the base whose work is not committed, new files included', async () => {
    for (const status of [' M src/parser.ts\n', '?? src/quotes.ts\n']) {
      const { result, asked, created } = await opening({ code: 0, out: '0\n' }, status)
      await expect(result).rejects.toMatchObject({ notice: { code: 'review.nothingAhead', params: { branch: 'abc-7/task', base: 'trunk' } } })
      expect(asked.some((each) => each.startsWith('push'))).toBe(false)
      expect(created).toEqual([])
    }
  })

  it('names a git that cannot read the folder for what it is, never uncommitted changes or a folder off a branch (BTN-1965)', async () => {
    const fatal = { code: 128, out: "fatal: cannot change to '/elsewhere/abc-7': No such file or directory\n" }
    for (const failing of ['symbolic-ref', 'status']) {
      const asked: string[] = []
      const git = async (_cwd: string, args: string[]): Promise<GitResult> => {
        asked.push(args[0]!)
        if (args[0] === failing) return fatal
        return args[0] === 'symbolic-ref' ? { code: 0, out: 'abc-7/task\n' } : { code: 0, out: '1\n' }
      }
      const result = pushPullBranch(git, '/elsewhere/abc-7', 'pull.md', 'origin', 'trunk')
      await expect(result).rejects.toMatchObject({ notice: { code: 'review.gitFailed', params: { path: '/elsewhere/abc-7' }, detail: fatal.out } })
      expect(asked).not.toContain('push')
    }
    const detached = async (_cwd: string, args: string[]): Promise<GitResult> => (args[0] === 'symbolic-ref' ? { code: 1, out: '' } : { code: 0, out: '' })
    await expect(pushPullBranch(detached, '/repo/abc-7', 'pull.md', 'origin', 'trunk')).rejects.toMatchObject({ notice: { code: 'review.noBranch' } })
  })

  it('pushes and opens a branch ahead of the base, and leaves the judgement to the forge when git cannot count', async () => {
    for (const ahead of [{ code: 0, out: '2\n' }, { code: 128, out: 'fatal: bad revision' }]) {
      const { result, created } = await opening(ahead)
      await expect(result).resolves.toMatchObject({ number: 3, branch: 'abc-7/task' })
      expect(created).toEqual(['abc-7/task'])
    }
  })

  it('opens the pull request with the session’s body, and a closing line for the issue when there is one', async () => {
    const plain = await opening({ code: 0, out: '1\n' })
    await plain.result
    expect(plain.bodies).toEqual(['Quotes kept.'])
    const closing = await opening({ code: 0, out: '1\n' }, '', true, { issue: 'john/abc#7', repo: 'john/abc' })
    await closing.result
    expect(closing.bodies).toEqual(['Quotes kept.\n\nCloses john/abc#7'])
  })

  it('tells a push refused as behind the branch on the remote from any other refusal, and opens nothing (BTN-716)', async () => {
    const rejected = (reason: string) => ({
      code: 1,
      out: `To https://github.com/john/abc.git\n ! [rejected]        abc-7/task -> abc-7/task (${reason})\nerror: failed to push some refs to 'https://github.com/john/abc.git'\n`,
    })
    for (const reason of ['fetch first', 'non-fast-forward']) {
      const { result, created } = await opening({ code: 0, out: '1\n' }, '', true, undefined, rejected(reason))
      await expect(result).rejects.toMatchObject({ notice: { code: 'review.pushBehind', params: { branch: 'abc-7/task', remote: 'origin' } } })
      expect(created).toEqual([])
    }
    const denied = { code: 128, out: "remote: Permission to john/abc.git denied to doe.\nfatal: unable to access 'https://github.com/john/abc.git/': The requested URL returned error: 403\n" }
    for (const push of [denied, { code: 1, out: ' ! [remote rejected] abc-7/task -> abc-7/task (pre-receive hook declined)\n' }]) {
      const { result } = await opening({ code: 0, out: '1\n' }, '', true, undefined, push)
      await expect(result).rejects.toMatchObject({ notice: { code: 'review.pushFailed', params: { branch: 'abc-7/task', remote: 'origin' } } })
    }
  })

  it('names the profile whose token may not write when the push is refused with it (BTN-1541)', async () => {
    const out = "remote: Permission to john/abc.git denied to doe.\nfatal: unable to access 'https://github.com/john/abc.git/': The requested URL returned error: 403\n"
    const push = { code: 128, out, denied: { profile: 'p1', name: 'John GitHub', url: 'https://github.com/john/abc.git' } }
    const { result, created } = await opening({ code: 0, out: '1\n' }, '', true, undefined, push)
    await expect(result).rejects.toMatchObject({ notice: { code: 'git.readOnly', params: { profile: 'John GitHub', url: 'https://github.com/john/abc.git' } } })
    expect(created).toEqual([])
  })

  it('opens the pull request when the push lost a race to the end-of-turn push of the same commit (BTN-1419)', async () => {
    const raced = { code: 1, out: ' ! [remote rejected] abc-7/task -> abc-7/task (reference already exists)\n' }
    const same = await opening({ code: 0, out: '1\n' }, '', true, undefined, raced, { remoteAt: { code: 0, out: 'c0ffee1\trefs/heads/abc-7/task\n' } })
    await expect(same.result).resolves.toMatchObject({ number: 3, branch: 'abc-7/task' })
    expect(same.asked).toContain('ls-remote --exit-code --heads origin refs/heads/abc-7/task')
    const other = await opening({ code: 0, out: '1\n' }, '', true, undefined, raced, { remoteAt: { code: 0, out: 'beef002\trefs/heads/abc-7/task\n' } })
    await expect(other.result).rejects.toMatchObject({ notice: { code: 'review.pushFailed' } })
    expect(other.created).toEqual([])
    const none = await opening({ code: 0, out: '1\n' }, '', true, undefined, raced)
    await expect(none.result).rejects.toMatchObject({ notice: { code: 'review.pushFailed' } })
  })
})

describe('pullTarget', () => {
  it('shares the longest matching GitLab prefix selection with CI, falling back to the root', () => {
    const root = 'https://git.example.com'
    for (const bases of [[root, `${root}/gitlab`, `${root}/gitlab/nested`], [`${root}/gitlab/nested`, `${root}/gitlab`, root]]) {
      for (const [path, web, owner] of [
        ['gitlab/group/sub/app.git', `${root}/gitlab`, 'group/sub'],
        ['gitlab/nested/group/app.git', `${root}/gitlab/nested`, 'group'],
        ['group/sub/app.git', root, 'group/sub'],
      ]) {
        expect(pullTarget([{ name: 'origin', url: `${root}/${path}` }], bases)).toEqual({
          kind: 'gitlab', remote: 'origin', web, owner, repo: 'app',
        })
      }
    }
  })

  it('takes GitLab by gitlab.com or a GitLab profile’s host, with the subgroups in the owner', () => {
    expect(pullTarget([{ name: 'origin', url: 'git@gitlab.com:group/sub/app.git' }])).toEqual({ kind: 'gitlab', remote: 'origin', web: 'https://gitlab.com', owner: 'group/sub', repo: 'app' })
    expect(pullTarget([{ name: 'origin', url: 'https://git.example.com/gitlab/group/app.git' }], ['https://git.example.com/gitlab'])).toEqual({
      kind: 'gitlab',
      remote: 'origin',
      web: 'https://git.example.com/gitlab',
      owner: 'group',
      repo: 'app',
    })
    expect(pullTarget([{ name: 'origin', url: 'git@git.example.com:group/app.git' }])).toMatchObject({ kind: 'forgejo' })
  })

  it('takes origin when its address parses', () => {
    const remotes = [
      { name: 'github', url: 'git@github.com:acme/app.git' },
      { name: 'origin', url: 'https://git.example.com/acme/app.git' },
    ]
    expect(pullTarget(remotes)).toEqual({ kind: 'forgejo', remote: 'origin', web: 'https://git.example.com', owner: 'acme', repo: 'app' })
  })

  it('falls back to the first remote that parses, GitHub by its host', () => {
    const remotes = [
      { name: 'origin', url: 'D:/backup/app.git' },
      { name: 'hub', url: 'git@github.com:acme/app.git' },
    ]
    expect(pullTarget(remotes)).toEqual({ kind: 'github', remote: 'hub', web: 'https://github.com', owner: 'acme', repo: 'app' })
  })

  it('names the host of a remote on a forge it has no adapter for', () => {
    expect(pullTarget([{ name: 'origin', url: 'git@bitbucket.org:acme/app.git' }])).toEqual({ kind: null, remote: 'origin', host: 'bitbucket.org' })
  })

  it('finds none without a remote on a forge', () => {
    expect(pullTarget([{ name: 'origin', url: 'D:/backup/app.git' }])).toBeNull()
    expect(pullTarget([])).toBeNull()
  })
})

describe('pullReadiness', () => {
  const remotes = [{ name: 'origin', url: 'git@github.com:acme/app.git' }]

  it('gives the target and its token', () => {
    expect(pullReadiness('ABC', remotes, () => 'secret')).toEqual({
      target: { kind: 'github', remote: 'origin', web: 'https://github.com', owner: 'acme', repo: 'app' },
      token: 'secret',
    })
  })

  it('names the missing remote', () => {
    expect(pullReadiness('ABC', [{ name: 'origin', url: 'D:/backup/app.git' }], () => 'secret')).toEqual({
      notice: notice('review.noRemote', { project: 'ABC' }),
    })
  })

  it('names the remote no profile has a token for, with the kind and the address a new profile takes', () => {
    expect(pullReadiness('ABC', remotes, () => null)).toEqual({ notice: notice('review.noToken', { remote: 'origin', kind: 'github', web: 'https://github.com' }) })
    const forgejo = [{ name: 'origin', url: 'ssh://git@git.example.com:2222/acme/app.git' }]
    expect(pullReadiness('ABC', forgejo, () => null)).toEqual({
      notice: notice('review.noToken', { remote: 'origin', kind: 'forgejo', web: 'https://git.example.com' }),
    })
  })

  it('says a remote on an unsupported host is not supported, without asking for a token', () => {
    let asked = false
    const ready = pullReadiness('ABC', [{ name: 'origin', url: 'https://bitbucket.org/acme/app.git' }], () => {
      asked = true
      return 'secret'
    })
    expect(ready).toEqual({ notice: notice('review.unsupportedHost', { remote: 'origin', host: 'bitbucket.org' }) })
    expect(asked).toBe(false)
  })
})

describe('describedBy', () => {
  it('takes the first line for the title and the rest for the body', () => {
    expect(describedBy('# [ABC-7] Fix the parser\n\nThe parser now keeps quotes.\n- tests added\n')).toEqual({
      title: '[ABC-7] Fix the parser',
      body: 'The parser now keeps quotes.\n- tests added',
    })
  })

  it('skips blank lines before the title', () => {
    expect(describedBy('\n\nFix it')).toEqual({ title: 'Fix it', body: '' })
  })

  it('gives nothing for an empty note', () => {
    expect(describedBy(' \n\n')).toBeNull()
  })
})

describe('closingBody', () => {
  it('adds a closing line for the issue at the end of the body', () => {
    expect(closingBody('The parser now keeps quotes.', 'octo-org/abc#7', 'octo-org/abc')).toBe('The parser now keeps quotes.\n\nCloses octo-org/abc#7')
    expect(closingBody('', 'octo-org/tasks#7', 'octo-org/abc')).toBe('Closes octo-org/tasks#7')
  })

  it('adds nothing when the body already closes the issue, by its full name, its address or its number in the same repository', () => {
    for (const body of ['Fixes octo-org/ABC#7.', 'resolved: https://github.com/octo-org/abc/issues/7', 'Quotes kept.\n\nCloses #7']) {
      expect(closingBody(body, 'octo-org/abc#7', 'octo-org/abc')).toBe(body)
    }
  })

  it('adds the line when the body only mentions the issue or closes another one', () => {
    for (const body of ['See octo-org/abc#7', 'Closes octo-org/abc#70', 'Closes #7']) {
      expect(closingBody(body, 'octo-org/tasks#7', 'octo-org/abc')).toBe(`${body}\n\nCloses octo-org/tasks#7`)
    }
    expect(closingBody('See #7', 'octo-org/abc#7', 'octo-org/abc')).toBe('See #7\n\nCloses octo-org/abc#7')
  })

  it('closes an issue of the merge request’s own GitLab project by its number, another project’s by its full name', () => {
    const gitlab = 'https://git.example.com/gitlab'
    expect(closingBody('Quotes kept.', 'group/app#7', 'group/app', gitlab)).toBe('Quotes kept.\n\nCloses #7')
    expect(closingBody('', 'group/sub/tasks#7', 'group/app', gitlab)).toBe('Closes group/sub/tasks#7')
    for (const body of ['Closes #7', 'Fixes group/sub/tasks#7', `resolves ${gitlab}/group/sub/tasks/-/issues/7`]) {
      const issue = body === 'Closes #7' ? 'group/app#7' : 'group/sub/tasks#7'
      expect(closingBody(body, issue, 'group/app', gitlab)).toBe(body)
    }
  })
})

describe('closingOf', () => {
  const github: CiTarget = { kind: 'github', remote: 'origin', web: 'https://github.com', owner: 'octo-org', repo: 'abc' }
  const gitlab: CiTarget = { kind: 'gitlab', remote: 'origin', web: 'https://git.example.com/gitlab', owner: 'group', repo: 'app' }

  it('takes a GitHub issue for a pull request on GitHub', () => {
    expect(closingOf(github, 'octo-org/tasks#7')).toEqual({ issue: 'octo-org/tasks#7', repo: 'octo-org/abc' })
    expect(closingOf(github, 'https://git.example.com/gitlab/group/app/-/issues/7')).toBeNull()
  })

  it('takes a GitLab issue on the merge request’s own server by its address', () => {
    expect(closingOf(gitlab, 'https://git.example.com/gitlab/group/sub/tasks/-/issues/7')).toEqual({ issue: 'group/sub/tasks#7', repo: 'group/app', gitlab: 'https://git.example.com/gitlab' })
    expect(closingOf(gitlab, 'https://gitlab.com/group/app/-/issues/7')).toBeNull()
    expect(closingOf(gitlab, 'group/app#7')).toBeNull()
  })

  it('closes nothing on Forgejo', () => {
    expect(closingOf({ ...github, kind: 'forgejo', web: 'https://git.example.com' }, 'octo-org/tasks#7')).toBeNull()
  })
})
