import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../../git/run.js'
import { agentSkillsDir } from '../../account/agent-skills.js'
import { ConfigCopy, watchGlobal } from './config-copy.js'
import { pendingConflicts } from './conflicts.js'
import { quietGit } from './quiet-git.fixture.js'
import { MEMORY_BRANCH } from './sync.js'

quietGit()

let root: string
let bare: string

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'even-keel-config-copy-'))
  bare = join(root, 'config.git')
  const made = await runGit(root, ['init', '-q', '--bare', '-b', MEMORY_BRANCH, bare])
  if (made.code !== 0) throw new Error(made.out)
})

afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

function machine(name: string) {
  const globalDir = join(root, name, '.claude')
  mkdirSync(globalDir, { recursive: true })
  const switched = { apart: false }
  const copy = new ConfigCopy({ globalDir, remote: bare, author: name, log: () => {}, schedule: () => () => {}, watch: () => () => {}, apart: () => switched.apart })
  return { globalDir, copy, agents: agentSkillsDir(globalDir), switched }
}

type Machine = ReturnType<typeof machine>
const live = (at: Machine, file: string) => readFileSync(join(at.globalDir, file), 'utf8')
const setLive = (at: Machine, file: string, text: string, ago = 0) => {
  const path = join(at.globalDir, file)
  writeFileSync(path, text)
  const time = new Date(Date.now() - ago)
  utimesSync(path, time, time)
}
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

describe('"Own configuration" of a machine (BTN-1745)', { timeout: 120_000 }, () => {
  /** `a` and `b` share one CLAUDE.md and settings.json, then `b` keeps its own. */
  async function joined(): Promise<[Machine, Machine]> {
    const a = machine('a')
    setLive(a, 'CLAUDE.md', '# Rules\n')
    setLive(a, 'settings.json', json({ model: 'opus' }))
    await a.copy.start()
    const b = machine('b')
    await b.copy.start()
    expect(live(b, 'CLAUDE.md')).toBe('# Rules\n')
    b.switched.apart = true
    await b.copy.syncNow()
    return [a, b]
  }

  it("keeps the machine's CLAUDE.md and settings.json out of the network both ways, while a skill still comes", async () => {
    const [a, b] = await joined()
    setLive(a, 'CLAUDE.md', '# Rules of the network\n')
    setLive(a, 'settings.json', json({ model: 'sonnet' }))
    mkdirSync(join(a.copy.folder, 'skills', 'review'), { recursive: true })
    writeFileSync(join(a.copy.folder, 'skills', 'review', 'SKILL.md'), '# Review\n')
    await a.copy.syncNow()
    await b.copy.syncNow()
    expect(live(b, 'CLAUDE.md')).toBe('# Rules\n')
    expect(JSON.parse(live(b, 'settings.json'))).toEqual({ model: 'opus' })
    expect(existsSync(join(b.globalDir, 'skills', 'review', 'SKILL.md'))).toBe(true)

    setLive(b, 'CLAUDE.md', '# Rules of the server\n')
    setLive(b, 'settings.json', json({ model: 'haiku', env: { HOME_ONLY: '1' } }))
    await b.copy.syncNow()
    await a.copy.syncNow()
    expect(live(a, 'CLAUDE.md')).toBe('# Rules of the network\n')
    expect(JSON.parse(live(a, 'settings.json'))).toEqual({ model: 'sonnet' })
    expect(live(b, 'CLAUDE.md')).toBe('# Rules of the server\n')
    expect(a.copy.conflicts()).toEqual([])
    a.copy.stop()
    b.copy.stop()
  })

  it('keeps syncing the rules of ~/.claude both ways, taken into the store at the start (EKR-227)', async () => {
    const a = machine('a')
    mkdirSync(join(a.globalDir, 'rules'))
    setLive(a, 'rules/style.md', 'Style of a\n')
    await a.copy.start()
    const b = machine('b')
    b.switched.apart = true
    mkdirSync(join(b.globalDir, 'rules'))
    setLive(b, 'rules/tests.md', 'Tests of b\n')
    await b.copy.start()
    await a.copy.syncNow()
    expect(live(b, 'rules/style.md')).toBe('Style of a\n')
    expect(live(a, 'rules/tests.md')).toBe('Tests of b\n')
    a.copy.stop()
    b.copy.stop()
  })

  it('turned off, meets the network with files that differ as a conflict, never a silent overwrite', async () => {
    const [a, b] = await joined()
    setLive(a, 'settings.json', json({ model: 'sonnet' }), 60_000)
    await a.copy.syncNow()
    setLive(b, 'CLAUDE.md', '# Rules of the server\n')
    setLive(b, 'settings.json', json({ model: 'haiku' }))
    await b.copy.syncNow()
    b.switched.apart = false
    const outcome = await b.copy.syncNow()
    expect([...outcome.conflicts].sort()).toEqual(['CLAUDE.md', 'settings.json'])
    // The machine's own files are newer: they stay, the network's are the other versions.
    expect(live(b, 'CLAUDE.md')).toBe('# Rules of the server\n')
    expect(JSON.parse(live(b, 'settings.json'))).toEqual({ model: 'haiku' })
    await a.copy.syncNow()
    expect(a.copy.conflicts()).toMatchObject([{ file: 'settings.json', machine: 'b', kept: json({ model: 'haiku' }), other: json({ model: 'sonnet' }) }])
    expect(pendingConflicts(a.copy.folder).find((each) => each.file === 'CLAUDE.md')).toMatchObject({ otherText: '# Rules\n', by: 'b' })
    a.copy.stop()
    b.copy.stop()
  })

  it("turned off with an older own file, keeps the network's and puts the own one in the history", async () => {
    const [a, b] = await joined()
    setLive(b, 'CLAUDE.md', '# Rules of the server\n', 3_600_000)
    await b.copy.syncNow()
    setLive(a, 'CLAUDE.md', '# Rules of the network\n')
    await a.copy.syncNow()
    b.switched.apart = false
    expect((await b.copy.syncNow()).conflicts).toEqual(['CLAUDE.md'])
    expect(live(b, 'CLAUDE.md')).toBe('# Rules of the network\n')
    expect(pendingConflicts(b.copy.folder)).toMatchObject([{ file: 'CLAUDE.md', otherText: '# Rules of the server\n' }])
    a.copy.stop()
    b.copy.stop()
  })

  it('turned off with the same files, joins without a conflict and syncs as before', async () => {
    const [a, b] = await joined()
    b.switched.apart = false
    expect((await b.copy.syncNow()).conflicts).toEqual([])
    setLive(a, 'CLAUDE.md', '# Rules, later\n')
    await a.copy.syncNow()
    await b.copy.syncNow()
    expect(live(b, 'CLAUDE.md')).toBe('# Rules, later\n')
    a.copy.stop()
    b.copy.stop()
  })

  it('turned on, ends a conflict of its settings.json met on this machine', async () => {
    const [a, b] = await joined()
    b.switched.apart = false
    await b.copy.syncNow()
    setLive(a, 'settings.json', json({ model: 'sonnet' }))
    setLive(b, 'settings.json', json({ model: 'haiku' }))
    await a.copy.syncNow()
    await b.copy.syncNow()
    await a.copy.syncNow()
    expect(a.copy.conflicts()).toMatchObject([{ file: 'settings.json', machine: 'b' }])
    b.switched.apart = true
    await b.copy.syncNow()
    expect(b.copy.conflicts()).toEqual([])
    await a.copy.syncNow()
    expect(a.copy.conflicts()).toEqual([])
    a.copy.stop()
    b.copy.stop()
  })
})

