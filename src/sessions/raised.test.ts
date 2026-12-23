import { describe, expect, it } from 'vitest'
import { view } from '../chats/chats.fixture.js'
import type { FeedLine, SessionView } from '../state.js'
import { openDatabase, Writes } from '../storage/database.js'
import { raisedOf, RaisedMoments } from './raised.js'

const at = (minute: number): string => new Date(Date.UTC(2026, 10, 18, 10, minute)).toISOString()
const said = (minute: number, fields: Partial<FeedLine> = {}): FeedLine => ({ at: at(minute), kind: 'prompt', text: 'Go on.', ...fields })
const session = (fields: Partial<SessionView> = {}, task = 'ABC-1'): SessionView => view(task, 'session-1', { startedAt: at(0), lamp: 'working', ...fields })
const chat = (fields: Partial<SessionView> = {}): SessionView => session(fields, 'chat-0123456789ab')
const minute = (moment: string | null): number | null => (moment === null ? null : (Date.parse(moment) - Date.parse(at(0))) / 60_000)

describe('the moment a session or a chat is listed by (BTN-2271)', () => {
  it('stays through whatever a working session writes', () => {
    for (const lastActivityAt of [at(6), at(9)]) expect(raisedOf(session({ lastActivityAt }), at(5))).toBe(at(5))
    const background = { command: 'npm test', hangsAt: null }
    expect(raisedOf(session({ lastActivityAt: at(9), turnEnded: true, background }), at(5))).toBe(at(5))
  })

  it('is the end of the turn, an error, a limit and a stop too', () => {
    for (const lamp of ['waiting', 'error', 'limit', 'finished'] as const) expect(raisedOf(session({ lamp, lastActivityAt: at(9) }), at(5))).toBe(at(9))
  })

  it('is a question the working session waits on', () => {
    expect(raisedOf(session({ asking: true, lastActivityAt: at(9) }), at(5))).toBe(at(9))
    expect(raisedOf(session({ waitingFor: 'permission prompt', lastActivityAt: at(9) }), at(5))).toBe(at(9))
  })

  it("is the user's message or answer, not the agent's text", () => {
    expect(raisedOf(session({ lastActivityAt: at(9), feed: [said(7), said(8, { kind: 'text' })] }), at(5))).toBe(at(7))
    expect(raisedOf(session({ feed: [said(8, { kind: 'answer' })] }), at(5))).toBe(at(8))
  })

  it('is not a message a chat got only later in its turn: its send has raised it already', () => {
    expect(raisedOf(chat({ feed: [said(8, { midTurn: true })] }), at(5))).toBe(at(5))
    expect(raisedOf(session({ feed: [said(8, { midTurn: true })] }), at(5))).toBe(at(8))
  })

  it('never goes back, and is unknown for a working session nothing is known of', () => {
    expect(raisedOf(session({ lamp: 'waiting', lastActivityAt: at(3) }), at(5))).toBe(at(5))
    expect(raisedOf(session({ lastActivityAt: at(3) }), null)).toBeNull()
  })
})

describe('the kept moments', () => {
  const open = async () => {
    const db = await openDatabase(undefined)
    const writes = new Writes((line) => { throw new Error(line) })
    const load = (now = at(30)) => RaisedMoments.open({ db, writes, now: () => new Date(now) })
    return { db, writes, load }
  }

  it('hold the order of two working sessions through a restart', async () => {
    const { db, writes, load } = await open()
    try {
      const raised = await load()
      const ended = [session({ lamp: 'waiting', lastActivityAt: at(5) }), chat({ sessionId: 'session-2', lamp: 'waiting', lastActivityAt: at(6) })]
      raised.observe(ended)
      const working = ended.map((each, index) => ({ ...each, lamp: 'working' as const, lastActivityAt: at(20 - index) }))
      raised.observe(working)
      expect(working.map((each) => minute(raised.of(each)))).toEqual([5, 6])
      await writes.settled()
      const again = await load()
      expect(working.map((each) => minute(again.of(each)))).toEqual([5, 6])
    } finally {
      await db.close()
    }
  })

  it('takes a chat by its id, so a message raises it before its session is seen', async () => {
    const { db, writes, load } = await open()
    try {
      const raised = await load()
      raised.raise('chat-0123456789ab', at(12))
      raised.raise('chat-0123456789ab', at(11))
      expect(minute(raised.chat('chat-0123456789ab', undefined, at(1)))).toBe(12)
      expect(minute(raised.chat('chat-0123456789ab', chat({ lastActivityAt: at(15) }), at(1)))).toBe(12)
      expect(minute(raised.chat('chat-aaaaaaaaaaaa', undefined, at(1)))).toBe(1)
      await writes.settled()
      expect(minute((await load()).chat('chat-0123456789ab', undefined, at(1)))).toBe(12)
    } finally {
      await db.close()
    }
  })

  it('go on with the copy a resume makes, stand by the start while nothing is known, and are forgotten after a month', async () => {
    const { db, writes, load } = await open()
    try {
      const raised = await load()
      expect(minute(raised.of(session({ lastActivityAt: at(9) })))).toBe(0)
      raised.observe([session({ lamp: 'waiting', lastActivityAt: at(5) })])
      const copy = session({ sessionId: 'session-9', copyOf: 'session-1', startedAt: at(1), lastActivityAt: at(9) })
      expect(minute(raised.of(copy))).toBe(5)
      raised.observe([copy])
      await writes.settled()
      expect((await db.query('select id from raised_moments order by id')).rows).toEqual([{ id: 'session-1' }, { id: 'session-9' }])
      await load('2027-01-18T10:00:00.000Z')
      expect((await db.query('select id from raised_moments')).rows).toEqual([])
    } finally {
      await db.close()
    }
  })

  it('writes nothing for a finished task session nor for a moment that stands', async () => {
    const { db, writes, load } = await open()
    try {
      const raised = await load()
      raised.observe([session({ lamp: 'finished', lastActivityAt: at(5) }), session({ sessionId: 'session-2', lastActivityAt: at(5) })])
      await writes.settled()
      expect((await db.query('select id from raised_moments')).rows).toEqual([{ id: 'session-2' }])
      let written = 0
      const add = writes.add.bind(writes)
      writes.add = (...args) => { written += 1; add(...args) }
      raised.observe([session({ sessionId: 'session-2', lastActivityAt: at(8) })])
      expect(written).toBe(0)
    } finally {
      await db.close()
    }
  })
})
