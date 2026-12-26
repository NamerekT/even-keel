import { describe, expect, it } from 'vitest'
import { USER_MESSAGE_HEAD } from '../../../src/chain/user-message.js'
import { TranscriptFold, userLine, type FeedLine } from '../../../src/sessions/transcript.js'
import { fileName } from './feedLine.js'
import { observeMessages, sentFeed, shownLines, type SentLine } from './sentLines.js'

const text = (at: string, words: string): FeedLine => ({ kind: 'text', at, text: words })
const prompt = (at: string, words: string): FeedLine => ({ kind: 'prompt', at, text: words })
const sent = (id: number, line: FeedLine, after: number, extra: Partial<SentLine> = {}): SentLine => ({ id, line, after, midTurn: false, ...extra })

describe('sentFeed', () => {
  it('shows a sent line after the transcript, delivering, until the transcript has a reply after it', () => {
    const lines = [prompt('10:00', 'Start'), text('10:01', 'Done')]
    const mine = prompt('10:02', 'Next')
    const feed = sentFeed(lines, [sent(1, mine, 2)])
    expect(feed.all).toEqual([...lines, mine])
    expect(feed.marks.get(mine)).toEqual({ key: 'sent-1', delivery: 'delivering' })
    expect(feed.marks.get(lines[0]!)).toEqual({ key: null, delivery: 'delivered' })
    expect(feed.marks.has(lines[1]!)).toBe(false)
  })

  it('gives the landed transcript line the key of the sent one, delivered', () => {
    const lines = [prompt('10:00', 'Start'), text('10:01', 'Done'), text('10:02', 'Late'), prompt('10:03', 'Next')]
    const feed = sentFeed(lines, [sent(1, prompt('10:02', 'Next'), 2)])
    expect(feed.all).toEqual(lines)
    expect(feed.unread).toEqual([])
    expect(feed.marks.get(lines[3]!)).toEqual({ key: 'sent-1', delivery: 'delivered' })
  })

  it('places a send by its count in the whole transcript when only the end of it is loaded (BTN-1920)', () => {
    // Of 40 lines before the loaded part one is kept; the send saw 42, so two loaded lines are before it.
    const lines = [prompt('10:00', 'Next'), text('10:40', 'Done'), text('10:41', 'Late'), prompt('10:43', 'Next')]
    const feed = sentFeed(lines, [sent(1, prompt('10:00', 'Next'), 42)], 1 - 40)
    expect(feed.marks.get(lines[3]!)).toEqual({ key: 'sent-1', delivery: 'delivered' })
    expect(feed.marks.get(lines[0]!)).toEqual({ key: null, delivery: 'delivered' })
    expect(feed.unread).toEqual([])
  })

  it('keeps a failed line in the feed without its answers, never counted as read, and drops one with nothing left', () => {
    const words = { ...prompt('10:02', 'Why?'), kind: 'answer' as const, answers: { ask: 'toolu_1', answers: { Which: 'A' } } }
    const bare = { kind: 'answer' as const, at: '10:03', text: '', answers: { ask: 'toolu_2', answers: { Which: 'B' } } }
    const lines = [prompt('10:00', 'Start'), prompt('10:05', 'Later')]
    const feed = sentFeed(lines, [sent(1, words, 1, { failed: true }), sent(2, bare, 1, { failed: true })])
    expect(feed.all).toEqual([lines[0], { ...words, answers: undefined }, lines[1]])
    expect(feed.marks.get(feed.all[1]!)).toEqual({ key: 'sent-1', delivery: 'failed' })
    expect(feed.unread.map((each) => each.id)).toEqual([1, 2])
  })

  it('lands a send the service did not answer once the transcript has it, and never a refused one (BTN-1847)', () => {
    const lines = [prompt('10:00', 'Start'), prompt('10:03', 'Next')]
    const unsure = sentFeed(lines, [sent(1, prompt('10:02', 'Next'), 1, { failed: true, landing: () => {} })])
    expect(unsure.all).toEqual(lines)
    expect(unsure.unread).toEqual([])
    expect(unsure.marks.get(lines[1]!)).toEqual({ key: 'sent-1', delivery: 'delivered' })
    const refused = sentFeed(lines, [sent(1, prompt('10:02', 'Next'), 1, { failed: true })])
    expect(refused.all.filter((line) => line.text === 'Next')).toHaveLength(2)
  })

  it('keeps a mid-turn send in place when a different user message lands', () => {
    const mine = prompt('10:02', 'Mind X')
    const other = prompt('10:03', 'From another window')
    const feed = sentFeed([prompt('10:00', 'Start'), other], [sent(1, mine, 1, { midTurn: true })])
    expect(feed.all).toEqual([prompt('10:00', 'Start'), mine, other])
    expect(feed.marks.get(mine)?.delivery).toBe('delivering')
  })

  it('marks the decision on a tool call delivered once it is taken, with no transcript line to land on (BTN-2131)', () => {
    const decided = (decision: 'allow' | 'deny', taken: boolean, words = '') => {
      const line: FeedLine = { kind: 'answer', at: '10:02', text: words, answers: { ask: 'perm:s1:a1', answers: { 'Allow?': decision } } }
      const feed = sentFeed([prompt('10:00', 'Start')], [sent(1, line, 1, { decision, taken })])
      expect(feed.all).toEqual([prompt('10:00', 'Start'), line])
      return feed.marks.get(line)?.delivery
    }
    expect(decided('allow', false)).toBe('delivering')
    expect(decided('allow', true)).toBe('delivered')
    expect(decided('deny', true, 'Use the script')).toBe('delivered')
    // The words beside "Allow" are a message of their own, still on its way.
    expect(decided('allow', true, 'Then list the folder')).toBe('delivering')
  })

  it('claims one transcript reply per sent line, in order', () => {
    const lines = [prompt('10:00', 'One'), prompt('10:01', 'Two')]
    const feed = sentFeed(lines, [sent(1, prompt('10:00', 'One'), 0), sent(2, prompt('10:01', 'Two'), 0)])
    expect(feed.marks.get(lines[0]!)?.key).toBe('sent-1')
    expect(feed.marks.get(lines[1]!)?.key).toBe('sent-2')
  })

  it('moves the key to the user message split out of the first prompt', () => {
    const first = prompt('10:00', `Handoff note\n${USER_MESSAGE_HEAD.en}\n\nHello`)
    const feed = sentFeed([first], [sent(1, prompt('10:00', 'Hello'), 0, { first: true })])
    const marked = feed.all.filter((line) => feed.marks.get(line)?.key === 'sent-1')
    expect(marked).toHaveLength(1)
    expect(marked[0]).toBe(feed.all.at(-1))
  })
})

