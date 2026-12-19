import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { linkedStore } from '../account/share.js'
import { plainRules, ruleStart } from './ruleDelivery.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rule-delivery-'))
})

afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

function put(file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), text)
}

describe('ruleStart', () => {
  it("names the machine's folder of the user's rules, the config store's when the global folder links none", () => {
    const globalDir = join(root, '.claude')
    const switches = { 'user:a.md': { on: false } }
    const store = linkedStore(globalDir, 'rules')
    expect(ruleStart('codex', globalDir, switches)).toEqual({ ruleFiles: { user: store, switches }, env: { EVEN_KEEL_RULES_DIR: store } })
    put('.claude/rules/a.md', 'Text.\n')
    expect(ruleStart('codex', globalDir, switches).ruleFiles?.user).toBe(join(globalDir, 'rules'))
  })

  it('gives Claude Code nothing: it loads the rules itself', () => {
    expect(ruleStart('claude', join(root, '.claude'), {})).toEqual({})
  })
})

describe('plainRules', () => {
  it("reads the rules without masks of the user and of the session's folder, less those turned off", () => {
    put('user/always.md', '---\ndescription: x\n---\nMine.\n')
    put('user/off.md', 'Off.\n')
    put('user/masked.md', '---\npaths: src/**\n---\nMasked.\n')
    put('user/empty.md', '\n')
    put('repo/.claude/rules/sub/api.md', 'Project.\n')
    put('repo/.claude/rules/off.md', 'Kept.\n')
    const given = { user: join(root, 'user'), switches: { 'user:off.md': { on: false } } }
    expect(plainRules(given, join(root, 'repo'))).toEqual([
      { name: '~/.claude/rules/always.md', path: join(root, 'user', 'always.md'), text: 'Mine.' },
      { name: '.claude/rules/off.md', path: join(root, 'repo', '.claude', 'rules', 'off.md'), text: 'Kept.' },
      { name: '.claude/rules/sub/api.md', path: join(root, 'repo', '.claude', 'rules', 'sub/api.md'), text: 'Project.' },
    ])
    expect(plainRules(undefined, join(root, 'repo'))).toEqual([])
  })
})
