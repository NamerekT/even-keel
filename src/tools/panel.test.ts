import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run.js'
import { chainSettings, readBranchCodexRules, readBranchDocs, readRepoRules, readToolsView, type ToolsPlaces } from './panel.js'

describe('readToolsView', () => {
  let root: string
  let places: ToolsPlaces

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'tools-view-'))
    const globalDir = join(root, '.claude')
    mkdirSync(globalDir)
    writeFileSync(join(globalDir, 'settings.json'), JSON.stringify({ theme: 'dark', env: { TOKEN: 'a' } }))
    const repo = join(root, 'repo')
    mkdirSync(repo)
    const git: ToolsPlaces['git'] = async () => ({ code: 128, out: 'not a git repository' })
    places = { repo, branch: 'main', git, globalDir, configs: [], accounts: [], homes: [], trim: false, hidden: [], mode: 'auto', reach: { plugins: [], servers: [] } }
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const account = (key: string, agent: string, settings?: Record<string, unknown>, used = true) => {
    const dir = join(root, agent, key)
    mkdirSync(dir, { recursive: true })
    if (settings !== undefined) writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings))
    return { key, dir, agent, used }
  }

  it('does not compare an account no project runs on', async () => {
    const view = await readToolsView('ABC', { ...places, accounts: [account('api', 'claude', { theme: 'light' }, false)] })
    expect(view.accounts).toEqual([])
  })

  it('leaves out the local-only settings of a package the project does not get', async () => {
    mkdirSync(join(places.repo, '.claude'))
    const local = { enabledPlugins: { 'design@market': true }, permissions: { allow: ['mcp__strata__search', 'mcp__github__get_issue', 'WebFetch'] } }
    writeFileSync(join(places.repo, '.claude', 'settings.local.json'), JSON.stringify(local))
    const view = await readToolsView('ABC', { ...places, reach: { plugins: [], servers: ['github'] } })
    expect(view.settings.filter((row) => row.session === null).map((row) => row.name)).toEqual(['mcp__github__get_issue', 'WebFetch'])
  })

  it('compares only Claude accounts with the global settings.json', async () => {
    const accounts = [account('john', 'claude', { theme: 'light', env: { TOKEN: 'a' } }), account('work', 'codex')]
    const view = await readToolsView('ABC', { ...places, accounts })
    expect(view.accounts).toEqual([{ account: 'john', keys: ['theme'] }])
  })

  it('reports every key for a Claude account without settings.json', async () => {
    const view = await readToolsView('ABC', { ...places, accounts: [account('john', 'claude')] })
    expect(view.accounts).toEqual([{ account: 'john', keys: ['env', 'theme'] }])
  })

  it('has no rules when git cannot read the branch', async () => {
    expect((await readToolsView('ABC', places)).rules).toBeNull()
  })

  it('reads a project without git from its folder, where its sessions run and settings.local.json reaches them', async () => {
    const { repo } = places
    mkdirSync(join(repo, '.claude', 'skills', 'notes'), { recursive: true })
    mkdirSync(join(repo, '.codex', 'rules'), { recursive: true })
    mkdirSync(join(repo, 'docs'))
    mkdirSync(join(repo, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(repo, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { deny: ['WebFetch'] } }))
    writeFileSync(join(repo, '.claude', 'skills', 'notes', 'SKILL.md'), '# Notes\n')
    writeFileSync(join(repo, '.codex', 'rules', 'own.rules'), 'prefix_rule(pattern=["ls"], decision="allow")\n')
    writeFileSync(join(repo, 'CLAUDE.md'), '# Rules\n')
    writeFileSync(join(repo, 'docs', 'style.md'), '# Style\n')
    writeFileSync(join(repo, 'node_modules', 'pkg', 'README.md'), '# Package\n')
    const view = await readToolsView('ABC', { ...places, plain: true })
    expect(view.plain).toBe(true)
    expect(view.settings.find((row) => row.name === 'WebFetch')).toMatchObject({ values: { local: 'deny' }, session: 'deny' })
    expect(view.settings.find((row) => row.kind === 'codex')).toMatchObject({ name: 'ls', values: { project: 'allow' }, session: 'allow' })
    expect(view.rules).toEqual({ files: ['CLAUDE.md'], skills: [{ folder: '.claude/skills', names: ['notes'] }] })
    expect(view.docs).toEqual(['.claude/skills/notes/SKILL.md', 'CLAUDE.md', 'docs/style.md'])
  })

  it("lists the rules files with their masks: the user's own and the project's, null when git cannot read the branch", async () => {
    for (const dir of [places.globalDir, join(places.repo, '.claude')]) mkdirSync(join(dir, 'rules'), { recursive: true })
    writeFileSync(join(places.globalDir, 'rules', 'style.md'), '---\npaths: "*.ts"\n---\nText.\n')
    writeFileSync(join(places.repo, '.claude', 'rules', 'always.md'), 'Text.\n')
    const user = [{ file: 'style.md', paths: ['*.ts'] }]
    expect((await readToolsView('ABC', { ...places, plain: true })).ruleFiles).toEqual({ user, project: [{ file: 'always.md', paths: [] }] })
    expect((await readToolsView('ABC', places)).ruleFiles).toEqual({ user, project: null })
  })
})

