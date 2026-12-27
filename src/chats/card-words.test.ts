import { describe, expect, it } from 'vitest'
import type { Ask } from '../sessions/ask.js'
import { chatQuoteHead, fileNote } from '../sessions/quote-note.js'
import { permissionAsk } from '../sessions/permission.js'
import type { FeedLine } from '../sessions/transcript.js'
import { ABC } from '../storage/database.fixture.js'
import { setup, view } from './chats.fixture.js'

const at = (seconds: number): string => `2026-11-18T10:00:${String(seconds).padStart(2, '0')}.000Z`
const QUOTE = `${chatQuoteHead({ by: 'agent', at: at(0) })}\n> Both probes ended with nothing.`

/** A chat whose agent spoke at 10:00:05 and whose card is read at 10:00:10. */
async function talking() {
  const chat = await setup()
  const { id } = await chat.chats.create(ABC, { account: 'global', model: null, effort: null })
  await chat.chats.send(id, { text: 'Run the tests', files: [] })
  const feed: FeedLine[] = [{ at: at(5), kind: 'text', text: 'I will run them.' }]
  const session = (ask: Ask | null) => chat.sessions.splice(0, Infinity, view(id, `session-${id}`, { feed, ask, lamp: ask === null ? 'working' : 'waiting' }))
  session(null)
  chat.tick(10_000)
  return { ...chat, id, session }
}

describe("the last words of a chat's card (BTN-2595)", { timeout: 120_000 }, () => {
  it('stay over a click on a permission card, which has no words', async () => {
    const { chats, id, session, close } = await talking()
    try {
      const ask = permissionAsk('perm:1', 'Bash', { command: 'ls' }, 'en')
      session(ask)
      await chats.send(id, { text: '', answers: { [ask.questions[0]!.question]: 'Allow' }, files: [] })
      session(null)
      expect((await chats.card(id)).last).toEqual({ from: 'agent', text: 'I will run them.', at: at(5) })
    } finally {
      await close()
    }
  })

  it('are what was chosen for a question answered with no words', async () => {
    const { chats, id, session, close } = await talking()
    try {
      const ask: Ask = { id: 'ask-1', questions: [{ question: 'Tabs or spaces?', header: 'Indent', multiSelect: false, options: [{ label: 'Tabs', description: '' }] }] }
      session(ask)
      await chats.send(id, { text: '', answers: { 'Tabs or spaces?': 'Tabs' }, files: [] })
      session(null)
      expect((await chats.card(id)).last).toMatchObject({ from: 'user', text: 'Tabs' })
    } finally {
      await close()
    }
  })

  it.each([
    ['the words under a quote', `${QUOTE}\n\nTry once more`, [], 'Try once more'],
    ['the words between quotes', `${QUOTE}\n\nTry once more\n\n> And the second one.\n\nand this`, [], /^Try once more\s+and this$/],
    ['the words after a quote of a file', `${fileNote({ path: 'C:\\repo\\run.log', from: 1, to: 1, text: 'exit 1' })}\n\nWhy?`, [], 'Why?'],
    ['the quote of a message of a quote alone', QUOTE, [], '> Both probes ended with nothing.'],
    ['the names of files alone', '', ['shot.png', 'log.txt'], 'shot.png, log.txt'],
  ])('are %s', async (_name, text, names, shown) => {
    const { chats, id, close } = await talking()
    try {
      const card = await chats.send(id, { text, files: names.map((name) => ({ name, data: new Uint8Array([1]) })) })
      expect(card.last?.from).toBe('user')
      if (typeof shown === 'string') expect(card.last?.text).toBe(shown)
      else expect(card.last?.text).toMatch(shown)
    } finally {
      await close()
    }
  })
})
