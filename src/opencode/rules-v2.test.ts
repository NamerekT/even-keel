import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rulesAbove } from './rules-v2.js'

let home: string
beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'ek-opencode-rules-')))
  mkdirSync(join(home, 'repo', '.git'), { recursive: true })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** A worktree where Even Keel makes them, inside the main checkout; its `.git` is a file. */
const worktree = () => {
  const folder = join(home, 'repo', '.claude', 'worktrees', 'demo-1')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '.git'), 'x')
  return folder
}

const rulesOf = (...folders: string[][]) => folders.flatMap((folder) => ['AGENTS.md', 'CLAUDE.md'].map((name) => join(home, ...folder, name)))

describe('rulesAbove', () => {
  it('names both rules files of every folder above the worktree up to the home folder, there or not', () => {
    const above = rulesOf(['repo', '.claude', 'worktrees'], ['repo', '.claude'], ['repo'], [])
    expect(rulesAbove(worktree(), home)).toEqual(above)
  })

  it('counts from the root of the worktree, not from the folder of the session', () => {
    const cwd = join(worktree(), 'web')
    mkdirSync(cwd)
    expect(rulesAbove(cwd, home)).toEqual(rulesAbove(worktree(), home))
    expect(rulesAbove(join(home, 'repo'), home)).toEqual(rulesOf([]))
  })

  it('names none for a folder outside the home folder, where the search ends at the root, and one outside git', () => {
    expect(rulesAbove(join(home, 'repo'), join(home, 'john'))).toEqual([])
    mkdirSync(join(home, 'plain'))
    expect(rulesAbove(join(home, 'plain'), home)).toEqual([])
  })
})