describe('observeMessages (BTN-1846)', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 10, 28, 22, 27, seconds)).toISOString()
  const lines = (sends: SentLine[], queued: FeedLine) => {
    const observed = observeMessages(sends, [], [queued])
    const landed: FeedLine = { ...queued, at: at(40), midTurn: true }
    const feed = sentFeed([prompt(at(0), 'Start'), text(at(20), 'Checking'), landed], observed)
    return { observed, feed, landed }
  }

  it('takes a queue line for a send the page thought went to an idle session, so it shows once', () => {
    const { observed, feed, landed } = lines([sent(1, prompt(at(10), '?'), 1)], prompt(at(12), '?'))
    expect(observed).toHaveLength(1)
    expect(feed.all.filter((line) => line.text === '?')).toEqual([landed])
    expect(feed.marks.get(landed)).toEqual({ key: 'sent-1', delivery: 'delivered' })
  })

  it("takes a queue line stamped before the send by a clock behind the browser's", () => {
    const { observed, feed } = lines([sent(1, prompt(at(15), '?'), 1, { midTurn: true })], prompt(at(12), '?'))
    expect(observed).toHaveLength(1)
    expect(feed.unread).toEqual([])
  })

  it('takes a queue line or a letter for a send the service did not answer, never for a refused one (BTN-1847)', () => {
    const unsure = sent(1, prompt(at(10), '?'), 1, { failed: true, landing: () => {}, seenMail: [] })
    expect(observeMessages([unsure], [], [prompt(at(12), '?')])).toHaveLength(1)
    const letter = { id: 1, task: 'chat-1', sessionId: 's', text: '?', files: [], postedAt: at(11), fate: 'waiting' as const, event: null, reason: null, settledAt: null }
    expect(observeMessages([unsure], [letter], [])).toEqual([{ ...unsure, mailId: 1, line: { ...unsure.line, files: [] }, returned: undefined, failed: false }])
    const refused = { ...unsure, landing: undefined }
    expect(observeMessages([refused], [], [prompt(at(12), '?')])).toHaveLength(2)
  })

  it('knows a pasted send in the queue and transcript lines, which keep at most one blank line in a row (BTN-1881)', () => {
    const typed = 'Honestly \n"""\n\n\n\nr/example  \n• A post\r\n\n\nComments:'
    const parsed = (seconds: number) => userLine(at(seconds), typed, null, true)!
    expect(parsed(12).text).not.toBe(typed)
    const { observed, feed, landed } = lines([sent(1, prompt(at(10), typed), 1)], parsed(12))
    expect(observed).toHaveLength(1)
    expect(feed.all.filter((line) => line.kind === 'prompt' && line.text !== 'Start')).toEqual([landed])
    expect(feed.marks.get(landed)).toEqual({ key: 'sent-1', delivery: 'delivered' })
    const idle = sentFeed([prompt(at(0), 'Start'), text(at(5), 'Done'), parsed(12)], [sent(1, prompt(at(10), typed), 2)])
    expect(idle.unread).toEqual([])
  })

  it('lands a sent slash command on the transcript line the CLI wrote for it, so it shows once (BTN-2005)', () => {
    const typed = '/tally:session-audit by the way\nthe last week too'
    const fold = new TranscriptFold(Infinity, true)
    fold.push(JSON.stringify({ type: 'user', timestamp: at(12), origin: { kind: 'human' }, message: { role: 'user',
      content: '<command-message>tally:session-audit</command-message>\n<command-name>/tally:session-audit</command-name>\n<command-args>by the way\nthe last week too</command-args>' } }))
    const saved = fold.summary().feed[0]!
    const feed = sentFeed([prompt(at(0), 'Start'), text(at(5), 'Done'), saved], [sent(1, prompt(at(10), typed), 2)])
    expect(feed.unread).toEqual([])
    expect(feed.all).toHaveLength(3)
    expect(feed.marks.get(saved)).toEqual({ key: 'sent-1', delivery: 'delivered' })
  })

  it("takes the letter of the session's machine for a send while the hub's letter of a higher number is in the mailbox (BTN-1983)", () => {
    const letter = (id: number, words: string, files: string[]) => ({ id, task: 'chat-1', sessionId: 's', text: words, files, postedAt: at(11),
      fate: 'waiting' as const, event: null, reason: null, settledAt: null })
    const earlier = { ...letter(4000, 'Earlier', []), fate: 'delivered' as const }
    const pictures = ['C:\\repo\\.temp\\inbox\\paste-20261201-163403.png', 'C:\\repo\\.temp\\inbox\\paste-20261201-163403-2.png']
    const send = sent(1, { ...prompt(at(10), 'Look'), files: pictures.map(fileName) }, 1, { midTurn: true, seenMail: [4000] })
    const observed = observeMessages([send], [earlier, letter(1201, 'Look', pictures)], [])
    expect(observed.map((each) => [each.id, each.mailId])).toEqual([[1, 1201], ['mail-4000', 4000]])
    const feed = sentFeed([prompt(at(0), 'Start'), text(at(20), 'Checking')], observed)
    expect(feed.all.filter((line) => line.text === 'Look')).toHaveLength(1)
    const retry = sent(2, prompt(at(30), 'Look'), 2, { seenMail: [4000, 1201] })
    expect(observeMessages([...observed, retry], [earlier, letter(1201, 'Look', pictures)], []).find((each) => each.id === 2)?.mailId).toBeUndefined()
  })

  it("lands a letter a hook gave the session on its transcript line stamped by a machine clock behind the hub's (EKR-181)", () => {
    const letter = { id: 6, task: 'chat-1', sessionId: 's', text: 'Mind X', files: [], postedAt: at(30), fate: 'delivered' as const,
      event: 'PostToolUse' as const, reason: null, settledAt: at(31) }
    const observed = observeMessages([], [letter], [])
    const landed: FeedLine = { ...prompt(at(28), 'Mind X'), midTurn: true }
    const feed = sentFeed([prompt(at(0), 'Start'), text(at(20), 'Checking'), landed, text(at(29), 'Going on')], observed)
    expect(feed.unread).toEqual([])
    expect(feed.all.filter((line) => line.text === 'Mind X')).toEqual([landed])
    expect(feed.marks.get(landed)).toEqual({ key: 'sent-mail-6', delivery: 'delivered' })
  })

  it('never lands a waiting letter on an earlier line of the same words: the session has not read it yet (EKR-181)', () => {
    const letter = { id: 6, task: 'chat-1', sessionId: 's', text: 'Mind X', files: [], postedAt: at(30), fate: 'waiting' as const,
      event: null, reason: null, settledAt: null }
    const earlier = prompt(at(10), 'Mind X')
    const waiting = observeMessages([], [letter], [])
    const feed = sentFeed([prompt(at(0), 'Start'), earlier], waiting)
    expect(feed.marks.get(earlier)).toEqual({ key: null, delivery: 'delivered' })
    expect(feed.marks.get(waiting[0]!.line)).toEqual({ key: 'sent-mail-6', delivery: 'delivering' })
  })

  it('leaves a send long before the queue line alone: the queued message is someone else\'s', () => {
    const old = sent(1, prompt(new Date(Date.parse(at(12)) - 30 * 60_000).toISOString(), '?'), 0)
    const observed = observeMessages([old], [], [prompt(at(12), '?')])
    expect(observed.map((each) => each.id)).toEqual([1, 'queue-' + JSON.stringify([at(12), '?', undefined]) + 0])
  })
})

