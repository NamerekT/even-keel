import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { linkedStore } from '../account/share.js'
import { runGit } from '../git/run.js'
import { readBranchRules, readFolderRules, readRuleFiles, ruleExcludes } from './ruleFiles.js'

let root: string

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'rule-files-')))
})

afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))

function put(file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), text)
}

describe('the lists of rules files', () => {
  it('reads a folder with its subfolders and the masks, leaving out what the CLI does not load', () => {
    put('rules/style.md', '---\npaths: src/**/*.ts, web/**\n---\nText.\n')
    put('rules/ts/always.md', 'Text.\n')
    put('rules/empty.md', '---\npaths: a\n---\n')
    put('rules/notes.txt', 'Text.\n')
    expect(readFolderRules(join(root, 'rules'))).toEqual([
      { file: 'style.md', paths: ['src/**/*.ts', 'web'] },
      { file: 'ts/always.md', paths: [] },
    ])
    expect(readFolderRules(join(root, 'gone'))).toEqual([])
  })

  it('reads a project from its branch, not from the folder, and a project without git from the folder', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root })
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'John Doe')
    git('config', 'user.email', 'john@example.com')
    put('.claude/rules/стиль.md', '---\npaths:\n  - "*.md"\n---\nText.\n')
    git('add', '.')
    git('commit', '-qm', 'start')
    put('.claude/rules/local.md', 'Text.\n')
    expect(await readBranchRules(runGit, root, 'main')).toEqual([{ file: 'стиль.md', paths: ['*.md'] }])
    expect(await readBranchRules(runGit, root, 'gone')).toBeNull()
    put('home/rules/mine.md', 'Text.\n')
    const plain = await readRuleFiles(runGit, join(root, 'home'), root, 'main', true)
    expect(plain.user).toEqual([{ file: 'mine.md', paths: [] }])
    expect(plain.project?.map((rule) => rule.file).sort()).toEqual(['local.md', 'стиль.md'])
  })
})

describe('ruleExcludes', () => {
  const globalDir = () => join(root, '.claude')
  const folder = () => join(root, 'worktree')
  const inWorktrees = (dir: string, file: string) => `${dir.replaceAll('\\', '/')}/.claude/worktrees/**/.claude/rules/${file}`

  it('names the file of its own place by exact paths: the global folder and the store, or the session\'s folder', () => {
    const excludes = ruleExcludes({ 'user:a.md': { on: false }, 'project:a.md': { on: true }, 'user:b.md': { strict: true } }, globalDir(), folder())
    expect(excludes).toEqual([join(globalDir(), 'rules', 'a.md'), join(linkedStore(globalDir(), 'rules'), 'a.md')])
    expect(ruleExcludes({ 'project:ts/a.md': { on: false } }, globalDir(), folder())).toEqual([join(folder(), '.claude', 'rules', 'ts', 'a.md'), inWorktrees(folder(), 'ts/a.md')])
  })

  it('adds the real path of a linked folder', () => {
    put('worktree/.claude/README.md', 'x')
    put('elsewhere/a.md', 'Text.\n')
    symlinkSync(join(root, 'elsewhere'), join(folder(), '.claude', 'rules'), 'junction')
    expect(ruleExcludes({ 'project:a.md': { on: false } }, globalDir(), folder())).toEqual([join(folder(), '.claude', 'rules', 'a.md'), join(root, 'elsewhere', 'a.md'), inWorktrees(folder(), 'a.md')])
  })

  it('names a project\'s rule in the worktrees a session makes inside the folder, never the user\'s of the same name (BTN-2391)', () => {
    const odd = join(root, 'repo (1) [a] {b}')
    const excludes = ruleExcludes({ 'project:a.md': { on: false } }, globalDir(), odd)
    expect(excludes).toEqual([join(odd, '.claude', 'rules', 'a.md'), inWorktrees(join(root, 'repo ?1? ?a? ?b?'), 'a.md')])
    expect(ruleExcludes({ 'user:a.md': { on: false } }, globalDir(), odd).filter((path) => path.includes('*'))).toEqual([])
  })
})
