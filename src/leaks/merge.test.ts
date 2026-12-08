import { describe, expect, it } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeaksHere } from '../stats/leaks.js'
import { mergeInventory, type InventoryInput } from './merge.js'

const here = (over: Partial<LeaksHere> = {}): LeaksHere => ({ instructions: [], hooks: [], start: null, bigFiles: [], ...over })
const input = (over: Partial<InventoryInput>): InventoryInput => ({ at: '2026-12-08T10:00:00.000Z', norms: DEFAULT_LEAK_NORMS, answers: [], missing: [], reads: null, ...over })
const claude = (kind: 'user' | 'project' | 'memory', bytes: number) => ({ kind, name: kind === 'memory' ? 'MEMORY.md' : 'CLAUDE.md', bytes, sections: [{ title: 'Rules', bytes }] })

describe('mergeInventory', () => {
  it("marks a file of one machine's size with that machine, and judges the biggest against the norm", () => {
    const merged = mergeInventory(
      input({
        answers: [
          { machine: 'hub', here: here({ instructions: [claude('project', 9000), claude('user', 20_000)] }) },
          { machine: 'pc', here: here({ instructions: [claude('project', 9000), claude('user', 4000)] }) },
        ],
      }),
    )
    expect(merged.instructions.over).toBe(true)
    expect(merged.instructions.bytes).toBe(20_000)
    expect(merged.instructions.rows.map(({ kind, bytes, machines }) => ({ kind, bytes, machines }))).toEqual([
      { kind: 'user', bytes: 20_000, machines: ['hub'] },
      { kind: 'project', bytes: 9000, machines: null },
      { kind: 'user', bytes: 4000, machines: ['pc'] },
    ])
  })

  it('names the machines of a hook that is not on every one', () => {
    const guard = { level: 'project' as const, event: 'PreToolUse', matcher: 'Bash', command: 'node guard.js' }
    const echo = { level: 'user' as const, event: 'UserPromptSubmit', matcher: null, command: 'echo hi' }
    const merged = mergeInventory(input({ answers: [{ machine: 'hub', here: here({ hooks: [guard, echo] }) }, { machine: 'pc', here: here({ hooks: [guard] }) }] }))
    expect(merged.hooks).toEqual([
      { ...guard, machines: null },
      { ...echo, machines: ['hub'] },
    ])
  })

  it("takes the newest session's start of any machine", () => {
    const start = (at: string, tokens: number) => ({ sessionId: at, at, tokens, parts: [] })
    const merged = mergeInventory(input({ answers: [{ machine: 'hub', here: here({ start: start('2026-12-01T00:00:00Z', 1) }) }, { machine: 'pc', here: here({ start: start('2026-12-07T00:00:00Z', 2) }) }] }))
    expect(merged.start).toMatchObject({ machine: 'pc', tokens: 2 })
  })

  it('counts every big file without Tally, the longest first', () => {
    const merged = mergeInventory(input({ answers: [{ machine: 'hub', here: here({ bigFiles: [{ path: 'a.ts', lines: 900 }] }) }, { machine: 'pc', here: here({ bigFiles: [{ path: 'b.ts', lines: 1500 }, { path: 'a.ts', lines: 950 }] }) }] }))
    expect(merged.bigFiles).toEqual({
      over: true,
      count: 2,
      tally: false,
      rows: [
        { path: 'b.ts', lines: 1500, reads: null, tokens: null },
        { path: 'a.ts', lines: 950, reads: null, tokens: null },
      ],
    })
  })

  it('with Tally counts only the big files the sessions read, the costliest first', () => {
    const merged = mergeInventory(
      input({
        answers: [{ machine: 'hub', here: here({ bigFiles: [{ path: 'a.ts', lines: 900 }, { path: 'b.ts', lines: 1500 }, { path: 'c.ts', lines: 2000 }] }) }],
        reads: [
          { path: 'a.ts', reads: 12, chars: 400_000 },
          { path: 'b.ts', reads: 2, chars: 40_000 },
        ],
      }),
    )
    expect(merged.bigFiles).toEqual({
      over: true,
      count: 2,
      tally: true,
      rows: [
        { path: 'a.ts', lines: 900, reads: 12, tokens: 100_000 },
        { path: 'b.ts', lines: 1500, reads: 2, tokens: 10_000 },
      ],
    })
  })

  it('finds nothing over the norm with no answers', () => {
    const merged = mergeInventory(input({ missing: ['pc'] }))
    expect(merged).toMatchObject({ machines: [], missing: ['pc'], start: null, instructions: { over: false, bytes: null }, bigFiles: { over: false, count: 0 } })
  })
})
