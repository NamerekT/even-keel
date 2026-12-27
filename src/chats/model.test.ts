import { describe, expect, it } from 'vitest'
import type { SessionView } from '../state.js'
import { archiveDue, cardOf, chatRefOf, isChatName, isChatSession, lastAtOf, lastMessageOf, SAID_CHARS, sortActive, stateOf, unansweredOf, unreadOf, withSaid, type ChatCard, type ChatRecord } from './model.js'

const NOW = new Date('2026-11-18T12:00:00.000Z')

const view = (fields: Partial<SessionView> = {}): SessionView => ({
  task: 'chat-0123456789ab',
  sessionId: 'session-1',
  agent: 'claude',
  model: 'claude-opus-5-5',
  effort: null,
  cwd: 'C:\\repos\\example-project',
  branch: 'main',
  lamp: 'waiting',
  checkpoint: false,
  waitingFor: null,
  startupDialog: null,
  hungSince: null,
  asking: false,
  ask: null,
  apiError: null,
  apiErrorKind: null,
  startedAt: '2026-11-18T11:00:00.000Z',
  lastActivityAt: '2026-11-18T11:58:00.000Z',
  contextTokens: 42_000,
  contextWindow: 200_000,
  cache: null,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  stage: null,
  action: null,
  feed: [],
  remoteUrl: null,
  remoteOff: null,
  account: 'john.doe@example.com',
  ...fields,
})

const chat = (fields: Partial<ChatRecord> = {}): ChatRecord => ({
  id: 'chat-0123456789ab',
  project: '11111111-1111-4111-8111-111111111111',
  agent: 'claude',
  account: 'global',
  model: 'opus',
  effort: 'high',
  title: null,
  name: null,
  first: 'Why is the build slow?',
  said: 'Why is the build slow?',
  last: null,
  sessionId: 'session-1',
  machine: 'machine-1',
  createdAt: '2026-11-18T11:00:00.000Z',
  lastAt: '2026-11-18T11:00:00.000Z',
  readAt: null,
  archivedAt: null,
  successor: null,
  previous: null,
  pending: null,
  handover: null,
  packages: {},
  ...fields,
})

describe('chat names', () => {
  it('takes only the names Even Keel gives chats', () => {
    expect(isChatName('chat-0123456789ab')).toBe(true)
    expect(isChatName('ABC-12')).toBe(false)
    expect(isChatName('chat-')).toBe(false)
    expect(isChatName('chat-0123456789AB')).toBe(false)
    expect(isChatName(undefined)).toBe(false)
  })

  it("knows a chat's session by its id among the sessions, for its hooks' mail (BTN-1346)", () => {
    const views = [view(), view({ task: 'ABC-12', sessionId: 'session-2' })]
    expect(isChatSession(views, 'session-1')).toBe(true)
    expect(isChatSession(views, 'session-2')).toBe(false)
    expect(isChatSession(views, 'session-3')).toBe(false)
  })

  it('names a chat for the event log by its card title, cut, and by none while it has no words yet (BTN-2056)', () => {
    expect(chatRefOf(chat({ name: 'Review the log', title: 'Other' }))).toEqual({ id: 'chat-0123456789ab', project: chat().project, name: 'Review the log' })
    expect(chatRefOf(chat({ title: 'Speed up the build' })).name).toBe('Speed up the build')
    expect(chatRefOf(chat()).name).toBe('Why is the build slow?')
    expect(chatRefOf(chat({ first: '  ' })).name).toBeNull()
    expect(chatRefOf(chat({ first: null })).name).toBeNull()
    expect(chatRefOf(chat({ first: 'x'.repeat(300) })).name).toHaveLength(100)
  })
})

describe('the archive after a day', () => {
  it('counts from the later of the record and the session', () => {
    expect(lastAtOf(chat(), view())).toBe('2026-11-18T11:58:00.000Z')
    expect(lastAtOf(chat({ lastAt: '2026-11-18T11:59:00.000Z' }), view())).toBe('2026-11-18T11:59:00.000Z')
    expect(lastAtOf(chat(), undefined)).toBe('2026-11-18T11:00:00.000Z')
  })

  it('is due 24 hours after the last event, not before', () => {
    expect(archiveDue('2026-11-17T12:00:00.000Z', NOW)).toBe(true)
    expect(archiveDue('2026-11-17T12:00:01.000Z', NOW)).toBe(false)
  })
})

