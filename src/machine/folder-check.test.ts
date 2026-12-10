import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run.js'
import type { Git, GitResult } from '../git/types.js'
import { NoticeError } from '../notice/notice.js'
import { checkFolderStep, cloneTarget, completeRemotes, probeFolder, throwOf, type FolderCheckDeps, type FolderSpec } from './folder-check.js'

const HUB_REMOTE = { name: 'origin', url: 'https://forge.example.com/team/abc.git' }
const spec: FolderSpec = { project: 'p1', folder: '/work/abc', remotes: [HUB_REMOTE], branch: 'trunk', claude: true }

/** git answering by the joined arguments; anything unscripted fails. */
function gitOf(answers: Record<string, GitResult>, calls: string[][] = []): Git {
  return async (_cwd, args) => {
    calls.push(args)
    return answers[args.join(' ')] ?? { code: 1, out: '' }
  }
}

const REMOTES = 'config --get-regexp ^remote\\..*\\.url$'
const ok = (out = ''): GitResult => ({ code: 0, out })
const ON_TRUNK = { 'symbolic-ref --quiet --short HEAD': ok('trunk\n') }

const idle: FolderCheckDeps['packages'] = { installingOf: () => [], unready: () => [], trackerMissing: () => undefined, localStdio: () => [] }

function depsOf(git: Git, extra: Partial<FolderCheckDeps> = {}): FolderCheckDeps {
  return { git, claudeConfigs: () => [], packages: idle, ...extra }
}

