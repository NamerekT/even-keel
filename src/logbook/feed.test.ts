import { describe, expect, it } from 'vitest'
import type { FeedLine, SubagentFeed } from '../sessions/transcript.js'
import { answerOf, extrasOf, findLines, hasExtras, lineText, numberOf, ownLines, readLines } from './feed.js'

const AT = '2026-11-20T14:31:05.000Z'
const line = (kind: FeedLine['kind'], text: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: AT, kind, text, ...extra })

describe('numberOf', () => {
  it('is the entry of the transcript when the line has one, otherwise its place in the feed', () => {
    expect(numberOf(line('text', 'a', { entry: 412 }), 3)).toBe(412)
    expect(numberOf(line('text', 'a'), 3)).toBe(4)
  })
})

describe('ownLines', () => {
  it('leaves out the lines of the sessions this one is a copy of, so the numbers stay those of its own file', () => {
    const feed = [
      line('prompt', 'Old request', { entry: 1, earlier: 'old' }),
      line('text', 'Old answer', { entry: 2, earlier: 'old' }),
      line('compact', '', { entry: 1 }),
      line('text', 'New answer', { entry: 4 }),
    ]
    expect(ownLines(feed).map((each, index) => [numberOf(each, index), each.text])).toEqual([[1, ''], [4, 'New answer']])
  })
})

describe('lineText', () => {
  it('names who speaks and puts a tool call in one line', () => {
    expect(lineText(line('prompt', 'fix it'))).toBe('you: fix it')
    expect(lineText(line('answer', 'yes'))).toBe('you: yes')
    expect(lineText(line('text', 'Looking.'))).toBe('agent: Looking.')
    expect(lineText(line('tool', 'Bash: npm test', { detail: 'npm test -- src/a.test.ts' }))).toBe('tool: Bash: npm test — npm test -- src/a.test.ts')
    expect(lineText(line('tool', 'Read a.ts'))).toBe('tool: Read a.ts')
    expect(lineText(line('failed', 'exit 1'))).toBe('error: exit 1')
    expect(lineText(line('error', 'overloaded'))).toBe('error: overloaded')
    expect(lineText(line('compact', ''))).toBe('— context compacted —')
  })

  it('names the other session of a message between sessions (BTN-2216)', () => {
    expect(lineText(line('peer', 'Hi.', { peer: { way: 'from', name: 'Docs' } }))).toBe('session "Docs": Hi.')
    expect(lineText(line('peer', 'Hi.', { peer: { way: 'from' } }))).toBe('another session: Hi.')
    expect(lineText(line('peer', '', { peer: { way: 'idle', name: 'Docs' } }))).toBe('— session "Docs" ended its turn —')
    expect(lineText(line('tool', 'SendMessage Hi.', { peer: { way: 'to', name: 'Docs', message: 'Hi.\n\nBye.' } }))).toBe('tool: SendMessage to session "Docs": Hi.\n\nBye.')
  })

  it('gives an answer without own words the answers it picked', () => {
    expect(lineText(line('answer', '', { answers: { ask: 'Which?', answers: { 'Which?': 'B' } } }))).toBe('you: Which? → B')
  })
})

