import { describe, expect, it } from 'vitest'
import { diffOf, grepGroups, marked, numberedLines, pathParts, scopeText } from './callView.js'

describe('pathParts', () => {
  it('names a file inside the working folder from it, its folder apart from its name', () => {
    expect(pathParts('C:\\repos\\app\\web\\src\\pages\\chats.css', 'c:/Repos/app')).toEqual({ folder: 'web/src/pages/', name: 'chats.css' })
    expect(pathParts('/srv/app/README.md', '/srv/app/')).toEqual({ folder: '', name: 'README.md' })
  })

  it('names a file outside it by its whole path, and a folder that only starts alike is outside', () => {
    expect(pathParts('C:\\Users\\example\\.claude\\skills\\coding\\SKILL.md', 'C:\\repos\\app')).toEqual({ folder: 'C:/Users/example/.claude/skills/coding/', name: 'SKILL.md' })
    expect(pathParts('/srv/app-two/a.ts', '/srv/app')).toEqual({ folder: '/srv/app-two/', name: 'a.ts' })
    expect(pathParts('/srv/app/a.ts', null)).toEqual({ folder: '/srv/app/', name: 'a.ts' })
  })
})

describe('scopeText', () => {
  it('names a searched folder from the working folder, the working folder itself not at all', () => {
    expect(scopeText('C:\\repos\\app\\web\\src', 'C:/repos/app')).toBe('web/src')
    expect(scopeText('C:\\repos\\app\\', 'C:/repos/app')).toBeNull()
    expect(scopeText('/etc/hosts', '/srv/app')).toBe('/etc/hosts')
  })
})

describe('numberedLines', () => {
  it("reads Claude's numbers, an arrow or a tab after them", () => {
    expect(numberedLines('    30→const a = 1\n    31→\n    32→\treturn a', 1)).toEqual([
      { number: 30, text: 'const a = 1' },
      { number: 31, text: '' },
      { number: 32, text: '\treturn a' },
    ])
    expect(numberedLines('7\tfirst\n8\tsecond', 1)).toEqual([
      { number: 7, text: 'first' },
      { number: 8, text: 'second' },
    ])
  })

  it('numbers a plain text from the line the read began at, without a trailing empty line', () => {
    expect(numberedLines('alpha\nbeta\n', 12)).toEqual([
      { number: 12, text: 'alpha' },
      { number: 13, text: 'beta' },
    ])
  })
})

describe('grepGroups', () => {
  it('groups matched lines by their file, a drive letter kept in the path', () => {
    expect(grepGroups('C:\\app\\a.ts:3:const x\nC:\\app\\a.ts:9:  x()\n/srv/my-file-2.ts:4:found\n/srv/my-file-2.ts-5-context')).toEqual([
      { file: 'C:\\app\\a.ts', hits: [{ number: 3, text: 'const x' }, { number: 9, text: '  x()' }] },
      { file: '/srv/my-file-2.ts', hits: [{ number: 4, text: 'found' }, { number: 5, text: 'context' }] },
    ])
  })

  it('takes a list of files as groups without lines, and refuses an output it cannot read', () => {
    expect(grepGroups('Found 2 files\nsrc/a.ts\nsrc/b.ts')).toEqual([
      { file: 'src/a.ts', hits: [] },
      { file: 'src/b.ts', hits: [] },
    ])
    expect(grepGroups('No matches found')).toBeNull()
    expect(grepGroups('a.ts:3:x\nsomething else')).toBeNull()
  })
})

describe('marked', () => {
  it('splits a line at what the pattern finds, case as the search asked', () => {
    expect(marked('const blockedBy = blocks', 'blockedBy|blocks', false)).toEqual([
      { text: 'const ', hit: false },
      { text: 'blockedBy', hit: true },
      { text: ' = ', hit: false },
      { text: 'blocks', hit: true },
    ])
    expect(marked('Foo foo', 'foo', true)).toEqual([
      { text: 'Foo', hit: true },
      { text: ' ', hit: false },
      { text: 'foo', hit: true },
    ])
  })

  it('leaves a line whole for a pattern that is no expression or finds only empty strings', () => {
    expect(marked('a(b', '(', false)).toEqual([{ text: 'a(b', hit: false }])
    expect(marked('abc', 'x*', false)).toEqual([{ text: 'abc', hit: false }])
  })
})

describe('diffOf', () => {
  it("shows an edit's old and new text, the lines both share as context", () => {
    expect(diffOf({ old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc' })).toEqual([
      {
        lines: [
          { kind: ' ', text: 'a' },
          { kind: '-', text: 'b' },
          { kind: '+', text: 'B' },
          { kind: '+', text: 'B2' },
          { kind: ' ', text: 'c' },
        ],
      },
    ])
  })

  it('makes a hunk of each edit of several, and a written file all added', () => {
    expect(diffOf({ edits: [{ old_string: 'x', new_string: 'y' }, { old_string: 'p', new_string: 'q' }] })).toHaveLength(2)
    expect(diffOf({ content: 'one\ntwo\n' })).toEqual([{ lines: [{ kind: '+', text: 'one' }, { kind: '+', text: 'two' }] }])
  })

  it("reads a unified diff's hunks with their heads, its file heads left out", () => {
    expect(diffOf({ diff: '--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n@@ -9 +9 @@\n-z' })).toEqual([
      { head: '@@ -1,2 +1,2 @@', lines: [{ kind: ' ', text: 'keep' }, { kind: '-', text: 'old' }, { kind: '+', text: 'new' }] },
      { head: '@@ -9 +9 @@', lines: [{ kind: '-', text: 'z' }] },
    ])
  })

  it('is null for a call that changes no text', () => {
    expect(diffOf({ command: 'ls' })).toBeNull()
    expect(diffOf(undefined)).toBeNull()
  })
})