describe('the state of a chat', () => {
  it('is new before its first message and starting while its session launches', () => {
    expect(stateOf(chat({ sessionId: null }), undefined, false, NOW)).toBe('new')
    expect(stateOf(chat({ sessionId: null }), undefined, true, NOW)).toBe('starting')
  })

  it('puts waiting for the user over working', () => {
    expect(stateOf(chat(), view({ lamp: 'working' }), false, NOW)).toBe('working')
    expect(stateOf(chat(), view({ lamp: 'working', waitingFor: 'permission' }), false, NOW)).toBe('waiting')
    expect(stateOf(chat(), view({ asking: true }), false, NOW)).toBe('waiting')
  })

  it('waits for the user while a secret request of it is open, its turn over or its cache cold (BTN-2397)', () => {
    const asked = true
    const over = view({ cache: { ttl: '5m', until: '2026-11-18T12:03:00.000Z' } })
    expect(stateOf(chat(), over, false, NOW, asked)).toBe('waiting')
    expect(stateOf(chat(), over, false, new Date(NOW.getTime() + 60 * 60_000), asked)).toBe('waiting')
    expect(stateOf(chat(), view({ lamp: 'working' }), false, NOW, asked)).toBe('waiting')
    expect(stateOf(chat({ archivedAt: '2026-11-18T11:00:00.000Z' }), over, false, NOW, asked)).toBe('archived')
  })

  it('allows time for the first session report and still recognizes a missing cold session', () => {
    const last = { from: 'user' as const, text: 'Hello', at: NOW.toISOString() }
    expect(stateOf(chat({ last }), undefined, false, NOW)).toBe('starting')
    expect(stateOf(chat({ last }), view({ lamp: 'working' }), false, NOW)).toBe('working')
    expect(stateOf(chat({ last }), undefined, false, new Date(NOW.getTime() + 300_000))).toBe('cold')
    expect(stateOf(chat({ last: { ...last, from: 'agent' } }), undefined, false, NOW)).toBe('cold')
  })

  describe('with a message the session has not answered (EKR-257)', () => {
    const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000)
    const last = { from: 'user' as const, text: 'And the tests?', at: at(-3).toISOString() }
    const prompt = (seconds: number) => ({ at: at(seconds).toISOString(), kind: 'prompt' as const, text: 'And the tests?' })
    const reply = (seconds: number) => ({ at: at(seconds).toISOString(), kind: 'text' as const, text: 'They run twice.' })
    const warm = { cache: { ttl: '5m' as const, until: at(200).toISOString() } }

    it('is starting while the idle session has nothing of the first one, for the boot wait and no longer', () => {
      const booting = view({ startedAt: at(-8).toISOString(), lastActivityAt: null, contextTokens: 0 })
      expect(stateOf(chat({ last }), booting, false, NOW)).toBe('starting')
      expect(unansweredOf(chat({ last }), booting, NOW)).toBe(true)
      expect(stateOf(chat({ last }), booting, false, at(300))).toBe('cold')
      expect(unansweredOf(chat({ last }), booting, at(300))).toBe(false)
    })

    it('counts the wait from the start of a session launched long after its message', () => {
      const old = { ...last, at: at(-3600).toISOString() }
      expect(unansweredOf(chat({ last: old }), view({ startedAt: at(-8).toISOString() }), NOW)).toBe(true)
      expect(unansweredOf(chat({ last: old }), view({ startedAt: at(-3600).toISOString() }), NOW)).toBe(false)
    })

    it('is working between a later one and its turn, and shows that message, not the answer before it', () => {
      const idle = view({ feed: [prompt(-60), reply(-50)], turnEnded: true, ...warm })
      expect(cardOf(chat({ last }), idle, false, NOW)).toMatchObject({ state: 'working', last, unread: false })
      expect(unansweredOf(chat({ last }), idle, NOW)).toBe(true)
      expect(cardOf(chat({ last }), idle, false, at(300)).last?.from).toBe('agent')
    })

    it('is unanswered once the transcript holds the message though the lamp is still idle, until its turn ends', () => {
      const taken = view({ feed: [reply(-50), prompt(-2)], ...warm })
      expect(unansweredOf(chat({ last }), taken, NOW)).toBe(true)
      expect(unansweredOf(chat({ last }), { ...taken, turnEnded: true }, NOW)).toBe(false)
    })

    it('is answered as before once the answer came', () => {
      const answered = view({ feed: [prompt(-2), reply(-1)], ...warm })
      expect(stateOf(chat({ last }), answered, false, NOW)).toBe('answered')
      expect(unansweredOf(chat({ last }), answered, NOW)).toBe(false)
    })

    it('still shows an error and a question over it', () => {
      const feed = [reply(-50)]
      expect(stateOf(chat({ last }), view({ feed, lamp: 'error' }), false, NOW)).toBe('error')
      const ask = { id: 'call-1', questions: [{ question: 'Which branch?', header: 'Branch', options: [], multiSelect: false }] }
      expect(cardOf(chat({ last }), view({ feed, asking: true, ask }), false, NOW)).toMatchObject({ state: 'waiting', last: { from: 'ask' } })
    })
  })

  it('tells a warm cache from a cold one, and an error', () => {
    expect(stateOf(chat(), view({ cache: { ttl: '5m', until: '2026-11-18T12:03:00.000Z' } }), false, NOW)).toBe('answered')
    expect(stateOf(chat(), view({ cache: { ttl: '5m', until: '2026-11-18T11:59:00.000Z' } }), false, NOW)).toBe('cold')
    expect(stateOf(chat(), view({ lastActivityAt: '2026-11-18T11:58:00.000Z' }), false, NOW)).toBe('answered')
    expect(stateOf(chat(), view({ lastActivityAt: '2026-11-18T11:50:00.000Z' }), false, NOW)).toBe('cold')
    expect(stateOf(chat(), view({ lamp: 'limit' }), false, NOW)).toBe('error')
    expect(stateOf(chat(), view({ apiErrorKind: 'auth' }), false, NOW)).toBe('error')
    expect(stateOf(chat({ archivedAt: '2026-11-18T11:00:00.000Z' }), view({ lamp: 'working' }), false, NOW)).toBe('archived')
  })

  it('waits for the user, never answered nor cold, when a restart broke its turn off (EKR-192)', () => {
    const cut = view({ lamp: 'waiting', cutOff: true, lastActivityAt: '2026-11-18T11:58:00.000Z' })
    expect(stateOf(chat(), cut, false, NOW)).toBe('waiting')
    expect(stateOf(chat(), cut, false, new Date(NOW.getTime() + 60 * 60_000))).toBe('waiting')
    expect(stateOf(chat(), { ...cut, cache: { ttl: '5m', until: '2026-11-18T11:59:00.000Z' } }, false, NOW)).toBe('waiting')
    expect(cardOf(chat(), cut, false, NOW)).toMatchObject({ state: 'waiting', cutOff: true })
    expect(cardOf(chat(), view(), false, NOW).cutOff).toBeUndefined()
    expect(cardOf(chat({ archivedAt: '2026-11-18T11:59:00.000Z' }), cut, false, NOW).cutOff).toBeUndefined()
  })

  it("carries the chat's own packages, for the window that continues it (BTN-2051)", () => {
    expect(cardOf(chat({ packages: { 'lint@example': false } }), view(), false, NOW).packages).toEqual({ 'lint@example': false })
    expect(cardOf(chat({ packages: {} }), view(), false, NOW).packages).toBeUndefined()
  })
})