describe("a new machine's first sync (EKR-166)", { timeout: 120_000 }, () => {
  const NETWORK = { permissions: { allow: ['Bash(npm test)'] }, model: 'opus', enabledPlugins: { 'tasks@even-keel': true } }

  it("keeps the network's settings.json and CLAUDE.md over the newer files of a new machine, its own as the other versions", async () => {
    const hub = machine('hub')
    setLive(hub, 'settings.json', json(NETWORK), 3_600_000)
    setLive(hub, 'CLAUDE.md', '# Rules of the network\n', 3_600_000)
    await hub.copy.start()

    const fresh = machine('fresh')
    setLive(fresh, 'settings.json', json({ autoUpdatesChannel: 'latest', env: { ONLY_HERE: '1' } }))
    setLive(fresh, 'CLAUDE.md', '# Rules of the new machine\n')
    await fresh.copy.start()

    expect(JSON.parse(live(fresh, 'settings.json'))).toEqual({ ...NETWORK, env: { ONLY_HERE: '1' } })
    expect(live(fresh, 'CLAUDE.md')).toBe('# Rules of the network\n')
    await hub.copy.syncNow()
    expect(JSON.parse(live(hub, 'settings.json'))).toEqual(NETWORK)
    expect(live(hub, 'CLAUDE.md')).toBe('# Rules of the network\n')

    const [conflict] = hub.copy.conflicts()
    expect(conflict).toMatchObject({ file: 'settings.json', machine: 'fresh' })
    expect(JSON.parse(conflict!.kept)).toEqual(NETWORK)
    expect(JSON.parse(conflict!.other)).toEqual({ autoUpdatesChannel: 'latest' })
    expect(pendingConflicts(fresh.copy.folder).find((each) => each.file === 'CLAUDE.md')?.otherText).toBe('# Rules of the new machine\n')
    hub.copy.stop()
    fresh.copy.stop()
  })

  it('names the machine of a conflict as the hub knows it', async () => {
    const hub = machine('hub')
    setLive(hub, 'settings.json', json(NETWORK), 3_600_000)
    await hub.copy.start()
    const fresh = machine('7730e82f-machine-id')
    setLive(fresh, 'settings.json', json({ autoUpdatesChannel: 'latest' }))
    await fresh.copy.start()
    await hub.copy.syncNow()
    const [conflict] = hub.copy.conflicts((id) => (id === '7730e82f-machine-id' ? 'sandbox-win' : undefined))
    expect(conflict).toMatchObject({ machine: 'sandbox-win', notice: { code: 'memory.configConflict', params: { machine: 'sandbox-win' } } })
    hub.copy.stop()
    fresh.copy.stop()
  })
})

