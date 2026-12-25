import { describe, expect, it } from 'vitest'
import { withHandover } from '../../../src/chats/prompt.js'
import { PROMPTS } from '../../../src/chain/prompts.js'
import { RolloutFold } from '../../../src/codex/rollout.js'
import { foldEvents } from '../../../src/copilot/transcript.js'
import { foldSession } from '../../../src/opencode/transcript.js'
import { replyPrompt } from '../../../src/sessions/ask.js'
import { mailMessage, type Mail } from '../../../src/sessions/mail.js'
import { plainNotes } from '../../../src/sessions/page-note.js'
import { chatQuoteHead, fileNote, withOpenTab } from '../../../src/sessions/quote-note.js'
import { SIGN_IN_CONTINUE } from '../../../src/sessions/signins.js'
import { stoppedCall, stoppedNote } from '../../../src/sessions/stopped-note.js'
import { TOOL_HINT, withToolHint } from '../../../src/sessions/tool-hint.js'
import { TranscriptFold, type FeedLine } from '../../../src/sessions/transcript.js'
import { lateAnswerText } from '../../../src/secret-requests/outcome.js'
import { withUserMessage } from './chatHandover.js'
import { placeBlock } from './placeBlock.fixture.js'
import { messageText, type ReplyBlock } from './replyBlocks.js'

const NOTE = '<page-note n="2" shot="page-x.jpg">\nThe person points at an element.\ntext: Pay\n</page-note>'
const LIST = 'Files from the user:\n- C:/w/.temp/inbox/old.png\n- notes.txt'

/** What a person may paste that reads like a part of ours or the CLI's. */
const PASTED: Record<string, string> = {
  'a page note': NOTE,
  'a page note between words': `Look:\n${NOTE}\nwhat is it?`,
  "a command's output": '<local-command-stdout>Set model to opus</local-command-stdout>',
  "a command's tags": '<command-name>/help</command-name>\n<command-message>help</command-message>\n<command-args>all</command-args>',
  'a list of files': LIST,
  'a list of files between words, in Russian': 'Смотри:\n\nФайлы от пользователя:\n- C:/w/a.png\n\nчто это?',
  'lines of an old reply': "The user's reply from the Even Keel page.\n\n- \"Which color?\" → Blue\n\nThe user's comment:\nGo",
  'the line of a lost question': 'The question you asked through AskUserQuestion was lost when the session restarted:\n- "Which color?" → Blue',
  'a chat message in its mark': 'Before\n\n<even-keel-message id="12">\nReply PONG.\n</even-keel-message>\n\nafter',
  'the note on a stopped command': stoppedNote('toolu_1', 'Wait', 'en'),
  'the line of a resumed session': `Why this?\n\n${TOOL_HINT}`,
  'the words after a sign-in': SIGN_IN_CONTINUE,
  'a late answer about a secret': lateAnswerText([]),
  "the head of a user's message": "Before\nThe user's message:\n\nafter",
  "the CLI's notice of an idle session": '[Cross-session idle notice] "x", which you asked to be notified about, is idle now',
  'an expanded command': PROMPTS.en.handoff(null).trim(),
  'a page': '<!-- top -->\n<div>\n  <script>let a = 1</script>\n  <system-reminder>x</system-reminder>\n</div>',
  'a quote of a file': fileNote({ path: '/w/a.ts', from: 1, to: 2, text: 'one\ntwo' }),
  'the line over a quote of the chat': `Look:\n${chatQuoteHead({ by: 'agent', at: '2026-01-01T09:00:00.000Z' })}\n> Done.`,
  'the line on an open tab': withOpenTab('As you told it', 'the file /w/a.ts'),
  'a line with the mark of our own': '\\Files from the user:\n\\\\<page-note n="1">\n\\- a list',
}
const cases = Object.entries(PASTED)

