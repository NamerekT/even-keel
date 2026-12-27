import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { makeCodexCheckHome } from './codex-home.js'

const adapter = vi.hoisted(() => ({ setup: vi.fn() }))
vi.mock('../agent/adapters.js', () => ({ AGENTS: { codex: { title: 'Codex', ...adapter } } }))

const NOW = Date.parse('2026-10-25T10:00:00.000Z')
const AUTH = {
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: { id_token: 'fake-id', access_token: 'fake-access', refresh_token: 'fake-refresh', account_id: 'example-account' },
  last_refresh: '2026-10-01T00:00:00.000Z',
}
const CONFIG = '[plugins."browser-use@example"]\nenabled = false\n\n[windows]\nsandbox = "elevated"\n'

let root: string
let person: AccountHome
const read = (file: string) => readFileSync(file, 'utf8')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'codex-check-home-'))
  person = { key: 'codex', dir: join(root, 'person'), global: true, agent: 'codex' }
  mkdirSync(person.dir)
  writeFileSync(join(person.dir, 'auth.json'), JSON.stringify(AUTH))
  writeFileSync(join(person.dir, 'config.toml'), CONFIG)
})

afterEach(() => {
  adapter.setup.mockReset()
  rmSync(root, { recursive: true, force: true })
})

describe("the CLI check's Codex folder", () => {
  it('borrows the sign-in without its refresh token and takes nothing else of the person’s', () => {
    const home = makeCodexCheckHome(person, join(root, 'own'), 'win32', NOW)

    expect(home).toMatchObject({ key: 'codex', agent: 'codex', dir: join(root, 'own'), global: false })
    expect(JSON.parse(read(join(home.dir, 'auth.json')))).toEqual({
      ...AUTH,
      tokens: { ...AUTH.tokens, refresh_token: '' },
      // An old date makes Codex renew at its start, which the copy cannot.
      last_refresh: '2026-10-25T10:00:00.000Z',
    })
    const config = read(join(home.dir, 'config.toml'))
    expect(config).not.toContain('plugins')
    expect(config).toContain('sandbox = "unelevated"')
    expect(read(join(person.dir, 'auth.json'))).toBe(JSON.stringify(AUTH))
    expect(read(join(person.dir, 'config.toml'))).toBe(CONFIG)
  })

  it('takes an API key as it is and asks for no Windows sandbox elsewhere', () => {
    const key = { auth_mode: 'apikey', OPENAI_API_KEY: 'sk-fake' }
    writeFileSync(join(person.dir, 'auth.json'), JSON.stringify(key))

    const home = makeCodexCheckHome(person, join(root, 'own'), 'linux', NOW)

    expect(JSON.parse(read(join(home.dir, 'auth.json')))).toEqual(key)
    expect(read(join(home.dir, 'config.toml'))).not.toContain('windows')
  })

  it('says why when the sign-in is not in a file', () => {
    rmSync(join(person.dir, 'auth.json'))
    expect(() => makeCodexCheckHome(person, join(root, 'own'), 'linux', NOW)).toThrow('keyring')
  })

  it('is what the check of Codex runs in, and is gone after it', async () => {
    const work = join(root, 'work')
    mkdirSync(join(work, 'cli', 'codex', '1.0.0'), { recursive: true })
    const seen: { dir?: string; auth?: unknown } = {}
    adapter.setup.mockReturnValue({
      version: async () => 'codex-cli 1.0.0',
      authStatus: async (home: AccountHome) => {
        seen.dir = home.dir
        seen.auth = JSON.parse(read(join(home.dir, 'auth.json')))
        return { loggedIn: false }
      },
    })
    const { runCliCheck } = await import('./run.js')

    await expect(
      runCliCheck({ agent: 'codex', home: person, version: '1.0.0', model: null, usage: false, work, env: () => ({}), say: () => {} }),
    ).rejects.toThrow('signed in')

    expect(seen.dir).toBe(join(work, 'codex-home'))
    // The calls that name no account too: `codex --version` writes into its home.
    expect(adapter.setup.mock.calls[0]![0].env()).toMatchObject({ CODEX_HOME: join(work, 'codex-home') })
    expect(seen.auth).toMatchObject({ tokens: { refresh_token: '' } })
    expect(existsSync(join(work, 'codex-home'))).toBe(false)
    expect(readdirSync(person.dir).sort()).toEqual(['auth.json', 'config.toml'])
  })
})
