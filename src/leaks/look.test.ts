import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { linkType, sharedMemory } from '../account/share.js'
import { runGit } from '../git/run.js'
import { fileAskOf, fileAskParams, type LeakFileAsk, type LeakFileText } from './file-model.js'
import { around, readLeakFile, shownSettings, startPlace, type LookPlaces } from './look.js'

// BTN-2523: a machine shows a file of a finding, and nothing else of its disk.

const code = (count: number) => `\n\nexport function big() {\n${Array.from({ length: count }, (_, at) => `  run(${at})`).join('\n')}\n}\n`

describe('readLeakFile', { timeout: 30_000 }, () => {
  let root: string
  let places: LookPlaces
  const write = (file: string, text: string | Buffer) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  const read = (ask: LeakFileAsk, over: Partial<LookPlaces> = {}, started: string[] = []) => readLeakFile({ ...places, ...over }, ask, 1, 800, async () => started)

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'leaks-look-'))
    const repo = join(root, 'repo')
    const globalDir = join(root, 'home', '.claude')
    places = { repo, branch: 'trunk', git: runGit, globalDir, homes: [globalDir], plain: false }
    mkdirSync(globalDir, { recursive: true })
    mkdirSync(repo)
    const git = async (...args: string[]) => {
      const result = await runGit(repo, args)
      if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed (${result.code}): ${result.out}`)
      return result.out
    }
    await git('init', '-q', '-b', 'trunk')
    write(join(repo, 'src/big.ts'), code(900))
    write(join(repo, 'src/small.ts'), code(10))
    write(join(repo, 'src/odd.ts'), Buffer.from([1, 0, 2, 3]))
    write(join(repo, 'data.json'), '{"key":"value"}\n')
    write(join(repo, 'CLAUDE.md'), '# Rules\nshort\n## Long part\nlong long long\n')
    write(join(repo, '.claude/settings.json'), JSON.stringify({ env: { SHOP_KEY: 'sk-1' }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node a.mjs' }] }] } }))
    await git('add', '-A')
    const target = await git('rev-parse', ':data.json')
    await git('update-index', '--add', '--cacheinfo', `120000,${target},src/link.ts`)
    await git('-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', 'files')
    write(join(repo, 'src/big.ts'), 'uncommitted')
    write(join(globalDir, 'CLAUDE.md'), '# Mine\nx\n')
    const memory = sharedMemory(globalDir, repo)
    write(join(root, 'secrets/key.md'), 'a secret')
    write(join(memory, 'MEMORY.md'), '- [One](one.md) — a record\n- [Out](away/key.md) — a link out\n- [Up](../../secrets/key.md) — up\n- [Gone](gone.md) — no file\n')
    write(join(memory, 'one.md'), 'the record')
    write(join(memory, 'unlisted.md'), 'nobody links here')
    symlinkSync(join(root, 'secrets'), join(memory, 'away'), linkType(process.platform))
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it("reads a big file from the project's branch with its declarations, its first blank lines kept", async () => {
    expect(await read({ kind: 'code', path: 'src/big.ts' })).toMatchObject({ state: 'ok', look: 'code', lines: 904, measure: 'lines', from: 1, whole: true, pieces: [{ name: 'big', line: 3, lines: 902 }] })
    const { text } = (await read({ kind: 'code', path: 'src/big.ts' })) as LeakFileText
    expect(text.split('\n').slice(0, 4)).toEqual(['', '', 'export function big() {', '  run(0)'])
  })

  it('reads the rules by their sections and the index by its records', async () => {
    expect(await read({ kind: 'instructions', level: 'project', name: 'CLAUDE.md' })).toMatchObject({ look: 'markdown', measure: 'bytes', pieces: [{ name: 'Long part', line: 3 }, { name: 'Rules', line: 1 }] })
    expect(await read({ kind: 'instructions', level: 'user', name: 'CLAUDE.md' })).toMatchObject({ text: '# Mine\nx' })
    const index = (await read({ kind: 'instructions', level: 'memory', name: 'MEMORY.md' })) as LeakFileText
    expect(index.look).toBe('index')
    expect(index.pieces?.map((piece) => [piece.name, piece.file])).toEqual(expect.arrayContaining([['One', 'one.md'], ['Up', undefined]]))
    expect(await read({ kind: 'memory', name: 'one.md' })).toMatchObject({ state: 'ok', text: 'the record' })
  })

  it('hides the env of the settings', async () => {
    const { text } = (await read({ kind: 'settings', level: 'project' })) as LeakFileText
    expect(text).toContain('"command": "node a.mjs"')
    expect(text).not.toMatch(/sk-1|SHOP_KEY/)
  })

  it('refuses what no finding names: another file, a short one, a way out of the folder', async () => {
    for (const path of ['data.json', '../secrets/key.ts', '/etc/a.ts', 'C:/a.ts', 'src/../src/big.ts', 'src\\big.ts', '.git/config']) expect(await read({ kind: 'code', path }), path).toBeNull()
    expect(await read({ kind: 'code', path: 'src/small.ts' })).toEqual({ state: 'gone' })
    for (const name of ['unlisted.md', '../../secrets/key.md', 'MEMORY.md']) expect(await read({ kind: 'memory', name }), name).toBeNull()
    expect(await read({ kind: 'instructions', level: 'project', name: 'data.json' })).toBeNull()
    expect(await read({ kind: 'instructions', level: 'user', name: 'settings.json' })).toBeNull()
  })

  it('does not follow a link out of the folder, in the branch or on the disk', async () => {
    expect(await read({ kind: 'code', path: 'src/link.ts' })).toEqual({ state: 'outside' })
    expect(await read({ kind: 'memory', name: 'away/key.md' })).toEqual({ state: 'outside' })
  })

  it('says of a file that is gone or binary', async () => {
    expect(await read({ kind: 'memory', name: 'gone.md' })).toEqual({ state: 'gone' })
    expect(await read({ kind: 'code', path: 'src/never.ts' })).toEqual({ state: 'gone' })
    expect(await read({ kind: 'code', path: 'src/odd.ts' })).toEqual({ state: 'binary', bytes: 4 })
  })

  it('reads the folder itself in a project without git', async () => {
    expect(await read({ kind: 'settings', level: 'project' }, { plain: true })).toMatchObject({ state: 'ok', look: 'settings' })
    expect(await read({ kind: 'code', path: 'src/big.ts' }, { plain: true })).toEqual({ state: 'gone' })
  })

  it("opens a start's instruction file only when a session began with it, a gone worktree's from the branch", async () => {
    const path = join(places.repo, '.claude', 'worktrees', 'abc-1', 'CLAUDE.md')
    expect(await read({ kind: 'start', path }, {}, [path])).toMatchObject({ state: 'ok', name: 'CLAUDE.md', look: 'markdown' })
    expect(await read({ kind: 'start', path })).toBeNull()
    const secret = join(root, 'secrets', 'key.md')
    expect(await read({ kind: 'start', path: secret }, {}, [secret])).toBeNull()
  })

  it("knows the user's files, their rules and the memory by a session's own paths", () => {
    const home = places.globalDir
    expect(startPlace(places, join(home, 'CLAUDE.md'))?.place).toMatchObject({ in: 'disk', name: 'CLAUDE.md' })
    expect(startPlace(places, join(home, 'rules', 'git.md'))?.name).toBe('rules/git.md')
    expect(startPlace(places, join(sharedMemory(home, places.repo), 'MEMORY.md'))?.look).toBe('index')
    expect(startPlace(places, join(home, '.credentials.json'))).toBeNull()
    expect(startPlace(places, join(places.repo, 'CLAUDE.local.md'))).toBeNull()
  })
})

describe('shownSettings', () => {
  it('drops the guard, the env, the headers and values named as keys', () => {
    const shown = shownSettings(JSON.stringify({ env: { A: 'one' }, model: 'opus', awsAuthToken: 'two', hooks: { Stop: [{ hooks: [{ type: 'http', url: 'https://example.com', headers: { Authorization: 'three' } }, { type: 'command', command: 'node x --even-keel-account-settings y' }] }] } }))!
    expect(shown).toContain('"model": "opus"')
    expect(shown).not.toMatch(/one|two|three|even-keel-account-settings/)
  })

  it('shows nothing of what is no JSON', () => {
    expect(shownSettings('{ env: TOKEN')).toBeNull()
  })
})

describe('around', () => {
  const lines = Array.from({ length: 100 }, (_, at) => `line ${at + 1}`)

  it('sends a short text whole', () => {
    expect(around(lines, 50)).toMatchObject({ from: 1, whole: true })
  })

  it('sends the lines around the one asked for out of a long text', () => {
    const cut = around(lines, 50, 200)
    expect(cut).toMatchObject({ from: 30, whole: false })
    expect(cut.text.length).toBeLessThanOrEqual(200)
    expect(cut.text).toContain('line 50')
    expect(around(['x'.repeat(500)], 1, 200)).toEqual({ text: 'x'.repeat(200), from: 1, whole: false })
  })
})

describe('fileAskOf', () => {
  it('reads back every kind of ask and nothing else', () => {
    const asks: LeakFileAsk[] = [{ kind: 'code', path: 'a.ts' }, { kind: 'instructions', level: 'user', name: 'CLAUDE.md' }, { kind: 'memory', name: 'a.md' }, { kind: 'settings', level: 'project' }, { kind: 'start', path: 'C:\\a\\CLAUDE.md' }]
    for (const ask of asks) expect(fileAskOf(new URLSearchParams(fileAskParams(ask)))).toEqual(ask)
    for (const query of ['', 'kind=code', 'kind=disk&path=a', 'kind=settings&level=local', 'kind=memory']) expect(fileAskOf(new URLSearchParams(query)), query).toBeNull()
  })
})
