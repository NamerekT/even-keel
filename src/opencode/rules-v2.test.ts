import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeRules } from './rules-v2.js'

let home: string
beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'ek-opencode-rules-')))
  mkdirSync(join(home, 'repo', '.git'), { recursive: true })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const put = (...path: string[]) => {
  const file = join(home, ...path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, 'x')
  return file
}

/** A worktree where Even Keel makes them, inside the main checkout; its `.git` is a file. */
const worktree = () => {
  put('repo', '.claude', 'worktrees', 'demo-1', '.git')
  return join(home, 'repo', '.claude', 'worktrees', 'demo-1')
}

describe('claudeRules', () => {
  it("names the worktree's file alone when the main checkout around it has one too", () => {
    const cwd = worktree()
    put('repo', 'CLAUDE.md')
    const own = put('repo', '.claude', 'worktrees', 'demo-1', 'CLAUDE.md')
    expect(claudeRules(cwd, home)).toEqual([own])
  })

  it('names every file from a folder inside the worktree up to its root', () => {
    const cwd = join(worktree(), 'web')
    put('repo', 'CLAUDE.md')
    const own = put('repo', '.claude', 'worktrees', 'demo-1', 'CLAUDE.md')
    const inner = put('repo', '.claude', 'worktrees', 'demo-1', 'web', 'CLAUDE.md')
    expect(claudeRules(cwd, home)).toEqual([inner, own])
  })

  it('names none where AGENTS.md goes first, or the project has no rules', () => {
    const cwd = worktree()
    put('CLAUDE.md')
    expect(claudeRules(cwd, home)).toEqual([])
    put('repo', '.claude', 'worktrees', 'demo-1', 'CLAUDE.md')
    put('repo', '.claude', 'worktrees', 'demo-1', 'AGENTS.md')
    expect(claudeRules(cwd, home)).toEqual([])
  })

  it('leaves the search to OpenCode when there is no CLAUDE.md it would take above the root', () => {
    put('repo', 'CLAUDE.md')
    expect(claudeRules(join(home, 'repo'), home)).toBeUndefined()
    put('repo', 'AGENTS.md')
    expect(claudeRules(worktree(), home)).toBeUndefined()
  })

  it('leaves it a folder outside the home folder, where the search ends at the root, and one outside git', () => {
    put('CLAUDE.md')
    expect(claudeRules(join(home, 'repo'), join(home, 'john'))).toBeUndefined()
    mkdirSync(join(home, 'plain'))
    expect(claudeRules(join(home, 'plain'), home)).toBeUndefined()
  })
})