describe('the last message', () => {
  it('is the newest line with words, the user\'s or the agent\'s', () => {
    const feed = [
      { at: '2026-11-18T11:50:00.000Z', kind: 'prompt' as const, text: 'Why is the build slow?' },
      { at: '2026-11-18T11:51:00.000Z', kind: 'text' as const, text: 'The tests run twice.' },
      { at: '2026-11-18T11:52:00.000Z', kind: 'tool' as const, text: 'Read' },
    ]
    expect(lastMessageOf(view({ feed }))).toEqual({ from: 'agent', text: 'The tests run twice.', at: '2026-11-18T11:51:00.000Z' })
    expect(lastMessageOf(view({ feed: feed.slice(0, 1) }))?.from).toBe('user')
  })

  it('is what was chosen once the transcript holds an answer with no words (BTN-2595)', () => {
    const feed = [
      { at: '2026-11-18T11:51:00.000Z', kind: 'text' as const, text: 'One question first.' },
      { at: '2026-11-18T11:52:00.000Z', kind: 'answer' as const, text: '', answers: { ask: 'call-1', answers: { 'Which branch?': 'dev' } } },
    ]
    expect(lastMessageOf(view({ feed }))).toEqual({ from: 'user', text: 'dev', at: '2026-11-18T11:52:00.000Z' })
  })

  it('is the question the session asks', () => {
    const ask = { id: 'call-1', questions: [{ question: 'Which branch?', header: 'Branch', options: [], multiSelect: false }] }
    expect(lastMessageOf(view({ ask }))).toMatchObject({ from: 'ask', text: 'Which branch?' })
  })

  it('is unread when the agent wrote after the user opened the chat', () => {
    const last = { from: 'agent' as const, text: 'Done.', at: '2026-11-18T11:51:00.000Z' }
    expect(unreadOf(last, null)).toBe(true)
    expect(unreadOf(last, '2026-11-18T11:50:00.000Z')).toBe(true)
    expect(unreadOf(last, '2026-11-18T11:52:00.000Z')).toBe(false)
    expect(unreadOf({ ...last, from: 'user' }, null)).toBe(false)
  })
})

