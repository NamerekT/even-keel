import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { backgroundTitle, commandTitle, keepCommands, stillStopping, stoppableCalls, turnCall } from './commandStops.js'

const call = (tool: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: '2026-12-01T10:00:00.000Z', kind: 'tool', text: `Bash ${tool}`, name: 'Bash', tool, detail: `run ${tool}`, ...extra })

describe('stoppableCalls (BTN-2129)', () => {
  const commands = [{ tool: 'server', background: 'b1' }, { tool: 'tests' }]

  it('offers the foreground command only while the turn goes, a background one while the session lives', () => {
    expect([...stoppableCalls(commands, { live: true, turning: true }).keys()]).toEqual(['server', 'tests'])
    expect([...stoppableCalls(commands, { live: true, turning: false }).keys()]).toEqual(['server'])
    expect(stoppableCalls(commands, { live: false, turning: true }).size).toBe(0)
  })

  it('offers none for an agent whose commands are not read', () => {
    expect(stoppableCalls(undefined, { live: true, turning: true }).size).toBe(0)
  })
})

describe('turnCall', () => {
  const lines = [call('server'), call('tests'), call('lint')]
  const calls = stoppableCalls([{ tool: 'server', background: 'b1' }, { tool: 'tests' }], { live: true, turning: true })

  it('is the running command the line names', () => {
    expect(turnCall(lines, calls, { kind: 'running', tool: 'Bash tests' })?.tool).toBe('tests')
    expect(turnCall(lines, calls, { kind: 'running', tool: 'Read a.ts' })).toBeNull()
    expect(turnCall(lines, calls, { kind: 'running', tool: 'Bash server' })).toBeNull()
  })

  it('is the background command the turn waits for, by its flattened and cut text', () => {
    expect(turnCall(lines, calls, { kind: 'background', command: 'run server' })?.tool).toBe('server')
    const long = call('long', { detail: `run\n  ${'x'.repeat(400)}` })
    const running = stoppableCalls([{ tool: 'long', background: 'b2' }], { live: true, turning: true })
    expect(turnCall([long], running, { kind: 'background', command: `run ${'x'.repeat(100)}…` })?.tool).toBe('long')
  })

  it('is none when the command the line names has ended while another one runs', () => {
    expect(turnCall(lines, calls, { kind: 'background', command: 'run lint' })).toBeNull()
  })

  it('is the only background command when the line names none, and none of several', () => {
    expect(turnCall(lines, calls, { kind: 'background', command: null })?.tool).toBe('server')
    const two = stoppableCalls([{ tool: 'server', background: 'b1' }, { tool: 'lint', background: 'b2' }], { live: true, turning: true })
    expect(turnCall(lines, two, { kind: 'background', command: null })).toBeNull()
  })

  it('is none while the session thinks', () => {
    expect(turnCall(lines, calls, { kind: 'thinking' })).toBeNull()
  })
})

describe('commandTitle', () => {
  it('names the command by its description, else by its text', () => {
    expect(commandTitle(call('a', { subject: 'Run the tests' }))).toBe('Run the tests')
    expect(commandTitle(call('a'))).toBe('run a')
    expect(commandTitle(call('a', { detail: undefined }))).toBe('Bash a')
  })
})

describe('backgroundTitle', () => {
  it('is the last background command that runs, in one line, never a foreground one', () => {
    const lines = [call('a'), call('b', { detail: 'npm run\n  dev' }), call('c')]
    expect(backgroundTitle(lines, [{ tool: 'a', background: 'b1' }, { tool: 'b', background: 'b2' }, { tool: 'c' }])).toBe('npm run dev')
    expect(backgroundTitle(lines, [{ tool: 'c' }])).toBeNull()
    expect(backgroundTitle(lines, undefined)).toBeNull()
  })
})

describe('keepCommands', () => {
  it('keeps the same list when a read brings the same commands', () => {
    const now = [{ tool: 'a', background: 'b1' }, { tool: 'b' }]
    expect(keepCommands(now, [{ tool: 'a', background: 'b1' }, { tool: 'b' }])).toBe(now)
    const moved = [{ tool: 'a', background: 'b1' }, { tool: 'b', background: 'b2' }]
    expect(keepCommands(now, moved)).toBe(moved)
    expect(keepCommands(now, undefined)).toBeUndefined()
  })
})

describe('stillStopping', () => {
  it('lets a stop go once its command has left the running ones', () => {
    const stopping = new Set(['a', 'b'])
    expect(stillStopping(stopping, [{ tool: 'a' }, { tool: 'b' }])).toBe(stopping)
    expect([...stillStopping(stopping, [{ tool: 'b' }])]).toEqual(['b'])
    expect(stillStopping(stopping, undefined).size).toBe(0)
  })
})
