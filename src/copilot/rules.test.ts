import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rulesEnv } from './rules.js'

describe("the user's rules of a Copilot session", () => {
  let root: string
  let home: string
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const given = (switches = {}) => ({ user: join(root, 'user'), switches })
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'copilot-rules-'))
    home = join(root, 'home')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

  it('are copied with their masks, less those turned off, into a folder the CLI is told to read', () => {
    put('user/ts/style.md', '---\npaths: "**/*.ts"\n---\nText.\n')
    put('user/off.md', 'Off.\n')
    const dir = rulesEnv({}, home, given({ 'user:off.md': { on: false } })).COPILOT_CUSTOM_INSTRUCTIONS_DIRS!
    expect(dirname(dirname(dir))).toBe(home)
    expect(readFileSync(join(dir, '.claude', 'rules', 'ts', 'style.md'), 'utf8')).toBe('---\npaths: "**/*.ts"\n---\nText.\n')
    expect(existsSync(join(dir, '.claude', 'rules', 'off.md'))).toBe(false)
  })

  it("go after the user's own folders, into another folder once a rule changes, and nowhere without a rule", () => {
    expect(rulesEnv({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' }, home, given())).toEqual({})
    expect(rulesEnv({}, home, undefined)).toEqual({})
    put('user/a.md', 'One.\n')
    const first = rulesEnv({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' }, home, given()).COPILOT_CUSTOM_INSTRUCTIONS_DIRS!
    expect(first).toMatch(/^\/own,/)
    expect(rulesEnv({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' }, home, given()).COPILOT_CUSTOM_INSTRUCTIONS_DIRS).toBe(first)
    put('user/a.md', 'Two.\n')
    expect(rulesEnv({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' }, home, given()).COPILOT_CUSTOM_INSTRUCTIONS_DIRS).not.toBe(first)
  })

  it('removes a copy no session took for a month and repairs one in use', () => {
    put('user/a.md', 'One.\n')
    const old = rulesEnv({}, home, given()).COPILOT_CUSTOM_INSTRUCTIONS_DIRS!
    rmSync(join(old, '.claude', 'rules', 'a.md'))
    rulesEnv({}, home, given())
    expect(readFileSync(join(old, '.claude', 'rules', 'a.md'), 'utf8')).toBe('One.\n')
    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    utimesSync(old, longAgo, longAgo)
    put('user/a.md', 'Two.\n')
    const next = rulesEnv({}, home, given()).COPILOT_CUSTOM_INSTRUCTIONS_DIRS!
    expect(existsSync(old)).toBe(false)
    expect(existsSync(next)).toBe(true)
  })
})
