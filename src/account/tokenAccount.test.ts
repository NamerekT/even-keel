import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountHomes, type AccountHome } from './homes.js'
import { LONG_TOKEN_FILE, noteTokenRefused } from './longToken.js'
import { addTokenAccount, replaceToken, type TokenAccounts } from './tokenAccount.js'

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
