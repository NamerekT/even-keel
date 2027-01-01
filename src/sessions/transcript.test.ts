import { describe, expect, it } from 'vitest'
import { statusRequest } from '../badge/status.js'
import { lastMessageOf } from '../chats/model.js'
import { mailMessage } from './mail.js'
import { shareOf } from './share.js'
import { SIGN_IN_CONTINUE } from './signins.js'
import { withToolHint } from './tool-hint.js'
import { MESSAGE_LIMIT, messageNoteOf, noChangesOf, TranscriptFold, withoutMark } from './transcript.js'

const CWD = 'C:\\repos\\example-project'
let clock = 0

function at(): string {
  clock += 1000
  return new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString()
}

interface Usage {
  input?: number
  cacheRead?: number
  cacheWrite?: number
  output?: number
  write5m?: number
  write1h?: number
}

function assistant(id: string, content: unknown[], usage: Usage = {}, extra: Record<string, unknown> = {}): string {
  const split = usage.write5m !== undefined || usage.write1h !== undefined
  return JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    timestamp: at(),
    cwd: CWD,
    message: {
      id,
      model: 'claude-opus-5-5',
      role: 'assistant',
      content,
      usage: {
        input_tokens: usage.input ?? 0,
        cache_read_input_tokens: usage.cacheRead ?? 0,
        cache_creation_input_tokens: usage.cacheWrite ?? (usage.write5m ?? 0) + (usage.write1h ?? 0),
        output_tokens: usage.output ?? 0,
        ...(split && { cache_creation: { ephemeral_5m_input_tokens: usage.write5m ?? 0, ephemeral_1h_input_tokens: usage.write1h ?? 0 } }),
      },
    },
    ...extra,
  })
}

const text = (value: string) => ({ type: 'text', text: value })
const tool = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: `toolu_${name}`, name, input })
const IMAGE = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }

function toolResult(id: string, content: unknown[]): string {
  return JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })
}

function apiError(error: string, message: string): string {
  return JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    timestamp: at(),
    isApiErrorMessage: true,
    error,
    message: { id: `err-${clock}`, model: '<synthetic>', role: 'assistant', content: [text(message)], usage: { input_tokens: 0, output_tokens: 0 } },
  })
}

const DISCONNECTED =
  'Remote Control disconnected — signed-in claude.ai account or organization changed on this machine — run /remote-control to start a session for the current account'

function wrapUp(): string {
  return JSON.stringify({
    type: 'user',
    timestamp: at(),
    isMeta: true,
    usageLimitNote: 'wrap_up',
    message: { role: 'user', content: '[Usage limit reached; a short grace allowance remains, then this turn is cut off without warning.]' },
  })
}

function remoteChange(url: string): string {
  return JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'remote_session_change', url } })
}

/** A slash command's line as the CLI writes it into the transcript. */
function commandLine(name: string, args: string): string {
  return `<command-message>${name.slice(1)}</command-message>\n<command-name>${name}</command-name>\n<command-args>${args}</command-args>`
}

function fold(lines: string[]): TranscriptFold {
  const result = new TranscriptFold()
  for (const line of lines) result.push(line)
  return result
}

