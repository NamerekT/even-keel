import { describe, expect, it } from 'vitest'
import type { Git, GitResult } from '../git/types.js'
import { checkoutRemotes, localRemotePath, ProjectRemotes, remotePeers, remoteRef, repositoryIds, repositoryRemotes, sameRepository, sharedRemote } from './remotes.js'

describe('remotePeers', () => {
  const ref = (id: string) => ({ id, path: id.split('/').slice(-2).join('/') })
  const view = {
    TSK: [ref('git.example.com/acme/demo')],
    DT: [ref('git.example.com/acme/demo'), ref('github.com/acme/demo')],
    NAM: [ref('github.com/acme/demo')],
    REL: [ref('git.example.com/acme/demo')],
    OTHER: [ref('git.example.com/acme/other')],
    NONE: [],
  }
  const branchOf = (project: string) => (project === 'REL' ? 'release/v1' : 'main')

  it('takes the projects with a remote in common and the same main branch', () => {
    expect(remotePeers(view, branchOf, 'TSK')).toEqual(['DT'])
    expect(remotePeers(view, branchOf, 'DT')).toEqual(['TSK', 'NAM'])
    expect(remotePeers(view, branchOf, 'REL')).toEqual([])
    expect(remotePeers(view, branchOf, 'OTHER')).toEqual([])
    expect(remotePeers(view, branchOf, 'NONE')).toEqual([])
    expect(remotePeers(view, branchOf, 'GONE')).toEqual([])
  })
})

describe('remoteRef', () => {
  const ref = (url: string) => remoteRef(url, 'D:\\work\\app', 'win32')

  it('takes the host and the path of a server remote', () => {
    expect(ref('https://forgejo.example.com/john/app.git')).toEqual({ id: 'forgejo.example.com/john/app', path: 'john/app' })
    expect(ref('git@forgejo.example.com:john/app.git')).toEqual({ id: 'forgejo.example.com/john/app', path: 'john/app' })
    expect(ref('ssh://git@forgejo.example.com:2222/john/app/')).toEqual({ id: 'forgejo.example.com/john/app', path: 'john/app' })
  })

  it('drops credentials, the port and the case', () => {
    expect(ref('https://john:secret@Forgejo.Example.com:3000/John/App.git')).toEqual({ id: 'forgejo.example.com/john/app', path: 'John/App' })
  })

  it('names a server repository by its last two parts', () => {
    expect(ref('http://10.0.0.5:3000/git/john/app.git')).toEqual({ id: '10.0.0.5/git/john/app', path: 'john/app' })
  })

  it('takes a local remote by its resolved path and names it by its folder', () => {
    expect(ref('D:/Backup/app.git')).toEqual({ id: 'd:\\backup\\app.git', path: 'app' })
    expect(ref('D:\\Backup\\app.git\\')).toEqual({ id: 'd:\\backup\\app.git', path: 'app' })
    expect(ref('file:///D:/Backup/app.git')).toEqual({ id: 'd:\\backup\\app.git', path: 'app' })
    expect(ref('../bare/app.git')).toEqual({ id: 'd:\\work\\bare\\app.git', path: 'app' })
    expect(remoteRef('/srv/git/app.git', '/home/john/app', 'linux')).toEqual({ id: '/srv/git/app.git', path: 'app' })
  })

  it('refuses an empty url', () => {
    expect(ref('')).toBeNull()
    expect(ref('https://')).toBeNull()
  })
})

describe('localRemotePath', () => {
  it('resolves a path and a file URL from the checkout, and names no folder for a server', () => {
    expect(localRemotePath('../bare/abc.git', '/home/example/repo', 'linux')).toBe('/home/example/bare/abc.git')
    expect(localRemotePath('file:///srv/git/abc.git', '/home/example/repo', 'linux')).toBe('/srv/git/abc.git')
    expect(localRemotePath('D:/git/abc.git', 'D:\\repo', 'win32')).toBe('D:\\git\\abc.git')
    for (const url of ['git@forge.example.com:team/abc.git', 'https://forge.example.com/team/abc.git', 'ssh://git@forge.example.com:2222/team/abc.git', ' ']) {
      expect(localRemotePath(url, '/home/example/repo', 'linux')).toBeNull()
    }
  })
})

describe('checkoutRemotes', () => {
  it('gives each repository once whatever its remotes are called', async () => {
    const out = 'remote.origin.url https://forgejo.example.com/john/app.git\nremote.forgejo.url git@forgejo.example.com:john/app\nremote.github.url https://github.com/octo-org/app.git\n'
    const refs = await checkoutRemotes(async () => ({ code: 0, out }), 'D:\\work\\app')
    expect(refs).toEqual([
      { id: 'forgejo.example.com/john/app', path: 'john/app' },
      { id: 'github.com/octo-org/app', path: 'octo-org/app' },
    ])
  })

  it('has none when git cannot read the folder', async () => {
    expect(await checkoutRemotes(async () => ({ code: 1, out: '' }), 'D:\\gone')).toEqual([])
  })
})

