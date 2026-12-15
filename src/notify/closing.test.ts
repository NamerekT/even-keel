import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../account/model.js'
import type { SwitchAction } from './classify.js'
import { closingOf as closingOfRecord, eventTag, STALE, switchClosing, type Closing, type PushedRecord, type Seen } from './closing.js'
import { NO_HOLDS } from './holds.js'
import { closingText } from './texts.js'

const record = (fields: Partial<PushedRecord>): PushedRecord => ({ channel: 'c1', key: 'ask|p1|SHOP-1|q1', title: 'P1 · SHOP-1', path: '/p/p1#SHOP-1', at: '2026-12-08T10:00:00.000Z', ask: null, action: null, ...fields })
const session = (task: string, ask: string | null) => ({ task, sessionId: `s-${task}`, asking: ask !== null, ask: ask === null ? null : ({ id: ask, questions: [] } as never) })
const seen = (sessions: string[], chats: string[] = [], secrets: string[] = []): Seen => ({ sessions: new Set(sessions), chats: new Set(chats), projects: new Set(), secrets: new Set(secrets) })
/** A question's or a switch's record: the holds say nothing of it. */
const closingOf = (each: PushedRecord, sessions: Parameters<typeof closingOfRecord>[1], chats: Parameters<typeof closingOfRecord>[2], known: Seen, ending: (action: string) => Closing | null) =>
  closingOfRecord(each, sessions, chats, known, ending, NO_HOLDS)
const chat = (id: string, previous?: string) => ({ id, project: 'p1', name: null, ...(previous !== undefined && { previous }) })
const open = () => null

describe('eventTag', () => {
  it('is 32 characters of base64url, the same for the same key', () => {
    const tag = eventTag('ask|0b0f6c3e-1111-4222-8333-944455556666|SHOP-142|toolu_01ABC')
    expect(tag).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(eventTag('ask|0b0f6c3e-1111-4222-8333-944455556666|SHOP-142|toolu_01ABC')).toBe(tag)
    expect(eventTag('ask|0b0f6c3e-1111-4222-8333-944455556666|SHOP-142|toolu_01ABD')).not.toBe(tag)
  })
})

describe('closingOf: a question', () => {
  it('leaves a question its session still waits on, answered once it asks something else or nothing', () => {
    const asked = record({ ask: { subject: 'SHOP-1', ask: 'q1' } })
    expect(closingOf(asked, [session('SHOP-1', 'q1')], [], seen(['SHOP-1']), open)).toBeNull()
    expect(closingOf(asked, [session('SHOP-1', 'q2')], [], seen(['SHOP-1']), open)).toEqual({ how: 'answered' })
    expect(closingOf(asked, [session('SHOP-1', null)], [], seen(['SHOP-1']), open)).toEqual({ how: 'answered' })
  })

  it("says a task's session ended when it left the state, but nothing of one not seen since the start", () => {
    const asked = record({ ask: { subject: 'SHOP-1', ask: 'q1' } })
    expect(closingOf(asked, [], [], seen(['SHOP-1']), open)).toEqual({ how: 'ended' })
    expect(closingOf(asked, [], [], seen([]), open)).toBeNull()
    expect(closingOf(asked, [session('other', 'q9')], [], seen(['other']), open)).toBeNull()
  })

  it("tells a chat archived, continued in a new chat, or only its session ended", () => {
    const asked = record({ ask: { subject: 'chat-1', ask: 'q1' } })
    expect(closingOf(asked, [], [chat('chat-1')], seen(['chat-1'], ['chat-1']), open)).toEqual({ how: 'ended' })
    expect(closingOf(asked, [], [], seen(['chat-1'], ['chat-1']), open)).toEqual({ how: 'archived' })
    expect(closingOf(asked, [], [chat('chat-2', 'chat-1')], seen(['chat-1'], ['chat-1']), open)).toEqual({ how: 'continued' })
    // The chats not read yet when its session was seen: no word but "ended" is sure.
    expect(closingOf(asked, [], [], seen(['chat-1']), open)).toEqual({ how: 'ended' })
  })

  it('takes a question of an ask not known as open while its session asks anything', () => {
    const asked = record({ ask: { subject: 'SHOP-1', ask: null } })
    expect(closingOf(asked, [session('SHOP-1', 'q7')], [], seen(['SHOP-1']), open)).toBeNull()
    expect(closingOf(asked, [session('SHOP-1', null)], [], seen(['SHOP-1']), open)).toEqual({ how: 'answered' })
  })
})

describe('closingOf: a switch', () => {
  it("closes a switch with why its action is no more, and not while it is issued", () => {
    const offered = record({ key: 'limitSwitch|p1|p1', action: 'a1' })
    expect(closingOf(offered, [], [], seen([]), open)).toBeNull()
    expect(closingOf(offered, [], [], seen([]), () => ({ how: 'switched', name: 'john.doe@example.com' }))).toEqual({ how: 'switched', name: 'john.doe@example.com' })
    expect(closingOf(offered, [], [], seen([]), () => STALE)).toEqual({ how: 'stale' })
  })
})

