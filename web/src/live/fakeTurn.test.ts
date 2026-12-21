import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeTurns, TURN_MS } from './fakeTurn.js'

describe('?chats=live: a whole turn of a project chat', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-21T10:00:00Z') }))
  afterEach(() => vi.useRealTimers())

  it('takes the message, thinks, runs its calls and ends with an answer', () => {
    const turns = new FakeTurns()
    const heard = vi.fn()
    turns.on('s-1', heard)
    turns.send('s-1', 'Which step waits?', [])
    expect(turns.read('s-1')).toEqual({ lines: [], turn: null, took: {} })

    vi.advanceTimersByTime(1_500)
    expect(turns.read('s-1').lines.map((line) => line.kind)).toEqual(['prompt'])
    expect(turns.read('s-1').turn).toMatchObject({ tool: null })

    const tools: (string | null | undefined)[] = []
    for (let at = 1_500; at < TURN_MS; at += 250) {
      vi.advanceTimersByTime(250)
      tools.push(turns.read('s-1').turn?.tool)
    }
    expect(tools.some((tool) => tool?.startsWith('Bash'))).toBe(true)
    const { lines, turn, took } = turns.read('s-1')
    expect(turn).toBeNull()
    expect(lines.at(-1)?.kind).toBe('text')
    expect(Object.keys(took)).toHaveLength(1)
    expect(heard.mock.calls.length).toBeGreaterThan(5)
  })

  it('keeps the lines already read in place when a message comes during the turn', () => {
    const turns = new FakeTurns()
    turns.send('s-1', 'First', [])
    vi.advanceTimersByTime(4_000)
    const before = turns.read('s-1').lines
    turns.send('s-1', 'Second', ['shot.png'])
    vi.advanceTimersByTime(1_500)
    const after = turns.read('s-1').lines
    expect(after.slice(0, before.length)).toEqual(before)
    expect(after.at(-1)).toMatchObject({ kind: 'prompt', text: 'Second', files: [expect.stringContaining('shot.png')] })
  })

  it('has nothing for a session no message was sent to', () => {
    expect(new FakeTurns().read('s-2')).toEqual({ lines: [], turn: null, took: {} })
  })
})
