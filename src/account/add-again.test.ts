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
    const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: global, CODEX_HOME: join(root, 'no-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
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
    const options = {
      homes,
      agentOf: () => fake,
      apps: { list: () => [] },
      active: () => 'work',
      nameOf: () => null,
      transportOf: () => null,
      loginBlock: () => null,
      sessionsIn: () => [],
      projectsOn: () => [],
      pool: () => [],
      missing: () => [],
      online: async () => true,
      sessionsKnown: () => true,
      removing: (key: string) => removing.has(key),
      markRemoving: (key: string, on: boolean) => void (on ? removing.add(key) : removing.delete(key)),
      signedInAs: (key: string) => ({ last: last.get(key) }),
      makeShared: () => {},
      forget: () => {},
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
    return { accounts, homes, add, signedOut, keys, folders, loggedOut, removing, global }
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

  it('leaves the shared global folder signed out and makes a folder beside it', async () => {
    const { accounts, homes, add, global } = await watcher()
    mkdirSync(global)
    signIn(homes.global, JOHN)
    await homes.register(homes.global)
    signOut(homes.global)
    await accounts.refresh()

    expect(await add(JOHN)).toBeNull()

    expect(existsSync(join(global, '.credentials.json'))).toBe(false)
    expect(accounts.view.accounts).toHaveLength(2)
  })
})
