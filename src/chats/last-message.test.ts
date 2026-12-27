import { describe, expect, it } from 'vitest'
import { PROMPTS } from '../chain/prompts.js'
import { RolloutFold } from '../codex/rollout.js'
import { foldEvents } from '../copilot/transcript.js'
import { foldSession } from '../opencode/transcript.js'
import { replyPrompt } from '../sessions/ask.js'
import { chatQuoteHead } from '../sessions/quote-note.js'
import { TranscriptFold, type FeedLine } from '../sessions/transcript.js'
import { lastMessageOf } from './model.js'
import { handoverOf, withHandover } from './prompt.js'

const AT = '2026-12-20T10:00:00.000Z'

/** The feed each agent's transcript gives once it holds `prompt` alone, as the agent's CLI writes it. */
const FEEDS: Record<string, (prompt: string, whole?: boolean) => FeedLine[]> = {
  claude: (prompt, whole = false) => {
    const fold = new TranscriptFold(30, whole)
    fold.push(JSON.stringify({ type: 'user', timestamp: AT, message: { role: 'user', content: prompt } }))
    return fold.summary().feed
  },
  codex: (prompt, whole = false) => {
    const fold = new RolloutFold(30, whole)
    const item = { type: 'UserMessage', content: [{ type: 'text', text: prompt, text_elements: [] }] }
    fold.push(JSON.stringify({ timestamp: AT, ordinal: 1, type: 'event_msg', payload: { type: 'item_completed', thread_id: 'thread-1', item } }))
    return fold.summary().feed
  },
  copilot: (prompt, whole = false) =>
    foldEvents(JSON.stringify({ type: 'user.message', data: { content: prompt }, id: 'e1', timestamp: AT, parentId: null }), 30, whole).feed,
  opencode: (prompt, whole = false) =>
    foldSession(
      [{ id: 'msg_01', at: Date.parse(AT), data: JSON.stringify({ role: 'user' }) }],
      [{ id: 'prt_01', message: 'msg_01', at: Date.parse(AT), data: JSON.stringify({ type: 'text', text: prompt }) }],
      30,
      whole,
    ).feed,
}

const past = {
  sessionId: 'session-1',
  transcript: null,
  recent: Array.from({ length: 10 }, (_, index): FeedLine => ({ at: AT, kind: 'text', text: `Answer ${index}: ${'word '.repeat(100)}` })),
}

describe.each(Object.keys(FEEDS))("the last message of a chat from %s's transcript (BTN-2196)", (agent) => {
  const feedOf = FEEDS[agent]!
  const lastOf = (prompt: string) => lastMessageOf({ feed: feedOf(prompt), ask: null, lastActivityAt: AT })

  it.each(['en', 'ru'] as const)("is the user's words after the line about ask_user, in %s", (language) => {
    expect(lastOf(withHandover(PROMPTS[language].askUser, 'Tabs\nor spaces?', language))).toEqual({ from: 'user', text: 'Tabs or spaces?', at: AT })
  })

  it("is the user's words after a hand-over longer than a feed line", () => {
    const handover = handoverOf(past, 'en')
    expect(handover.length).toBeGreaterThan(2_000)
    expect(lastOf(withHandover(handover, 'Go on', 'en'))?.text).toBe('Go on')
  })

  it('keeps the hand-over out of a message of files alone, which has no words', () => {
    const said = replyPrompt({ from: 'page', answers: {}, text: '', files: ['a.png'] }, null, 'en')
    expect(feedOf(withHandover(PROMPTS.en.askUser, said, 'en'))).toEqual([{ at: AT, kind: 'prompt', text: '', files: ['a.png'] }])
  })

  it("is the user's words and not what they quote, however long the quote (BTN-2595)", () => {
    const quoted = `${chatQuoteHead({ by: 'agent', at: AT })}\n> ${'quoted '.repeat(100)}\n\nTry once more`
    expect(lastOf(quoted)?.text).toBe('Try once more')
  })

  it('is the names of the files of a message with no words (BTN-2595)', () => {
    const said = replyPrompt({ from: 'page', answers: {}, text: '', files: ['C:\\repo\\.temp\\inbox\\shot.png', '/home/john/log.txt'] }, null, 'en')
    expect(lastOf(said)).toEqual({ from: 'user', text: 'shot.png, log.txt', at: AT })
  })

  it('is a plain message as it is', () => {
    expect(lastOf('Tabs or spaces?\n')?.text).toBe('Tabs or spaces?')
  })

  it('leaves the prompt whole in a whole transcript, which the page splits itself', () => {
    const prompt = withHandover(PROMPTS.en.askUser, 'Tabs or spaces?', 'en')
    expect(feedOf(prompt, true)[0]?.text).toBe(prompt.trim())
  })
})
