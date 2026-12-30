import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountHomes, type AccountHome } from './homes.js'
import type { TokenEvents } from './login-run.js'
import { heldLongToken, LONG_TOKEN_FILE, readLongToken } from './longToken.js'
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
    const turns: string[] = []
    const refused = new Set<string>()
    const spent = new Set<string>()
    const orgOfToken = new Map<string, string>()
    const expired: string[] = []
    const fake = {
      authStatus: async (home: AccountHome) => {
        // The CLI takes a long token over whatever sign-in the folder holds, and names no account for it.
        if (home.agent === 'claude' && readLongToken(home.dir) !== null) {
          return { loggedIn: true, authMethod: 'oauth_token', email: null, orgName: null, subscriptionType: null }
        }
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
      issueToken: (_home: AccountHome, events: TokenEvents) => {
        const written: string[] = []
        const stopped = vi.fn()
        issued.push({ events, written, stopped })
        return Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, kill: stopped, stdin: { write: (text: string) => written.push(text) } })
      },
    }
    const issued: { events: TokenEvents; written: string[]; stopped: () => void }[] = []
    const logged: string[] = []
    let gate = Promise.resolve()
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
      log: (line: string) => void logged.push(line),
      checkCloud: async (home: AccountHome, organization?: (id: string) => void) => {
        turns.push(home.key)
        await gate
        const token = heldLongToken(home.dir)!.token
        const org = orgOfToken.get(token)
        if (org !== undefined) organization?.(org)
        if (refused.has(token)) throw new Error('401 authentication_failed')
        if (spent.has(token)) {
          const stdout = JSON.stringify({ is_error: true, api_error_status: 429, result: "You've hit your weekly limit · resets Dec 31, 4pm" })
          throw Object.assign(new Error(`exited with 1: ${stdout}`), { stdout })
        }
        return { model: null }
      },
      expire: async (home: AccountHome) => void expired.push(home.key),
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

    /** Signs the folder in again as `who` to its end, as `add` does. */
    async function renew(key: string, who: Who): Promise<string | null> {
      next = who
      accounts.renew(key)
      await vi.waitFor(() => expect(accounts.view.login === null || accounts.view.login.error !== null).toBe(true))
      return accounts.view.login?.error?.code ?? null
    }

    /** A folder added and signed in, with the e-mail the ledger saw in it. */
    async function signedIn(who: Who): Promise<AccountHome> {
      const before = keys()
      await add(who)
      const home = homes.list().find((each) => !each.global && !before.includes(each.key))!
      last.set(home.key, who.email)
      return home
    }

    /** Holds every check turn until the returned call. */
    function holdTurns(): () => void {
      let release!: () => void
      gate = new Promise((resolve) => (release = resolve))
      return release
    }

    return { accounts, homes, add, renew, signedIn, signedOut, signedOutShared, keys, folders, loggedOut, removing, global, names, moved, held, turns, refused, spent, orgOfToken, expired, issued, logged, holdTurns }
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

  describe('and a long token (BTN-2564)', () => {
    // Made up, and put together so that no line reads as a real key.
    const TOKEN = `sk-ant-oat01-${'fake'.repeat(8)}`
    const NEXT = `sk-ant-oat01-${'next'.repeat(8)}`
    const tokenIn = (home: AccountHome) => heldLongToken(home.dir)?.token
    const tie = (who: Who) => ({ account: who.uuid, email: who.email })

    it('goes into the folder of the account picked, whose name and full sign-in stay', async () => {
      const { accounts, signedIn, folders, names, turns } = await watcher()
      const home = await signedIn(JOHN)
      names.set(home.key, 'Work')

      await accounts.addLongToken('Spare', TOKEN, home.key)

      expect(folders()).toEqual([home.key])
      expect(tokenIn(home)).toBe(TOKEN)
      expect(existsSync(join(home.dir, '.credentials.json'))).toBe(true)
      expect(names.get(home.key)).toBe('Work')
      // Checked in a folder of its own, so a refusal would have touched nothing.
      expect(turns).toEqual([expect.stringMatching(/^\.pending-/)])
      expect(accounts.view.accounts).toMatchObject([{ key: home.key, needsLogin: false, longToken: {}, status: { email: EMAIL } }])
    })

    it('does not go by what the old full sign-in says of its expiry', async () => {
      const { accounts, signedIn } = await watcher()
      const home = await signedIn(JOHN)
      await accounts.addLongToken('Spare', TOKEN, home.key)
      writeFileSync(join(home.dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { expiresAt: 0, refreshTokenExpiresAt: 1 } }))

      await accounts.refresh()

      expect(accounts.view.accounts).toMatchObject([{ needsLogin: false, loginExpiresAt: null }])
    })

    it('leaves the folder as it was when the token is refused', async () => {
      const { accounts, signedIn, folders, refused } = await watcher()
      const home = await signedIn(JOHN)
      const before = readFileSync(join(home.dir, 'settings.json'), 'utf8')
      refused.add(TOKEN)

      await expect(accounts.addLongToken('Spare', TOKEN, home.key)).rejects.toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'account.tokenRejected' }) }))

      expect(folders()).toEqual([home.key])
      expect(readFileSync(join(home.dir, 'settings.json'), 'utf8')).toBe(before)
      expect(existsSync(join(home.dir, LONG_TOKEN_FILE))).toBe(false)
    })

    it('finds the folder of the hub account a machine was told the token is of', async () => {
      const { accounts, signedOut, folders } = await watcher()
      const home = await signedOut(JOHN)

      await accounts.addLongToken('', TOKEN, null, tie(JOHN))

      expect(folders()).toEqual([home.key])
      expect(accounts.view.accounts).toMatchObject([{ key: home.key, needsLogin: false, longToken: { account: tie(JOHN) } }])
    })

    it('makes a folder for an account that has none here', async () => {
      const { accounts, signedIn, folders } = await watcher()
      await signedIn(JOHN)

      await accounts.addLongToken('Spare', TOKEN, null, { account: 'uuid-jane', email: 'jane@example.com' })

      expect(folders()).toHaveLength(2)
    })

    it('does not guess between two organizations of one account', async () => {
      const { accounts, signedIn, folders } = await watcher()
      await signedIn(JOHN)
      await signedIn({ ...JOHN, org: 'org-team' })

      await accounts.addLongToken('Spare', TOKEN, null, tie(JOHN))

      expect(folders()).toHaveLength(3)
    })

    it('keeps one folder beside the shared one, which never holds a token', async () => {
      const { accounts, homes, keys, global } = await watcher()
      signIn(homes.global, JOHN)
      await homes.register(homes.global)
      await accounts.refresh()

      await accounts.addLongToken('Spare', TOKEN, 'global')
      await accounts.addLongToken('Again', NEXT, 'global')

      expect(keys()).toEqual(['global', 'spare'])
      expect(tokenIn(homes.find('spare')!)).toBe(NEXT)
      expect(existsSync(join(global, 'settings.json'))).toBe(false)
    })

    it('puts the same token into the folder that holds it already', async () => {
      const { accounts, folders } = await watcher()

      await accounts.addLongToken('Spare', TOKEN)
      await accounts.addLongToken('Again', TOKEN)

      expect(folders()).toEqual(['spare'])
    })

    it.each(['picked folder', 'hub account'])('takes a full sign-in into the token folder of a %s, the token gone', async (by) => {
      const { accounts, homes, add, signedIn, folders, expired } = await watcher()
      let home: AccountHome
      if (by === 'picked folder') {
        home = await signedIn(JOHN)
        await accounts.addLongToken('Spare', TOKEN, home.key)
      } else {
        await accounts.addLongToken('Spare', TOKEN, null, tie(JOHN))
        home = homes.find('spare')!
      }

      expect(await add(JOHN)).toBeNull()

      expect(folders()).toEqual([home.key])
      expect(tokenIn(home)).toBeUndefined()
      expect(existsSync(join(home.dir, LONG_TOKEN_FILE))).toBe(false)
      expect(expired).toEqual([home.key])
      expect(accounts.view.accounts).toMatchObject([{ key: home.key, needsLogin: false, status: { authMethod: 'claude.ai' } }])
      expect(accounts.view.accounts[0]!.longToken).toBeUndefined()
    })

    it('signs a token folder in again only as its own account, and touches it only then', async () => {
      const { accounts, signedIn, renew, expired } = await watcher()
      const home = await signedIn(JOHN)
      await accounts.addLongToken('Spare', TOKEN, home.key)

      expect(await renew(home.key, { ...JOHN, uuid: 'uuid-jane', email: 'jane@example.com' })).toBe('account.otherSignIn')
      expect(tokenIn(home)).toBe(TOKEN)
      expect(JSON.parse(readFileSync(join(home.dir, '.claude.json'), 'utf8')).oauthAccount.accountUuid).toBe(JOHN.uuid)
      accounts.cancel()

      expect(await renew(home.key, JOHN)).toBeNull()
      expect(tokenIn(home)).toBeUndefined()
      expect(expired).toEqual([home.key])
    })

    describe('that the CLI issues here (BTN-2562)', () => {
      const asked = { name: 'Spare' }
      const ask = { name: 'Spare', asked }
      const done = (accounts: AccountWatcher) => vi.waitFor(() => expect(accounts.view.login === null || accounts.view.login.error !== null).toBe(true))

      it('shows the link, takes the code and keeps the token in a new folder, the token in neither the view nor the log', async () => {
        const { accounts, issued, folders, logged } = await watcher()

        accounts.issueToken(ask)
        issued[0]!.events.url('https://claude.ai/oauth/authorize?code=true')
        expect(accounts.view.login).toMatchObject({ token: asked, urls: ['https://claude.ai/oauth/authorize?code=true'] })
        accounts.code('abc#def')
        expect(issued[0]!.written.join('').trim()).toBe('abc#def')
        issued[0]!.events.end({ token: TOKEN })
        expect(accounts.view.login).toMatchObject({ checking: true })
        expect(JSON.stringify(accounts.view)).not.toContain(TOKEN)
        await done(accounts)

        expect(accounts.view.login).toBeNull()
        expect(folders()).toEqual(['spare'])
        expect(accounts.view.accounts).toMatchObject([{ key: 'spare', needsLogin: false, longToken: {} }])
        expect(logged.join(' ')).not.toContain(TOKEN)
      })

      it('names the folder the token will go into while the CLI issues it (BTN-2678)', async () => {
        const { accounts, signedIn } = await watcher()
        const home = await signedIn(JOHN)

        accounts.issueToken({ name: '', account: { account: JOHN.uuid, email: JOHN.email }, asked: { account: 'hub-john' } })
        expect(accounts.view.login).toMatchObject({ into: home.key, target: null })
        accounts.cancel()

        accounts.issueToken(ask)
        expect(accounts.view.login).toMatchObject({ into: null })
      })

      it('puts a new token in the place of a folder’s own', async () => {
        const { accounts, homes, issued, folders } = await watcher()
        await accounts.addLongToken('Spare', TOKEN)

        accounts.issueToken({ name: '', replace: 'spare', asked: { folder: 'spare', replace: true } })
        expect(accounts.view.login).toMatchObject({ target: 'spare' })
        issued[0]!.events.end({ token: NEXT })
        await done(accounts)

        expect(folders()).toEqual(['spare'])
        expect(tokenIn(homes.find('spare')!)).toBe(NEXT)
      })

      it.each([
        [{ refusal: 'OAuth error: invalid code' }, 'login.tokenRefused'],
        [{ refusal: null }, 'login.noToken'],
      ])('adds nothing when the run ends as %o', async (outcome, code) => {
        const { accounts, issued, folders, turns } = await watcher()

        accounts.issueToken(ask)
        issued[0]!.events.end(outcome)
        await done(accounts)

        expect(accounts.view.login).toMatchObject({ error: { code }, token: asked })
        expect(folders()).toEqual([])
        expect(turns).toEqual([])
      })

      it('adds the account and tells its limit is spent, until another token passes (BTN-2677)', async () => {
        const { accounts, issued, folders, spent } = await watcher()
        spent.add(TOKEN)

        accounts.issueToken(ask)
        issued[0]!.events.end({ token: TOKEN })
        await done(accounts)

        expect(accounts.view.login).toBeNull()
        expect(accounts.view.accounts).toMatchObject([{ key: folders()[0], tokenSpent: { window: 'sevenDay', reset: 'Dec 31, 4pm' } }])
        await accounts.replaceApiKey(folders()[0]!, `${TOKEN}-next`)
        expect(accounts.view.accounts[0]).not.toHaveProperty('tokenSpent')
      })

      it('holds a token of an account already here until told to keep it there (BTN-2711)', async () => {
        const { accounts, issued, folders, signedIn, orgOfToken, turns } = await watcher()
        const home = await signedIn(JOHN)
        orgOfToken.set(TOKEN, JOHN.org)

        accounts.issueToken(ask)
        issued[0]!.events.end({ token: TOKEN })
        await done(accounts)

        expect(accounts.view.login).toMatchObject({ error: { code: 'account.tokenAccountHere', params: { account: JOHN.email, folder: home.key } } })
        expect(JSON.stringify(accounts.view)).not.toContain(TOKEN)
        expect(folders()).toEqual([home.key])
        expect(tokenIn(home)).toBeUndefined()

        accounts.keepRefusedToken()
        expect(accounts.view.login).toMatchObject({ checking: true, error: null })
        await done(accounts)

        expect(accounts.view.login).toBeNull()
        expect(folders()).toEqual([home.key])
        expect(tokenIn(home)).toBe(TOKEN)
        expect(turns).toHaveLength(2)
      })

      it('drops the held token when the refusal is closed (BTN-2711)', async () => {
        const { accounts, issued, signedIn, orgOfToken } = await watcher()
        await signedIn(JOHN)
        orgOfToken.set(TOKEN, JOHN.org)

        accounts.issueToken(ask)
        issued[0]!.events.end({ token: TOKEN })
        await done(accounts)
        accounts.cancel()

        expect(() => accounts.keepRefusedToken()).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'login.none' }) }))
      })

      it('adds nothing when the check turn refuses the token', async () => {
        const { accounts, issued, folders, refused, logged } = await watcher()
        refused.add(TOKEN)

        accounts.issueToken(ask)
        issued[0]!.events.end({ token: TOKEN })
        await done(accounts)

        expect(accounts.view.login).toMatchObject({ error: { code: 'account.tokenRejected' } })
        expect(folders()).toEqual([])
        expect(logged.join(' ')).not.toContain(TOKEN)
      })

      it('adds nothing on a cancel during the check turn', async () => {
        const { accounts, issued, folders, turns, holdTurns } = await watcher()
        const release = holdTurns()

        accounts.issueToken(ask)
        issued[0]!.events.end({ token: TOKEN })
        await vi.waitFor(() => expect(turns).toHaveLength(1))
        accounts.cancel()
        release()

        await vi.waitFor(() => expect(folders()).toEqual([]))
        expect(accounts.view.login).toBeNull()
        expect(accounts.view.accounts).toEqual([])
      })

      it('stops the CLI on a cancel before the token', async () => {
        const { accounts, issued } = await watcher()

        accounts.issueToken(ask)
        accounts.cancel()

        expect(issued[0]!.stopped).toHaveBeenCalled()
        expect(accounts.view.login).toBeNull()
      })
    })

    it('signs out the full sign-in left under the token when the folder is removed', async () => {
      const { accounts, signedIn, loggedOut, folders } = await watcher()
      const home = await signedIn(JOHN)
      await accounts.addLongToken('Spare', TOKEN, home.key)
      await signedIn({ ...JOHN, uuid: 'uuid-jane', email: 'jane@example.com' })
      loggedOut.length = 0

      await accounts.remove(home.key)

      expect(loggedOut).toEqual([home.key])
      expect(folders()).not.toContain(home.key)
    })
  })
})
