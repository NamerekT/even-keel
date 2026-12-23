import { describe, expect, it } from 'vitest'
import type { ChatCard, ChatState } from '../../../src/chats/model.js'
import { fail } from '../../../src/notice/notice.js'
import type { SessionView } from '../../../src/state.js'
import { accountQuiet, chatActions, chatChip, chatGone, chatTone, chatsBadge, contextPercent, contextWarns, lastLook, modelText } from './projectChats.js'

describe('accountQuiet: the chat window shows its account quiet as the panel shows a cold card (BTN-1952)', () => {
  const now = new Date('2026-12-01T12:00:00.000Z')
  const view = (over: Partial<SessionView>): SessionView =>
    ({ lamp: 'idle', asking: false, ask: null, waitingFor: null, startupDialog: null, apiErrorKind: null, cache: null, lastActivityAt: null, ...over }) as SessionView

  it('is quiet once the cache went cold', () => {
    expect(accountQuiet(view({ cache: { ttl: '5m', until: '2026-12-01T11:58:00.000Z' } }), false, now)).toBe(true)
  })

  it('is loud while the cache is warm, at work or waiting for the user', () => {
    expect(accountQuiet(view({ cache: { ttl: '5m', until: '2026-12-01T12:03:00.000Z' } }), false, now)).toBe(false)
    expect(accountQuiet(view({ lamp: 'working', cache: { ttl: '5m', until: '2026-12-01T11:58:00.000Z' } }), false, now)).toBe(false)
    expect(accountQuiet(view({ asking: true, cache: { ttl: '5m', until: '2026-12-01T11:58:00.000Z' } }), false, now)).toBe(false)
  })

  it('goes by the last activity without a cache window', () => {
    expect(accountQuiet(view({ lastActivityAt: '2026-12-01T11:58:00.000Z' }), false, now)).toBe(false)
    expect(accountQuiet(view({ lastActivityAt: '2026-12-01T11:50:00.000Z' }), false, now)).toBe(true)
  })

  it('is quiet for a session the state does not list, loud for one starting', () => {
    expect(accountQuiet(null, false, now)).toBe(true)
    expect(accountQuiet(null, true, now)).toBe(false)
  })
})

function card(state: ChatState, unread = false): ChatCard {
  return {
    id: `chat-${state}`,
    project: 'p',
    title: null,
    agent: 'claude',
    account: 'a',
    model: null,
    effort: null,
    state,
    context: null,
    last: null,
    lastAt: '2026-11-19T10:00:00Z',
    raisedAt: '2026-11-19T10:00:00Z',
    unread,
    sessionId: null,
    archivedAt: null,
    successor: null,
    previous: null,
  }
}

describe('the badge of the Chats tab', () => {
  it('has none while no chat waits and none is unread', () => {
    expect(chatsBadge([card('answered'), card('working')])).toBeNull()
  })

  it('counts the unread answers in blue', () => {
    expect(chatsBadge([card('answered', true), card('cold', true), card('working')])).toEqual({ count: 2, tone: 'unread' })
  })

  it('counts the chats that wait for the user in amber, ahead of the unread ones', () => {
    expect(chatsBadge([card('waiting'), card('answered', true), card('waiting', true)])).toEqual({ count: 2, tone: 'waiting' })
  })
})

describe('the colour of a chat', () => {
  it('follows what the chat does', () => {
    const tones = (['new', 'starting', 'working', 'waiting', 'answered', 'cold', 'error', 'archived'] as const).map(chatTone)
    expect(tones).toEqual(['idle', 'working', 'working', 'waiting', 'answered', 'idle', 'error', 'idle'])
  })
})

