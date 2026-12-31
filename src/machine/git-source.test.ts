import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runRemoteGit } from '../git/remote-run.js'
import { runGit } from '../git/run.js'
import { checkAddress, readSource, sendFolder, shownAddress, type SourceSpec } from './git-source.js'

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, LANG: 'C', LC_ALL: 'C' } }).trim()

let root: string | undefined
afterEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  root = undefined
})

function commit(folder: string, file: string): string {
  writeFileSync(join(folder, file), `${file}\n`)
  sh(folder, 'add', '.')
  sh(folder, '-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-q', '-m', file)
  return sh(folder, 'rev-parse', 'HEAD')
}

/** A project folder on the branch trunk, and an empty repository to send it to; no hooks of the machine run in either. */
function project(): { folder: string; server: string; spec: SourceSpec } {
  root = mkdtempSync(join(tmpdir(), 'git-source-'))
  const folder = join(root, 'work')
  const server = join(root, 'server.git')
  mkdirSync(folder)
  sh(folder, 'init', '-q', '-b', 'trunk')
  sh(folder, 'config', 'core.hooksPath', join(root, 'no-hooks'))
  commit(folder, 'readme.md')
  bare(server)
  return { folder, server, spec: { project: 'p1', folder, branch: 'trunk' } }
}

function bare(path: string): void {
  mkdirSync(path)
  sh(path, 'init', '-q', '--bare', '-b', 'trunk')
  sh(path, 'config', 'core.hooksPath', join(path, 'hooks'))
}

/** Another repository's history, pushed into `server`. */
function fill(server: string): void {
  const other = join(root!, 'other')
  mkdirSync(other)
  sh(other, 'init', '-q', '-b', 'trunk')
  sh(other, 'config', 'core.hooksPath', join(root!, 'no-hooks'))
  commit(other, 'other.md')
  sh(other, 'push', '-q', server, 'trunk')
}

const remotesIn = (folder: string) => sh(folder, 'remote')
const headOf = (server: string) => sh(server, 'rev-parse', 'refs/heads/trunk')

describe('readSource', () => {
  it('has no remote, then one without the branch, then one with it', async () => {
    const { folder, server, spec } = project()
    expect(await readSource(runGit, spec)).toEqual({ remotes: [] })
    sh(folder, 'remote', 'add', 'origin', server)
    expect(await readSource(runGit, spec)).toEqual({ remotes: [{ name: 'origin', url: server }], published: false })
    sh(folder, 'push', '-q', 'origin', 'trunk')
    expect((await readSource(runGit, spec)).published).toBe(true)
  })

  it('says nothing of the branch where the remote was not reached', async () => {
    const { folder, spec } = project()
    sh(folder, 'remote', 'add', 'origin', join(root!, 'missing.git'))
    expect(await readSource(runGit, spec)).not.toHaveProperty('published')
  })
})

describe('checkAddress', () => {
  const check = (spec: SourceSpec, url: string) => checkAddress(runGit, runRemoteGit, spec, url)

  it('tells an empty repository, a taken one, one not reached and a text that is no address', async () => {
    const { server, spec } = project()
    expect(await check(spec, server)).toBe('empty')
    fill(server)
    expect(await check(spec, server)).toBe('taken')
    expect(await check(spec, join(root!, 'missing.git'))).toBe('denied')
    expect(await check(spec, 'not an address')).toBe('invalid')
  })

  it('takes a repository holding this project\'s own branch, an earlier send, as empty', async () => {
    const { folder, server, spec } = project()
    sh(folder, 'push', '-q', server, 'trunk')
    commit(folder, 'later.md')
    expect(await check(spec, server)).toBe('empty')
  })
})

describe('sendFolder', () => {
  const send = (spec: SourceSpec, url?: string) => sendFolder(runGit, runRemoteGit, url === undefined ? spec : { ...spec, url })

  it('adds origin and sends the main branch, and a repeat after that passes', async () => {
    const { folder, server, spec } = project()
    await send(spec, server)
    expect(remotesIn(folder)).toBe('origin')
    expect(headOf(server)).toBe(sh(folder, 'rev-parse', 'trunk'))
    expect(sh(folder, 'rev-parse', '--abbrev-ref', 'trunk@{upstream}')).toBe('origin/trunk')
    await send(spec, server)
    expect(remotesIn(folder)).toBe('origin')
  })

  it('refuses a repository with something in it and adds no remote', async () => {
    const { folder, server, spec } = project()
    fill(server)
    await expect(send(spec, server)).rejects.toMatchObject({ notice: { code: 'pool.addressTaken' } })
    expect(remotesIn(folder)).toBe('')
  })

  it('takes away the remote it added when the push is refused', async () => {
    const { folder, server, spec } = project()
    const hook = join(server, 'hooks', 'pre-receive')
    writeFileSync(hook, '#!/bin/sh\necho "no pushes here" >&2\nexit 1\n')
    chmodSync(hook, 0o755)
    await expect(send(spec, server)).rejects.toMatchObject({ notice: { code: 'pool.sendFailed' } })
    expect(remotesIn(folder)).toBe('')
  })

  it('sends to the remote the folder has where the branch is not there yet', async () => {
    const { folder, server, spec } = project()
    sh(folder, 'remote', 'add', 'upstream', server)
    await send(spec)
    expect(headOf(server)).toBe(sh(folder, 'rev-parse', 'trunk'))
    await send(spec)
  })

  it('refuses a folder without the main branch, or without a remote and an address', async () => {
    const { server, spec } = project()
    await expect(send({ ...spec, branch: 'release' }, server)).rejects.toMatchObject({ notice: { code: 'pool.noBranch' } })
    await expect(send(spec)).rejects.toMatchObject({ notice: { code: 'pool.hubNoRemote' } })
  })
})

it('shows an address without the secret in it', () => {
  expect(shownAddress('https://user:token@example.com/team/abc.git')).toBe('https://example.com/team/abc.git')
  expect(shownAddress('git@example.com:team/abc.git')).toBe('git@example.com:team/abc.git')
  expect(shownAddress('ssh://git@example.com:2222/team/abc.git')).toBe('ssh://git@example.com:2222/team/abc.git')
})