describe('ConfigCopy links the skills for the other agents (BTN-1691)', { timeout: 120_000 }, () => {
  it("links a skill of the global folder at start, one synced from elsewhere after the sync, and drops one deleted", async () => {
    const a = machine('a')
    mkdirSync(join(a.globalDir, 'skills', 'review'), { recursive: true })
    writeFileSync(join(a.globalDir, 'skills', 'review', 'SKILL.md'), '# Review\n')
    await a.copy.start()
    expect(lstatSync(join(a.agents, 'review')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(a.agents, 'review', 'SKILL.md'))).toBe(true)

    const b = machine('b')
    await b.copy.start()
    expect(existsSync(join(b.agents, 'review', 'SKILL.md'))).toBe(true)

    rmSync(join(a.copy.folder, 'skills', 'review'), { recursive: true })
    await a.copy.syncNow()
    expect(existsSync(join(a.agents, 'review'))).toBe(false)
    await b.copy.syncNow()
    expect(() => lstatSync(join(b.agents, 'review'))).toThrow()
    a.copy.stop()
    b.copy.stop()
  })

  it('links a synced skill into ~/.claude/skills too, and a skill deleted there leaves every copy (BTN-1736)', async () => {
    const a = machine('a')
    mkdirSync(join(a.globalDir, 'skills', 'review'), { recursive: true })
    writeFileSync(join(a.globalDir, 'skills', 'review', 'SKILL.md'), '# Review\n')
    await a.copy.start()
    const b = machine('b')
    await b.copy.start()
    expect(existsSync(join(b.globalDir, 'skills', 'review', 'SKILL.md'))).toBe(true)

    rmSync(join(b.globalDir, 'skills', 'review'))
    await b.copy.syncNow()
    expect(existsSync(join(b.copy.folder, 'skills', 'review'))).toBe(false)
    expect(() => lstatSync(join(b.agents, 'review'))).toThrow()
    await a.copy.syncNow()
    expect(existsSync(join(a.copy.folder, 'skills', 'review'))).toBe(false)
    for (const dir of [join(a.globalDir, 'skills'), a.agents]) expect(() => lstatSync(join(dir, 'review'))).toThrow()
    a.copy.stop()
    b.copy.stop()
  })

  it('watches ~/.claude/skills a sync laid after the start, and again once it is made anew (EKR-194)', async () => {
    const globalDir = join(root, 'late', '.claude')
    mkdirSync(globalDir, { recursive: true })
    let touches = 0
    const copy = new ConfigCopy({
      globalDir,
      remote: bare,
      author: 'late',
      log: () => {},
      schedule: () => () => {},
      watch: (folder, changed) => (folder === globalDir ? watchGlobal(folder, () => (touches++, changed())) : () => {}),
    })
    const skills = join(globalDir, 'skills')
    const lay = (name: string) => {
      mkdirSync(join(copy.folder, 'skills', name), { recursive: true })
      writeFileSync(join(copy.folder, 'skills', name, 'SKILL.md'), `# ${name}\n`)
    }
    await copy.start()
    expect(existsSync(skills)).toBe(false)

    lay('probe')
    lay('other')
    await copy.syncNow()
    expect(lstatSync(join(skills, 'probe')).isSymbolicLink()).toBe(true)
    touches = 0
    rmSync(join(skills, 'probe'))
    await vi.waitFor(() => expect(touches).toBeGreaterThan(0), { timeout: 10_000, interval: 50 })
    await copy.syncNow()
    expect(existsSync(join(copy.folder, 'skills', 'probe'))).toBe(false)

    rmSync(skills, { recursive: true })
    await copy.syncNow()
    expect(lstatSync(join(skills, 'other')).isSymbolicLink()).toBe(true)
    touches = 0
    rmSync(join(skills, 'other'))
    await vi.waitFor(() => expect(touches).toBeGreaterThan(0), { timeout: 10_000, interval: 50 })
    copy.stop()
  })
})
