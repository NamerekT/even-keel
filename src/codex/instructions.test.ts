import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { instructionArgs, rulesInstructions, tomlString } from './instructions.js'

describe('tomlString', () => {
  const read = (toml: string) => tomlString(toml, 'developer_instructions')

  it('reads a string of each TOML form', () => {
    expect(read('developer_instructions = "a \\"b\\"\\n\\u00e9" # note')).toBe('a "b"\né')
    expect(read("developer_instructions = 'C:\\dir'")).toBe('C:\\dir')
    expect(read('developer_instructions = """\nFirst.\nSecond \\\n   line."""')).toBe('First.\nSecond line.')
    expect(read("developer_instructions = '''\r\nA \"quoted\"\r\nline'''")).toBe('A "quoted"\r\nline')
    expect(read('"developer_instructions" = "x"')).toBe('x')
  })

  it('finds the key among other values and only at the top level', () => {
    const others = 'model = "gpt-example"\n# developer_instructions = "comment"\nnotify = [\n  "a]", # ]\n  \'b\',\n]\nwindow = 250_000\ntext = """\ndeveloper_instructions = "inside"\n"""\n'
    expect(read(`${others}developer_instructions = "mine"\n[table]\nx = 1\n`)).toBe('mine')
    expect(read(`${others}[profiles.x]\ndeveloper_instructions = "table"\n`)).toBeNull()
    expect(read('')).toBeNull()
    expect(read('developer_instructions = 5')).toBeNull()
    expect(read('not toml at all')).toBeNull()
  })
})

const rule = (name: string, text: string) => ({ name, path: `/home/john/rules/${name}`, text })

describe('rulesInstructions', () => {
  it("gives the rules after the account's own instructions", () => {
    const text = rulesInstructions('Answer briefly.', [rule('a.md', 'No default exports.')])
    expect(text).toMatch(/^Answer briefly\.\n\n[^]*<rule path="a\.md">\nNo default exports\.\n<\/rule>$/)
    expect(rulesInstructions(null, [rule('a.md', 'x')])).toMatch(/^These rules/)
    expect(rulesInstructions('Answer briefly.', [])).toBeNull()
  })

  it('names by path the rules a Windows command line has no room for', () => {
    const text = rulesInstructions(null, [rule('big.md', '"\n'.repeat(15_000)), rule('small.md', 'Small text.')])!
    expect(text).toContain('Small text.')
    expect(text).toContain('/home/john/rules/big.md')
    expect(text).toContain('after a compaction')
    expect(JSON.stringify(JSON.stringify(text)).length).toBeLessThan(21_000)
  })

  it("leaves the account's own instructions alone when they take the whole room", () => {
    expect(rulesInstructions('x'.repeat(25_000), [rule('a.md', 'x')])).toBeNull()
  })
})

describe('instructionArgs', () => {
  let root: string
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'codex-instructions-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

  it("passes the plain rules over the folder's own instructions, the project's before the account's", () => {
    put('repo/.claude/rules/a.md', 'Project rule.\n')
    const args = () => instructionArgs({ user: join(root, 'user'), switches: {} }, join(root, 'home'), join(root, 'repo'))
    const given = () => JSON.parse(args()[1]!.slice('developer_instructions='.length)) as string
    expect(args()[0]).toBe('-c')
    expect(given()).toContain('Project rule.')
    put('home/config.toml', 'developer_instructions = "Of the account."\n')
    expect(given()).toMatch(/^Of the account\./)
    put('repo/.codex/config.toml', 'developer_instructions = "Of the project."\n')
    expect(given()).toMatch(/^Of the project\./)
    expect(instructionArgs({ user: join(root, 'user'), switches: { 'project:a.md': { on: false } } }, join(root, 'home'), join(root, 'repo'))).toEqual([])
    expect(instructionArgs(undefined, join(root, 'home'), join(root, 'repo'))).toEqual([])
  })
})
