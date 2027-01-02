import { mkdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runGit } from '../../git/run.js'
import { bare, copy, files, git, inBare, logs, read, record, root, syncFixture, write } from './sync.fixture.js'
import { MEMORY_BRANCH, SETTLE_MS, RETRY_MS } from './sync.js'

syncFixture()

describe('MemorySync', { timeout: 120_000 }, () => {
  it('starts a missing folder, pushes its first commit and gives a second copy the same files', async () => {
    const a = copy('a')
    expect((await a.sync.start()).reached).toBe(true)
    expect((await runGit(bare, ['rev-parse', '--verify', '-q', MEMORY_BRANCH])).code).not.toBe(0)
    write(a, 'tone.md', record('tone', 'Short answers'))
    expect(await a.sync.sync()).toMatchObject({ committed: ['tone.md'], reached: true })
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'tone.md'])
    expect(read(a, 'MEMORY.md')).toBe('- [tone](tone.md) — Short answers\n')

    const b = copy('b')
    await b.sync.start()
    expect(files(b)).toEqual(['.gitattributes', 'MEMORY.md', 'tone.md'])
    expect(read(b, '.gitattributes')).toBe('MEMORY.md merge=union\n')
  })

  it('leaves an empty repository to a copy with history, which pushes it as it is (BTN-1674)', async () => {
    const a = copy('a')
    await a.sync.start()
    write(a, 'tone.md', record('tone', 'Short answers'))
    await a.sync.sync()
    write(a, 'style.md', record('style', 'Plain words'))
    await a.sync.sync()
    const history = await git(a.folder, 'log', '--format=%H %cn', MEMORY_BRANCH)
    rmSync(bare, { recursive: true, force: true })
    await git(root, 'init', '-q', '--bare', '-b', MEMORY_BRANCH, bare)

    const hub = copy('hub')
    expect(await hub.sync.start()).toMatchObject({ committed: [], reached: true })
    expect((await runGit(bare, ['rev-parse', '--verify', '-q', MEMORY_BRANCH])).code).not.toBe(0)
    expect((await a.sync.sync()).reached).toBe(true)
    expect(await git(bare, 'log', '--format=%H %cn', MEMORY_BRANCH)).toBe(history)
    expect(await git(a.folder, 'log', '--format=%H %cn', MEMORY_BRANCH)).toBe(history)
    await hub.sync.sync()
    expect(files(hub)).toEqual(['.gitattributes', 'MEMORY.md', 'style.md', 'tone.md'])
    expect(await git(hub.folder, 'log', '--format=%H %cn', MEMORY_BRANCH)).toBe(history)
  })

  it('without the remote keeps the commits and pushes them once it is back', async () => {
    const a = copy('a')
    await a.sync.start()
    const away = join(root, 'away.git')
    renameSync(bare, away)
    write(a, 'one.md', record('one', 'Offline'))
    const offline = await a.sync.sync()
    expect(offline).toMatchObject({ committed: ['one.md'], reached: false })
    expect(logs.some((line) => line.includes('cannot reach its repository'))).toBe(true)
    expect(a.timers.map((timer) => timer.ms)).toEqual([RETRY_MS])
    write(a, 'two.md', record('two', 'Offline too'))
    await a.sync.sync()
    renameSync(away, bare)
    a.timers[0]!.run()
    await a.sync.sync()
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'one.md', 'two.md'])
    expect(a.timers).toEqual([])
  })

  it('rebases only onto a remote that went ahead and pushes only what is ahead of it (BTN-1870)', async () => {
    const a = copy('a')
    await a.sync.start()
    write(a, 'tone.md', record('tone', 'Short answers'))
    await a.sync.sync()
    const b = copy('b')
    await b.sync.start()
    a.commands.length = 0
    expect(await a.sync.sync()).toMatchObject({ reached: true })
    expect(a.commands).toEqual(['add', 'diff', 'fetch', 'rev-list', 'log'])

    write(b, 'tone.md', record('tone', 'Shorter answers'))
    await b.sync.sync()
    a.commands.length = 0
    expect(await a.sync.sync()).toMatchObject({ reached: true })
    expect(a.commands).toEqual(['add', 'diff', 'fetch', 'rev-list', 'merge-base', 'rebase', 'log'])
    expect(read(a, 'tone.md')).toBe(record('tone', 'Shorter answers'))

    write(a, 'style.md', record('style', 'Plain words'))
    a.commands.length = 0
    expect(await a.sync.sync()).toMatchObject({ committed: ['style.md'], reached: true })
    expect(a.commands).toContain('push')
    expect(a.commands).not.toContain('rebase')
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'style.md', 'tone.md'])
  })

  it('lists a renamed record by its new path and a deleted one by its old', async () => {
    const a = copy('a')
    await a.sync.start()
    write(a, 'tone.md', record('tone', 'Short answers'))
    write(a, 'pace.md', record('pace', 'Slow'))
    await a.sync.sync()
    renameSync(join(a.folder, 'tone.md'), join(a.folder, 'voice.md'))
    unlinkSync(join(a.folder, 'pace.md'))
    expect((await a.sync.sync()).committed.sort()).toEqual(['pace.md', 'voice.md'])
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'voice.md'])
  })

  it('puts back its remote once a fetch fails without it', async () => {
    const a = copy('a')
    await a.sync.start()
    await git(a.folder, 'remote', 'remove', 'origin')
    write(a, 'one.md', record('one', 'Later'))
    expect((await a.sync.sync()).reached).toBe(false)
    expect((await a.sync.sync()).reached).toBe(true)
    expect(await inBare()).toContain('one.md')
  })

  it('commits at start what was edited while it was not running', async () => {
    const a = copy('a')
    await a.sync.start()
    a.sync.stop()
    write(a, 'hand.md', record('hand', 'Written by hand'))
    const again = copy('a')
    expect(await again.sync.start()).toMatchObject({ committed: ['hand.md'], reached: true })
    expect(await inBare()).toContain('hand.md')
  })

  it('takes the repository into an empty folder and into a folder of old files, deleting nothing', async () => {
    const a = copy('a')
    await a.sync.start()
    write(a, 'one.md', record('one', 'First'))
    write(a, 'two.md', record('two', 'Second'))
    await a.sync.sync()

    const empty = copy('empty')
    mkdirSync(empty.folder)
    await empty.sync.start()
    expect(files(empty)).toEqual(['.gitattributes', 'MEMORY.md', 'one.md', 'two.md'])
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'one.md', 'two.md'])

    const old = copy('old')
    mkdirSync(old.folder)
    write(old, 'three.md', record('three', 'Third'))
    write(old, 'MEMORY.md', '- [three](three.md) — Third\n')
    expect((await old.sync.start()).reached).toBe(true)
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'one.md', 'three.md', 'two.md'])
    expect(read(old, 'MEMORY.md').split('\n').filter(Boolean).sort()).toEqual([
      '- [one](one.md) — First',
      '- [three](three.md) — Third',
      '- [two](two.md) — Second',
    ])
  })

  it('keeps a file that holds a key out of the commit and its line out of the index', async () => {
    const a = copy('a')
    await a.sync.start()
    write(a, 'keys.md', record('keys', 'Bench keys', `token: ghp_${'a1B2c3D4e5'.repeat(4)}`))
    write(a, 'tone.md', record('tone', 'Short'))
    expect(await a.sync.sync()).toMatchObject({ committed: ['tone.md'], withheld: ['keys.md'], reached: true })
    expect(await inBare()).toEqual(['.gitattributes', 'MEMORY.md', 'tone.md'])
    expect(read(a, 'MEMORY.md')).toBe('- [tone](tone.md) — Short\n')
    expect(logs.filter((line) => line.includes('keys.md is not committed'))).toEqual([expect.stringContaining('GitHub token on line 8')])
    await a.sync.sync()
    expect(logs.filter((line) => line.includes('keys.md is not committed'))).toHaveLength(1)
  })

  it('syncs SETTLE_MS after the last edit', async () => {
    const a = copy('a')
    await a.sync.start()
    write(a, 'one.md', record('one', 'Later'))
    a.sync.touched()
    a.sync.touched()
    expect(a.timers.map((timer) => timer.ms)).toEqual([SETTLE_MS])
    a.timers[0]!.run()
    await a.sync.sync()
    expect(await inBare()).toContain('one.md')
  })

  const preReceive = async (script: string) => {
    const hooks = join(bare, 'hooks')
    mkdirSync(hooks, { recursive: true })
    writeFileSync(join(hooks, 'pre-receive'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    await git(bare, 'config', 'core.hooksPath', hooks.replaceAll('\\', '/'))
  }

  // Another copy's push lands after this one read the remote's refs: the hook moves `main` under the push (BTN-2849).
  it.each(['a remote that has commits', 'a still empty remote'])('pushes again at once when main moved during the push to %s', async (to) => {
    const a = copy('a')
    await a.sync.start()
    if (to === 'a remote that has commits') {
      write(a, 'first.md', record('first', 'Before'))
      await a.sync.sync()
    }
    const b = copy('b')
    await b.sync.start()
    const before = to === 'a remote that has commits' ? await git(bare, 'rev-parse', MEMORY_BRANCH) : null
    write(b, 'theirs.md', record('theirs', 'Theirs'))
    await b.sync.sync()
    await git(bare, 'update-ref', 'refs/heads/theirs', MEMORY_BRANCH)
    if (before === null) await git(bare, 'update-ref', '-d', `refs/heads/${MEMORY_BRANCH}`)
    else await git(bare, 'update-ref', `refs/heads/${MEMORY_BRANCH}`, before)
    // A hook may not update refs inside the push's quarantine.
    await preReceive(`[ -f raced ] && exit 0\ntouch raced\nenv -u GIT_QUARANTINE_PATH git update-ref refs/heads/${MEMORY_BRANCH} refs/heads/theirs`)

    write(a, 'mine.md', record('mine', 'Mine'))
    a.commands.length = 0
    expect(await a.sync.sync()).toMatchObject({ reached: true })
    expect(a.commands.filter((command) => command === 'push')).toHaveLength(2)
    expect(a.timers).toEqual([])
    expect(await inBare()).toEqual(expect.arrayContaining(['mine.md', 'theirs.md']))
  })

  it("does not repeat a push a hook of the remote declined, and logs git's reason", async () => {
    const a = copy('a')
    await a.sync.start()
    await preReceive('exit 1')
    write(a, 'tone.md', record('tone', 'Short'))
    a.commands.length = 0
    expect(await a.sync.sync()).toMatchObject({ reached: false })
    expect(a.commands.filter((command) => command === 'push')).toHaveLength(1)
    expect(a.timers.map((timer) => timer.ms)).toEqual([RETRY_MS])
    expect(logs.filter((line) => line.includes('cannot push'))).toEqual([expect.stringMatching(/the commits stay here: ! \[remote rejected\] .*\(pre-receive hook declined\)$/)])
  })
})