const AT = '2026-01-01T10:00:00.000Z'
const mail = (text: string, files: string[]): Mail => ({ id: 7, task: 'ABC-1', sessionId: 's', text, files, postedAt: AT, fate: 'waiting', event: null, reason: null, settledAt: null })
const claude = (entry: Record<string, unknown>): FeedLine[] => {
  const fold = new TranscriptFold(Infinity, true)
  fold.push(JSON.stringify({ timestamp: AT, ...entry }))
  return fold.summary().feed
}
const typed = (content: string) => claude({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content } })
const reply = (text: string, files: string[]) => replyPrompt({ from: 'page', answers: {}, text, files }, null, 'en')

/** The ways a message reaches a session, each to the feed's lines its transcript gives. */
const WAYS: Record<string, (text: string, files: string[]) => FeedLine[]> = {
  Claude: (text, files) => typed(reply(text, files)),
  'Claude, trimmed by the CLI': (text, files) => typed(reply(text, files).trim()),
  'Claude, resumed': (text, files) => typed(withToolHint(reply(text, files))),
  'Claude, queued mid-turn': (text, files) => claude({ type: 'attachment', attachment: { type: 'queued_command', prompt: reply(text, files), origin: { kind: 'human' } } }),
  'the hooks of the mailbox': (text, files) => typed(mailMessage([mail(text, files)], 'Stop', 'en')),
  'a new session with the message': (text, files) => withUserMessage(typed(withHandover('Go on.', reply(text, files), 'en'))).slice(1),
  Codex: (text, files) => {
    const fold = new RolloutFold(Infinity, true)
    fold.push(JSON.stringify({ timestamp: AT, ordinal: 1, type: 'event_msg', payload: { type: 'item_completed', thread_id: 't', item: { type: 'UserMessage', content: [{ type: 'text', text: reply(text, files), text_elements: [] }] } } }))
    return fold.summary().feed
  },
  Copilot: (text, files) => foldEvents(JSON.stringify({ id: 'e1', timestamp: AT, type: 'user.message', data: { content: reply(text, files) } }), Infinity, true).feed,
  OpenCode: (text, files) => {
    const at = Date.parse(AT)
    return foldSession([{ id: 'msg_01', at, data: JSON.stringify({ role: 'user' }) }], [{ id: 'prt_01', message: 'msg_01', at, data: JSON.stringify({ type: 'text', text: reply(text, files) }) }], Infinity, true).feed
  },
}

describe.each(Object.entries(WAYS))('what a person pasted into a message, by way of: %s (BTN-2384)', (_way, feedOf) => {
  it.each(cases)('is shown whole: %s', (_name, pasted) => {
    const lines = feedOf(messageText(pasted, []), [])
    expect(lines.map((line) => [line.kind, plainNotes(line.text)])).toEqual([['prompt', pasted]])
    expect(lines[0]).not.toHaveProperty('files')
  })

  it.each(cases)('is shown whole beside a file sent with it: %s', (_name, pasted) => {
    const file = '/w/.temp/inbox/shot.png'
    const lines = feedOf(messageText(pasted, []), [file])
    expect(lines.map((line) => [plainNotes(line.text), line.files])).toEqual([[pasted, [file]]])
  })

  it.each(cases)('is shown whole under a quote and under a place: %s', (_name, pasted) => {
    const quote: ReplyBlock = { id: 'q', kind: 'text', quote: pasted, reply: pasted }
    const text = messageText('Look', [quote, placeBlock('a', pasted)])
    const quoted = pasted.split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
    const [line] = feedOf(text, [])
    expect(plainNotes(line!.text)).toBe(`Look\n\n${quoted}\n\n${pasted}\n\n[1] ${pasted}`)
  })
})

it('keeps a pasted note on a stopped command a message of the person', () => {
  expect(stoppedCall(messageText(PASTED['the note on a stopped command']!, []))).toBeNull()
  expect(stoppedCall(PASTED['the note on a stopped command']!)).toBe('toolu_1')
})

it('leaves ordinary markup as it was typed', () => {
  expect(messageText(PASTED['a page']!, [])).toBe(PASTED['a page'])
})
