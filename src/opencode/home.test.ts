import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { windowOf } from './adapter.js'
import { commandEnv, keyOf, keyVendor, openCodeEnv, parseAuth, replaceKey, writeKey } from './home.js'

describe('parseAuth', () => {
  it('takes a folder with no credential as signed in for the free models', () => {
    expect(parseAuth(undefined)).toEqual({ loggedIn: true, authMethod: 'none', email: null, orgName: null, subscriptionType: null })
  })

  it('tells an API key from a sign-in and lists the providers', () => {
    expect(parseAuth(JSON.stringify({ anthropic: { type: 'api', key: 'k' } }))).toMatchObject({ authMethod: 'api_key', subscriptionType: 'anthropic' })
    const both = parseAuth(JSON.stringify({ openai: { type: 'oauth', access: 'a' }, anthropic: { type: 'api', key: 'k' } }))
    expect(both).toMatchObject({ authMethod: 'oauth', subscriptionType: 'openai, anthropic' })
  })

  it.each(['free', 'plus', 'pro'])('reads the ChatGPT %s plan and profile without replacing the provider list', plan => {
    const access = `header.${Buffer.from(JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_plan_type: plan },
      'https://api.openai.com/profile': { email: 'john@example.com' },
    })).toString('base64url')}.signature`
    expect(parseAuth(JSON.stringify({ openai: { type: 'oauth', access }, 'github-copilot': { type: 'oauth' } }))).toMatchObject({
      email: 'john@example.com', chatgptPlan: plan, subscriptionType: 'openai, github-copilot',
    })
  })

  it.each(['broken', 'a.bnVsbA.c', 'a.W10.c', 'a.e30.c'])('leaves an unreadable ChatGPT profile unknown: %s', access => {
    expect(parseAuth(JSON.stringify({ openai: { type: 'oauth', access } }))).toMatchObject({
      email: null, chatgptPlan: null, subscriptionType: 'openai',
    })
  })
})

describe('the key of an OpenCode folder', () => {
  it('keeps an explicitly selected Go provider when adding and replacing an ambiguous sk- key', () => {
    const dir = mkdtempSync(join(tmpdir(), 'even-keel-opencode-'))
    try {
      writeKey(dir, 'sk-fake-go-example-000000', 'opencode-go')
      replaceKey(dir, 'sk-fake-go-example-111111')
      expect(JSON.parse(readFileSync(join(dir, 'data', 'opencode', 'auth.json'), 'utf8'))).toEqual({
        'opencode-go': { type: 'api', key: 'sk-fake-go-example-111111' },
      })
      expect(parseAuth(JSON.stringify({ 'opencode-go': { type: 'api', key: 'fake' } }))).toMatchObject({ authMethod: 'subscription_key' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('goes under the provider its start names', () => {
    expect(keyVendor('sk-ant-api03-FAKE')).toBe('anthropic')
    expect(keyVendor('sk-proj-FAKE')).toBe('openai')
    expect(keyVendor('sk-or-v1-FAKE')).toBe('openrouter')
  })

  it("goes under OpenRouter's entry for an sk-or- key, and a new one replaces it there", () => {
    const dir = mkdtempSync(join(tmpdir(), 'even-keel-opencode-'))
    const file = join(dir, 'data', 'opencode', 'auth.json')
    try {
      writeKey(dir, 'sk-or-v1-fake.example.com.0000')
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ openrouter: { type: 'api', key: 'sk-or-v1-fake.example.com.0000' } })
      replaceKey(dir, 'sk-or-v1-fake.example.com.1111')
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ openrouter: { type: 'api', key: 'sk-or-v1-fake.example.com.1111' } })
      expect(keyOf(dir)).toBe('sk-or-v1-fake.example.com.1111')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is written the way opencode providers login writes it and read back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'even-keel-opencode-'))
    try {
      expect(keyOf(dir)).toBeNull()
      writeKey(dir, 'sk-proj-fake.example.com.0000')
      expect(JSON.parse(readFileSync(join(dir, 'data', 'opencode', 'auth.json'), 'utf8'))).toEqual({
        openai: { type: 'api', key: 'sk-proj-fake.example.com.0000' },
      })
      expect(readFileSync(join(dir, 'config', 'opencode', 'AGENTS.md'), 'utf8')).toBe('')
      expect(keyOf(dir)).toBe('sk-proj-fake.example.com.0000')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('openCodeEnv', () => {
  it('points the four XDG folders into the account and turns off self-update and the outside skills', () => {
    const env = openCodeEnv({ PATH: '/bin' }, '/accounts/zen')
    expect(env).toMatchObject({
      PATH: '/bin',
      XDG_DATA_HOME: join('/accounts/zen', 'data'),
      XDG_CONFIG_HOME: join('/accounts/zen', 'config'),
      XDG_STATE_HOME: join('/accounts/zen', 'state'),
      XDG_CACHE_HOME: join('/accounts/zen', 'cache'),
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1',
    })
    expect(env.OPENCODE_DISABLE_CLAUDE_CODE).toBeUndefined()
  })
})

describe('commandEnv', () => {
  it("gives a project's commands the user's XDG folders back and drops the ones the user had not set", () => {
    const env = commandEnv({ PATH: '/bin', XDG_CONFIG_HOME: '/home/john/.config' }, '/accounts/zen')
    expect(env).toMatchObject({ PATH: '/bin', XDG_CONFIG_HOME: '/home/john/.config', OPENCODE_DISABLE_AUTOUPDATE: '1' })
    for (const name of ['XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'EVEN_KEEL_USER_XDG']) expect(name in env).toBe(false)
  })
})

describe('windowOf', () => {
  const catalogue = JSON.stringify({ opencode: { models: { 'big-pickle': { limit: { context: 200_000 } } } } })

  it("reads a model's window from OpenCode's catalogue", () => {
    expect(windowOf(catalogue, 'opencode/big-pickle')).toBe(200_000)
    expect(windowOf(catalogue, 'opencode/unknown')).toBeNull()
    expect(windowOf(catalogue, 'big-pickle')).toBeNull()
    expect(windowOf('{', 'opencode/big-pickle')).toBeNull()
  })
})