describe('shownLines (BTN-1698)', () => {
  const mail = sent(0, prompt('09:00', 'From the inbox'), 0, { id: 'mail-3', midTurn: true, mailId: 3 })
  const opening = sent(0, prompt('09:00', 'Opening'), 0, { first: true })
  const read = [prompt('09:00', 'Opening'), text('09:01', 'Working on it')]

  it("keeps the loader over a session's mail letters until the transcript is read", () => {
    expect(shownLines('s1', undefined, [mail])).toEqual({ lines: undefined, awaitingFirstPrompt: false, starting: false })
  })

  it('keeps the loader over a reopened chat\'s first message, and the session does not look starting', () => {
    expect(shownLines('s1', undefined, [opening])).toEqual({ lines: undefined, awaitingFirstPrompt: false, starting: false })
  })

  it('shows the transcript once read, the letters mixed in by sentFeed', () => {
    expect(shownLines('s1', read, [mail, opening])).toEqual({ lines: read, awaitingFirstPrompt: false, starting: false })
  })

  it('waits for the first prompt only when the read transcript has none', () => {
    expect(shownLines('s1', [], [opening])).toEqual({ lines: [], awaitingFirstPrompt: true, starting: true })
    expect(shownLines('s1', null, [opening])).toEqual({ lines: [], awaitingFirstPrompt: true, starting: true })
  })

  it('shows a message at once while there is no session to read', () => {
    const mine = sent(0, prompt('09:00', 'Hello'), 0, { first: true, seenMail: [] })
    expect(shownLines(null, undefined, [mine])).toEqual({ lines: [], awaitingFirstPrompt: true, starting: true })
  })

  it('keeps showing a message sent from this window while the session it started is read', () => {
    const mine = sent(0, prompt('09:00', 'Hello'), 0, { first: true, seenMail: [] })
    expect(shownLines('s1', undefined, [mine])).toEqual({ lines: [], awaitingFirstPrompt: true, starting: true })
  })

  it('awaits no first prompt once a part of the chat is above the loaded lines (BTN-1920)', () => {
    const loaded: FeedLine[] = [{ kind: 'compact', at: '10:40', text: '' }]
    const first = [sent(1, prompt('10:00', 'Start'), 0, { first: true })]
    expect(shownLines('s1', loaded, first).awaitingFirstPrompt).toBe(true)
    expect(shownLines('s1', loaded, first, true)).toEqual({ lines: loaded, awaitingFirstPrompt: false, starting: false })
  })

  it('shows nothing found for a missing transcript with no sends', () => {
    expect(shownLines('s1', null, [])).toEqual({ lines: null, awaitingFirstPrompt: false, starting: false })
  })
})
