import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountHome } from './homes.js'
import { AccountSettings, editedKeys, planSettings, settingsEdit, type SettingsRecord } from './settingsLayer.js'
import { shareConfig } from './share.js'
import { stripSettingsGuard } from './settingsGuard.js'

describe('editedKeys', () => {
  it('names the top-level keys whose value moved away from what the last transfer wrote, added and removed ones too', () => {
    const written = { model: 'opus', theme: 'dark', permissions: { allow: ['Read'] } }
    expect(editedKeys({ model: 'sonnet', permissions: { allow: ['Read'] }, effortLevel: 'high' }, written)).toEqual(['effortLevel', 'model', 'theme'])
    expect(editedKeys({ ...written }, written)).toEqual([])
  })

  it('leaves out what the folder owns anyway and what the CLI writes by itself', () => {
    const written = { env: { ANTHROPIC_API_KEY: 'sk-ant-old', TOKEN: 'a' }, apiKeyHelper: 'old' }
    expect(editedKeys({ env: { ANTHROPIC_API_KEY: 'sk-ant-new', TOKEN: 'a' }, apiKeyHelper: 'new', autoUpdatesChannel: 'stable', minimumVersion: '2.1.0' }, written)).toEqual([])
    expect(editedKeys({ env: { ANTHROPIC_API_KEY: 'sk-ant-old', TOKEN: 'b' } }, written)).toEqual(['env'])
  })

  it("takes the folder's long token for its own, put in, replaced or taken out, an env empty without it included (BTN-2564)", () => {
    const token = (value: string) => ({ env: { CLAUDE_CODE_OAUTH_TOKEN: value } })
    expect(editedKeys(token('sk-ant-oat01-fake-new'), token('sk-ant-oat01-fake-old'))).toEqual([])
    expect(editedKeys(token('sk-ant-oat01-fake'), {})).toEqual([])
    expect(editedKeys({}, token('sk-ant-oat01-fake'))).toEqual([])
  })
})

describe('settingsEdit', () => {
  it('gives the value before and after as JSON, absent for a key that was not there', () => {
    expect(settingsEdit('model', 'opus', 'sonnet')).toEqual({ key: 'model', was: '"opus"', now: '"sonnet"' })
    expect(settingsEdit('permissions', undefined, { allow: ['Read'] })).toEqual({ key: 'permissions', now: '{"allow":["Read"]}' })
    expect(settingsEdit('theme', 'dark', undefined)).toEqual({ key: 'theme', was: '"dark"' })
  })

  it('cuts a long value', () => {
    const now = settingsEdit('hooks', undefined, { command: 'x'.repeat(5000) }).now!
    expect(now.length).toBeLessThanOrEqual(2000)
    expect(now.endsWith('…')).toBe(true)
  })

  it('names the changed variables of env and never gives their values', () => {
    const edit = settingsEdit('env', { KEEP: 'a', GONE: 'b', MOVED: 'c', ANTHROPIC_API_KEY: 'sk-ant-old' }, { KEEP: 'a', MOVED: 'd', NEW: 'secret', ANTHROPIC_API_KEY: 'sk-ant-new' })
    expect(edit).toEqual({ key: 'env', variables: { added: ['NEW'], removed: ['GONE'], changed: ['MOVED'] } })
    expect(JSON.stringify(edit)).not.toMatch(/secret|sk-ant/)
  })
})

