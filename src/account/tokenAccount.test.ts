import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountHomes, type AccountHome } from './homes.js'
import { LONG_TOKEN_FILE, noteTokenRefused, writeLongToken } from './longToken.js'
import { addTokenAccount, intoFolder, newBesideShared, replaceToken, type TokenAccounts } from './tokenAccount.js'

const TOKEN = 'sk-ant-oat01-FAKE0000000000000000000000000000-example'
const NEXT = 'sk-ant-oat01-FAKE1111111111111111111111111111-example'
const NOW = new Date('2026-11-15T12:00:00.000Z')

const refusal = (code: string) => expect.objectContaining({ notice: expect.objectContaining({ code }) })
const tokenIn = (home: AccountHome) => JSON.parse(readFileSync(join(home.dir, 'settings.json'), 'utf8')).env.CLAUDE_CODE_OAUTH_TOKEN

describe('long-token accounts (BTN-1005)', () => {
  let root: string
  let homes: AccountHomes
  let checked: string[]
  let refused: Set<string>
  let accounts: TokenAccounts

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'even-keel-token-'))
    homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'no-global'), CODEX_HOME: join(root, 'no-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
    checked = []
    refused = new Set()
    accounts = {
      homes,
      now: () => NOW,
      lastEmail: () => null,
      needsLogin: () => false,
      check: async (home) => {
        const token = tokenIn(home)
        checked.push(token)
        if (refused.has(token)) throw new Error('401 authentication_failed')
      },
    }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const add = async (...args: Parameters<typeof addTokenAccount> extends [unknown, ...infer Rest] ? Rest : never) => (await addTokenAccount(accounts, ...args)).home

  it('adds a folder holding the token after one check turn, valid for a year', async () => {
    const home = await add('Spare', `  ${TOKEN}\n`)
    expect(home).toMatchObject({ key: 'spare', agent: 'claude', global: false })
    expect(checked).toEqual([TOKEN])
    expect(homes.longTokenOf(home)).toEqual({ until: '2027-11-15T12:00:00.000Z' })
    expect(readdirSync(join(root, 'claude'))).toEqual(['spare'])
  })

  it('names the folder "token" without a name', async () => {
    expect((await add(' ', TOKEN)).key).toBe('token')
  })

  it('removes the folder again when the check turn is refused', async () => {
    refused.add(TOKEN)
    await expect(addTokenAccount(accounts, 'Spare', TOKEN)).rejects.toThrow(refusal('account.tokenRejected'))
    expect(existsSync(join(root, 'claude', 'spare'))).toBe(false)
    expect(homes.list().some((home) => home.key === 'spare')).toBe(false)
  })

  it('refuses anything that is not a long token before a folder is made', async () => {
    await expect(addTokenAccount(accounts, 'Spare', 'sk-ant-api03-FAKE0000000000000000000000000000-example')).rejects.toThrow(refusal('account.tokenInvalid'))
    expect(checked).toEqual([])
    expect(existsSync(join(root, 'claude', 'spare'))).toBe(false)
  })

  it('puts the token into the folder picked, which may hold one already', async () => {
    mkdirSync(join(root, 'claude', 'main'), { recursive: true })
    expect((await add('Spare', TOKEN, 'main')).key).toBe('main')
    expect((await add('Spare', NEXT, 'main')).key).toBe('main')
    expect(tokenIn(homes.find('main')!)).toBe(NEXT)
    expect(readdirSync(join(root, 'claude'))).toEqual(['main'])
  })

  it("keeps the hub's account a machine's token is of, through a new token too (BTN-1002)", async () => {
    const of = { account: 'uuid-1', email: 'john.doe@example.com' }
    // Through the link a left-out folder of the same account comes as null.
    const home = await add('Spare', TOKEN, null, of)
    expect(homes.longTokenOf(home)).toEqual({ until: '2027-11-15T12:00:00.000Z', account: of })
    await replaceToken(accounts, home, NEXT)
    expect(homes.longTokenOf(home)).toEqual({ until: '2027-11-15T12:00:00.000Z', account: of })
    expect((await add('Again', TOKEN, null, of)).key).toBe('spare')
  })

  it('refuses an unknown folder or a key folder as the same account', async () => {
    await expect(add('Spare', TOKEN, 'nowhere')).rejects.toThrow(refusal('account.unknown'))
    const key = homes.addApiKey('api', 'sk-ant-api03-FAKE0000000000000000000000000000-example')
    await expect(add('Spare', TOKEN, key.key)).rejects.toThrow(refusal('account.unknown'))
    expect(checked).toEqual([])
    expect(existsSync(join(root, 'claude', 'spare'))).toBe(false)
  })

  it('replaces the token, clearing the refusal', async () => {
    const home = await add('Spare', TOKEN)
    noteTokenRefused(home.dir, '2026-12-01T00:00:00.000Z')
    accounts.now = () => new Date('2026-12-02T12:00:00.000Z')
    await replaceToken(accounts, home, NEXT)
    expect(tokenIn(home)).toBe(NEXT)
    expect(homes.longTokenOf(home)).toEqual({ until: '2027-12-02T12:00:00.000Z' })
  })

  it('leaves the old token and its file when the new one is refused', async () => {
    const home = await add('Spare', TOKEN)
    noteTokenRefused(home.dir, '2026-12-01T00:00:00.000Z')
    const kept = readFileSync(join(home.dir, LONG_TOKEN_FILE), 'utf8')
    refused.add(NEXT)
    accounts.now = () => new Date('2026-12-02T12:00:00.000Z')
    await expect(replaceToken(accounts, home, NEXT)).rejects.toThrow(refusal('account.tokenRejected'))
    expect(tokenIn(home)).toBe(TOKEN)
    expect(readFileSync(join(home.dir, LONG_TOKEN_FILE), 'utf8')).toBe(kept)
  })

  it('refuses a new token for a folder that holds none', async () => {
    mkdirSync(join(root, 'claude', 'main'), { recursive: true })
    await expect(replaceToken(accounts, homes.find('main')!, NEXT)).rejects.toThrow(refusal('account.keyNotHeld'))
  })

  describe("the token's organization (BTN-2679)", () => {
    const ORG = 'aaaaaaaa-1111-4222-8333-444444444444'
    const OTHER = 'bbbbbbbb-1111-4222-8333-444444444444'
    const other = (expected: string) => expect.objectContaining({ notice: expect.objectContaining({ code: 'account.tokenOtherAccount', params: { expected } }) })
    /** A folder on a full sign-in, as `oauthAccount` of its `.claude.json` names it. */
    const signedIn = (key: string, org?: string) => {
      mkdirSync(join(root, 'claude', key), { recursive: true })
      writeFileSync(join(root, 'claude', key, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: `uuid-${key}`, ...(org !== undefined && { organizationUuid: org }) } }))
      return homes.find(key)!
    }
    /** The organization the check turn tells of the token; `undefined` — the CLI named none. */
    const tells = (org: string | undefined, failure?: Error) => {
      accounts.check = async (_home, organization) => {
        if (org !== undefined) organization(org)
        if (failure !== undefined) throw failure
      }
    }

    beforeEach(() => {
      accounts.lastEmail = (key) => (key === 'main' ? 'john.doe@example.com' : null)
    })

    it('keeps a token of the same organization', async () => {
      signedIn('main', ORG)
      tells(ORG.toUpperCase())
      expect((await add('Spare', TOKEN, 'main')).key).toBe('main')
      expect(tokenIn(homes.find('main')!)).toBe(TOKEN)
    })

    it('refuses a token of another one, names the account to sign in with and leaves the folder alone', async () => {
      const main = signedIn('main', ORG)
      tells(OTHER)
      await expect(add('Spare', TOKEN, 'main')).rejects.toThrow(other('john.doe@example.com'))
      expect(homes.longTokenOf(main)).toBeNull()
      expect(readdirSync(join(root, 'claude'))).toEqual(['main'])
    })

    it('names a folder with no e-mail known by its key', async () => {
      signedIn('work', ORG)
      tells(OTHER)
      await expect(add('Spare', TOKEN, 'work')).rejects.toThrow(other('work'))
    })

    it.each([
      ['the folder names none', undefined, OTHER],
      ['the CLI names none', ORG, undefined],
      ['neither names one', undefined, undefined],
    ])('takes the token when %s', async (_, folder, told) => {
      signedIn('main', folder)
      tells(told)
      expect((await add('Spare', TOKEN, 'main')).key).toBe('main')
      expect(tokenIn(homes.find('main')!)).toBe(TOKEN)
    })

    it('compares on a spent limit too', async () => {
      signedIn('main', ORG)
      const spent = Object.assign(new Error('exited with 1'), { stdout: JSON.stringify({ is_error: true, api_error_status: 429, result: "You've hit your weekly limit · resets 4pm" }) })
      tells(OTHER, spent)
      await expect(add('Spare', TOKEN, 'main')).rejects.toThrow(other('john.doe@example.com'))
      tells(ORG, spent)
      expect((await addTokenAccount(accounts, 'Spare', TOKEN, 'main'))?.spent).toEqual({ window: 'sevenDay', reset: '4pm' })
    })

    it('refuses on a network error as before, whatever organization was told', async () => {
      signedIn('main', ORG)
      tells(undefined, new Error('API Error: Connection error.'))
      await expect(add('Spare', TOKEN, 'main')).rejects.toThrow(refusal('account.tokenRejected'))
    })

    it("compares a new token with the organization of the folder's sign-in, and keeps the old one", async () => {
      const main = signedIn('main', ORG)
      tells(undefined)
      await add('Spare', TOKEN, 'main')
      tells(OTHER)
      await expect(replaceToken(accounts, main, NEXT)).rejects.toThrow(other('john.doe@example.com'))
      expect(tokenIn(main)).toBe(TOKEN)
    })

    it("compares a machine's token with the organization of the hub's account, kept for the next one", async () => {
      const of = { account: 'uuid-hub', email: 'jane.doe@example.com', org: ORG }
      tells(OTHER)
      await expect(add('Spare', TOKEN, null, of)).rejects.toThrow(other('jane.doe@example.com'))
      expect(existsSync(join(root, 'claude', 'spare'))).toBe(false)
      tells(ORG)
      const home = await add('Spare', TOKEN, null, of)
      expect(homes.longTokenOf(home)?.account).toEqual(of)
      tells(OTHER)
      await expect(replaceToken(accounts, home, NEXT)).rejects.toThrow(other('jane.doe@example.com'))
      expect(tokenIn(home)).toBe(TOKEN)
    })

    it('compares a token folder with no sign-in of its own with the folder its token was said to be of', async () => {
      // Before `signedIn`, which reads the list of folders.
      mkdirSync(join(root, 'claude', 'spare'), { recursive: true })
      writeLongToken(join(root, 'claude', 'spare'), TOKEN, NOW, { sameAs: 'main' })
      signedIn('main', ORG)
      tells(OTHER)
      await expect(replaceToken(accounts, homes.find('spare')!, NEXT)).rejects.toThrow(other('john.doe@example.com'))
    })

    it('does not take the organization of the picked folder for a token whose account is kept without one (BTN-2739)', async () => {
      mkdirSync(join(root, 'claude', 'spare'), { recursive: true })
      writeLongToken(join(root, 'claude', 'spare'), TOKEN, NOW, { sameAs: 'main', account: { account: 'uuid-hub', email: 'jane.doe@example.com' } })
      // Signed in since to another account than the token's.
      signedIn('main', OTHER)
      tells(ORG)
      await replaceToken(accounts, homes.find('spare')!, NEXT)
      expect(tokenIn(homes.find('spare')!)).toBe(NEXT)
    })

    it('gives a new folder to an account of another organization than the hub’s folder here', async () => {
      signedIn('main', ORG)
      tells(OTHER)
      const home = await add('Spare', TOKEN, null, { account: 'uuid-main', email: null, org: OTHER })
      expect(home.key).toBe('spare')
    })

    describe('of a token said to be of no account (BTN-2711)', () => {
      const here = (account: string, folder: string) =>
        expect.objectContaining({ notice: expect.objectContaining({ code: 'account.tokenAccountHere', params: { account, folder } }) })

      it('refuses it when its account has a folder here, naming both', async () => {
        const main = signedIn('main', ORG)
        tells(ORG.toUpperCase())
        await expect(add('Spare', TOKEN)).rejects.toThrow(here('john.doe@example.com', 'main'))
        expect(homes.longTokenOf(main)).toBeNull()
        expect(readdirSync(join(root, 'claude'))).toEqual(['main'])
      })

      it('gives an account not here a folder of its own', async () => {
        signedIn('main', ORG)
        tells(OTHER)
        expect((await add('Spare', TOKEN)).key).toBe('spare')
      })

      it.each(['team', 'enterprise'])('takes it in a new folder next to a %s account: its organization is many accounts’', async (plan) => {
        signedIn('main', ORG)
        accounts.plan = (key) => (key === 'main' ? plan : null)
        tells(ORG)
        expect((await add('Spare', TOKEN)).key).toBe('spare')
      })

      it('names the signed-out folder of the account before a working one', async () => {
        signedIn('main', ORG)
        signedIn('old', ORG)
        accounts.needsLogin = (key) => key === 'old'
        tells(ORG)
        await expect(add('Spare', TOKEN)).rejects.toThrow(here('old', 'old'))
      })

      it('finds a token folder by the hub account it was said to be of', async () => {
        const first = await add('Spare', TOKEN, null, { account: 'uuid-hub', email: 'jane.doe@example.com', org: ORG })
        tells(ORG)
        await expect(add('Again', NEXT)).rejects.toThrow(here('jane.doe@example.com', first.key))
      })

      it.each([
        ['another account since', 'uuid-main', 'spare'],
        ['that account still', 'uuid-hub', 'again'],
      ])("goes by the picked folder's plan for a token folder only while it is signed in to the token's account: %s", async (_, uuid, folder) => {
        mkdirSync(join(root, 'claude', 'spare'), { recursive: true })
        writeLongToken(join(root, 'claude', 'spare'), TOKEN, NOW, { sameAs: 'main', account: { account: 'uuid-hub', email: 'jane.doe@example.com', org: ORG } })
        mkdirSync(join(root, 'claude', 'main'), { recursive: true })
        writeFileSync(join(root, 'claude', 'main', '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: uuid, organizationUuid: uuid === 'uuid-hub' ? ORG : OTHER } }))
        accounts.plan = (key) => (key === 'main' ? 'team' : null)
        tells(ORG)
        const adding = add('Again', NEXT)
        if (folder === 'spare') await expect(adding).rejects.toThrow(here('jane.doe@example.com', folder))
        else expect((await adding).key).toBe(folder)
      })

      it('does not ask where this very token is held already', async () => {
        signedIn('main', ORG)
        tells(ORG)
        await add('Spare', TOKEN, 'main')
        expect((await add('Spare', TOKEN)).key).toBe('main')
      })
    })
  })

  describe('a new folder beside the shared `~/.claude` (BTN-2695)', () => {
    const JOHN = { account: 'uuid-john', email: 'john.doe@example.com', org: 'org-1' }
    const signIn = (dir: string, org = JOHN.org) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: JOHN.account, organizationUuid: org, emailAddress: JOHN.email } }))
    }

    beforeEach(() => {
      homes = new AccountHomes(
        { CLAUDE_CONFIG_DIR: join(root, 'global'), CODEX_HOME: join(root, 'no-codex') },
        join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'),
        { keys: new Set(['global']), save: async () => {} },
      )
      accounts.homes = homes
      signIn(join(root, 'global'))
    })

    it('is why the folder is new when the account is here only there, picked or named', () => {
      expect(newBesideShared(accounts, 'global', JOHN)).toBe(true)
      expect(newBesideShared(accounts, null, JOHN)).toBe(true)
      expect(newBesideShared(accounts, 'global', null)).toBe(true)
    })

    it('keeps whose a token is when the shared folder is picked, as apps may sign it in to another account (BTN-2707)', async () => {
      accounts.lastEmail = (key) => (key === 'global' ? JOHN.email : null)
      const home = await add('', TOKEN, 'global')
      expect(homes.longTokenOf(home)).toMatchObject({ sameAs: 'global', account: JOHN })
    })

    it.each([
      ['named', { account: 'uuid-jane', email: 'jane.roe@example.com', org: 'org-2' }],
      ['not named', null],
    ])("does not put a token into another account's folder once the shared one has changed, the account %s (BTN-2740)", async (_, of) => {
      accounts.lastEmail = (key) => (key === 'global' ? JOHN.email : null)
      const first = await add('Spare', TOKEN, 'global')
      writeFileSync(join(root, 'global', '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'uuid-jane', organizationUuid: 'org-2', emailAddress: 'jane.roe@example.com' } }))
      accounts.lastEmail = (key) => (key === 'global' ? 'jane.roe@example.com' : null)
      expect(intoFolder(accounts, 'global', of)).toBeNull()
      expect(newBesideShared(accounts, 'global', of)).toBe(true)
      expect((await add('Jane', NEXT, 'global', of)).key).toBe('jane')
      expect(tokenIn(first)).toBe(TOKEN)
      expect(homes.longTokenOf(first)?.account).toEqual(JOHN)
    })

    it('is not why for an account that is not here, or a token of nobody known', () => {
      expect(newBesideShared(accounts, null, { account: 'uuid-jane', email: 'jane.roe@example.com' })).toBe(false)
      expect(newBesideShared(accounts, null, null)).toBe(false)
      expect(newBesideShared(accounts, null, { ...JOHN, org: 'org-2' })).toBe(false)
    })

    it('is not why while the account has a folder of its own, two organizations included', () => {
      signIn(join(root, 'claude', 'work'))
      expect(newBesideShared(accounts, 'global', JOHN)).toBe(false)
      signIn(join(root, 'claude', 'other'), 'org-2')
      expect(newBesideShared(accounts, null, { account: JOHN.account, email: JOHN.email })).toBe(false)
    })
  })

  describe('the check turn on a spent limit (BTN-2677)', () => {
    const answer = (result: string, fields: object = {}) => ({ type: 'result', subtype: 'success', is_error: true, api_error_status: 429, api_error: 'usage_limit_reached', result, ...fields })
    /** A failed one-turn run as `runWithInput` reports it: the printed answer on the error, its last 500 characters in the text. */
    const exited = (printed: string) => Object.assign(new Error(`exited with 1: ${printed.slice(-500)}`), { stdout: printed })
    const failing = (error: Error) => {
      accounts.check = async () => {
        throw error
      }
    }
    const reasonOfRefusal = async () => (await addTokenAccount(accounts, 'Spare', TOKEN).then(() => null, (error: unknown) => error) as { notice: { params: { reason: string } } }).notice.params.reason

    it.each([
      ["You've hit your weekly limit · resets Dec 31, 4pm (Europe/Kiev)", 'sevenDay', 'Dec 31, 4pm (Europe/Kiev)'],
      ["You've hit your 5-hour limit · resets 4pm", 'fiveHour', '4pm'],
    ])('keeps the token and tells the limit: %s', async (result, window, reset) => {
      failing(exited(JSON.stringify(answer(result))))
      const kept = await addTokenAccount(accounts, 'Spare', TOKEN)
      expect(kept?.spent).toEqual({ window, reset })
      expect(tokenIn(kept!.home)).toBe(TOKEN)
    })

    it('keeps a new token in place of the old one', async () => {
      const home = await add('Spare', TOKEN)
      failing(exited(JSON.stringify(answer("You've hit your weekly limit · resets Dec 31, 4pm"))))
      expect(await replaceToken(accounts, home, NEXT)).toEqual({ window: 'sevenDay', reset: 'Dec 31, 4pm' })
      expect(tokenIn(home)).toBe(NEXT)
    })

    it('reads the limit where it stands before the last 500 characters of the answer', async () => {
      const printed = JSON.stringify({ api_error_status: 429, padding: 'x'.repeat(2000) })
      failing(exited(printed))
      const kept = await addTokenAccount(accounts, 'Spare', TOKEN)
      expect(kept?.spent).toEqual({})
    })

    it.each([
      ['a timeout', new Error('timed out after 60000 ms')],
      ['a server error', exited(JSON.stringify({ is_error: true, api_error_status: 500, result: 'API Error: 500 Internal server error' }))],
      ['no network', exited(JSON.stringify({ is_error: true, result: 'API Error: Connection error.' }))],
    ])('refuses the token on %s', async (_, error) => {
      failing(error)
      await expect(addTokenAccount(accounts, 'Spare', TOKEN)).rejects.toThrow(refusal('account.tokenRejected'))
      expect(existsSync(join(root, 'claude', 'spare'))).toBe(false)
    })

    it("gives the answer's own words as the reason, and the whole answer to the log without the token", async () => {
      const lines: string[] = []
      accounts.log = (line) => lines.push(line)
      failing(exited(JSON.stringify({ is_error: true, api_error_status: 401, result: 'Invalid bearer token', echoed: TOKEN, padding: 'x'.repeat(2000) })))
      expect(await reasonOfRefusal()).toBe('Invalid bearer token')
      expect(lines.join('\n')).toContain('"api_error_status":401')
      expect(lines.join('\n')).not.toContain(TOKEN)
    })

    it('shows no piece of an answer that has no words of its own', async () => {
      failing(exited(JSON.stringify({ is_error: true, padding: 'x'.repeat(2000) })))
      expect(await reasonOfRefusal()).toBe('exited with 1')
    })
  })
})