describe('what the user said', () => {
  it('keeps the newest words', () => {
    expect(withSaid('', ' First ')).toBe('First')
    expect(withSaid('First', 'Second')).toBe('First\nSecond')
    const long = withSaid('x'.repeat(SAID_CHARS), 'tail')
    expect(long.length).toBe(SAID_CHARS)
    expect(long.endsWith('\ntail')).toBe(true)
  })
})

describe('the card', () => {
  it('takes the title from the transcript, else the first message, and the last message from the session', () => {
    const feed = [{ at: '2026-11-18T11:58:00.000Z', kind: 'text' as const, text: 'Done.' }]
    const card = cardOf(chat(), view({ feed }), false, NOW)
    expect(card).toMatchObject({ title: 'Why is the build slow?', state: 'answered', unread: true, context: { tokens: 42_000, window: 200_000 } })
    expect(cardOf(chat({ title: 'Slow build' }), undefined, false, NOW).title).toBe('Slow build')
    expect(cardOf(chat({ title: 'chat-0123456789ab' }), undefined, false, NOW).title).toBe('Why is the build slow?')
  })

  it("puts the user's name of the chat over the transcript's title and the first message (BTN-1774)", () => {
    expect(cardOf(chat({ name: 'Build speed', title: 'Slow build' }), undefined, false, NOW).title).toBe('Build speed')
    expect(cardOf(chat({ name: 'Build speed' }), undefined, false, NOW).title).toBe('Build speed')
  })

  it("names the chat's model as its session's catalogue does, only while the session answers with it", () => {
    const model = 'openrouter/nvidia/nemotron-ultra:free'
    const title = 'NVIDIA: Nemotron Ultra (free)'
    expect(cardOf(chat({ model }), view({ model, modelTitle: title }), false, NOW).modelTitle).toBe(title)
    expect(cardOf(chat({ model }), view({ model: 'opencode/other', modelTitle: 'Other' }), false, NOW).modelTitle).toBeUndefined()
    expect(cardOf(chat({ model }), undefined, false, NOW).modelTitle).toBeUndefined()
  })

  it('of an archived chat keeps the last message it had', () => {
    const last = { from: 'agent' as const, text: 'Kept.', at: '2026-11-17T10:00:00.000Z' }
    const feed = [{ at: '2026-11-18T11:58:00.000Z', kind: 'text' as const, text: 'Later.' }]
    expect(cardOf(chat({ archivedAt: '2026-11-18T10:00:00.000Z', last }), view({ feed }), false, NOW).last).toEqual(last)
  })

  it('lists the chats that wait first, then the last raised, whatever a working one writes (BTN-2271)', () => {
    const card = (id: string, state: ChatCard['state'], raisedAt: string) => ({ ...cardOf(chat({ id }), undefined, false, NOW), state, raisedAt, lastAt: '2026-11-18T11:59:00.000Z' })
    const sorted = sortActive([card('a', 'answered', '2026-11-18T11:00:00.000Z'), card('b', 'cold', '2026-11-18T11:30:00.000Z'), card('c', 'waiting', '2026-11-18T10:00:00.000Z')])
    expect(sorted.map((each) => each.id)).toEqual(['c', 'b', 'a'])
  })
})
