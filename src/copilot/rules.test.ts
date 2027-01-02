import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rulesCopies } from './rules.js'

describe("the user's rules of a Copilot session", () => {
  let root: string
  let home: string
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const given = (switches = {}) => ({ user: join(root, 'user'), switches })
  const copiesOf = (base: NodeJS.ProcessEnv = {}) => rulesCopies(base, home, given())
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'copilot-rules-'))
    home = join(root, 'home')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

  it('are copied with their masks, less those turned off, into a folder the CLI is told to read', () => {
    put('user/ts/style.md', '---\npaths: "**/*.ts"\n---\nText.\n')
    put('user/off.md', 'Off.\n')
    const { env, dir } = rulesCopies({}, home, given({ 'user:off.md': { on: false } }))
    expect(env.COPILOT_CUSTOM_INSTRUCTIONS_DIRS).toBe(dir)
    expect(dirname(dirname(dir!))).toBe(home)
    expect(readFileSync(join(dir!, '.claude', 'rules', 'ts', 'style.md'), 'utf8')).toBe('---\npaths: "**/*.ts"\n---\nText.\n')
    expect(existsSync(join(dir!, '.claude', 'rules', 'off.md'))).toBe(false)
  })

  it("go after the user's own folders, into another folder once a rule changes, and nowhere without a rule", () => {
    expect(copiesOf({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' })).toEqual({ env: {} })
    expect(rulesCopies({}, home, undefined)).toEqual({ env: {} })
    put('user/a.md', 'One.\n')
    const first = copiesOf({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' })
    expect(first.env.COPILOT_CUSTOM_INSTRUCTIONS_DIRS).toBe(`/own,${first.dir}`)
    expect(copiesOf().dir).toBe(first.dir)
    put('user/a.md', 'Two.\n')
    expect(copiesOf().dir).not.toBe(first.dir)
  })

  it('removes a folder no session took for a month', () => {
    put('user/a.md', 'One.\n')
    const old = copiesOf().dir!
    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    utimesSync(old, longAgo, longAgo)
    put('user/a.md', 'Two.\n')
    const next = copiesOf().dir!
    expect(existsSync(old)).toBe(false)
    expect(existsSync(next)).toBe(true)
  })

  it('puts a folder a session wrote into back as it was: a copy changed or gone, a file of its own', () => {
    put('user/a.md', 'One.\n')
    put('user/b.md', 'Two.\n')
    const dir = copiesOf().dir!
    const copy = (file: string) => join(dir, '.claude', 'rules', file)
    writeFileSync(copy('a.md'), 'Changed.\n')
    rmSync(copy('b.md'))
    writeFileSync(copy('own.md'), 'Own.\n')
    writeFileSync(join(dir, 'AGENTS.md'), 'Own.\n')
    copiesOf()
    expect(readFileSync(copy('a.md'), 'utf8')).toBe('One.\n')
    expect(readFileSync(copy('b.md'), 'utf8')).toBe('Two.\n')
    expect(existsSync(copy('own.md'))).toBe(false)
    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('writes no rule through a link a session left in the place of a copy', () => {
    put('user/a.md', 'One.\n')
    put('kept.md', 'Kept.\n')
    const copy = join(copiesOf().dir!, '.claude', 'rules', 'a.md')
    rmSync(copy)
    symlinkSync(join(root, 'kept.md'), copy)
    copiesOf()
    expect(readFileSync(join(root, 'kept.md'), 'utf8')).toBe('Kept.\n')
    expect(readFileSync(copy, 'utf8')).toBe('One.\n')
  })
})