describe('planSettings', () => {
  const global = { model: 'opus', theme: 'dark', env: { TOKEN: 'shared' } }

  it('is the plain transfer while nothing was written before, and remembers what it wrote', () => {
    const plan = planSettings(global, { model: 'sonnet', statusLine: 'own' }, undefined)
    expect(plan.file).toEqual({ model: 'opus', theme: 'dark', env: { TOKEN: 'shared' }, statusLine: 'own' })
    expect(plan.written).toEqual(plan.file)
    expect(plan.edits).toEqual([])
  })

  it('keeps a key changed in the folder since the last transfer and goes on remembering the old value', () => {
    const record: SettingsRecord = { written: { ...global }, own: {} }
    const plan = planSettings({ ...global, theme: 'light' }, { ...global, model: 'sonnet' }, record)
    expect(plan.file).toMatchObject({ model: 'sonnet', theme: 'light' })
    expect(plan.written).toMatchObject({ model: 'opus', theme: 'light' })
    expect(plan.edits).toEqual(['model'])
  })

  it('keeps a key removed in the folder removed', () => {
    const { theme: _, ...folder } = global
    const plan = planSettings(global, folder, { written: { ...global }, own: {} })
    expect('theme' in plan.file).toBe(false)
    expect(plan.written.theme).toBe('dark')
    expect(plan.edits).toEqual(['theme'])
  })

  it('transfers a discarded key as usual', () => {
    const plan = planSettings(global, { ...global, model: 'sonnet' }, { written: { ...global }, own: {} }, new Set(['model']))
    expect(plan.file.model).toBe('opus')
    expect(plan.edits).toEqual([])
  })

  it("puts the account's own layer on top of the global settings; null removes the key", () => {
    const plan = planSettings(global, { ...global }, { written: { ...global }, own: { model: 'haiku', theme: null } })
    expect(plan.file.model).toBe('haiku')
    expect('theme' in plan.file).toBe(false)
    expect(plan.written).toEqual(plan.file)
    expect(plan.edits).toEqual([])
  })

  it("keeps the folder's API key under an own env", () => {
    const folder = { env: { ANTHROPIC_API_KEY: 'sk-ant-example', TOKEN: 'shared' } }
    const plan = planSettings(global, folder, { written: { ...global, ...folder }, own: { env: { TOKEN: 'own' } } })
    expect(plan.file.env).toEqual({ TOKEN: 'own', ANTHROPIC_API_KEY: 'sk-ant-example' })
  })
})

