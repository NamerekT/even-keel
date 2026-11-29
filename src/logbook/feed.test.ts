import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../sessions/transcript.js'
import { findLines, lineText, numberOf, readLines } from './feed.js'

const AT = '2026-11-20T14:31:05.000Z'
const line = (kind: FeedLine['kind'], text: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: AT, kind, text, ...extra })

describe('numberOf', () => {
  it('is the entry of the transcript when the line has one, otherwise its place in the feed', () => {
    expect(numberOf(line('text', 'a', { entry: 412 }), 3)).toBe(412)
    expect(numberOf(line('text', 'a'), 3)).toBe(4)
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