describe('repositoryRemotes', () => {
  const repository = (remotes: GitResult): Git => async (_cwd, args) => (args[0] === 'rev-parse' ? { code: 0, out: 'true\n' } : remotes)

  it('tells a repository with no remote from no repository at all (BTN-1554)', async () => {
    expect(await repositoryRemotes(repository({ code: 0, out: 'remote.origin.url https://forge.example.com/team/app.git\n' }), 'D:\\work\\app')).toEqual([
      { name: 'origin', url: 'https://forge.example.com/team/app.git' },
    ])
    expect(await repositoryRemotes(repository({ code: 1, out: '' }), 'D:\\work\\app')).toEqual([])
    expect(await repositoryRemotes(async () => ({ code: 128, out: 'fatal: not a git repository' }), 'D:\\gone')).toBeNull()
  })
})

describe('sameRepository', () => {
  const ids = (repo: string, ...urls: string[]) =>
    repositoryIds(urls.map((url) => remoteRef(url, repo, 'win32')!), repo, 'win32')

  it('takes a remote in common, however each checkout names it', () => {
    expect(sameRepository(ids('D:\\work\\app', 'https://github.com/octo-org/app.git'), ids('D:\\work\\app-release', 'git@github.com:Octo-Org/app'))).toBe(true)
  })

  it('takes a clone of the other checkout, either way round', () => {
    const main = ids('D:\\work\\app')
    const clone = ids('D:\\work\\app-release', '../App')
    expect(sameRepository(clone, main)).toBe(true)
    expect(sameRepository(main, clone)).toBe(true)
  })

  it('refuses checkouts of other repositories', () => {
    expect(sameRepository(ids('D:\\work\\app', 'https://github.com/octo-org/app.git'), ids('D:\\work\\shop', 'https://github.com/octo-org/shop.git'))).toBe(false)
    expect(sameRepository(ids('D:\\work\\app'), ids('D:\\work\\shop'))).toBe(false)
  })
})

describe('sharedRemote', () => {
  const release = [remoteRef('git@github.com:Octo-Org/app', 'D:\\work\\app-release', 'win32')!]

  it('names the remote of the checkout that points at a repository of the other one, however each names it', () => {
    const remotes = [
      { name: 'mirror', url: 'https://git.example.com/octo-org/app-old.git' },
      { name: 'origin', url: 'https://github.com/octo-org/app.git' },
    ]
    expect(sharedRemote(remotes, 'D:\\work\\app', release, 'win32')).toBe('origin')
  })

  it('names none when no remote is shared', () => {
    expect(sharedRemote([{ name: 'origin', url: 'https://github.com/octo-org/shop.git' }], 'D:\\work\\shop', release, 'win32')).toBeNull()
    expect(sharedRemote([], 'D:\\work\\app', release, 'win32')).toBeNull()
  })
})

describe('ProjectRemotes', () => {
  it('keeps what makes each project one repository with another', async () => {
    const remotes = new ProjectRemotes(async () => ({ code: 0, out: 'remote.origin.url https://github.com/octo-org/app.git\n' }))
    await remotes.apply({ ABC: 'D:\\work\\app' })
    expect(remotes.repositories.ABC).toEqual(repositoryIds([{ id: 'github.com/octo-org/app', path: 'octo-org/app' }], 'D:\\work\\app'))
  })

  it('keeps the remotes of each project by name and address, and tells a remote added by hand', async () => {
    let out = ''
    const remotes = new ProjectRemotes(async () => ({ code: 0, out }))
    expect(remotes.urls.ABC).toBeUndefined()
    await remotes.apply({ ABC: 'D:\\work\\app' })
    expect(remotes.urls.ABC).toEqual([])

    out = 'remote.origin.url https://github.com/octo-org/app.git\n'
    expect(await remotes.apply({ ABC: 'D:\\work\\app' })).toBe(true)
    expect(remotes.urls.ABC).toEqual([{ name: 'origin', url: 'https://github.com/octo-org/app.git' }])
    expect(await remotes.apply({ ABC: 'D:\\work\\app' })).toBe(false)
  })

  it('settles once every read under way has kept its remotes, and at once with none (BTN-1551)', async () => {
    let answer = (_: { code: number; out: string }) => {}
    let asked = () => {}
    const asking = new Promise<void>((resolve) => (asked = resolve))
    const remotes = new ProjectRemotes(() => {
      asked()
      return new Promise((resolve) => (answer = resolve))
    })
    await remotes.settled()
    void remotes.apply({ ABC: 'D:\\work\\app' })
    let settled = false
    const waiting = remotes.settled().then(() => (settled = true))
    await asking
    await new Promise((resolve) => setImmediate(resolve))
    expect(settled).toBe(false)
    answer({ code: 0, out: 'remote.origin.url https://github.com/octo-org/app.git\n' })
    await waiting
    expect(remotes.urls.ABC).toEqual([{ name: 'origin', url: 'https://github.com/octo-org/app.git' }])
  })
})