describe('TranscriptFold', () => {
  it('keeps its summary until the next line (BTN-1254)', () => {
    const transcript = fold([assistant('m1', [text('first')], { input: 5, output: 7 })])
    const first = transcript.summary()
    expect(transcript.summary()).toBe(first)
    transcript.push(assistant('m2', [text('second')], { input: 9, output: 1 }))
    const next = transcript.summary()
    expect(next).not.toBe(first)
    expect(next.tokens.input).toBe(14)
    expect(first.tokens.input).toBe(5)
  })

  it('takes the context from the last assistant answer', () => {
    const summary = fold([
      assistant('m1', [text('first')], { input: 5, cacheRead: 100, cacheWrite: 20, output: 7 }),
      assistant('m2', [text('second')], { input: 2, cacheRead: 300, cacheWrite: 40, output: 9 }),
    ]).summary()

    expect(summary.contextTokens).toBe(342)
  })

  it('counts every answer once even when it is split over several transcript lines', () => {
    const usage = { input: 2, cacheRead: 1000, cacheWrite: 50, output: 30 }
    const summary = fold([
      assistant('m1', [{ type: 'thinking', thinking: '' }], usage),
      assistant('m1', [text('looking')], usage),
      assistant('m1', [tool('Read', { file_path: `${CWD}\\src\\main.ts` })], usage),
      assistant('m2', [text('done')], { input: 1, cacheRead: 1100, cacheWrite: 10, output: 5 }),
    ]).summary()

    expect(summary.tokens).toEqual({ input: 3, output: 35, cacheRead: 2100, cacheWrite: 60 })
  })

  it('ignores sidechain answers and synthetic error messages when counting context', () => {
    const sidechain = JSON.parse(assistant('s1', [text('sub')], { input: 9999 })) as Record<string, unknown>
    sidechain.isSidechain = true
    const summary = fold([
      assistant('m1', [text('main')], { input: 10, cacheRead: 90 }),
      JSON.stringify(sidechain),
      apiError('server_error', 'API Error: 529 Overloaded.'),
    ]).summary()

    expect(summary.contextTokens).toBe(100)
    expect(summary.tokens.input).toBe(10)
  })

  it('counts the compactions by their boundaries, not those of a subagent', () => {
    const boundary = (sidechain = false) =>
      JSON.stringify({
        type: 'system',
        subtype: 'compact_boundary',
        isSidechain: sidechain,
        timestamp: at(),
        content: 'Conversation compacted',
        compactMetadata: { trigger: 'auto', preTokens: 180000, postTokens: 12000 },
      })
    expect(fold([assistant('m1', [text('first')])]).summary().compactions).toBe(0)
    const summary = fold([assistant('m1', [text('first')]), boundary(), assistant('m2', [text('second')]), boundary(true), boundary()]).summary()
    expect(summary.compactions).toBe(2)
  })

  it('estimates the context from a compaction to the next answer instead of keeping the size before it (EKR-206)', () => {
    const boundary = (postTokens?: number) =>
      JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: at(), compactMetadata: { trigger: 'auto', preTokens: 217_000, ...(postTokens !== undefined && { postTokens }) } })
    const before = [assistant('m1', [text('first')], { cacheWrite: 35_000 }), assistant('m2', [text('second')], { input: 1_000, cacheRead: 210_000 })]
    expect(fold(before).summary()).toMatchObject({ contextTokens: 211_000 })
    expect(fold(before).summary().contextEstimated).toBeUndefined()
    // The first request's context (the system prompt, the tools, the task) is what `postTokens` leaves out.
    expect(fold([...before, boundary(20_000)]).summary()).toMatchObject({ contextTokens: 55_000, contextEstimated: true })
    expect(fold([...before, boundary()]).summary()).toMatchObject({ contextTokens: 35_000, contextEstimated: true })
    expect(fold([...before, boundary(20_000), apiError('server_error', 'API Error: 529 Overloaded.')]).summary().contextEstimated).toBe(true)
    const answered = fold([...before, boundary(20_000), assistant('m3', [text('third')], { input: 2_000, cacheRead: 70_000 })]).summary()
    expect(answered.contextTokens).toBe(72_000)
    expect(answered.contextEstimated).toBeUndefined()
  })

  it('never estimates more than the context was before the compaction', () => {
    const boundary = JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: at(), compactMetadata: { trigger: 'manual', preTokens: 41_000, postTokens: 9_000 } })
    expect(fold([assistant('m1', [text('first')], { cacheWrite: 40_000 }), boundary]).summary().contextTokens).toBe(40_000)
  })

  it('shows a compaction as one divider with the tokens it saved, never its summary as the user line (BTN-1703)', () => {
    const boundary = (metadata?: Record<string, unknown>) =>
      JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: at(), content: 'Conversation compacted', ...(metadata && { compactMetadata: metadata }) })
    const summaryLine = () =>
      JSON.stringify({
        type: 'user',
        timestamp: at(),
        isCompactSummary: true,
        isVisibleInTranscriptOnly: true,
        message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.' },
      })
    for (const whole of [false, true]) {
      const transcript = new TranscriptFold(30, whole)
      const lines = [
        assistant('m1', [text('first')]),
        boundary({ trigger: 'auto', preTokens: 217565, postTokens: 18247 }),
        summaryLine(),
        assistant('m2', [text('second')]),
        boundary({ trigger: 'manual' }),
        summaryLine(),
        boundary(),
      ]
      for (const line of lines) transcript.push(line)
      expect(transcript.summary().feed.map(({ at: _, ...line }) => line)).toEqual([
        { kind: 'text', text: 'first' },
        { kind: 'compact', text: '', saved: 199318 },
        { kind: 'text', text: 'second' },
        { kind: 'compact', text: '' },
        { kind: 'compact', text: '' },
      ])
      expect(transcript.summary().compactions).toBe(3)
    }
  })

  it('keeps the prompt cache an hour from the request of the last answer when it was written with the hour lifetime', () => {
    const lines = [
      assistant('m1', [text('first')], { write1h: 4000 }),
      assistant('m2', [{ type: 'thinking', thinking: '' }], { cacheRead: 4000, write1h: 300 }),
    ]
    const requestAt = (JSON.parse(lines[1] ?? '') as { timestamp: string }).timestamp
    lines.push(assistant('m2', [text('second')], { cacheRead: 4000, write1h: 300 }))

    expect(fold(lines).summary().cache).toEqual({
      ttl: '1h',
      until: new Date(Date.parse(requestAt) + 60 * 60_000).toISOString(),
    })
  })

  it('takes the shorter lifetime when an answer wrote the cache with both', () => {
    const line = assistant('m1', [text('first')], { write1h: 4000, write5m: 200 })
    const requestAt = (JSON.parse(line) as { timestamp: string }).timestamp

    expect(fold([line]).summary().cache).toEqual({ ttl: '5m', until: new Date(Date.parse(requestAt) + 5 * 60_000).toISOString() })
  })

  it('keeps the known lifetime over an answer that only read the cache', () => {
    const lines = [assistant('m1', [text('first')], { write5m: 4000 }), assistant('m2', [text('second')], { cacheRead: 4000 })]
    const requestAt = (JSON.parse(lines[1] ?? '') as { timestamp: string }).timestamp

    expect(fold(lines).summary().cache).toEqual({ ttl: '5m', until: new Date(Date.parse(requestAt) + 5 * 60_000).toISOString() })
  })

  it('knows no cache lifetime until an answer shows which one it wrote', () => {
    expect(fold([assistant('m1', [text('first')], { cacheRead: 4000, cacheWrite: 100 })]).summary().cache).toBeNull()
  })

  it('describes the current action by the last tool call', () => {
    const summary = fold([
      assistant('m1', [text('Reading the entry point.')]),
      assistant('m2', [tool('Read', { file_path: `${CWD}\\src\\main.ts` })]),
    ]).summary()

    expect(summary.action).toMatchObject({ kind: 'tool', text: 'Read src/main.ts' })
  })

  it('falls back to the last text when it comes after the last tool call', () => {
    const summary = fold([
      assistant('m1', [tool('Bash', { command: 'npm test', description: 'Run the test suite' })]),
      assistant('m2', [text('All   tests\npass.')]),
    ]).summary()

    expect(summary.action).toMatchObject({ kind: 'text', text: 'All tests pass.' })
  })

  it('makes an API error the current action until the session acts again', () => {
    const lines = [assistant('m1', [tool('Bash', { command: 'npm test', description: 'Run the test suite' })]), apiError('rate_limit', "You've hit your session limit · resets 1:30am")]
    expect(fold(lines).summary().action).toMatchObject({ kind: 'error', text: "You've hit your session limit · resets 1:30am" })
    expect(fold([apiError('rate_limit', "You've hit your session limit · resets 1:30am")]).summary().action).toMatchObject({ kind: 'error' })
    expect(fold([...lines, assistant('m2', [text('Back to work.')])]).summary().action).toMatchObject({ kind: 'text', text: 'Back to work.' })
  })

  it('summarises tool inputs briefly', () => {
    const summary = fold([
      assistant('m1', [
        tool('Bash', { command: 'git status\ngit log', description: 'Show working tree status' }),
        tool('PowerShell', { command: 'Get-ChildItem' }),
        tool('Grep', { pattern: 'TODO', path: 'src' }),
        tool('Skill', { skill: 'huly-tracker' }),
        tool('mcp__huly__get_issue', { project: 'ABC', identifier: 'ABC-7' }),
        tool('mcp__huly__update_issue', { project: 'ABC', identifier: 'ABC-7', description: 'A long issue body' }),
        tool('Edit', { file_path: 'D:\\elsewhere\\file.ts', old_string: 'a', new_string: 'b' }),
        tool('TodoWrite', {}),
      ]),
    ]).summary()

    expect(summary.feed.map((line) => line.text)).toEqual([
      'Bash Show working tree status',
      'PowerShell Get-ChildItem',
      'Grep TODO',
      'Skill huly-tracker',
      'huly get_issue ABC-7',
      'huly update_issue ABC-7',
      'Edit D:/elsewhere/file.ts',
      'TodoWrite',
    ])
  })

  it('keeps the last 30 lines of assistant texts and tool calls', () => {
    const lines = Array.from({ length: 40 }, (_, index) => assistant(`m${index}`, [text(`step ${index}`)]))
    const summary = fold(lines).summary()

    expect(summary.feed).toHaveLength(30)
    expect(summary.feed[0]?.text).toBe('step 10')
    expect(summary.feed[29]?.text).toBe('step 39')
  })

  it('shows what people wrote to the session, without meta lines, tool results or task notifications', () => {
    const user = (content: unknown, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content }, ...extra })
    const summary = fold([
      user('ABC-7\n\nContinue   the task.', { origin: { kind: 'human' } }),
      user('Base directory for this skill', { isMeta: true }),
      assistant('m1', [tool('Read', { file_path: 'a.ts' })]),
      user([{ type: 'tool_result', content: 'ok' }]),
      user('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' } }),
      user([
        text('<browser_instruction>Use the tools.</browser_instruction>'),
        { type: 'image', source: {} },
        text('Why is it red?'),
        text('<pasted_content id="1">log</pasted_content>'),
      ]),
    ]).summary()

    expect(summary.feed.map(({ kind, text }) => ({ kind, text }))).toEqual([
      { kind: 'prompt', text: 'ABC-7 Continue the task.' },
      { kind: 'tool', text: 'Read a.ts' },
      { kind: 'prompt', text: 'Why is it red? <pasted_content id="1">log</pasted_content>' },
    ])
    expect(summary.action).toMatchObject({ kind: 'tool' })
  })

  it('shows a resumed message without the tool hint Even Keel put after it', () => {
    const line = JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: withToolHint('Go on.') } })
    expect(fold([line]).summary().feed.map(({ text }) => text)).toEqual(['Go on.'])
  })

  it('leaves out of the feed the continue Even Keel sends after a sign-in from the chat (BTN-2024)', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
    const lines = [prompt('Fix the tests.'), apiError('authentication_failed', 'Login expired · Please run /login'), prompt(SIGN_IN_CONTINUE), prompt(withToolHint(SIGN_IN_CONTINUE)), assistant('m1', [text('On it.')])]
    expect(fold(lines).summary().feed.map(({ kind, text }) => ({ kind, text }))).toEqual([
      { kind: 'prompt', text: 'Fix the tests.' },
      { kind: 'error', text: 'Login expired · Please run /login' },
      { kind: 'text', text: 'On it.' },
    ])
  })

  it('follows the turn from the last prompt and the call still running', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
    const lines = [prompt('ABC-7'), assistant('m1', [text('first')])]
    const second = prompt('Go on.')
    lines.push(second, assistant('m2', [{ type: 'thinking', thinking: '' }]), assistant('m2', [tool('Bash', { command: 'npm test' })]))
    const running = fold(lines).summary()

    expect(running.turn).toEqual({ startedAt: JSON.parse(second).timestamp, tool: 'Bash npm test' })

    lines.push(toolResult('toolu_Bash', [text('ok')]), assistant('m3', [text('done')]))
    expect(fold(lines).summary().turn).toMatchObject({ tool: null })
  })

  it('marks the turn ended at its turn_duration line, until the next prompt starts one (BTN-1507)', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
    const system = (subtype: string) => JSON.stringify({ type: 'system', subtype, timestamp: at(), durationMs: 1000 })
    const lines = [prompt('ABC-7'), assistant('m1', [text('Waiting for the run.')])]
    expect(fold(lines).summary().turn?.ended).toBeUndefined()

    lines.push(system('stop_hook_summary'), system('turn_duration'))
    expect(fold(lines).summary().turn).toMatchObject({ tool: null, ended: true })

    lines.push(prompt('<task-notification>done</task-notification>'))
    expect(fold(lines).summary().turn?.ended).toBeUndefined()
  })

  it('marks the turn answered at the text the model stopped with, before its stop hooks, until the turn goes on', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
    const said = (id: string, content: unknown[], stop: string) => {
      const entry = JSON.parse(assistant(id, content)) as { message: Record<string, unknown> }
      return JSON.stringify({ ...entry, message: { ...entry.message, stop_reason: stop } })
    }
    const lines = [prompt('ABC-7'), said('m1', [text('Reading first.')], 'tool_use')]
    expect(fold(lines).summary().turn?.answered).toBeUndefined()

    lines.push(said('m2', [{ type: 'thinking', thinking: '' }], 'end_turn'))
    expect(fold(lines).summary().turn?.answered).toBeUndefined()

    lines.push(said('m2', [text('Done.')], 'end_turn'))
    expect(fold(lines).summary().turn).toMatchObject({ tool: null, answered: true })

    // A stop hook sent the session back to work.
    const blocked = [...lines, JSON.stringify({ type: 'user', isMeta: true, timestamp: at(), message: { role: 'user', content: 'Stop hook feedback: run the tests.' } })]
    expect(fold(blocked).summary().turn?.answered).toBeUndefined()
    expect(fold([...lines, prompt('Go on.')]).summary().turn?.answered).toBeUndefined()
  })

  it('keeps the command of the last call started in the background, for a session that waits on it (BTN-960)', () => {
    const lines = [assistant('m1', [tool('Bash', { command: 'npm run lint' })])]
    expect(fold(lines).summary().backgroundCommand).toBeNull()

    lines.push(assistant('m2', [{ type: 'tool_use', id: 'toolu_bg', name: 'Bash', input: { command: 'npm test\n  -- --run', run_in_background: true } }]))
    lines.push(toolResult('toolu_bg', [text('Command running in background with ID: b1')]), assistant('m3', [tool('Read', { file_path: 'a.ts' })]))
    expect(fold(lines).summary().backgroundCommand).toBe('npm test -- --run')

    lines.push(assistant('m4', [{ type: 'tool_use', id: 'toolu_mon', name: 'Monitor', input: { command: 'tail -f build.log', description: 'build' } }]))
    expect(fold(lines).summary().backgroundCommand).toBe('tail -f build.log')
  })

  it('knows no turn before the first prompt', () => {
    expect(fold([assistant('m1', [text('hello')])]).summary().turn).toBeNull()
  })

  it('keeps texts, prompts and shell commands whole when folding the whole transcript', () => {
    const long = `Plan:\n- one\n- two\n${'x'.repeat(700)}`
    const whole = new TranscriptFold(Infinity, true)
    for (const line of [
      JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: `ABC-7\n\n${long}` } }),
      assistant('m1', [text(long), tool('Bash', { command: 'npm run build\nnpm test', description: 'Build and test' })]),
      assistant('m2', [tool('Read', { file_path: 'a.ts' })]),
    ]) {
      whole.push(line)
    }

    expect(whole.summary().feed.map(({ at: _, ...line }) => line)).toEqual([
      { kind: 'prompt', text: `ABC-7\n\n${long}` },
      { kind: 'text', text: long },
      { kind: 'tool', text: 'Bash Build and test', detail: 'npm run build\nnpm test', tool: 'toolu_Bash', name: 'Bash', subject: 'Build and test', badge: { tool: 'Bash', text: 'Bash Build and test' } },
      { kind: 'tool', text: 'Read a.ts', tool: 'toolu_Read', name: 'Read', subject: 'a.ts', badge: { tool: 'Read', text: 'Read a.ts' } },
    ])
  })

  it('numbers the lines of a whole transcript by the entries with a uuid they come from, not by the feed (BTN-1781)', () => {
    const withUuid = (line: string, uuid: string) => JSON.stringify({ ...JSON.parse(line), uuid })
    const lines = [
      withUuid(JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-7' } }), 'u1'),
      JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(), content: 'later' }),
      withUuid(assistant('m1', [{ type: 'thinking', thinking: 'hm' }]), 'u2'),
      withUuid(assistant('m2', [text('Looking.'), tool('Read', { file_path: 'a.ts' })]), 'u3'),
      withUuid(toolResult('toolu_Read', [text('x')]), 'u4'),
      withUuid(assistant('m3', [text('Done.')]), 'u5'),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)
    expect(whole.summary().feed.map((line) => [line.kind, line.entry])).toEqual([
      ['prompt', 1],
      ['text', 3],
      ['tool', 3],
      ['text', 5],
    ])

    const short = new TranscriptFold()
    for (const line of lines) short.push(line)
    expect(short.summary().feed.some((line) => line.entry !== undefined)).toBe(false)
  })

  it('adds an image line after a tool result with pictures, in a whole transcript only, the data left out', () => {
    const lines = [
      assistant('m1', [tool('Read', { file_path: `${CWD}\\.temp\\shot.png` }), tool('Grep', { pattern: 'x' })]),
      toolResult('toolu_Grep', [text('a.ts:1')]),
      toolResult('toolu_Read', [IMAGE, IMAGE]),
      toolResult('toolu_mcp', [IMAGE]),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)

    expect(whole.summary().feed.map(({ at: _, ...line }) => line)).toEqual([
      // Each entry of the fixture is a second after the one before: a call took from its call to its result.
      { kind: 'tool', text: 'Read .temp/shot.png', tool: 'toolu_Read', name: 'Read', subject: `${CWD}\\.temp\\shot.png`, badge: { tool: 'Read', text: 'Read .temp/shot.png' }, took: 2000 },
      { kind: 'tool', text: 'Grep x', tool: 'toolu_Grep', name: 'Grep', subject: 'x', badge: { tool: 'Grep', text: 'Grep' }, took: 1000 },
      { kind: 'image', text: 'shot.png', tool: 'toolu_Read', images: 2 },
      { kind: 'image', text: '', tool: 'toolu_mcp', images: 1 },
    ])
    expect(fold(lines).summary().feed.map((line) => line.kind)).toEqual(['tool', 'tool'])
  })

  it('names the tool, its subject and the size of an edit on the tool lines of a whole transcript', () => {
    const file = `${CWD}\\web\\a.ts`
    const lines = [
      assistant('m1', [
        tool('Edit', { file_path: file, old_string: 'one\ntwo\nthree', new_string: 'one\n2\n2.5\nthree' }),
        tool('Write', { file_path: file, content: 'a\nb\nc\n' }),
        tool('MultiEdit', { file_path: file, edits: [{ old_string: 'x', new_string: 'y\nz' }, { old_string: 'p\nq', new_string: '' }] }),
        tool('Grep', { pattern: 'needle' }),
        tool('Bash', { command: 'npm test' }),
      ]),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)

    expect(whole.summary().feed.map(({ name, subject, added, removed }) => ({ name, subject, added, removed }))).toEqual([
      { name: 'Edit', subject: file, added: 2, removed: 1 },
      { name: 'Write', subject: file, added: 3, removed: 0 },
      { name: 'MultiEdit', subject: file, added: 2, removed: 3 },
      { name: 'Grep', subject: 'needle', added: undefined, removed: undefined },
      { name: 'Bash', subject: undefined, added: undefined, removed: undefined },
    ])
    expect(fold(lines).summary().feed.every((line) => line.name === undefined && line.added === undefined)).toBe(true)
  })

  it("names a read's lines, a search's folder and what it found; the arguments only when results are asked for (BTN-2079)", () => {
    const lines = [
      assistant('m1', [
        tool('Read', { file_path: 'a.ts', offset: 530, limit: 17 }),
        tool('Grep', { pattern: 'from', path: 'web/src', output_mode: 'content', '-n': true }),
        tool('Glob', { pattern: '*.ts' }),
      ]),
      toolResult('toolu_Grep', [text('web/src/a.ts:3:from\nweb/src/a.ts:9:from\nweb/src/b.ts:1:from')]),
      toolResult('toolu_Glob', [text('Found 2 files\na.ts\nb.ts')]),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)
    expect(whole.summary().feed.map(({ range, scope, hits, input }) => ({ range, scope, hits, input }))).toEqual([
      { range: { from: 530, to: 546 }, scope: undefined, hits: undefined, input: undefined },
      { range: undefined, scope: 'web/src', hits: { files: 2, matches: 3 }, input: undefined },
      { range: undefined, scope: undefined, hits: undefined, input: undefined },
    ])

    const results = new TranscriptFold(Infinity, true, undefined, { results: true })
    for (const line of lines) results.push(line)
    expect(results.summary().feed[0]!.input).toEqual({ file_path: 'a.ts', offset: 530, limit: 17 })
  })

  it('marks a SendUserFile call with its caption and files, in a whole transcript only', () => {
    const input = { files: ['.temp/audit.md'], caption: 'The audit', display: 'render' }
    const lines = [assistant('m1', [tool('SendUserFile', input)])]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)

    expect(whole.summary().feed[0]!.share).toEqual(shareOf(input, CWD))
    expect(whole.summary().feed[0]!.share?.caption).toBe('The audit')
    expect(fold(lines).summary().feed[0]!.share).toBeUndefined()
  })

  it('adds a failed line after a tool result that is an error, in a whole transcript only', () => {
    const lines = [
      assistant('m1', [tool('Bash', { command: 'npm test', description: 'Run tests' })]),
      JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_Bash', is_error: true, content: 'Exit code 1\n  FAIL a.test.ts' }] },
      }),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)

    expect(whole.summary().feed.at(-1)).toMatchObject({ kind: 'failed', tool: 'toolu_Bash', text: 'Exit code 1\n  FAIL a.test.ts' })
    expect(fold(lines).summary().feed.map((line) => line.kind)).toEqual(['tool'])
  })

  it("puts a shell call's end on its line, the output's tail only for a possible check (BTN-1304)", () => {
    const result = (id: string, content: string, error: boolean) =>
      JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content }] } })
    const lines = [
      assistant('m1', [{ type: 'tool_use', id: 'toolu_test', name: 'Bash', input: { command: 'npm test 2>&1 | tail -5' } }]),
      result('toolu_test', ' Tests  1 failed | 3 passed (4)', false),
      assistant('m2', [{ type: 'tool_use', id: 'toolu_git', name: 'Bash', input: { command: 'git status' } }]),
      result('toolu_git', 'clean', false),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)
    const ended = whole.summary().feed.filter((line) => line.kind === 'tool').map((line) => line.ended)
    expect(ended).toEqual([{ failed: false, tail: 'Tests  1 failed | 3 passed (4)', found: expect.objectContaining({ vitest: { failed: true, hint: true } }) }, { failed: false }])
    expect(fold(lines).summary().feed.map((line) => line.ended)).toEqual([undefined, undefined])
  })

  it('closes a call whose approval the CLI stopped waiting for with a line of its own, and names the call', () => {
    const refusal =
      'Permission for this command was denied by a built-in Claude Code safety check, not by the user. Only a person may approve such a removal, and no person did (the permission prompt timed out, or none was shown). The command was NOT run.'
    const lines = [
      assistant('m1', [tool('Bash', { command: 'rm -rf .temp/shot/*', description: 'Clear shots' })]),
      JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_Bash', is_error: true, content: refusal }] },
      }),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)

    expect(whole.summary().feed.slice(-2)).toMatchObject([
      { kind: 'failed', tool: 'toolu_Bash', expired: true },
      { kind: 'error', notice: { code: 'session.approvalExpired', params: { tool: 'Bash' } } },
    ])
    expect(whole.summary().expiredApprovals).toEqual(['toolu_Bash'])
    expect(fold(lines).summary().expiredApprovals).toEqual(['toolu_Bash'])
    expect(fold(lines).summary().feed.map((line) => line.kind)).toEqual(['tool'])
  })

  it('takes a refusal of its own words for no expired approval', () => {
    const lines = [
      assistant('m1', [tool('Bash', { command: 'rm -rf build' })]),
      JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_Bash', is_error: true, content: 'The user denied this call: do without it.' }] },
      }),
    ]
    const whole = new TranscriptFold(Infinity, true)
    for (const line of lines) whole.push(line)

    expect(whole.summary().feed.at(-1)).not.toHaveProperty('expired')
    expect(whole.summary().expiredApprovals ?? []).toEqual([])
  })

  it('tracks the stage and does not step back to reading once editing started', () => {
    const stages = (calls: ReturnType<typeof tool>[]) =>
      fold(calls.map((call, index) => assistant(`m${index}`, [call]))).summary().stage

    expect(stages([tool('mcp__huly__get_issue', { identifier: 'ABC-1' })])).toBe('task')
    expect(stages([tool('mcp__huly__get_issue', {}), tool('Grep', { pattern: 'x' })])).toBe('recon')
    expect(stages([tool('Write', { file_path: 'a.ts' }), tool('Read', { file_path: 'b.ts' })])).toBe('edit')
    expect(stages([tool('Edit', {}), tool('Bash', { command: 'npx vitest run' })])).toBe('test')
    expect(stages([tool('Bash', { command: 'npm test' }), tool('Edit', {})])).toBe('edit')
    expect(stages([tool('Edit', {}), tool('Bash', { command: 'git add -A && git commit -m "[ABC-1] Fix"' })])).toBe('commit')
    expect(stages([tool('Bash', { command: 'git commit -m x' }), tool('Bash', { command: 'git status' })])).toBe('commit')
    expect(stages([tool('PowerShell', { command: 'git checkout main; git merge --no-edit abc-1/fix' })])).toBe('merge')
    expect(stages([tool('Agent', { subagent_type: 'runner', description: 'Run tests' })])).toBe('test')
    expect(stages([tool('Agent', { subagent_type: 'scout', description: 'Map the module' })])).toBe('recon')
  })

  it('builds the Remote Control link from the bridge session', () => {
    const summary = fold([
      JSON.stringify({ type: 'bridge-session', sessionId: 'abc', bridgeSessionId: 'cse_01Example' }),
    ]).summary()

    expect(summary.remoteUrl).toBe('https://claude.ai/code/session_01Example')
  })

  it('reports a limit hit as the last word of the session', () => {
    const summary = fold([
      assistant('m1', [text('working')]),
      apiError('rate_limit', "You've hit your session limit · resets 1:30am"),
    ]).summary()

    expect(summary.apiError).toMatchObject({ kind: 'limit', text: "You've hit your session limit · resets 1:30am" })
    expect(summary.feed.at(-1)).toMatchObject({ kind: 'error' })
  })

  it('tells an API key out of credit from the other key errors', () => {
    const empty = fold([assistant('m1', [text('working')]), apiError('billing_error', 'Credit balance is too low')]).summary()
    expect(empty.apiError).toMatchObject({ kind: 'credit', text: 'Credit balance is too low' })
    expect(fold([apiError('rate_limit', 'Request rejected (429)')]).summary().apiError).toMatchObject({ kind: 'limit' })
    expect(fold([apiError('authentication_failed', 'Invalid API key')]).summary().apiError).toMatchObject({ kind: 'auth' })
  })

  it('tells a sign-in that ran out by the CLI asking for /login, whatever error it names (BTN-2024)', () => {
    const refused = fold([apiError('unknown', 'Login expired · Please run /login')]).summary().apiError
    expect(refused).toMatchObject({ kind: 'auth', text: 'Login expired · Please run /login' })
    expect(refused?.at).toMatch(/^2026-/)
  })

  it('tells a subscription the CLI may not use, its plan lapsed or unpaid, from a sign-in refused (BTN-2013)', () => {
    const message = "Claude Code can't use your Claude subscription, usually because a payment is past due"
    expect(fold([apiError('oauth_org_not_allowed', message)]).summary().apiError).toMatchObject({ kind: 'plan', text: message })
  })

  it.each(['API', 'workspace API'])('recognizes a specified %s spending limit even when the CLI calls it unknown', (scope) => {
    const message = `API Error: 400 You have reached your specified ${scope} usage limits. You will regain access on 2026-11-01 at 00:00 UTC.`
    expect(fold([apiError('unknown', message)]).summary().apiError).toMatchObject({ kind: 'spend', text: message })
    expect(fold([apiError('unknown', 'API Error: 400 Invalid request')]).summary().apiError).toMatchObject({ kind: 'error' })
  })

  it('stops on Bedrock throttling with its own message instead of waiting it out as a limit (BTN-822)', () => {
    const summary = fold([apiError('rate_limit', 'API Error: 429 ThrottlingException: Too many tokens, please wait before trying again.')]).summary()
    expect(summary.apiError).toMatchObject({ kind: 'error', notice: { code: 'cloud.throttled' } })
    expect(summary.action).toMatchObject({ kind: 'error', notice: { code: 'cloud.throttled' } })
    const denied = fold([apiError('unknown', "API Error: 403 You don't have access to the model with the specified model id.")]).summary()
    expect(denied.apiError).toMatchObject({ kind: 'error', notice: { code: 'cloud.bedrockModelDenied' } })
  })

  it('stops on a Vertex quota refusal with its own message instead of waiting it out as a limit (BTN-823)', () => {
    const message = 'API Error: 429 {"error":{"code":429,"message":"Quota exceeded for aiplatform.googleapis.com/online_prediction_requests_per_base_model with base model: anthropic-claude-sonnet-4-5.","status":"RESOURCE_EXHAUSTED"}}'
    const summary = fold([apiError('rate_limit', message)]).summary()
    expect(summary.apiError).toMatchObject({ kind: 'error', notice: { code: 'cloud.vertexQuota' } })
    expect(summary.action).toMatchObject({ kind: 'error', notice: { code: 'cloud.vertexQuota' } })
  })

  it('stops on a Foundry rate limit with its own message instead of waiting it out as a limit (BTN-824)', () => {
    const message = 'API Error: 429 {"error":{"code":"RateLimitReached","message":"Your requests to my-sonnet have exceeded the token rate limit for your current AIServices S0 pricing tier."}}'
    const summary = fold([apiError('rate_limit', message)]).summary()
    expect(summary.apiError).toMatchObject({ kind: 'error', notice: { code: 'cloud.foundryThrottled' } })
    expect(summary.action).toMatchObject({ kind: 'error', notice: { code: 'cloud.foundryThrottled' } })
  })

  it('reports other API errors and forgets them once the session answers again', () => {
    const failed = fold([assistant('m1', [text('working')]), apiError('authentication_failed', 'OAuth session expired')])
    expect(failed.summary().apiError).toMatchObject({ kind: 'auth' })

    failed.push(assistant('m2', [text('back')]))
    expect(failed.summary().apiError).toBeNull()
  })

  it('remembers when the session last did something', () => {
    const summary = fold([assistant('m1', [text('a')]), assistant('m2', [text('b')])]).summary()
    expect(summary.lastActivityAt).toBe(new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString())
  })

  it('follows the git branch the session is on', () => {
    const summary = fold([
      assistant('m1', [text('a')], {}, { gitBranch: 'main' }),
      JSON.stringify({ type: 'user', timestamp: at(), gitBranch: 'abc-3/panel' }),
      assistant('m2', [text('b')], {}, { gitBranch: 'abc-3/panel', isSidechain: true }),
      assistant('m3', [text('c')]),
    ]).summary()
    expect(summary.gitBranch).toBe('abc-3/panel')
    expect(fold([assistant('m1', [text('a')])]).summary().gitBranch).toBeNull()
  })

  it('names the model of the last answer, not of a subagent or a synthetic message', () => {
    const on = (model: string, line: string) => line.replace('claude-opus-5-5', model)
    const summary = fold([
      assistant('m1', [text('a')]),
      on('claude-haiku-5-5', assistant('m2', [text('b')])),
      on('claude-sonnet-5-5', assistant('m3', [text('c')], {}, { isSidechain: true })),
      on('<synthetic>', assistant('m4', [text('d')])),
    ]).summary()
    expect(summary.model).toBe('claude-haiku-5-5')
    expect(fold([JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } })]).summary().model).toBeNull()
  })

  it('names the effort of the last answer, keeping the one before when a line has none', () => {
    const summary = fold([
      assistant('m1', [text('a')], {}, { effort: 'high' }),
      assistant('m2', [text('b')], {}, { effort: 'low' }),
      assistant('m3', [text('c')], {}, { effort: 'max', isSidechain: true }),
      assistant('m4', [text('d')]),
    ]).summary()
    expect(summary.effort).toBe('low')
    expect(fold([assistant('m1', [text('a')])]).summary().effort).toBeNull()
  })

  it('remembers the last real answer apart from a limit error that came after it', () => {
    const lines = [assistant('m1', [text('a')])]
    const answeredAt = new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString()
    lines.push(JSON.stringify({ type: 'user', timestamp: at() }), apiError('rate_limit', 'limit'))
    const summary = fold(lines).summary()
    expect(summary.lastReplyAt).toBe(answeredAt)
    expect(summary.lastActivityAt).not.toBe(answeredAt)
    expect(fold([apiError('rate_limit', 'limit')]).summary().lastReplyAt).toBeNull()
  })

  it('remembers when the session began', () => {
    const first = JSON.stringify({ type: 'user', timestamp: at() })
    const began = JSON.parse(first).timestamp
    const summary = fold([JSON.stringify({ type: 'queue-operation', timestamp: 'x' }), first, assistant('m1', [text('a')])]).summary()
    expect(summary.firstActivityAt).toBe(began)
  })

  it('follows the folder the session works in', () => {
    const summary = fold([
      assistant('m1', [text('a')]),
      JSON.stringify({ type: 'user', timestamp: at(), cwd: 'C:\\repos\\example-project\\.claude\\worktrees\\abc-3' }),
      assistant('m2', [text('b')], {}, { cwd: 'C:\\elsewhere', isSidechain: true }),
    ]).summary()
    expect(summary.workdir).toBe('C:\\repos\\example-project\\.claude\\worktrees\\abc-3')
    expect(fold([]).summary().workdir).toBeNull()
  })

  it('keeps a longer feed when asked to', () => {
    const lines = Array.from({ length: 50 }, (_, index) => assistant(`m${index}`, [text(`step ${index}`)]))
    const summary = fold(lines).summary()
    const long = new TranscriptFold(100)
    for (const line of lines) long.push(line)
    expect(summary.feed).toHaveLength(30)
    expect(long.summary().feed).toHaveLength(50)
  })

  it('takes a usage-limit wrap-up note as a limit hit that outlives the wrap-up answer', () => {
    const summary = fold([
      assistant('m1', [text('working')]),
      wrapUp(),
      assistant('m2', [text('Usage limit reached, stopping here.')]),
    ]).summary()

    expect(summary.apiError).toMatchObject({ kind: 'limit' })
    expect(summary.feed.some((line) => line.kind === 'error')).toBe(true)
    expect(summary.lastReplyAt).toBe(new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString())
  })

  it('forgets a wrap-up note once someone writes to the session again', () => {
    const limited = fold([assistant('m1', [text('working')]), wrapUp(), assistant('m2', [text('stopping')])])
    limited.push(JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'Go on.' } }))
    expect(limited.summary().apiError).toBeNull()
  })

  it('keeps a wrap-up note through tool results and meta lines', () => {
    const summary = fold([
      wrapUp(),
      JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } }),
      JSON.stringify({ type: 'user', timestamp: at(), isMeta: true, message: { role: 'user', content: 'reminder' } }),
    ]).summary()
    expect(summary.apiError).toMatchObject({ kind: 'limit' })
  })

  it('notices Remote Control dropping and coming back', () => {
    const dropped = fold([
      remoteChange('https://claude.ai/code/session_01First'),
      JSON.stringify({ type: 'system', subtype: 'informational', level: 'warning', timestamp: at(), content: DISCONNECTED }),
      JSON.stringify({ type: 'bridge-session', sessionId: 'abc', bridgeSessionId: 'cse_01First' }),
    ])
    expect(dropped.summary()).toMatchObject({ remoteUrl: 'https://claude.ai/code/session_01First', remoteLost: true })

    dropped.push(remoteChange('https://claude.ai/code/session_01Second'))
    expect(dropped.summary()).toMatchObject({ remoteUrl: 'https://claude.ai/code/session_01Second', remoteLost: false })
  })

  it('keeps the last message of the session whole', () => {
    const long = `Done so far:\n- one\n- two\n\nLeft:\n1. ${'x'.repeat(700)}`
    const summary = fold([assistant('m1', [text(long)]), assistant('m2', [tool('Read', { file_path: 'a.ts' })])]).summary()
    expect(summary.lastMessage).toBe(long)
    expect(fold([assistant('m1', [tool('Read', { file_path: 'a.ts' })])]).summary().lastMessage).toBeNull()
  })

  describe('checkpoint', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })

    it('takes the path from the last line of the last answer', () => {
      const summary = fold([
        assistant('m1', [tool('Write', { file_path: '.temp/handoff.md' })]),
        assistant('m2', [text('Handoff is written.\n\nCHECKPOINT: .temp/handoff.md\n')]),
      ]).summary()
      expect(summary.checkpoint).toBe('.temp/handoff.md')
    })

    it('knows no checkpoint when the last answer has no mark', () => {
      expect(fold([assistant('m1', [text('All done, merged into main.')])]).summary().checkpoint).toBeNull()
    })

    it('ignores a mark that is not the last line of the answer', () => {
      const summary = fold([assistant('m1', [text('CHECKPOINT: .temp/handoff.md\nOn second thought, I carry on myself.')])]).summary()
      expect(summary.checkpoint).toBeNull()
    })

    it('forgets a mark from an earlier answer once a later one comes without it', () => {
      const summary = fold([
        assistant('m1', [text('CHECKPOINT: .temp/handoff.md')]),
        prompt('Keep going here, do not hand over.'),
        assistant('m2', [text('Carrying on.')]),
      ]).summary()
      expect(summary.checkpoint).toBeNull()
    })

    it('forgets a mark once the session calls a tool after it', () => {
      const summary = fold([assistant('m1', [text('CHECKPOINT: .temp/handoff.md'), tool('Bash', { command: 'npm test' })])]).summary()
      expect(summary.checkpoint).toBeNull()
    })

    it('forgets a mark once someone writes to the session', () => {
      const marked = fold([assistant('m1', [text('CHECKPOINT: .temp/handoff.md')])])
      marked.push(prompt('Wait, one more thing.'))
      expect(marked.summary().checkpoint).toBeNull()
    })

    it('keeps the mark through meta lines after it', () => {
      const summary = fold([
        assistant('m1', [text('CHECKPOINT: .temp/handoff.md')]),
        JSON.stringify({ type: 'user', timestamp: at(), isMeta: true, message: { role: 'user', content: 'reminder' } }),
      ]).summary()
      expect(summary.checkpoint).toBe('.temp/handoff.md')
    })

    it('reads a mark wrapped in markdown code or bold', () => {
      expect(fold([assistant('m1', [text('Done.\n`CHECKPOINT: .temp/handoff.md`')])]).summary().checkpoint).toBe('.temp/handoff.md')
      expect(fold([assistant('m1', [text('**CHECKPOINT:** `.temp/handoff.md`  ')])]).summary().checkpoint).toBe('.temp/handoff.md')
    })

    it('reads the bare line of a note kept with Even Keel as a checkpoint without a path (BTN-1046)', () => {
      expect(fold([assistant('m1', [text('Note kept.\n\nCHECKPOINT:')])]).summary().checkpoint).toBe('')
      expect(fold([assistant('m1', [text('**CHECKPOINT:**')])]).summary().checkpoint).toBe('')
      expect(fold([assistant('m1', [text('`CHECKPOINT:`')])]).summary().checkpoint).toBe('')
      expect(fold([assistant('m1', [text('CHECKPOINT:\nmore')])]).summary().checkpoint).toBeNull()
    })
  })

  describe('handoff note as the last message (BTN-2124)', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
    const NOTE = '# Handoff note\n\n## Done\n- parser\n\n## Left\n- docs'

    it('takes the note without its closing bare line, the line still marks the checkpoint', () => {
      const summary = fold([assistant('m1', [text(`${NOTE}\n\nCHECKPOINT:`)])]).summary()
      expect(summary.note).toBe(NOTE)
      expect(summary.checkpoint).toBe('')
    })

    it('reads the head in any markdown and after a status line', () => {
      expect(messageNoteOf('status: handing over\n**Handoff note**\nDone: all.\nCHECKPOINT:')).toBe('**Handoff note**\nDone: all.')
      expect(messageNoteOf('## handoff note — BTN-1\nLeft: docs')).toBe('## handoff note — BTN-1\nLeft: docs')
    })

    it('reads a note after a short intro, which is not part of it (BTN-2180)', () => {
      const intro = 'status: handing over\n`05.md` is committed as `f9a2225`. I’m checkpointing here; the next command is:\n\n```\nnpm test\n```'
      expect(messageNoteOf(`${intro}\n\n${NOTE}`)).toBe(NOTE)
      expect(messageNoteOf(`${intro}\n\n${NOTE}\n\nCHECKPOINT:`)).toBe(NOTE)
      expect(messageNoteOf('Handing over.\r\n**Handoff note**\r\nDone: all.')).toBe('**Handoff note**\r\nDone: all.')
      expect(messageNoteOf('Handing over.\n## Handoff note — BTN-1\nDone: all.')).toBe('## Handoff note — BTN-1\nDone: all.')
      expect(messageNoteOf(`${'Long report. '.repeat(100)}\n\n${NOTE}`)).toBeNull()
    })

    it('takes no mention or quote of the head for a note (BTN-2180)', () => {
      const mentions = [
        'The format is:\n\n```markdown\n# Handoff note\n\nDone: the parser.\n```\n\nThe next session reads it.',
        'The format is:\n\n~~~~\n```\n~~~\n# Handoff note\nDone: the parser.\n~~~~',
        'The format is:\n\n    # Handoff note\n    Done: the parser.',
        'The last session wrote:\n\n> # Handoff note\n> Done: the parser.',
        'The head is\n`# Handoff note`\nand the note goes under it.',
        'What changed:\n\n**Handoff note** is read after an intro too.\nTests pass.',
        'What changed.\n\n## Handoff note parsing\n- reads an intro',
      ]
      expect(mentions.map(messageNoteOf)).toEqual(mentions.map(() => null))
    })

    it('knows no note under another head, or with the head alone', () => {
      expect(messageNoteOf('# Handoff notes of the week\nDone.')).toBeNull()
      expect(messageNoteOf('Handing over.\n# Handoff note\n\nCHECKPOINT:')).toBeNull()
      expect(messageNoteOf('# Handoff note\n\nCHECKPOINT:')).toBeNull()
    })

    it('keeps the note when the Stop hook makes the session add the forgotten bare line', () => {
      const summary = fold([
        assistant('m1', [text(NOTE)]),
        prompt('Stop hook feedback: end the note with the line CHECKPOINT: alone'),
        assistant('m2', [text('CHECKPOINT:')]),
      ]).summary()
      expect(summary.note).toBe(NOTE)
      expect(summary.checkpoint).toBe('')
    })

    it('forgets the note once the session calls a tool after it', () => {
      const summary = fold([assistant('m1', [text(NOTE), tool('mcp__tasks__handoff_write', { text: 'other' })]), assistant('m2', [text('CHECKPOINT:')])]).summary()
      expect(summary.note).toBeUndefined()
      expect(summary.checkpoint).toBe('')
    })

    it('keeps a note longer than the last message limit whole', () => {
      const long = `# Handoff note\n${'x'.repeat(MESSAGE_LIMIT + 5000)}`
      const summary = fold([assistant('m1', [text(`${long}\nCHECKPOINT:`)])]).summary()
      expect(summary.note).toBe(long)
      expect(summary.lastMessage?.length).toBe(MESSAGE_LIMIT)
    })
  })

  describe('pull request mark', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })

    it('takes the path from the last line of the last answer, apart from a checkpoint', () => {
      const summary = fold([assistant('m1', [text('Ready for review.\n\n`PULL REQUEST: .temp/pull-request.md`\n')])]).summary()
      expect(summary.pullRequest).toBe('.temp/pull-request.md')
      expect(summary.checkpoint).toBeNull()
    })

    it('forgets the mark once the session calls a tool or someone writes to it', () => {
      expect(fold([assistant('m1', [text('PULL REQUEST: .temp/pull-request.md'), tool('Bash', { command: 'git push' })])]).summary().pullRequest).toBeNull()
      const marked = fold([assistant('m1', [text('PULL REQUEST: .temp/pull-request.md')])])
      marked.push(prompt('One more thing.'))
      expect(marked.summary().pullRequest).toBeNull()
    })
  })

  describe('no changes mark', () => {
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })

    it('takes the reason from the last line of the last answer', () => {
      const summary = fold([assistant('m1', [text('Checked.\n\nNO CHANGES: `hello.txt` is already in `main`\n')])]).summary()
      expect(summary.noChanges).toBe('`hello.txt` is already in `main`')
      expect(summary.pullRequest).toBeNull()
      expect(summary.checkpoint).toBeNull()
    })

    it('reads a mark wrapped in markdown and one without a reason', () => {
      expect(noChangesOf('**NO CHANGES:** research only')).toBe('research only')
      expect(noChangesOf('**NO CHANGES: research only**')).toBe('research only')
      expect(noChangesOf('`NO CHANGES:` research only')).toBe('research only')
      expect(noChangesOf('`NO CHANGES: research only`')).toBe('research only')
      expect(noChangesOf('NO CHANGES:')).toBe('')
      expect(noChangesOf('NO CHANGES: done\nAnd a word after.')).toBeNull()
      expect(noChangesOf('There were NO CHANGES: none')).toBeNull()
    })

    it('reads the mark of a project without git, with a summary or bare', () => {
      expect(noChangesOf('The answer.\n\nTASK DONE')).toBe('')
      expect(noChangesOf('TASK DONE: three sources compared')).toBe('three sources compared')
      expect(noChangesOf('**TASK DONE**')).toBe('')
      expect(noChangesOf('`TASK DONE: found`')).toBe('found')
      expect(noChangesOf('TASK DONE soon')).toBeNull()
      expect(noChangesOf('The TASK DONE')).toBeNull()
    })

    it('gives a marked message without its mark line', () => {
      expect(withoutMark('The answer.\n\nSecond line.\n\nTASK DONE: found\n')).toBe('The answer.\n\nSecond line.')
      expect(withoutMark('NO CHANGES: nothing to do')).toBe('')
      expect(withoutMark(' An answer cut before its mark ')).toBe('An answer cut before its mark')
    })

    it('forgets the mark once the session calls a tool or someone writes to it', () => {
      expect(fold([assistant('m1', [text('NO CHANGES: done already'), tool('Bash', { command: 'git status' })])]).summary().noChanges).toBeNull()
      const marked = fold([assistant('m1', [text('NO CHANGES: done already')])])
      marked.push(prompt('One more thing.'))
      expect(marked.summary().noChanges).toBeNull()
    })
  })

  describe('push (BTN-2053)', () => {
    const push = (id: string, message: string) => ({ type: 'tool_use', id, name: 'PushNotification', input: { message } })

    it('is null with no PushNotification call', () => {
      expect(fold([assistant('m1', [text('hi')])]).summary().push).toBeNull()
    })

    it('keeps the last call, its id, time and text', () => {
      const summary = fold([assistant('m1', [push('toolu_a', 'first')]), assistant('m2', [push('toolu_b', 'Tests are\ngreen')])]).summary()
      expect(summary.push).toMatchObject({ id: 'toolu_b', text: 'Tests are green' })
      expect(summary.push?.at).toMatch(/^2026-01-01T/)
    })

    it('stays through later tool calls and prompts', () => {
      const transcript = fold([assistant('m1', [push('toolu_a', 'look'), tool('Bash', { command: 'ls' })])])
      transcript.push(JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'next' } }))
      expect(transcript.summary().push?.id).toBe('toolu_a')
    })
  })

  describe('asking', () => {
    const answer = (name: string) =>
      JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${name}`, content: 'answered' }] },
      })
    const question = () => tool('AskUserQuestion', { questions: [{ question: 'Q?', options: [{ label: 'A' }] }] })

    it('is raised while an AskUserQuestion has no result', () => {
      expect(fold([assistant('m1', [question()])]).summary().asking).toBe(true)
    })

    it('drops once the answer comes as a tool result', () => {
      const summary = fold([assistant('m1', [question()]), answer('AskUserQuestion')]).summary()
      expect(summary.asking).toBe(false)
    })

    it('stays down for other tools and stays up through an answer to another tool', () => {
      expect(fold([assistant('m1', [tool('Read', { file_path: 'a.ts' })])]).summary().asking).toBe(false)
      const open = fold([assistant('m1', [question(), tool('Read', { file_path: 'a.ts' })]), answer('Read')])
      expect(open.summary().asking).toBe(true)
    })

    it('stays down for an AskUserQuestion without a single question', () => {
      expect(fold([assistant('m1', [tool('AskUserQuestion', { questions: [] })])]).summary().asking).toBe(false)
    })
  })

  describe('questions', () => {
    const QUESTIONS = [
      {
        question: 'Which color?',
        header: 'Color',
        multiSelect: false,
        options: [
          { label: 'Red (Recommended)', description: 'Warm' },
          { label: 'Blue', description: 'Cold', preview: 'body { color: blue }' },
        ],
      },
      { question: 'Which sizes?', header: 'Size', multiSelect: true, options: [{ label: 'S', description: '' }, { label: 'L', description: '' }] },
    ]
    const ask = () => assistant('m1', [tool('AskUserQuestion', { questions: QUESTIONS })])
    const result = (toolUseResult: unknown, isError = false) =>
      JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_AskUserQuestion', content: 'done', is_error: isError }] },
        toolUseResult,
      })
    const prompt = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
    const whole = (lines: string[]) => {
      const result = new TranscriptFold(Infinity, true)
      for (const line of lines) result.push(line)
      return result
    }

    it('gives the open question with its options', () => {
      expect(fold([ask()]).summary().ask).toEqual({ id: 'toolu_AskUserQuestion', questions: QUESTIONS })
    })

    it('drops malformed questions and options, keeps the rest', () => {
      const line = assistant('m1', [
        tool('AskUserQuestion', { questions: [{ question: 'Q?', options: [{ label: 'A' }, { description: 'no label' }] }, 'junk'] }),
      ])
      expect(fold([line]).summary().ask?.questions).toEqual([
        { question: 'Q?', header: '', multiSelect: false, options: [{ label: 'A', description: '' }] },
      ])
    })

    it('carries the question on the tool line of a whole transcript only', () => {
      expect(whole([ask()]).summary().feed.at(-1)?.ask?.id).toBe('toolu_AskUserQuestion')
      expect(fold([ask()]).summary().feed.at(-1)?.ask).toBeUndefined()
    })

    it('adds an answer line when the tool returns the answers', () => {
      const summary = whole([ask(), result({ questions: QUESTIONS, answers: { 'Which color?': 'Blue', 'Which sizes?': 'S, L' } })]).summary()
      expect(summary.ask).toBeNull()
      expect(summary.feed.at(-1)).toMatchObject({
        kind: 'answer',
        text: '',
        answers: { ask: 'toolu_AskUserQuestion', answers: { 'Which color?': 'Blue', 'Which sizes?': 'S, L' } },
      })
    })

    it('takes the next prompt as the answer to a question the tool left without one', () => {
      const reply = '- "Which color?" → Blue\n- "Which sizes?" → L\n\nThanks'
      for (const lines of [[ask(), result(undefined, true), prompt(reply)], [ask(), prompt(reply)]]) {
        const summary = whole(lines).summary()
        expect(summary.ask).toBeNull()
        expect(summary.feed.at(-1)).toMatchObject({
          kind: 'answer',
          text: 'Thanks',
          answers: { ask: 'toolu_AskUserQuestion', answers: { 'Which color?': 'Blue', 'Which sizes?': 'L' } },
        })
      }
    })

    it('shows neither the interrupted result nor the synthetic reply of a question answered through a resume', () => {
      const interrupted = JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_AskUserQuestion', content: "[Tool call interrupted: the session ended before this call's result was recorded.]", is_error: true }],
        },
        toolUseResult: "[Tool call interrupted: the session ended before this call's result was recorded.]",
      })
      const synthetic = JSON.stringify({
        type: 'assistant',
        timestamp: at(),
        message: { id: 'syn-1', model: '<synthetic>', role: 'assistant', content: [text('No response requested.')], usage: { input_tokens: 0, output_tokens: 0 } },
      })
      const reply = JSON.stringify({ type: 'user', timestamp: at(), origin: { kind: 'human' }, message: { role: 'user', content: '\n- "Which color?" → Blue\n' } })
      const feed = whole([ask(), interrupted, synthetic, reply]).summary().feed
      expect(feed.map((line) => line.kind)).toEqual(['tool', 'answer'])
    })

    it('reads the answers of a question the stop lost from the prompt alone', () => {
      const reply = 'The question you asked through AskUserQuestion was lost when the session restarted:\n- "Which color?" → Blue\n  Blue — Cold'
      const line = whole([prompt(reply)]).summary().feed.at(-1)
      expect(line).toEqual({ at: expect.any(String), kind: 'answer', text: '', answers: { answers: { 'Which color?': 'Blue' } } })
    })

    it('keeps only the own words and the files of a prompt, old replies included', () => {
      const reply = "The user's reply from the Even Keel page.\n\nLook here\n\nFiles from the user:\n- C:/w/.temp/inbox/a.png\n"
      expect(whole([prompt(reply)]).summary().feed.at(-1)).toMatchObject({ kind: 'prompt', text: 'Look here', files: ['C:/w/.temp/inbox/a.png'] })
    })

    it('takes a prompt as an ordinary one once the question is answered', () => {
      const summary = whole([ask(), result({ answers: { 'Which color?': 'Blue' } }), prompt('next')]).summary()
      expect(summary.feed.at(-1)).toMatchObject({ kind: 'prompt', text: 'next' })
    })

    it('shows a call the CLI could not parse as a failed tool, not as a question', () => {
      const unparsed = assistant('m1', [tool('AskUserQuestion', { __unparsedToolInput: { questions: '[{"question": "Which' } })])
      const refused = JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_AskUserQuestion', content: '<tool_use_error>InputValidationError</tool_use_error>', is_error: true }],
        },
        toolUseResult: 'InputValidationError',
      })
      const summary = whole([unparsed, refused, prompt('next')]).summary()
      expect(summary.ask).toBeNull()
      expect(summary.feed.some((line) => line.ask !== undefined)).toBe(false)
      expect(summary.feed.map((line) => line.kind)).toEqual(['tool', 'failed', 'prompt'])
      expect(summary.feed.at(-1)).toMatchObject({ kind: 'prompt', text: 'next' })
    })
  })

  describe('chat mailbox', () => {
    const mail = (id: number, text: string, files: string[] = []) => ({
      id,
      task: 'ABC-1',
      sessionId: 's',
      text,
      files,
      postedAt: '2026-10-18T10:00:00.000Z',
      fate: 'delivered' as const,
      event: null,
      settledAt: null,
    })
    const hookContext = (message: string) =>
      JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'hook_additional_context', content: [message], hookName: 'PostToolUse:Bash' } })
    const whole = (lines: string[]) => {
      const result = new TranscriptFold(Infinity, true)
      for (const line of lines) result.push(line)
      return result
    }
    const prompts = (fold: TranscriptFold) => fold.summary().feed.filter((line) => line.kind === 'prompt')

    it('shows a message a hook put into the context as the user prompt, once per id', () => {
      const message = mailMessage([mail(7, 'Use the other parser.', ['C:/w/.temp/inbox/a.png']), mail(8, 'And skip the cache.')], 'PostToolUse', 'en')
      const summary = whole([hookContext(message), hookContext(message)])
      expect(prompts(summary)).toEqual([
        { at: expect.any(String), kind: 'prompt', text: 'Use the other parser.', files: ['C:/w/.temp/inbox/a.png'] },
        { at: expect.any(String), kind: 'prompt', text: 'And skip the cache.' },
      ])
    })

    describe('the badge status line (BTN-932)', () => {
      const human = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content }, origin: { kind: 'human' } })

      it('takes the line a hook asked for in this turn and hides it from the chat', () => {
        const summary = whole([
          assistant('m1', [tool('Read', { file_path: 'a.ts' })]),
          hookContext(statusRequest()),
          assistant('m2', [text('Now the tests.\nstatus: Writing tests for the Linear scale'), tool('Bash', { command: 'npm test' })]),
        ]).summary()
        expect(summary.badgeStatus).toEqual({ text: 'Writing tests for the Linear scale', at: expect.any(String) })
        expect(summary.feed.filter((line) => line.kind === 'text').map((line) => line.text)).toEqual(['Now the tests.'])
      })

      it('leaves a line nobody asked for as ordinary text', () => {
        const summary = whole([assistant('m1', [text('status: Writing tests')])]).summary()
        expect(summary.badgeStatus).toBeNull()
        expect(summary.feed.map((line) => line.text)).toEqual(['status: Writing tests'])
      })

      it('takes one line per request, and none for a request of an earlier turn', () => {
        const fold = whole([
          hookContext(statusRequest()),
          assistant('m1', [text('status: Reading the parser')]),
          assistant('m2', [text('status: Not asked again')]),
          hookContext(statusRequest()),
          human('Go on.'),
          assistant('m3', [text('status: Asked a turn ago')]),
        ])
        expect(fold.summary().badgeStatus?.text).toBe('Reading the parser')
        expect(fold.summary().feed.filter((line) => line.kind === 'text').map((line) => line.text)).toEqual(['status: Not asked again', 'status: Asked a turn ago'])
      })

      it('drops the status when the asked line cannot be drawn, and reads no request from a tool result', () => {
        const fold = whole([hookContext(statusRequest()), assistant('m1', [text('status: Reading')]), hookContext(statusRequest()), assistant('m2', [text('status: Пишу тесты')])])
        expect(fold.summary().badgeStatus).toBeNull()
        const read = whole([toolResult('toolu_Read', [{ type: 'text', text: statusRequest() }]), assistant('m1', [text('status: Reading')])])
        expect(read.summary().badgeStatus).toBeNull()
      })
    })

    it('ignores other attachments that happen to hold the mark', () => {
      const message = mailMessage([mail(7, 'From a file.')], 'PostToolUse', 'en')
      const edited = JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'edited_text_file', snippet: message } })
      expect(prompts(whole([edited]))).toEqual([])
    })

    it('shows a message given at a stop, without starting a new turn on the feedback', () => {
      const feedback = JSON.stringify({
        type: 'user',
        timestamp: at(),
        isMeta: true,
        message: { role: 'user', content: `Stop hook feedback:\n${mailMessage([mail(9, 'One more thing.')], 'Stop', 'en')}` },
      })
      expect(prompts(whole([feedback]))).toEqual([{ at: expect.any(String), kind: 'prompt', text: 'One more thing.' }])
    })

    it('shows a message a stop took as context the same way, and the turn goes on (BTN-2766)', () => {
      const message = mailMessage([mail(9, 'One more thing.')], 'Stop', 'en')
      const done = JSON.parse(assistant('m1', [text('Done.')])) as { message: Record<string, unknown> }
      const atStop = (attachment: object) => JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { ...attachment, hookName: 'Stop', hookEvent: 'Stop' } })
      const stopped = whole([
        JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-7' } }),
        JSON.stringify({ ...done, message: { ...done.message, stop_reason: 'end_turn' } }),
        atStop({ type: 'hook_success', content: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: message } }) }),
        atStop({ type: 'hook_additional_context', content: [message] }),
      ])
      expect(prompts(stopped).slice(1)).toEqual([{ at: expect.any(String), kind: 'prompt', text: 'One more thing.' }])
      expect(stopped.summary().turn?.answered).toBeUndefined()
    })

    it('shows a message that turned a question down, and the question is not left waiting for an answer', () => {
      const denied = JSON.stringify({
        type: 'user',
        timestamp: at(),
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_AskUserQuestion', content: mailMessage([mail(10, 'Not now.')], 'AskUserQuestion', 'en'), is_error: true }],
        },
      })
      const question = tool('AskUserQuestion', { questions: [{ question: 'Q?', options: [{ label: 'A' }] }] })
      const summary = whole([assistant('m1', [question]), denied, JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'later' } })])
      expect(summary.summary().ask).toBeNull()
      expect(prompts(summary).map((line) => line.text)).toEqual(['Not now.', 'later'])
    })

    it('does not read the mark out of an ordinary tool result', () => {
      const read = toolResult('toolu_Read', [text(mailMessage([mail(11, 'In the source.')], 'PostToolUse', 'en'))])
      expect(prompts(whole([assistant('m1', [tool('Read', { file_path: 'mail.ts' })]), read]))).toEqual([])
    })
  })

  describe('a message sent mid-turn', () => {
    const queued = (prompt: unknown, origin: Record<string, unknown>) =>
      JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin } })
    const thinking = (value: string) => ({ type: 'thinking', thinking: value, signature: 'c2ln' })

    it('shows a message the CLI took into the running turn as the user prompt, without starting a new turn', () => {
      const started = fold([JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } })])
      const turn = started.summary().turn
      started.push(queued([IMAGE, text('Should these settings go?')], { kind: 'human' }))
      const summary = started.summary()
      expect(summary.feed.at(-1)).toMatchObject({ kind: 'prompt', text: 'Should these settings go?', midTurn: true })
      expect(summary.turn).toEqual(turn)
    })

    it('marks no message mid-turn once the turn has ended (BTN-1718)', () => {
      const ended = fold([
        JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } }),
        JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: at(), durationMs: 1000 }),
        queued('Go on.', { kind: 'human' }),
      ])
      expect(ended.summary().feed.at(-1)).toEqual({ at: expect.any(String), kind: 'prompt', text: 'Go on.' })
    })

    it('takes a plain string prompt too', () => {
      expect(fold([queued('Skip the cache.', { kind: 'human' })]).summary().feed).toEqual([
        { at: expect.any(String), kind: 'prompt', text: 'Skip the cache.' },
      ])
    })

    it('leaves out what the session queued for itself', () => {
      const notice = queued('<task-notification>done</task-notification>', { kind: 'task-notification', producer: 'session-task' })
      expect(fold([notice]).summary().feed).toEqual([])
    })

    it('leaves out the notice the CLI queues after a resume with no origin, only its command mode', () => {
      const prompt = '<task-notification>\n<task-id>b1</task-id>\n<status>stopped</status>\n<summary>Background shell command didn\'t finish before the previous session ended</summary>\n</task-notification>'
      const notice = JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', prompt, commandMode: 'task-notification', renderedRole: 'system' } })
      const enqueue = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(), content: prompt })
      const session = fold([JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } }), enqueue, notice])
      const summary = session.summary()
      expect(summary.feed.map((line) => line.text)).toEqual(['ABC-1'])
      expect(summary.turn?.queued).toBeUndefined()
    })

    describe('through the inbox socket (BTN-1322)', () => {
      const mail = (id: number, text: string) => ({ id, task: 'ABC-1', session: 's1', text, files: [], sentAt: at(), fate: 'delivered' as const, event: null, settledAt: null })
      // The CLI wraps what another process writes into the inbox; Even Keel reads only its own mark inside.
      const wrapped = (id: number, text: string) => `<peer-message from="inbox">\n${mailMessage([mail(id, text)], 'inbox', 'en')}\n</peer-message>`
      const queue = (operation: string, content: string) => JSON.stringify({ type: 'queue-operation', operation, timestamp: at(), content })
      const prompt = (line: { kind: string }) => line.kind === 'prompt'

      it('shows a message taken mid-turn as the user prompt by its mark, and the queue never holds it', () => {
        const session = fold([JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } })])
        const turn = session.summary().turn
        session.push(queue('enqueue', wrapped(21, 'Use the other parser.')))
        expect(session.summary().turn?.queued).toBeUndefined()
        session.push(queued(wrapped(21, 'Use the other parser.'), { kind: 'peer' }))
        session.push(queue('remove', wrapped(21, 'Use the other parser.')))
        const summary = session.summary()
        expect(summary.feed.filter(prompt).map((line) => line.text)).toEqual(['ABC-1', 'Use the other parser.'])
        expect(summary.turn).toEqual(turn)
      })

      it('shows a message taken between turns once, and the session works on it', () => {
        const record = JSON.stringify({ type: 'user', timestamp: at(), isMeta: true, origin: { kind: 'peer' }, message: { role: 'user', content: wrapped(22, 'Now the docs.') } })
        const summary = fold([record, record]).summary()
        expect(summary.feed).toEqual([{ at: expect.any(String), kind: 'prompt', text: 'Now the docs.' }])
        expect(summary.turn?.startedAt).toEqual(expect.any(String))
      })

      it('gives a message without the mark to another session, not to the user (BTN-2216)', () => {
        const record = JSON.stringify({ type: 'user', timestamp: at(), isMeta: true, origin: { kind: 'peer' }, message: { role: 'user', content: '<peer-message>Hi.</peer-message>' } })
        expect(fold([queued('<peer-message>Hi.</peer-message>', { kind: 'peer' }), record]).summary().feed).toMatchObject([{ kind: 'peer', text: 'Hi.' }, { kind: 'peer', text: 'Hi.' }])
      })
    })

    describe('until the session takes it', () => {
      const queue = (operation: string, content?: string, extra: Record<string, unknown> = {}) =>
        JSON.stringify({ type: 'queue-operation', operation, timestamp: at(), ...(content === undefined ? {} : { content }), ...extra })
      const started = () => fold([JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } })])

      it('keeps a message the CLI queued mid-turn on the turn, not in the feed', () => {
        const session = started()
        session.push(queue('enqueue', 'Run the e2e too.\n'))
        const summary = session.summary()
        expect(summary.turn?.queued).toEqual([{ at: expect.any(String), kind: 'prompt', text: 'Run the e2e too.' }])
        expect(summary.feed.map((line) => line.text)).toEqual(['ABC-1'])
      })

      it('drops it once the running turn absorbs it, and the feed shows it', () => {
        const session = started()
        session.push(queue('enqueue', 'First.\n'))
        session.push(queue('enqueue', 'Second.\n'))
        session.push(queued('First.\n', { kind: 'human' }))
        session.push(queue('remove', 'First.\n', { reason: 'absorbed_mid_turn' }))
        expect(session.summary().turn?.queued).toEqual([{ at: expect.any(String), kind: 'prompt', text: 'Second.' }])
        session.push(queue('remove', 'Second.\n', { reason: 'absorbed_mid_turn' }))
        expect(session.summary().turn?.queued).toBeUndefined()
      })

      it('drops the first one a dequeue takes into a new turn', () => {
        const session = started()
        session.push(queue('enqueue', 'Next.\n'))
        session.push(queue('dequeue'))
        expect(session.summary().turn?.queued).toBeUndefined()
      })

      it('leaves out an enqueue with no text or one the session queued for itself, and keeps the order for them', () => {
        const session = started()
        session.push(queue('enqueue'))
        session.push(queue('enqueue', '<task-notification>done</task-notification>'))
        session.push(queue('enqueue', 'Mine.\n'))
        expect(session.summary().turn?.queued?.map((line) => line.text)).toEqual(['Mine.'])
        session.push(queue('dequeue'))
        session.push(queue('dequeue'))
        expect(session.summary().turn?.queued?.map((line) => line.text)).toEqual(['Mine.'])
      })
    })

    describe('from another session (EKR-233)', () => {
      const PEER = 'Another Claude session sent a message:\n<cross-session-message from="abc-2">The parser is ready.</cross-session-message>'
      const IDLE = '[Cross-session idle notice] "abc-2", which you messaged earlier, is now idle.'
      const START = '2026-01-01T10:00:00.000Z'
      const LATER = '2026-01-01T10:05:00.000Z'
      const user = (content: unknown, extra: Record<string, unknown> = {}) =>
        JSON.stringify({ type: 'user', timestamp: LATER, message: { role: 'user', content }, ...extra })
      const running = () => fold([user('ABC-1', { timestamp: START })])
      const ended = () => {
        const session = running()
        session.push(JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: START, durationMs: 1000 }))
        return session
      }

      it.each([
        ['a message', user(PEER, { isMeta: true, origin: { kind: 'peer' } }), ['The parser is ready.']],
        ['a message in blocks', user([text(PEER)], { isMeta: true, origin: { kind: 'peer' } }), ['The parser is ready.']],
        ['an idle notice, which has no origin', user(IDLE, { isMeta: true }), []],
      ])("starts a turn on %s between turns and never shows it as the user's", (_, record, shown) => {
        const session = ended()
        expect(session.summary().turn).toMatchObject({ startedAt: START, ended: true })
        session.push(record)
        const summary = session.summary()
        expect(summary.turn).toEqual({ startedAt: LATER, tool: null })
        expect(summary.feed.map(({ kind, text }) => ({ kind, text }))).toEqual([{ kind: 'prompt', text: 'ABC-1' }, ...shown.map((text) => ({ kind: 'peer', text }))])
      })

      it('starts no turn on a message taken mid-turn', () => {
        const session = running()
        session.push(queued(PEER, { kind: 'peer' }))
        expect(session.summary().turn).toEqual({ startedAt: START, tool: null })
      })

      it.each([
        ['a skill body', user('Base directory for this skill: …', { isMeta: true })],
        ['a text that quotes the notice', user(`Seen in the log: ${IDLE}`, { isMeta: true })],
        ['a tool result of a peer', user([{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }], { isMeta: true, origin: { kind: 'peer' } })],
      ])('starts no turn on another isMeta line: %s', (_, record) => {
        const session = ended()
        session.push(record)
        expect(session.summary().turn).toEqual({ startedAt: START, tool: null, ended: true })
      })

      it('never shows an idle notice as waiting, and keeps the order for the others', () => {
        const queue = (operation: string, content?: string) => JSON.stringify({ type: 'queue-operation', operation, timestamp: LATER, content })
        const session = running()
        session.push(queue('enqueue', IDLE))
        expect(session.summary().turn?.queued).toBeUndefined()
        session.push(queue('enqueue', 'Mine.'))
        session.push(queue('dequeue'))
        expect(session.summary().turn?.queued?.map((line) => line.text)).toEqual(['Mine.'])
      })
    })

    it('shows a slash command sent mid-turn as typed', () => {
      const started = fold([JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: 'ABC-1' } })])
      started.push(queued(commandLine('/review', 'the parser'), { kind: 'human' }))
      expect(started.summary().feed.at(-1)).toMatchObject({ kind: 'prompt', text: '/review the parser', midTurn: true })
    })
  })

  describe('narration the CLI records as thinking (BTN-2596)', () => {
    const thinking = (value: string) => ({ type: 'thinking', thinking: value, signature: 'c2ln' })
    const read = tool('Read', { file_path: 'a.ts' })

    // The lines of one message as the CLI 2.1.358 writes them: a block a line, the message's id and fields on each.
    function message(blocks: unknown[], display: string | undefined = 'updates', thinkingTokens = 831): string[] {
      return blocks.map((block) =>
        JSON.stringify({
          type: 'assistant',
          isSidechain: false,
          timestamp: at(),
          cwd: CWD,
          ...(display !== undefined && { thinkingDisplay: display }),
          message: {
            id: 'msg_01',
            model: 'claude-opus-5-6',
            role: 'assistant',
            content: [block],
            stop_reason: 'tool_use',
            usage: { input_tokens: 2, output_tokens: 1938, output_tokens_details: { thinking_tokens: thinkingTokens } },
          },
        }),
      )
    }
    const shown = (lines: string[]) => fold(lines).summary().feed.map((line) => [line.kind, line.text])

    it('shows the narration after the hidden thinking as the agent text, and as the last word of the chat', () => {
      const summary = fold(message([thinking(''), thinking('The tests pass; now the docs.'), read])).summary()
      expect(summary.feed.map((line) => [line.kind, line.text])).toEqual([
        ['text', 'The tests pass; now the docs.'],
        ['tool', expect.any(String)],
      ])
      expect(summary.lastMessage).toBe('The tests pass; now the docs.')
      expect(lastMessageOf({ ...summary, feed: summary.feed.slice(0, 1) })).toMatchObject({ from: 'agent', text: 'The tests pass; now the docs.' })
    })

    it('shows the narration of a response that did no hidden thinking', () => {
      expect(shown(message([thinking('Building the bench while it loads.'), read], 'updates', 0))[0]).toEqual(['text', 'Building the bench while it loads.'])
    })

    it('leaves out a thinking block with no text', () => {
      expect(shown(message([thinking(''), read]))).toEqual([['tool', expect.any(String)]])
    })

    it('shows a plain text block beside the hidden thinking', () => {
      expect(shown(message([thinking(''), text('Plain words.'), read]))).toEqual([
        ['text', 'Plain words.'],
        ['tool', expect.any(String)],
      ])
    })

    // Before the `updates` display a thinking block with text is the model's own thinking, summarized.
    it.each([undefined, 'summarized'])('never shows the thinking of a record with the display %s', (display) => {
      const summarized = message([thinking('I should look at the config before anything else.'), read], 'updates', 80)
        .map((line) => JSON.stringify({ ...(JSON.parse(line) as object), thinkingDisplay: display }))
      expect(shown(summarized)).toEqual([['tool', expect.any(String)]])
    })

    it('takes a status line asked by a hook out of the narration', () => {
      const hook = JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'hook_additional_context', content: [statusRequest()] } })
      const summary = fold([hook, ...message([thinking(''), thinking('status: Reading the parser'), read])]).summary()
      expect(summary.badgeStatus?.text).toBe('Reading the parser')
      expect(summary.feed.map((line) => line.kind)).toEqual(['tool'])
    })
  })

  // BTN-2384: only a client's own blocks are left out, and a page's tag is not one.
  it('shows a message that is one pasted tag, sent as blocks or waiting in the queue', () => {
    const pasted = '<div>\n  <b>Pay</b>\n</div>'
    const queued = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(), content: pasted })
    const sent = JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: [text(pasted)] } })
    const whole = new TranscriptFold(Infinity, true)
    whole.push(sent)
    whole.push(assistant('m1', [tool('Read', { file_path: 'a.ts' })]))
    whole.push(queued)
    const summary = whole.summary()
    expect(summary.feed[0]?.text).toBe(pasted)
    expect(summary.turn?.queued?.map((line) => line.text)).toEqual([pasted])
  })

  it("tells a list of a message's places in the person's words", () => {
    const note = '<page-note n="1">\nThe person points at an element.\ntext: Pay\n</page-note>'
    const sent = JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content: `${note}\n\nMove it left` } })
    expect(fold([sent]).summary().feed.map((line) => line.text)).toEqual(['[1] Move it left'])
  })

  describe('a slash command typed into the CLI (BTN-2005)', () => {
    const user = (content: string, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ type: 'user', timestamp: at(), origin: { kind: 'human' }, message: { role: 'user', content }, ...extra })
    const caveat = user('<local-command-caveat>The command below was run directly in Claude Code, not sent to you as a request.</local-command-caveat>', { isMeta: true })

    it('shows the command with its arguments as the person typed it, never the skill body', () => {
      const lines = [user(commandLine('/tally:session-audit', 'by the way, the\nlast week too')), user('Base directory for this skill: …', { isMeta: true })]
      const whole = new TranscriptFold(Infinity, true)
      for (const line of lines) whole.push(line)
      expect(whole.summary().feed).toEqual([{ at: expect.any(String), kind: 'prompt', text: '/tally:session-audit by the way, the\nlast week too' }])
    })

    it('shows a command without arguments as its name alone, in the order the CLI writes its tags', () => {
      const usage = '<command-name>/usage</command-name>\n            <command-message>usage</command-message>\n            <command-args></command-args>'
      expect(fold([caveat, user(usage)]).summary().feed).toEqual([{ at: expect.any(String), kind: 'prompt', text: '/usage' }])
    })

    it("leaves a built-in command's output out of the feed and ends the turn it started", () => {
      const output = (subtype: string) => (subtype === 'user'
        ? user('<local-command-stdout>Set model to opus</local-command-stdout>')
        : JSON.stringify({ type: 'system', subtype: 'local_command', timestamp: at(), content: '<local-command-stdout>Total cost: $0.00</local-command-stdout>' }))
      for (const kind of ['user', 'system']) {
        const summary = fold([caveat, user(commandLine('/model', 'opus')), output(kind)]).summary()
        expect(summary.feed.map((line) => line.text)).toEqual(['/model opus'])
        expect(summary.turn?.ended).toBe(true)
      }
    })

    it("keeps a model turn running when a command's output comes after the model answered", () => {
      const output = user('<local-command-stdout>Set model to opus</local-command-stdout>')
      const summary = fold([user('ABC-1'), assistant('m1', [tool('Read', { file_path: 'a.ts' })]), output]).summary()
      expect(summary.turn?.ended).toBeUndefined()
    })

    it('keeps a typed message that only mentions the tags as written', () => {
      const typed = 'Why does the page show <command-name>/x</command-name> here?'
      expect(fold([user(typed)]).summary().feed.map((line) => line.text)).toEqual([typed])
    })
  })

  it('skips blank and broken lines', () => {
    const summary = fold(['', '{not json', assistant('m1', [text('ok')], { input: 1 })]).summary()
    expect(summary.contextTokens).toBe(1)
  })
})
