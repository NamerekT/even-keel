import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountHomes, type AccountHome } from './homes.js'
import { AccountWatcher } from './watcher.js'
import type { AccountWatcherOptions } from './watcher-options.js'

const EMAIL = 'john@example.com'

/** What a fake sign-in ends as: the claude.ai (or ChatGPT) account and organization. */
interface Who {
  email: string
  uuid: string
  org: string
}

const JOHN: Who = { email: EMAIL, uuid: 'uuid-john', org: 'org-personal' }

function signIn(home: AccountHome, who: Who): void {
  if (home.agent === 'codex') {
    writeFileSync(join(home.dir, 'auth.json'), JSON.stringify({ tokens: { account_id: who.org, access_token: `access of ${who.email}` }, email: who.email }))
    return
  }
  writeFileSync(join(home.dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { refreshToken: `token of ${who.org}` } }))
  writeFileSync(join(home.dir, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: who.uuid, organizationUuid: who.org, emailAddress: who.email } }))
}

function signOut(home: AccountHome): void {
  rmSync(join(home.dir, home.agent === 'codex' ? 'auth.json' : '.credentials.json'), { force: true })
}

describe('AccountWatcher.add of an account that already has a folder (BTN-2567)', () => {
  let root: string
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  async function watcher(agent = 'claude') {
    root = mkdtempSync(join(tmpdir(), 'even-keel-add-again-'))
    const global = join(root, 'global')
    const codexGlobal = join(root, 'global-codex')
    mkdirSync(agent === 'codex' ? codexGlobal : global)
    const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: global, CODEX_HOME: codexGlobal }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
    let next: Who = JOHN
    const loggedOut: string[] = []
    const fake = {
      authStatus: async (home: AccountHome) => {
        const file = join(home.dir, home.agent === 'codex' ? 'auth.json' : '.claude.json')
        const signed = existsSync(join(home.dir, home.agent === 'codex' ? 'auth.json' : '.credentials.json'))
        const body = signed ? JSON.parse(readFileSync(file, 'utf8')) : undefined
        const email = body?.email ?? body?.oauthAccount?.emailAddress ?? null
        return { loggedIn: signed, authMethod: signed ? (home.agent === 'codex' ? 'chatgpt' : 'claude.ai') : 'none', email, orgName: null, subscriptionType: signed ? 'max' : null }
      },
      login: (home: AccountHome) => {
        const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { write: () => true } })
        const who = next
        queueMicrotask(() => {
          signIn(home, who)
          child.emit('close', 0)
        })
        return child
      },
      logout: async (home: AccountHome) => {
        loggedOut.push(home.key)
        signOut(home)
      },
    }
    const removing = new Set<string>()
    const last = new Map<string, string>()
    const names = new Map<string, string>()
    const moved: string[][] = []
    const held = { app: false, sessions: false }
    const options = {
      homes,
      agentOf: () => fake,
      apps: { list: () => (held.app ? [{ app: 'vscode', account: 'global', dir: null, error: null, sessions: [] }] : []), refresh: async () => {} },
      active: () => 'work',
      nameOf: (key: string) => names.get(key) ?? null,
      name: (key: string, name: string) => void names.set(key, name),
      succeeded: (...move: string[]) => void moved.push(move),
      transportOf: () => null,
      loginBlock: () => null,
      sessionsIn: (key: string) => (held.sessions && key === 'global' ? ['chat'] : []),
      projectsOn: () => [],
      pool: () => [],
      missing: () => [],
      online: async () => true,
      sessionsKnown: () => true,
      removing: (key: string) => removing.has(key),
      markRemoving: (key: string, on: boolean) => void (on ? removing.add(key) : removing.delete(key)),
      signedInAs: (key: string) => ({ last: last.get(key) }),
      makeShared: () => {},
      forget: (key: string) => void names.delete(key),
      managementKeys: { forget: () => {} },
      configPending: () => false,
      limits: () => null,
      usage: () => ({ state: 'ok' }),
      checkKey: async () => ({ state: 'ok' }),
      keyCheckMs: 60 * 60_000,
      checkCredit: async () => ({ state: 'unknown', reason: 'none' }),
      creditCheckMs: 60 * 60_000,
      organizations: { of: () => undefined, note: () => {}, forget: () => {} },
      loginTimeoutMs: 60_000,
      now: () => new Date('2026-12-27T12:00:00.000Z'),
      onChange: () => {},
      onError: (error: unknown) => {
        throw error
      },
    } as unknown as AccountWatcherOptions
    const accounts = new AccountWatcher(options)
    await accounts.refresh()

    /** Runs "Add account" to its end: the window closed, or the refusal it shows. */
    async function add(who: Who): Promise<string | null> {
      next = who
      accounts.add(agent, agent === 'codex' ? 'device' : 'claudeai')
      await vi.waitFor(() => expect(accounts.view.login === null || accounts.view.login.error !== null).toBe(true))
      return accounts.view.login?.error?.code ?? null
    }

    /** A folder added and then signed out, with the e-mail the ledger last saw in it. */
    async function signedOut(who: Who): Promise<AccountHome> {
      await add(who)
      const home = homes.list().find((each) => !each.global)!
      last.set(home.key, who.email)
      signOut(home)
      await accounts.refresh()
      return home
    }

    const keys = () => homes.list().map((home) => home.key)
    const folders = () => (existsSync(join(root, agent)) ? readdirSync(join(root, agent)) : [])
    /** `~/.claude` (or `~/.codex`) added as an account and signed out since. */
    async function signedOutShared(): Promise<void> {
      const home = agent === 'codex' ? homes.availableGlobals().find((each) => each.agent === 'codex')! : homes.global
      signIn(home, JOHN)
      await homes.register(home)
      last.set(home.key, JOHN.email)
      names.set(home.key, 'Work')
      signOut(home)
      await accounts.refresh()
    }

    return { accounts, homes, add, signedOut, signedOutShared, keys, folders, loggedOut, removing, global, names, moved, held }
  }

  it.each(['claude', 'codex'])('signs %s in again in the folder of the account that stands signed out', async (agent) => {
    const { accounts, add, signedOut, folders } = await watcher(agent)
    const home = await signedOut(JOHN)
    writeFileSync(join(home.dir, 'history.jsonl'), 'kept')

    expect(await add(JOHN)).toBeNull()

    expect(folders()).toEqual([home.key])
    expect(accounts.view.accounts).toMatchObject([{ key: home.key, needsLogin: false }])
    expect(readFileSync(join(home.dir, 'history.jsonl'), 'utf8')).toBe('kept')
  })

  it('finds the folder by the claude.ai account when its e-mail is another by now', async () => {
    const { add, signedOut, folders } = await watcher()
    const home = await signedOut(JOHN)

    expect(await add({ ...JOHN, email: 'john.doe@example.com' })).toBeNull()

    expect(folders()).toEqual([home.key])
  })

  it('makes a second folder for another organization of the same e-mail', async () => {
    const { add, signedOut, folders } = await watcher()
    await signedOut(JOHN)

    expect(await add({ ...JOHN, org: 'org-team' })).toBeNull()

    expect(folders()).toHaveLength(2)
  })

  it('goes by the e-mail where the signed-out folder names no account', async () => {
    const { add, signedOut, folders } = await watcher()
    const home = await signedOut(JOHN)
    writeFileSync(join(home.dir, '.claude.json'), JSON.stringify({ projects: {} }))

    expect(await add(JOHN)).toBeNull()

    expect(folders()).toEqual([home.key])
    expect(JSON.parse(readFileSync(join(home.dir, '.claude.json'), 'utf8'))).toMatchObject({ projects: {}, oauthAccount: { accountUuid: JOHN.uuid } })
  })

  it('keeps the other credentials of the folder', async () => {
    const { add, signedOut } = await watcher()
    const home = await signedOut(JOHN)
    writeFileSync(join(home.dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { expiresAt: 0 }, mcpOAuth: { server: 'kept' } }))

    await add(JOHN)

    expect(JSON.parse(readFileSync(join(home.dir, '.credentials.json'), 'utf8'))).toEqual({ claudeAiOauth: { refreshToken: 'token of org-personal' }, mcpOAuth: { server: 'kept' } })
  })

  it('takes the folder off the removal', async () => {
    const { add, signedOut, removing } = await watcher()
    const home = await signedOut(JOHN)
    removing.add(home.key)

    await add(JOHN)

    expect(removing.size).toBe(0)
  })

  it('adds nothing for an account whose folder is signed in, and says so', async () => {
    const { add, keys, folders, loggedOut } = await watcher()
    await add(JOHN)
    const before = keys()

    expect(await add(JOHN)).toBe('account.alreadyAdded')

    expect(keys()).toEqual(before)
    expect(folders()).toHaveLength(1)
    expect(loggedOut).toHaveLength(1)
    expect(loggedOut[0]).toMatch(/^\.pending-/)
  })

  it.each(['claude', 'codex'])('hands the signed-out shared folder of %s over to the new folder (BTN-2587)', async (agent) => {
    const { accounts, homes, add, signedOutShared, names, moved, global } = await watcher(agent)
    await signedOutShared()
    const key = agent === 'codex' ? 'codex' : 'global'

    expect(await add(JOHN)).toBeNull()

    const [added] = accounts.view.accounts
    expect(accounts.view.accounts).toHaveLength(1)
    expect(added).toMatchObject({ global: false, needsLogin: false })
    expect(moved).toEqual([[agent, key, added!.key]])
    expect(names.get(added!.key)).toBe('Work')
    expect(homes.availableGlobals().map((home) => home.key)).toEqual([key])
    if (agent === 'claude') expect(existsSync(join(global, '.claude.json'))).toBe(true)
  })

  it.each(['app', 'sessions'] as const)('keeps the shared folder while its %s holds it, naming the working one', async (by) => {
    const { accounts, add, signedOutShared, held, moved, global } = await watcher()
    await signedOutShared()
    held[by] = true

    expect(await add(JOHN)).toBeNull()

    const shared = accounts.view.accounts.find((each) => each.global)!
    const added = accounts.view.accounts.find((each) => !each.global)!
    expect(shared.worksIn).toBe(added.key)
    expect(added.worksIn).toBeUndefined()
    expect(accounts.worksIn('global')).toBe(added.key)
    expect(existsSync(join(global, '.credentials.json'))).toBe(false)

    await accounts.refresh()
    expect(moved).toHaveLength(1)

    held[by] = false
    await accounts.refresh()
    expect(accounts.view.accounts.map((each) => each.key)).toEqual([added.key])
  })

  it('keeps the signed-out shared folder that no other folder of its account replaces', async () => {
    const { accounts, add, signedOutShared, moved } = await watcher()
    await signedOutShared()

    expect(await add({ ...JOHN, uuid: 'uuid-jane', email: 'jane@example.com' })).toBeNull()

    expect(accounts.view.accounts).toHaveLength(2)
    expect(moved).toEqual([])
  })
})