describe('chainSettings', () => {
  const settings = (secrets?: string[]) => JSON.parse(chainSettings('repo', {}, false, [], 'home/.claude', null, secrets)) as Record<string, unknown>

  it('blanks every secret in env: the user settings cannot hand one to a chain session', () => {
    expect(settings(['GITLAB_TOKEN', 'HULY_PASSWORD']).env).toEqual({ GITLAB_TOKEN: '', HULY_PASSWORD: '' })
  })

  it('has no env without secrets', () => {
    expect(settings()).not.toHaveProperty('env')
  })

  it('turns the background isolation guard off only for a project without git: it has no worktree to enter', () => {
    const plain = (noGit: boolean) => JSON.parse(chainSettings('repo', {}, false, [], 'home/.claude', null, [], undefined, null, noGit)) as Record<string, unknown>
    expect(plain(true).worktree).toEqual({ bgIsolation: 'none' })
    expect(plain(false)).not.toHaveProperty('worktree')
  })

  it('keeps the guard off with trimming on: the project settings cannot turn it back', () => {
    const trimmed = JSON.parse(chainSettings('repo', {}, true, [], 'home/.claude', null, [], undefined, null, true)) as Record<string, unknown>
    expect(trimmed.worktree).toEqual({ bgIsolation: 'none' })
  })

  it("points the CLI's file memory at the project's memory folder and never turns it off (BTN-1647)", () => {
    for (const trim of [false, true]) {
      const settings = JSON.parse(chainSettings('repo', {}, trim, [], 'home/.claude', null)) as Record<string, unknown>
      expect(settings).not.toHaveProperty('autoMemoryEnabled')
      expect(settings.autoMemoryDirectory).toEqual(expect.stringContaining('.claude-memory'))
    }
  })
})

