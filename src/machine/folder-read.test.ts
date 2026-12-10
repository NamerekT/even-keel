import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run.js'
import type { Git } from '../git/types.js'
import type { ProjectDraft } from '../projects/state.js'
import { REAL_FOLDERS } from '../projects/folder.js'
import { initFolder, readFolder, type FolderReadDeps } from './folder-read.js'

const draft: ProjectDraft = { repo: '', branch: '', key: 'SOLO', name: '', tracker: 'fake', trackerProject: '', profile: null, slot: 0, milestones: [], provider: null }
const git: Git = (cwd, args) => runGit(cwd, ['-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', ...args])

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'folder-read-')))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const deps = (configs: unknown[] = []): FolderReadDeps => ({ git, platform: process.platform, folders: REAL_FOLDERS, claudeConfigs: () => configs })

describe('the main machine reads and makes the folder of a project (BTN-2091)', () => {
  it("reads a new folder's path as one to make, and an address as a clone into its folder of projects", async () => {
    const read = await readFolder(deps(), { draft: { ...draft, target: join(root, 'solo') }, root, taken: [] })
    expect(read).toMatchObject({ source: 'new', remote: null, platform: process.platform, trusted: null, repo: { root: join(root, 'solo'), notice: null } })
    const cloned = await readFolder(
      { ...deps(), readRemote: async () => ({ head: 'main', branches: ['main'] }) },
      { draft: { ...draft, target: 'https://forge.example.com/team/abc.git' }, root, taken: [] },
    )
    expect(cloned).toMatchObject({ source: 'clone', remote: 'https://forge.example.com/team/abc.git', repo: { root: join(root, 'abc'), notice: null } })
  })

  it('reads a repository there with its origin, and refuses a folder a project of the hub has', async () => {
    const folder = join(root, 'abc')
    await initFolder(git, folder, 'trunk')
    await git(folder, ['remote', 'add', 'origin', 'https://forge.example.com/team/abc.git'])
    const read = await readFolder(deps(), { draft: { ...draft, target: folder }, root, taken: [] })
    expect(read).toMatchObject({ source: 'existing', remote: 'https://forge.example.com/team/abc.git', trusted: false, repo: { root: folder, current: 'trunk', notice: null } })

    const taken = await readFolder(deps(), { draft: { ...draft, target: folder }, root, taken: [{ project: 'p1', folder }] })
    expect(taken.repo.notice).not.toBeNull()
    expect(taken).toMatchObject({ source: null, remote: null })
  })

  it('makes a new folder a repository with what it holds, and leaves one with commits as it is', async () => {
    const folder = join(root, 'solo')
    mkdirSync(folder)
    writeFileSync(join(folder, 'README.md'), 'hello')
    expect(await initFolder(git, folder, 'trunk')).toBe(true)
    expect((await git(folder, ['symbolic-ref', '--short', 'HEAD'])).out.trim()).toBe('trunk')
    expect((await git(folder, ['ls-files'])).out.trim()).toBe('README.md')
    expect(await initFolder(git, folder, 'trunk')).toBe(false)
    expect((await git(folder, ['rev-list', '--count', 'HEAD'])).out.trim()).toBe('1')
  })
})