describe('the chip of a chat', () => {
  it('names a question and the work, nothing else: a cold card fades instead (BTN-2069)', () => {
    expect(chatChip('waiting')).toBe('question')
    expect(chatChip('working')).toBe('working')
    expect(chatChip('starting')).toBe('working')
    expect(chatChip('cold')).toBeNull()
    expect(chatChip('answered')).toBeNull()
    expect(chatChip('error')).toBeNull()
  })

  it('names a turn a restart broke off instead of a question (EKR-192)', () => {
    expect(chatChip('waiting', true)).toBe('cutOff')
    expect(chatChip('waiting', undefined)).toBe('question')
  })
})

describe('the model tag', () => {
  it("names the model short, by its catalogue's name when the session has one", () => {
    expect(modelText('claude-sonnet-5-5', 'default')).toBe('Sonnet 5.5')
    expect(modelText('openai/gpt-6.1-sol', 'default')).toBe('GPT-6.1-sol')
    expect(modelText('opencode/qwen3-coder:free', 'default', 'Qwen: Qwen3 Coder (free)')).toBe('Qwen3 Coder')
  })

  it('names the default model when none was chosen', () => {
    expect(modelText(null, 'default')).toBe('default')
  })
})

describe('the context of a chat', () => {
  it('is a share of the window', () => {
    expect(contextPercent({ tokens: 24_000, window: 200_000 })).toBe(12)
  })

  it('is unknown without a session or a window', () => {
    expect(contextPercent(null)).toBeNull()
    expect(contextPercent({ tokens: 1_000, window: null })).toBeNull()
    expect(contextPercent({ tokens: 0, window: 200_000 })).toBeNull()
  })

  it("turns the card's ring to the warning colour from 70 % (BTN-2069)", () => {
    expect(contextWarns(69)).toBe(false)
    expect(contextWarns(70)).toBe(true)
    expect(contextWarns(100)).toBe(true)
  })
})

describe('the last word of a chat card (BTN-2069)', () => {
  it("leads the user's own message with the sent arrow, the agent's answer and question as plain text", () => {
    expect(lastLook({ from: 'user', text: 'a', at: '' })).toBe('mine')
    expect(lastLook({ from: 'agent', text: 'a', at: '' })).toBe('theirs')
    expect(lastLook({ from: 'ask', text: 'a', at: '' })).toBe('theirs')
  })

  it('keeps the line for a chat with no messages', () => {
    expect(lastLook(null)).toBe('none')
  })
})

describe('the ⋯ menu of a chat (BTN-1775)', () => {
  it('continues or archives a chat with a session in any state, a question and a turn too', () => {
    for (const state of ['working', 'waiting', 'answered', 'cold', 'error'] as const) {
      expect(chatActions({ ...card(state), sessionId: 's-1' })).toEqual(['continue', 'archive'])
    }
  })

  it('deletes an empty chat, one with no session yet', () => {
    expect(chatActions(card('new'))).toEqual(['delete'])
  })

  it('archives a chat continued early before its first message: it carries the old one (BTN-1776)', () => {
    expect(chatActions({ ...card('new'), previous: 'chat-0' })).toEqual(['archive'])
  })

  it('archives a chat whose first session is starting: it has one already', () => {
    expect(chatActions(card('starting'))).toEqual(['archive'])
  })

  it('has none for an archived chat', () => {
    expect(chatActions({ ...card('archived'), sessionId: 's-1', archivedAt: '2026-11-19T11:00:00Z' })).toEqual([])
  })
})

describe('chatGone: a chat whose draft nobody can send any more (EKR-231)', () => {
  const says = (answer: () => unknown) => chatGone((async () => answer()) as Parameters<typeof chatGone>[0], 'chat-1')

  it('is one the service does not know, or an archived one', async () => {
    expect(await says(() => { throw fail('chats.unknown', {}) })).toBe(true)
    expect(await says(() => ({ archivedAt: '2026-12-01T12:00:00.000Z' }))).toBe(true)
  })

  it('is not an active one, nor one the service did not tell about', async () => {
    expect(await says(() => ({ archivedAt: null }))).toBe(false)
    expect(await says(() => { throw fail('request.noAnswer', {}) })).toBe(false)
  })
})
