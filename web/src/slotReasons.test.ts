import { describe, expect, it } from 'vitest'
import { notice } from '../../src/notice/notice.js'
import { slotReasons, uncommittedFiles } from './slotReasons.js'

const FULL = 'D:/work/abc/.claude/worktrees/even-keel'
const SHORT = { path: '.claude/worktrees/even-keel', full: FULL }

describe('uncommittedFiles', () => {
  it('takes the paths of git status --porcelain, the first line without its trimmed space too', () => {
    expect(uncommittedFiles('M src/app.ts\n M src/b.ts\nMM src/c.ts\n?? src/scratch.ts')).toEqual(['src/app.ts', 'src/b.ts', 'src/c.ts', 'src/scratch.ts'])
  })

  it('names a renamed file by its new path and a quoted one without the quotes', () => {
    expect(uncommittedFiles('R  src/old.ts -> src/new.ts\n?? "my notes.md"')).toEqual(['src/new.ts', 'my notes.md'])
  })

  it('has none without an output', () => {
    expect(uncommittedFiles(undefined)).toEqual([])
    expect(uncommittedFiles('\n')).toEqual([])
  })
})

describe('slotReasons', () => {
  it('gives a slot with uncommitted files by its folder name, with the whole path to copy', () => {
    const dirty = notice('slot.dirty', SHORT, { detail: 'M src/app.ts' })
    expect(slotReasons(notice('slot.waiting', { task: 'ABC-1' }, { items: [dirty] }))).toEqual([{ kind: 'dirty', slot: 'even-keel', path: FULL, files: ['src/app.ts'] }])
  })

  it('names the tasks that keep a slot, without the ids of their sessions, each once', () => {
    const busy = notice('slot.busy', { ...SHORT, sessions: ['ABC-9 (s-1)', 'ABC-9 (s-2)', 'ABC-8 (s-3)'] })
    const start = notice('slot.busyStart', { slot: 'D:\\work\\abc\\.claude\\worktrees\\even-keel-2', sessions: ['ABC-7 (s-4)'], task: 'ABC-1' })
    expect(slotReasons(notice('slot.waiting', { task: 'ABC-1' }, { items: [busy, start] }))).toEqual([
      { kind: 'busy', slot: 'even-keel', tasks: ['ABC-9', 'ABC-8'] },
      { kind: 'busy', slot: 'even-keel-2', tasks: ['ABC-7'] },
    ])
  })

  it('has nothing for a wait that is not for a slot', () => {
    expect(slotReasons(notice('folder.busy', { tasks: ['ABC-9'], task: 'ABC-1' }))).toEqual([])
  })
})