describe('closingOf: a secret request (BTN-2156)', () => {
  const asked = record({ key: 'ask|p1|SHOP-1|secret|MAIL_PASSWORD', ask: { subject: 'SHOP-1', ask: null, secret: 'MAIL_PASSWORD' } })
  const key = 'SHOP-1|MAIL_PASSWORD'
  const within = (sessions: Parameters<typeof closingOfRecord>[1], known: Seen, secrets: string[]) =>
    closingOfRecord(asked, sessions, [], known, open, { ...NO_HOLDS, secrets: new Set(secrets) })

  it('holds while the request is open, though the session does not ask', () => {
    expect(within([session('SHOP-1', null)], seen(['SHOP-1'], [], [key]), [key])).toBeNull()
  })

  it('says answered once a request shown open is gone, and waits for one never shown since the start', () => {
    expect(within([session('SHOP-1', null)], seen(['SHOP-1'], [], [key]), [])).toEqual({ how: 'answered' })
    expect(within([session('SHOP-1', null)], seen(['SHOP-1']), [])).toBeNull()
  })

  it('closes with the session gone, as a question does', () => {
    expect(within([], seen(['SHOP-1']), [])).toEqual({ how: 'ended' })
    expect(within([], seen([]), [])).toBeNull()
  })
})

describe('closingOf: a state', () => {
  it('reads a record with a hold against the holds, and leaves a record of an older version with none open', () => {
    const held = record({ key: 'chainHeld|p1|p1', hold: { kind: 'chain', project: 'p1' } })
    const holds = { ...NO_HOLDS, projects: new Set(['p1']), chains: { p1: { held: false, limit: false, going: true } } }
    expect(closingOfRecord(held, [], [], seen([]), open, holds)).toEqual({ how: 'resumed' })
    expect(closingOfRecord(record({ key: 'chainHeld|p1|p1' }), [], [], seen([]), open, holds)).toBeNull()
  })
})

const week = (used: number) => ({ fiveHour: null, sevenDay: { usedPercentage: used, resetsAt: '2026-12-10T00:00:00.000Z' } })
const account = (key: string, fields: Partial<AccountEntry> = {}): AccountEntry =>
  ({ key, agent: 'claude', name: null, status: { loggedIn: true, email: `${key}@example.com` }, limits: week(10), global: false, needsLogin: false, ...fields }) as AccountEntry
const view = (active: string, accounts: AccountEntry[]): AccountView => ({ active, accounts }) as AccountView

describe('switchClosing', () => {
  const action: SwitchAction = { kind: 'switch', account: 'two', name: 'two@example.com', from: 'one', spent: 'one' }

  it('holds while the spent account is active and its limit spent', () => {
    expect(switchClosing(action, view('one', [account('one', { limits: week(100) }), account('two')]))).toBeNull()
  })

  it('says switched to the account active now, as the page names it, whichever way it was switched', () => {
    expect(switchClosing(action, view('two', [account('one', { limits: week(100) }), account('two')]))).toEqual({ how: 'switched', name: 'two@example.com' })
    const named = account('three', { name: 'Work' })
    expect(switchClosing(action, view('three', [account('one', { limits: week(100) }), account('two'), named]))).toEqual({ how: 'switched', name: 'Work' })
  })

  it('says the limit reset once the spent account has it again, but not while its limits are not read', () => {
    expect(switchClosing(action, view('one', [account('one'), account('two')]))).toEqual({ how: 'reset' })
    expect(switchClosing(action, view('one', [account('one', { limits: null }), account('two')]))).toBeNull()
  })

  it('cannot tell before the accounts are read, nor of an action an older version issued', () => {
    expect(switchClosing(action, view('', []))).toBeNull()
    const old: SwitchAction = { kind: 'switch', account: 'two', name: 'two' }
    expect(switchClosing(old, view('three', [account('one'), account('two'), account('three')]))).toBeNull()
    expect(switchClosing(old, view('two', [account('one'), account('two')]))).toEqual({ how: 'switched', name: 'two@example.com' })
  })
})

describe('closingText', () => {
  it('has words for every closing in both languages, none of them a bare "Closed"', () => {
    const all = [
      { how: 'answered' },
      { how: 'ended' },
      { how: 'archived' },
      { how: 'continued' },
      { how: 'switched', name: 'Work' },
      { how: 'reset' },
      { how: 'resumed' },
      { how: 'green', branch: 'dev' },
      { how: 'signedIn' },
      STALE,
    ] as const
    expect(all.map((closing) => closingText(closing, 'en'))).toEqual([
      'Answered',
      'Session ended',
      'Chat archived',
      'Continued in a new chat',
      'Switched to Work',
      'Limit reset',
      'Chain resumed',
      'dev is green again',
      'Signed in again',
      'No longer current',
    ])
    expect(all.map((closing) => closingText(closing, 'ru'))).toEqual([
      'Отвечено',
      'Сессия завершена',
      'Чат в архиве',
      'Продолжен в новом чате',
      'Переключено на Work',
      'Лимит сбросился',
      'Цепочка пошла',
      'dev снова зелёный',
      'Вход обновлён',
      'Уже не актуально',
    ])
  })
})