describe('checkFolderStep', () => {
  it('repo: no git, no repository, a work tree', async () => {
    expect(await checkFolderStep(depsOf(async () => ({ code: 1, out: '', missing: true })), 'repo', spec)).toMatchObject({ code: 'pool.noGit' })
    expect(await checkFolderStep(depsOf(gitOf({})), 'repo', spec)).toMatchObject({ code: 'pool.notRepository', params: { folder: '/work/abc' } })
    expect(await checkFolderStep(depsOf(gitOf({ 'rev-parse --is-inside-work-tree': ok('true\n') })), 'repo', spec)).toBeNull()
  })

  it('remote: the hub has none, the folder has another, the same one under another scheme', async () => {
    expect(await checkFolderStep(depsOf(gitOf({})), 'remote', { ...spec, remotes: [] })).toMatchObject({ code: 'pool.hubNoRemote' })
    const other = gitOf({ [REMOTES]: ok('remote.origin.url https://forge.example.com/team/other.git\n') })
    expect(await checkFolderStep(depsOf(other), 'remote', spec)).toMatchObject({ code: 'pool.otherRemote', params: { remote: HUB_REMOTE.url } })
    const same = gitOf({ [REMOTES]: ok('remote.upstream.url git@forge.example.com:team/abc\n') })
    expect(await checkFolderStep(depsOf(same), 'remote', spec)).toBeNull()
  })

  it('passes the steps remote and push for the project\'s only folder, the hub having none (BTN-2091)', async () => {
    const lone = { ...spec, remotes: null, lone: true }
    expect(await checkFolderStep(depsOf(gitOf({})), 'remote', lone)).toBeNull()
    expect(await checkFolderStep(depsOf(gitOf({})), 'push', lone)).toBeNull()
    // The branch is still checked, by the folder's own branches.
    expect(await checkFolderStep(depsOf(gitOf({})), 'branch', lone)).toMatchObject({ code: 'pool.noBranch' })
    // A remote the folder has is still checked.
    const remote = gitOf({ [REMOTES]: ok('remote.origin.url https://forge.example.com/team/abc.git\n') })
    expect(await checkFolderStep(depsOf(remote), 'push', lone)).toMatchObject({ code: 'pool.noPush' })
    // A hub with a folder of the project is never passed, whatever the flag says.
    expect(await checkFolderStep(depsOf(gitOf({})), 'remote', { ...spec, lone: true })).toMatchObject({ code: 'pool.otherRemote' })
  })

  it('with no repository on the hub, the folder\'s own remote is the project\'s: origin first (BTN-1554)', async () => {
    const unknown = { ...spec, remotes: null }
    expect(await checkFolderStep(depsOf(gitOf({})), 'remote', unknown)).toMatchObject({ code: 'pool.folderNoRemote', params: { folder: '/work/abc' } })
    const remotes = { [REMOTES]: ok('remote.backup.url https://forge.example.com/team/copy.git\nremote.origin.url https://forge.example.com/team/abc.git\n') }
    expect(await checkFolderStep(depsOf(gitOf(remotes)), 'remote', unknown)).toBeNull()
    const tracked = gitOf({ ...remotes, ...ON_TRUNK, 'rev-parse --verify --quiet refs/remotes/origin/trunk': ok('abc\n') })
    expect(await checkFolderStep(depsOf(tracked), 'branch', unknown)).toBeNull()
    const calls: string[][] = []
    const pushed = gitOf({ ...remotes, 'rev-parse --verify --quiet refs/remotes/origin/trunk': ok('abc\n'), 'push --dry-run --porcelain origin refs/remotes/origin/trunk:refs/heads/trunk': ok() }, calls)
    expect(await checkFolderStep(depsOf(pushed), 'push', unknown)).toBeNull()
    expect(await checkFolderStep(depsOf(gitOf({})), 'push', unknown)).toMatchObject({ code: 'pool.folderNoRemote' })
    expect(await checkFolderStep(depsOf(gitOf({})), 'push', { ...spec, remotes: [] })).toMatchObject({ code: 'pool.hubNoRemote' })
  })

  it('branch: a local or a remote-tracking branch of the project remote passes', async () => {
    const remotes = { [REMOTES]: ok('remote.up.url https://forge.example.com/team/abc\n') }
    expect(await checkFolderStep(depsOf(gitOf(remotes)), 'branch', spec)).toMatchObject({ code: 'pool.noBranch', params: { branch: 'trunk' } })
    const tracked = gitOf({ ...remotes, ...ON_TRUNK, 'rev-parse --verify --quiet refs/remotes/up/trunk': ok('abc\n') })
    expect(await checkFolderStep(depsOf(tracked), 'branch', spec)).toBeNull()
    const local = gitOf({ ...ON_TRUNK, 'rev-parse --verify --quiet refs/heads/trunk': ok('abc\n') })
    expect(await checkFolderStep(depsOf(local), 'branch', spec)).toBeNull()
  })

  // A real clone: about fourteen git processes a test, past vitest's default 5 s on Windows under the full npm test (BTN-1921).
  describe('branch: a checkout off the main branch (BTN-1566)', { timeout: 30_000 }, () => {
    let root: string | undefined
    afterEach(() => {
      if (root !== undefined) rmSync(root, { recursive: true, force: true })
      root = undefined
    })

    const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, LANG: 'C', LC_ALL: 'C' } }).trim()

    /** A clone of a repository whose default branch is main, with dev on its remote only. */
    function cloneOnMain(): { folder: string; check: FolderSpec } {
      root = mkdtempSync(join(tmpdir(), 'folder-branch-'))
      const source = join(root, 'source')
      mkdirSync(source)
      sh(source, 'init', '-q', '-b', 'main')
      writeFileSync(join(source, 'readme.md'), 'first\n')
      sh(source, 'add', '.')
      sh(source, '-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-q', '-m', 'first')
      sh(source, 'branch', 'dev')
      const folder = join(root, 'clone')
      sh(root, 'clone', '-q', '--', source, folder)
      return { folder, check: { ...spec, folder, remotes: [{ name: 'origin', url: source }], branch: 'dev' } }
    }

    it('switches a clean checkout onto the main branch, tracking the remote one', async () => {
      const { folder, check } = cloneOnMain()
      expect(await checkFolderStep(depsOf(runGit), 'branch', check)).toBeNull()
      expect(sh(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('dev')
      expect(sh(folder, 'rev-parse', '--abbrev-ref', 'dev@{upstream}')).toBe('origin/dev')
    })

    it('refuses a checkout with uncommitted changes and leaves it where it stands', async () => {
      const { folder, check } = cloneOnMain()
      writeFileSync(join(folder, 'readme.md'), 'changed\n')
      expect(await checkFolderStep(depsOf(runGit), 'branch', check)).toMatchObject({ code: 'pool.dirtyBranch', params: { folder, branch: 'dev', current: 'main' } })
      expect(sh(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    })
  })

  describe('trust', () => {
    let root: string | undefined
    afterEach(() => {
      if (root !== undefined) rmSync(root, { recursive: true, force: true })
      root = undefined
    })

    it('needs a trusted folder only for Claude Code', async () => {
      root = mkdtempSync(join(tmpdir(), 'folder-check-'))
      const folder = realpathSync.native(root)
      const key = folder.replaceAll('\\', '/')
      const trusted = depsOf(gitOf({}), { claudeConfigs: () => [undefined, { projects: { [key]: { hasTrustDialogAccepted: true } } }] })
      expect(await checkFolderStep(trusted, 'trust', { ...spec, folder })).toBeNull()
      const untrusted = depsOf(gitOf({}), { claudeConfigs: () => [{ projects: {} }] })
      expect(await checkFolderStep(untrusted, 'trust', { ...spec, folder })).toMatchObject({ code: 'pool.untrusted' })
      expect(await checkFolderStep(untrusted, 'trust', { ...spec, folder, claude: false })).toBeNull()
    })
  })

  it('packages: waits for an installation, then names what is not ready', async () => {
    let installing = ['huly']
    const waits: number[] = []
    const packages = { ...idle, installingOf: () => installing }
    const wait = async (ms: number) => {
      waits.push(ms)
      installing = []
    }
    expect(await checkFolderStep(depsOf(gitOf({}), { packages, wait }), 'packages', spec)).toBeNull()
    expect(waits).toHaveLength(1)
    const stuck = { ...idle, installingOf: () => ['huly'] }
    expect(await checkFolderStep(depsOf(gitOf({}), { packages: stuck, wait: async () => {}, packagesWaitMs: 0 }), 'packages', spec))
      .toMatchObject({ code: 'pool.packagesInstalling', params: { names: 'huly' } })
    const unready = { ...idle, unready: () => ['github', 'huly'] }
    expect(await checkFolderStep(depsOf(gitOf({}), { packages: unready }), 'packages', spec)).toMatchObject({ code: 'pool.packagesUnready', params: { names: 'github, huly' } })
  })

  it("packages: names the tracker's server no package brings, rather than letting a blocked set pass (BTN-1299)", async () => {
    const packages = { ...idle, trackerMissing: () => 'tasks' }
    expect(await checkFolderStep(depsOf(gitOf({}), { packages }), 'packages', spec)).toMatchObject({ code: 'pool.packagesNoTracker', params: { server: 'tasks' } })
  })

  it('packages: names a stdio server whose command the machine does not have (BTN-994)', async () => {
    const servers = [
      { package: 'files', server: 'files', command: '/opt/example/bin/files-mcp', args: [] },
      { package: 'browser', server: 'playwright', command: 'node', args: ['/x/cli.js'] },
    ]
    const packages = { ...idle, localStdio: () => servers }
    const found = (command: string) => command === 'node'
    expect(await checkFolderStep(depsOf(gitOf({}), { packages, found }), 'packages', spec)).toMatchObject({
      code: 'pool.serverMissing',
      params: { names: 'files/files (/opt/example/bin/files-mcp)' },
    })
    expect(await checkFolderStep(depsOf(gitOf({}), { packages, found: () => true }), 'packages', spec)).toBeNull()
  })

  it('push: a dry run of the main branch onto itself, refused with git\'s answer', async () => {
    const calls: string[][] = []
    const remotes = { [REMOTES]: ok('remote.origin.url https://forge.example.com/team/abc.git\n'), 'rev-parse --verify --quiet refs/remotes/origin/trunk': ok('abc\n') }
    const pushed = gitOf({ ...remotes, 'push --dry-run --porcelain origin refs/remotes/origin/trunk:refs/heads/trunk': ok() }, calls)
    expect(await checkFolderStep(depsOf(pushed), 'push', spec)).toBeNull()
    expect(calls.at(-1)).toEqual(['push', '--dry-run', '--porcelain', 'origin', 'refs/remotes/origin/trunk:refs/heads/trunk'])
    const refused = gitOf({ [REMOTES]: remotes[REMOTES]!, 'push --dry-run --porcelain origin refs/heads/trunk:refs/heads/trunk': { code: 128, out: 'denied\n' } })
    expect(await checkFolderStep(depsOf(refused), 'push', spec)).toMatchObject({ code: 'pool.noPush', params: { remote: 'https://forge.example.com/team/abc.git' }, detail: 'denied' })
  })

  it('push: a remote branch gone ahead of the folder is a refusal by history, not of the right (BTN-1513)', async () => {
    const remotes = { [REMOTES]: ok('remote.origin.url https://forge.example.com/team/abc.git\n'), 'rev-parse --verify --quiet refs/remotes/origin/trunk': ok('abc\n') }
    const answer = (reason: string): GitResult => ({
      code: 1,
      out: `To https://forge.example.com/team/abc.git\n!\trefs/remotes/origin/trunk:refs/heads/trunk\t[rejected] (${reason})\nDone\nerror: failed to push some refs to 'https://forge.example.com/team/abc.git'`,
    })
    const key = 'push --dry-run --porcelain origin refs/remotes/origin/trunk:refs/heads/trunk'
    expect(await checkFolderStep(depsOf(gitOf({ ...remotes, [key]: answer('fetch first') })), 'push', spec)).toBeNull()
    expect(await checkFolderStep(depsOf(gitOf({ ...remotes, [key]: answer('non-fast-forward') })), 'push', spec)).toBeNull()
    const declined: GitResult = { code: 1, out: 'To https://forge.example.com/team/abc.git\n!\trefs/remotes/origin/trunk:refs/heads/trunk\t[remote rejected] (protected branch hook declined)\nDone' }
    expect(await checkFolderStep(depsOf(gitOf({ ...remotes, [key]: declined })), 'push', spec)).toMatchObject({ code: 'pool.noPush' })
  })
})

describe('cloneTarget', () => {
  it('takes an absent or empty folder only', () => {
    const root = mkdtempSync(join(tmpdir(), 'clone-target-'))
    try {
      expect(() => cloneTarget(join(root, 'absent'))).not.toThrow()
      mkdirSync(join(root, 'empty'))
      expect(() => cloneTarget(join(root, 'empty'))).not.toThrow()
      writeFileSync(join(root, 'empty', 'file'), 'x')
      expect(() => cloneTarget(join(root, 'empty'))).toThrow(NoticeError)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('probeFolder', () => {
  const remotes = [HUB_REMOTE]

  it('free: absent or empty; a clone of the remote; anything else refused with what to do (BTN-1297)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'probe-folder-'))
    try {
      expect(await probeFolder(gitOf({}), join(root, 'absent'), remotes)).toEqual({ state: 'free' })
      mkdirSync(join(root, 'empty'))
      expect(await probeFolder(gitOf({}), join(root, 'empty'), remotes)).toEqual({ state: 'free' })
      const filled = join(root, 'filled')
      mkdirSync(filled)
      writeFileSync(join(filled, 'file'), 'x')
      expect(await probeFolder(gitOf({}), filled, remotes)).toEqual({ state: 'taken', notice: { code: 'pool.folderNotEmpty', params: { folder: filled } } })
      const repo = { 'rev-parse --is-inside-work-tree': ok('true\n') }
      const same = gitOf({ ...repo, [REMOTES]: ok('remote.origin.url git@forge.example.com:team/abc\n') })
      expect(await probeFolder(same, filled, remotes)).toEqual({ state: 'clone' })
      const other = gitOf({ ...repo, [REMOTES]: ok('remote.origin.url https://forge.example.com/team/other.git\n') })
      expect(await probeFolder(other, filled, remotes)).toEqual({ state: 'taken', notice: { code: 'pool.foreignRepo', params: { folder: filled, remote: HUB_REMOTE.url } } })
      expect(await probeFolder(async () => ({ code: 1, out: '', missing: true }), filled, remotes)).toMatchObject({ state: 'taken', notice: { code: 'pool.noGit' } })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("a clone short of the hub's remotes names them, a local one this machine lacks left out (BTN-1806)", async () => {
    const root = mkdtempSync(join(tmpdir(), 'probe-folder-'))
    try {
      const filled = join(root, 'filled')
      mkdirSync(filled)
      writeFileSync(join(filled, 'file'), 'x')
      const near = join(root, 'near.git')
      mkdirSync(near)
      const github = { name: 'github', url: 'https://github.example.com/team/abc.git' }
      const local = { name: 'local', url: near }
      const hub = [HUB_REMOTE, github, local, { name: 'gone', url: join(root, 'gone.git') }]
      const repo = { 'rev-parse --is-inside-work-tree': ok('true\n') }
      const short = gitOf({ ...repo, [REMOTES]: ok('remote.origin.url git@forge.example.com:team/abc\n') })
      expect(await probeFolder(short, filled, hub)).toEqual({
        state: 'clone',
        notice: { code: 'pool.remotesMissing', params: { folder: filled, names: 'github, local' } },
        missing: [github, local],
      })
      const whole = gitOf({ ...repo, [REMOTES]: ok(`remote.origin.url ${HUB_REMOTE.url}\nremote.mirror.url http://github.example.com/team/abc\nremote.near.url ${near}\n`) })
      expect(await probeFolder(whole, filled, hub)).toEqual({ state: 'clone' })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('completeRemotes', () => {
  const github = { name: 'github', url: 'https://github.example.com/team/abc.git' }
  const repo = { 'rev-parse --is-inside-work-tree': ok('true\n'), [REMOTES]: ok(`remote.origin.url ${HUB_REMOTE.url}\n`) }

  it("adds the hub's missing remotes by their names; one git refuses fails with its name; a folder not the project's is refused (BTN-1806)", async () => {
    const root = mkdtempSync(join(tmpdir(), 'complete-remotes-'))
    try {
      const folder = join(root, 'abc')
      mkdirSync(folder)
      writeFileSync(join(folder, 'file'), 'x')
      const calls: string[][] = []
      await completeRemotes(gitOf({ ...repo, [`remote add -- github ${github.url}`]: ok() }, calls), folder, [HUB_REMOTE, github])
      expect(calls.filter((args) => args[0] === 'remote')).toEqual([['remote', 'add', '--', 'github', github.url]])
      const taken = gitOf({ ...repo, [`remote add -- github ${github.url}`]: { code: 3, out: 'error: remote github already exists.\n' } })
      await expect(completeRemotes(taken, folder, [HUB_REMOTE, github])).rejects.toMatchObject({
        notice: { code: 'pool.remotesRefused', params: { folder, names: 'github' }, detail: 'github: error: remote github already exists.' },
      })
      const other = gitOf({ ...repo, [REMOTES]: ok('remote.origin.url https://forge.example.com/team/other.git\n') })
      await expect(completeRemotes(other, folder, [HUB_REMOTE])).rejects.toMatchObject({ notice: { code: 'pool.foreignRepo' } })
      await expect(completeRemotes(gitOf({}), join(root, 'absent'), [HUB_REMOTE])).rejects.toMatchObject({ notice: { code: 'pool.notRepository' } })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('with no repository on the hub, a clone with a remote is taken as it is, with a note; no remote list is ever blank (BTN-1554)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'probe-folder-'))
    try {
      const filled = join(root, 'filled')
      mkdirSync(filled)
      writeFileSync(join(filled, 'file'), 'x')
      const repo = { 'rev-parse --is-inside-work-tree': ok('true\n') }
      const any = gitOf({ ...repo, [REMOTES]: ok('remote.origin.url https://forge.example.com/team/other.git\n') })
      expect(await probeFolder(any, filled, null)).toEqual({ state: 'clone', notice: { code: 'pool.hubNoRepositoryTaken', params: { folder: filled } } })
      expect(await probeFolder(gitOf(repo), filled, null)).toEqual({ state: 'taken', notice: { code: 'pool.folderNoRemote', params: { folder: filled } } })
      expect(await probeFolder(gitOf({}), join(root, 'absent'), null)).toEqual({ state: 'free' })
      expect(await probeFolder(any, filled, [])).toEqual({ state: 'taken', notice: { code: 'pool.hubNoRemote', params: {} } })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('throwOf', () => {
  it('throws a refusal and passes null', () => {
    expect(() => throwOf(null)).not.toThrow()
    expect(() => throwOf({ code: 'pool.noGit', params: {} })).toThrow(NoticeError)
  })
})