describe('findLines', () => {
  const feed = [
    line('prompt', 'Please fix the flaky gateway test', { entry: 1 }),
    line('text', 'The gateway test waits for a port that never opens. '.repeat(10), { entry: 3 }),
    line('tool', 'Bash: npm test', { entry: 3, detail: 'npm test -- gateway' }),
    line('text', 'Done, the Gateway is fixed.', { entry: 9 }),
  ]

  it('finds the lines with every word, case aside, each as a number, a time and a short excerpt', () => {
    const text = findLines(feed, 'gateway TEST', 20)
    expect(text.split('\n')).toEqual([
      '#1 14:31 you: Please fix the flaky gateway test',
      expect.stringMatching(/^#3 14:31 agent: The gateway test waits .{100,160}…$/),
      '#3 14:31 tool: Bash: npm test — npm test -- gateway',
    ])
  })

  it('cuts the excerpt around the first word found', () => {
    const long = [line('text', `${'x'.repeat(400)} needle ${'y'.repeat(400)}`, { entry: 5 })]
    const text = findLines(long, 'needle', 20)
    expect(text).toMatch(/^#5 14:31 agent: …x+ needle y+…$/)
    expect(text.length).toBeLessThan(200)
  })

  it('says how many more hits there are past the limit', () => {
    const many = Array.from({ length: 30 }, (_, index) => line('text', `hit ${index}`))
    const text = findLines(many, 'hit', 5)
    expect(text.split('\n').slice(0, 5).map((each) => each.split(' ')[0])).toEqual(['#1', '#2', '#3', '#4', '#5'])
    expect(text).toContain('25 more hits after #5')
  })

  it('says so when nothing is found or no words are given', () => {
    expect(findLines(feed, 'kubernetes', 20)).toMatch(/^No line has every word/)
    expect(() => findLines(feed, '  ', 20)).toThrow(/words/)
  })
})

describe('readLines', () => {
  const feed = Array.from({ length: 40 }, (_, index) => line(index % 2 === 0 ? 'prompt' : 'text', `message ${index + 1}`))

  it('reads the lines of the numbers asked for', () => {
    expect(readLines(feed, { from: 3, to: 5 })).toBe('#3 14:31 you: message 3\n#4 14:31 agent: message 4\n#5 14:31 you: message 5')
  })

  it('reads a few lines either side of a number', () => {
    const text = readLines(feed, { around: 20 })
    expect(text.split('\n').map((each) => each.split(' ')[0])).toEqual(['#15', '#16', '#17', '#18', '#19', '#20', '#21', '#22', '#23', '#24', '#25'])
  })

  it('reads backwards from `to` alone and from the start with nothing asked', () => {
    expect(readLines(feed, { to: 40 }).split('\n').at(-1)).toBe('#40 14:31 agent: message 40')
    expect(readLines(feed, {}).split('\n')[0]).toBe('#1 14:31 you: message 1')
  })

  it('cuts a long message in a range, gives it whole read alone', () => {
    const long = [line('text', 'short', { entry: 414 }), line('text', 'z'.repeat(4000), { entry: 415 })]
    const range = readLines(long, { from: 414, to: 415 })
    expect(range).toMatch(/^#414 14:31 agent: short\n#415 14:31 agent: z{600} \[\+3\.4k, full: #415\]$/)
    expect(readLines(long, { from: 415, to: 415 })).toBe(`#415 14:31 agent: ${'z'.repeat(4000)}`)
  })

  it('stops near the size cap and says where to go on', () => {
    const big = Array.from({ length: 100 }, (_, index) => line('text', `${index + 1} ${'w'.repeat(500)}`))
    const text = readLines(big, { from: 1 })
    expect(text.length).toBeLessThan(9000)
    expect(text).toMatch(/\n… \d+ more lines: continue with from: #\d+$/)
  })

  it('says so when no line has the numbers asked for', () => {
    expect(readLines(feed, { from: 100, to: 120 })).toMatch(/^No line #100…#120: the session has #1…#40/)
  })
})

describe('results and subagents (BTN-1879)', () => {
  const calls: FeedLine[] = [
    line('prompt', 'ABC-7', { entry: 1 }),
    line('tool', 'Bash: npm test', { entry: 2, tool: 't1', result: 'FAIL src/gateway.test.ts\nport 4748 taken' }),
    line('failed', 'FAIL src/gateway.test.ts', { entry: 3, tool: 't1' }),
    line('tool', 'Read a.ts', { entry: 4, tool: 't2', result: 'r'.repeat(2000) }),
    line('tool', 'Task: look around', { entry: 5, tool: 't3' }),
  ]
  const agent: SubagentFeed = {
    id: 'a1b2',
    type: 'Explore',
    description: 'find the port',
    call: 't3',
    lines: [line('prompt', 'find the port', { entry: 1 }), line('text', 'The port is 4748.', { entry: 2 })],
  }

  it('finds in results only when asked, under the number of the call', () => {
    expect(findLines(calls, 'port 4748')).toMatch(/^No line/)
    expect(findLines(calls, 'port 4748', 20, { results: true })).toBe('#2 14:31 result: FAIL src/gateway.test.ts port 4748 taken')
  })

  it("reads a result after its call, cut like a long message, and drops the call's error line", () => {
    const text = readLines(calls, { from: 1, to: 4 }, true)
    expect(text).toContain('#2 14:31 tool: Bash: npm test\n#2 14:31 result: FAIL src/gateway.test.ts\nport 4748 taken\n#4 14:31 tool: Read a.ts')
    expect(text).not.toContain('error:')
    expect(text).toContain(`#4 14:31 result: ${'r'.repeat(600)} [+1.4k, full: #4]`)
    expect(readLines(calls, { from: 4, to: 4 }, true)).toBe(`#4 14:31 tool: Read a.ts\n#4 14:31 result: ${'r'.repeat(2000)}`)
    // Without results the numbers and the error line stay as they were.
    expect(readLines(calls, { from: 1, to: 4 })).toContain('#3 14:31 error: FAIL src/gateway.test.ts')
  })

  it('marks a subagent hit with its id and names the subagents at the end', () => {
    const text = findLines(calls, 'port', 20, { subagents: [agent] })
    expect(text).toBe(
      'a1b2#1 14:31 you: find the port' +
        '\na1b2#2 14:31 agent: The port is 4748.' +
        '\nSubagents searched (read one with subagent: its id): a1b2 (Explore — find the port, started by #5).',
    )
    expect(findLines(calls, 'nothing', 20, { subagents: null })).toMatch(/\nSubagents: this session's agent keeps no subagents' transcripts\.$/)
    expect(findLines(calls, 'ABC', 20, { subagents: [] })).toBe('#1 14:31 you: ABC-7\nSubagents: the session started none.')
  })

  it("answers a read of a subagent from its own lines, and says when there is none", () => {
    const read = (subagent: string, subagents?: SubagentFeed[]) =>
      answerOf({ lines: calls, ...(subagents === undefined ? {} : { subagents }) }, { tool: 'read', range: {}, results: false, subagent })
    expect(read('a1b2', [agent])).toBe(' Subagent a1b2 (Explore — find the port, started by #5), numbered on its own: it has 2 lines.\n\n#1 14:31 you: find the port\n#2 14:31 agent: The port is 4748.')
    expect(read('zz', [agent])).toBe('\n\nThe session has no subagent zz; its subagents: a1b2.')
    expect(read('zz', [])).toBe('\n\nThe session has no subagent zz; the session started none.')
    expect(read('a1b2')).toMatch(/keeps no subagents' transcripts/)
  })

  it('reads extras only for a query that asks for them', () => {
    expect(hasExtras({ tool: 'find', words: 'a', limit: 20, results: false, subagents: false })).toBe(false)
    expect(extrasOf({ tool: 'find', words: 'a', limit: 20, results: true, subagents: true })).toEqual({ results: true, subagents: true })
    expect(extrasOf({ tool: 'read', range: {}, results: false, subagent: 'a1b2' })).toEqual({ subagents: true })
  })
})
