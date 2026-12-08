import { describe, expect, it } from 'vitest'
import { startOf } from './start.js'

const line = (entry: unknown) => JSON.stringify(entry)
const attachment = (body: Record<string, unknown>) => line({ type: 'attachment', sessionId: 's-1', attachment: body })
const chars = (count: number) => 'x'.repeat(count)

const head = [
  line({ type: 'user', sessionId: 's-1', cwd: '/work/repo', timestamp: '2026-12-08T10:00:00.000Z', message: { content: 'Do the task' } }),
  attachment({
    type: 'instructions',
    files: [
      { path: '/home/example/.claude/CLAUDE.md', type: 'User', content: chars(400) },
      { path: '/work/repo/CLAUDE.md', type: 'Project', content: chars(4000) },
    ],
  }),
  attachment({ type: 'skill_listing', names: ['coding', 'tasks:task'], content: `- coding: ${chars(190)}\n- tasks:task: ${chars(386)}` }),
  attachment({
    type: 'prompt_snapshot',
    systemPrompt: [chars(2000), chars(2000)],
    tools: [
      { name: 'Bash', description: chars(1000), schema: { type: 'object' } },
      { name: 'Read', description: chars(400), schema: { type: 'object' } },
      { name: 'mcp__tracker__read', description: chars(780), schema: { type: 'object' } },
    ],
  }),
  attachment({ type: 'deferred_tools_delta', addedNames: ['mcp__tracker__list', 'WebFetch'], addedLines: ['mcp__tracker__list', 'WebFetch'], removedNames: [] }),
  line({ type: 'assistant', sessionId: 's-1', message: { usage: { input_tokens: 2, cache_creation_input_tokens: 9000, cache_read_input_tokens: 3000 } } }),
]

describe('startOf', () => {
  it('splits the first request into its parts by the characters of each', () => {
    const start = startOf(head)!
    expect(start).toMatchObject({ sessionId: 's-1', at: '2026-12-08T10:00:00.000Z', tokens: 12_002 })
    const part = (kind: string) => start.parts.find((each) => each.kind === kind)
    expect(part('system')?.tokens).toBe(1000)
    expect(part('instructions')?.items).toEqual([
      { name: '/work/repo/CLAUDE.md', tokens: 1000 },
      { name: '/home/example/.claude/CLAUDE.md', tokens: 100 },
    ])
    expect(part('skills')?.items.map((item) => item.name)).toEqual(['tasks:task', 'coding'])
    expect(part('tools')?.items.map((item) => item.name)).toEqual(['Bash', 'Read', 'WebFetch'])
    expect(part('mcp')?.items).toEqual([{ name: 'tracker', tokens: expect.any(Number) }])
    const known = start.parts.filter((each) => each.kind !== 'other').reduce((sum, each) => sum + each.tokens, 0)
    expect(part('other')?.tokens).toBe(12_002 - known)
  })

  it('orders the parts by tokens, the rest last', () => {
    const kinds = startOf(head)!.parts.map((each) => each.kind)
    expect(kinds.at(-1)).toBe('other')
    const tokens = startOf(head)!.parts.slice(0, -1).map((each) => each.tokens)
    expect(tokens).toEqual([...tokens].sort((a, b) => b - a))
  })

  it('has no start without an answer', () => {
    expect(startOf(head.slice(0, -1))).toBeNull()
  })

  it('never gives the rest below zero', () => {
    const small = [...head.slice(0, -1), line({ type: 'assistant', message: { usage: { input_tokens: 10 } } })]
    expect(startOf(small)!.parts.find((each) => each.kind === 'other')?.tokens).toBe(0)
  })
})