// Each test spawns five or six git processes: ~0.5 s alone, 2 s and more under a full `npm test` beside other sessions,
// past vitest's default 5 s (BTN-1172).
describe('readRepoRules', { timeout: 30_000 }, () => {
  let repo: string
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'repo-rules-'))
  })
  afterEach(() => rmSync(repo, { recursive: true, force: true }))

  // A failed setup step stops the test with git's own words instead of a later "expected null".
  const git = async (...args: string[]) => {
    const result = await runGit(repo, args)
    if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed (${result.code}): ${result.out}`)
  }

  it("reads the branch's committed instruction files and skills, not the uncommitted ones", async () => {
    await git('init', '-q', '-b', 'trunk')
    writeFileSync(join(repo, 'AGENTS.md'), 'rules')
    mkdirSync(join(repo, '.claude', 'skills', 'review'), { recursive: true })
    writeFileSync(join(repo, '.claude', 'skills', 'review', 'SKILL.md'), 'skill')
    await git('add', '-A')
    await git('-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', 'rules')
    writeFileSync(join(repo, 'CLAUDE.md'), 'not committed')
    expect(await readRepoRules(runGit, repo, 'trunk')).toEqual({ files: ['AGENTS.md'], skills: [{ folder: '.claude/skills', names: ['review'] }] })
    expect(await readRepoRules(runGit, repo, 'missing')).toBeNull()
  })

  it("lists the branch's committed Markdown files as the documents a standard may name", async () => {
    await git('init', '-q', '-b', 'trunk')
    mkdirSync(join(repo, 'docs'), { recursive: true })
    writeFileSync(join(repo, 'docs', 'design.md'), 'look')
    writeFileSync(join(repo, 'README.MD'), 'readme')
    writeFileSync(join(repo, 'index.ts'), 'code')
    await git('add', '-A')
    await git('-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', 'docs')
    writeFileSync(join(repo, 'notes.md'), 'not committed')
    expect(await readBranchDocs(runGit, repo, 'trunk')).toEqual(['README.MD', 'docs/design.md'])
    expect(await readBranchDocs(runGit, repo, 'missing')).toBeNull()
  })

  it("reads the Codex rules committed on the branch, without Even Keel's generated file", async () => {
    await git('init', '-q', '-b', 'trunk')
    mkdirSync(join(repo, '.codex', 'rules'), { recursive: true })
    writeFileSync(join(repo, '.codex', 'rules', 'team.rules'), 'prefix_rule(pattern=["git", "push"], decision="forbidden")\n')
    writeFileSync(join(repo, '.codex', 'rules', 'even-keel.generated.rules'), 'prefix_rule(pattern=["rm", "-rf"], decision="forbidden")\n')
    writeFileSync(join(repo, '.codex', 'rules', 'notes.md'), 'prefix_rule(pattern=["ls"])\n')
    await git('add', '-A')
    await git('-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', 'rules')
    writeFileSync(join(repo, '.codex', 'rules', 'local.rules'), 'prefix_rule(pattern=["npm"], decision="prompt")\n')
    expect(await readBranchCodexRules(runGit, repo, 'trunk')).toEqual([{ pattern: 'git push', decision: 'deny' }])
    expect(await readBranchCodexRules(runGit, repo, 'missing')).toEqual([])
  })

  it("shows the branch's settings.json and says the main checkout's file holds edits the sessions do not get", async () => {
    await git('init', '-q', '-b', 'trunk')
    mkdirSync(join(repo, '.claude'))
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['WebFetch'] } }))
    await git('add', '-A')
    await git('-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-qm', 'settings')
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['WebFetch', 'WebSearch'] } }))
    const places: ToolsPlaces = { repo, branch: 'trunk', git: runGit, globalDir: join(repo, 'home'), configs: [], accounts: [], homes: [], trim: false, hidden: [], mode: 'auto', reach: { plugins: [], servers: [] } }
    const view = await readToolsView('ABC', places)
    expect(view.settings.filter((row) => row.kind === 'permission').map((row) => [row.name, row.session])).toEqual([['WebFetch', 'deny']])
    expect(view.settingsDrift).toBe('edited')
    expect((await readToolsView('ABC', { ...places, plain: true })).settingsDrift).toBeUndefined()
  })
})

describe('readToolsView with Codex', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'tools-codex-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it("lists the rules of the project's Codex account folder", async () => {
    const codexHome = join(root, 'codex')
    mkdirSync(join(codexHome, 'rules'), { recursive: true })
    writeFileSync(join(codexHome, 'rules', 'default.rules'), 'prefix_rule(pattern=["git", "status"], decision="allow")\n')
    writeFileSync(join(codexHome, 'rules', 'old.bak'), 'prefix_rule(pattern=["ls"], decision="allow")\n')
    const git: ToolsPlaces['git'] = async () => ({ code: 128, out: '' })
    const places: ToolsPlaces = { repo: root, branch: 'main', git, globalDir: root, configs: [], accounts: [], homes: [], trim: false, hidden: [], mode: 'auto', reach: { plugins: [], servers: [] }, codexHome }
    const view = await readToolsView('ABC', places)
    expect(view.settings.filter((row) => row.kind === 'codex')).toEqual([{ kind: 'codex', name: 'git status', values: { user: 'allow' }, session: 'allow' }])
  })
})