describe('AccountSettings', () => {
  let root: string
  let globalDir: string
  let home: AccountHome
  let saved: Map<string, SettingsRecord | null>
  let settings: AccountSettings
  const read = (dir: string) => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>
  const write = (dir: string, value: unknown) => writeFileSync(join(dir, 'settings.json'), JSON.stringify(value))
  const share = () => shareConfig({ dir: globalDir, config: join(root, '.claude.json') }, home.dir, () => {}, settings.planner(home.key))

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'even-keel-layer-'))
    globalDir = join(root, 'global')
    home = { key: 'example', dir: join(root, 'example'), global: false, agent: 'claude' }
    mkdirSync(globalDir, { recursive: true })
    mkdirSync(home.dir, { recursive: true })
    write(globalDir, { model: 'opus', theme: 'dark' })
    saved = new Map()
    settings = new AccountSettings(new Map(), globalDir, (account, record) => saved.set(account, record))
    share()
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('remembers what the first transfer wrote and sees an edit in the folder before the next launch', () => {
    expect(saved.get('example')?.written).toEqual({ model: 'opus', theme: 'dark' })
    expect(settings.edits(home)).toEqual([])
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    expect(settings.edits(home)).toEqual(['model'])
    expect(settings.changes(home)).toEqual([{ key: 'model', was: '"opus"', now: '"sonnet"' }])
    share()
    expect(read(home.dir).model).toBe('sonnet')
    expect(settings.edits(home)).toEqual(['model'])
  })

  it('resolves several keys at once, and none of them when one is no edit', () => {
    write(home.dir, { model: 'sonnet', theme: 'light' })
    expect(() => settings.resolve(home, ['model', 'effortLevel'], 'share')).toThrow(/effortLevel/)
    expect(read(globalDir)).toEqual({ model: 'opus', theme: 'dark' })
    settings.resolve(home, ['model', 'theme'], 'share')
    share()
    expect(read(globalDir)).toEqual({ model: 'sonnet', theme: 'light' })
    expect(settings.edits(home)).toEqual([])
  })

  /** A key of the account's own layer changed again: an edit even while the global file says nothing. */
  const editOwnModel = () => {
    settings.setOwn(home, 'model', 'sonnet')
    share()
    write(home.dir, { model: 'haiku', theme: 'dark' })
  }

  it('"make shared" refuses a global file that is no JSON object and leaves it as it is', () => {
    editOwnModel()
    const file = join(globalDir, 'settings.json')
    for (const broken of ['{ "theme": "dark", ', '["theme"]']) {
      writeFileSync(file, broken)
      expect(() => settings.resolve(home, 'model', 'share')).toThrow(/settings\.json is not a JSON object/)
      expect(readFileSync(file, 'utf8')).toBe(broken)
    }
    expect(settings.own('example')).toEqual(['model'])
  })

  it('says the global file is broken for an edit the broken file has hidden', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    writeFileSync(join(globalDir, 'settings.json'), '{')
    expect(() => settings.resolve(home, 'model', 'share')).toThrow(/settings\.json is not a JSON object/)
  })

  it('"make shared" writes a global file that is blank or not there', () => {
    const file = join(globalDir, 'settings.json')
    editOwnModel()
    writeFileSync(file, '\n')
    settings.resolve(home, 'model', 'share')
    expect(read(globalDir)).toEqual({ model: 'haiku' })
    rmSync(file)
    write(home.dir, { model: 'haiku', theme: 'light' })
    settings.resolve(home, 'theme', 'share')
    expect(read(globalDir)).toEqual({ theme: 'light' })
  })

  it('"make shared" moves the value into the global settings', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark', env: { ANTHROPIC_API_KEY: 'sk-ant-example', TOKEN: 'a' } })
    settings.resolve(home, 'model', 'share')
    settings.resolve(home, 'env', 'share')
    share()
    expect(read(globalDir)).toEqual({ model: 'sonnet', theme: 'dark', env: { TOKEN: 'a' } })
    expect(settings.edits(home)).toEqual([])
  })

  it('keeps settings added by Remote Control and other folder-only keys without asking for a choice', () => {
    const additions = { agentPushNotifEnabled: true, inputNeededNotifEnabled: true, futureSetting: false }
    write(home.dir, { ...read(home.dir), ...additions })
    expect(settings.edits(home)).toEqual([])
    share()
    expect(read(home.dir)).toMatchObject(additions)
    expect(settings.edits(home)).toEqual([])
  })

  it('refreshes the choice when only the shared settings change', () => {
    write(home.dir, { ...read(home.dir), model: 'sonnet' })
    expect(settings.edits(home)).toEqual(['model'])
    write(globalDir, { ...read(globalDir), model: 'sonnet' })
    expect(settings.edits(home)).toEqual([])
    write(globalDir, { ...read(globalDir), model: 'opus' })
    expect(settings.edits(home)).toEqual(['model'])
  })

  it('"keep for this account" puts the value into its own layer, which outlives the next transfers', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    settings.resolve(home, 'model', 'own')
    share()
    write(globalDir, { model: 'fable', theme: 'light' })
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({ model: 'sonnet', theme: 'light' })
    expect(settings.own('example')).toEqual(['model'])
    expect(settings.edits(home)).toEqual([])
    settings.dropOwn(home, 'model')
    share()
    expect(read(home.dir).model).toBe('fable')
    expect(settings.own('example')).toEqual([])
  })

  it('"make shared" shares a deletion and lets future shared values reach the folder', () => {
    settings.setOwn(home, 'model', 'haiku')
    share()
    write(home.dir, { theme: 'dark' })
    settings.resolve(home, 'model', 'share')
    share()
    expect(read(globalDir)).not.toHaveProperty('model')
    expect(read(home.dir)).not.toHaveProperty('model')
    expect(settings.edits(home)).toEqual([])
    expect(settings.own(home.key)).toEqual([])
    write(globalDir, { model: 'sonnet', theme: 'dark' })
    share()
    expect(read(home.dir).model).toBe('sonnet')
  })

  it('"discard" lets the next transfer write the global value', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    settings.resolve(home, 'model', 'discard')
    share()
    expect(read(home.dir).model).toBe('opus')
    expect(settings.edits(home)).toEqual([])
  })

  it('keeps the guard over own hooks, never shares it, and survives rebuilding the planner', () => {
    write(globalDir, { ...read(globalDir), hooks: {} })
    share()
    const hook = { matcher: 'Write', hooks: [{ type: 'command', command: 'echo user' }] }
    write(home.dir, { ...read(home.dir), hooks: { PreToolUse: [hook] } })
    settings.resolve(home, 'hooks', 'own')
    share()
    expect((read(home.dir).hooks as { PreToolUse: unknown[] }).PreToolUse).toHaveLength(2)
    expect(settings.edits(home)).toEqual([])
    const record = saved.get(home.key)!
    settings = new AccountSettings(new Map([[home.key, record!]]), globalDir, (account, value) => saved.set(account, value))
    share()
    expect(settings.edits(home)).toEqual([])
    settings.dropOwn(home, 'hooks')
    share()
    const current = read(home.dir).hooks as { PreToolUse: unknown[] }
    write(home.dir, { ...read(home.dir), hooks: { PreToolUse: [...current.PreToolUse, { matcher: 'Edit', hooks: [{ type: 'command', command: 'echo another' }] }] } })
    settings.resolve(home, 'hooks', 'share')
    expect(JSON.stringify(read(globalDir))).not.toContain('--even-keel-account-settings')
    share()
    expect(settings.edits(home)).toEqual([])
  })

  it('sets an own key the global settings cannot override, even before the folder was ever transferred (EKR-148)', () => {
    const fresh: AccountHome = { key: 'fresh', dir: join(root, 'fresh'), global: false, agent: 'claude' }
    mkdirSync(fresh.dir)
    write(fresh.dir, { theme: 'light' })
    settings.setOwn(fresh, 'remoteControlAtStartup', true)
    expect(settings.own('fresh')).toEqual(['remoteControlAtStartup'])
    expect(settings.edits(fresh)).toEqual([])
    settings.setOwn(home, 'remoteControlAtStartup', true)
    write(globalDir, { model: 'opus', theme: 'dark', remoteControlAtStartup: false })
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({ model: 'opus', theme: 'dark', remoteControlAtStartup: true })
    expect(settings.edits(home)).toEqual([])
  })

  it('takes out of the folder a key it wrote that the global settings have no more, and leaves the folder its own ones (BTN-2782)', () => {
    write(home.dir, { ...read(home.dir), agentPushNotifEnabled: true })
    share()
    write(globalDir, { theme: 'dark' })
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({ theme: 'dark', agentPushNotifEnabled: true })
    expect(settings.edits(home)).toEqual([])
  })

  it('keeps for a decision a key changed in the folder whose global one is gone (BTN-2782)', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    write(globalDir, { theme: 'dark' })
    expect(settings.changes(home)).toEqual([{ key: 'model', was: '"opus"', now: '"sonnet"' }])
    share()
    share()
    expect(read(home.dir).model).toBe('sonnet')
    expect(settings.edits(home)).toEqual(['model'])
    write(home.dir, { ...read(home.dir), model: 'opus' })
    share()
    expect(read(home.dir)).not.toHaveProperty('model')
    expect(settings.edits(home)).toEqual([])
  })

  it('"discard" takes out a changed key whose global one is gone (BTN-2782)', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    write(globalDir, { theme: 'dark' })
    settings.resolve(home, 'model', 'discard')
    share()
    expect(read(home.dir)).not.toHaveProperty('model')
    expect(settings.edits(home)).toEqual([])
  })

  it("takes out the shared variables of env with the global env, the folder's own key stays (BTN-2782)", () => {
    write(home.dir, { ...read(home.dir), env: { ANTHROPIC_API_KEY: 'sk-ant-example' } })
    write(globalDir, { model: 'opus', theme: 'dark', env: { TOKEN: 'shared', AWS_REGION: 'example' } })
    share()
    write(globalDir, { model: 'opus', theme: 'dark' })
    share()
    expect(read(home.dir).env).toEqual({ ANTHROPIC_API_KEY: 'sk-ant-example' })

    write(home.dir, { model: 'opus', theme: 'dark' })
    write(globalDir, { model: 'opus', theme: 'dark', env: { TOKEN: 'shared' } })
    share()
    write(globalDir, { model: 'opus', theme: 'dark' })
    share()
    expect(read(home.dir)).not.toHaveProperty('env')
    expect(settings.edits(home)).toEqual([])
  })

  it('takes a dropped own setting out of the folder when the global settings lack it (BTN-2782)', () => {
    write(home.dir, { ...read(home.dir), effortLevel: 'high' })
    settings.setOwn(home, 'effortLevel', 'high')
    share()
    settings.dropOwn(home, 'effortLevel')
    share()
    expect(read(home.dir)).not.toHaveProperty('effortLevel')
    expect(settings.edits(home)).toEqual([])
  })

  it('takes a dropped own setting out under a record of before the marks too (BTN-2782)', () => {
    write(home.dir, { model: 'opus', theme: 'dark', effortLevel: 'high' })
    settings = new AccountSettings(new Map([[home.key, { written: read(home.dir), own: { effortLevel: 'high' } }]]), globalDir, () => {})
    settings.dropOwn(home, 'effortLevel')
    share()
    expect(read(home.dir)).not.toHaveProperty('effortLevel')
  })

  it('takes nothing out while the global settings cannot be read, and remembers what it wrote for later (BTN-2782)', () => {
    write(home.dir, { model: 'sonnet', theme: 'dark' })
    writeFileSync(join(globalDir, 'settings.json'), '{ broken')
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({ model: 'sonnet', theme: 'dark' })
    write(globalDir, {})
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({ model: 'sonnet' })
    expect(settings.edits(home)).toEqual(['model'])
  })

  it("takes out a global apiKeyHelper and CLI-written key with their source, but not ones the folder has of its own (BTN-2782)", () => {
    write(globalDir, { apiKeyHelper: 'shared-helper', minimumVersion: '2.1.0' })
    share()
    write(globalDir, {})
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({})

    write(home.dir, { apiKeyHelper: 'folder-helper' })
    write(globalDir, { apiKeyHelper: 'shared-helper', minimumVersion: '2.1.0' })
    share()
    write(home.dir, { ...read(home.dir), minimumVersion: '2.2.0' })
    write(globalDir, {})
    share()
    expect(stripSettingsGuard(read(home.dir))).toEqual({ apiKeyHelper: 'folder-helper', minimumVersion: '2.2.0' })
  })

  it('leaves the folder an apiKeyHelper put into it in place of the global one (BTN-2782)', () => {
    write(globalDir, { apiKeyHelper: 'shared-helper' })
    share()
    write(home.dir, { ...read(home.dir), apiKeyHelper: 'folder-helper' })
    share()
    write(globalDir, {})
    share()
    expect(read(home.dir).apiKeyHelper).toBe('folder-helper')
  })

  it('refuses to resolve a key that was not edited, and to drop an own key that is not there', () => {
    expect(() => settings.resolve(home, 'model', 'share')).toThrow(/model/)
    expect(() => settings.dropOwn(home, 'model')).toThrow(/model/)
  })

  it('forgets a removed account', () => {
    settings.forget('example')
    expect(saved.get('example')).toBeNull()
    write(home.dir, { env: { ANTHROPIC_API_KEY: 'sk-ant-example' } })
    expect(settings.edits(home)).toEqual([])
  })
})
