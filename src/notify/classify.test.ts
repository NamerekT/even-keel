import { describe, expect, it } from 'vitest'
import type { AccountView } from '../account/model.js'
import type { EventEntry, EventPlace } from '../event-log/model.js'
import { notice, type Notice } from '../notice/notice.js'
import { classify, type ClassifyInput } from './classify.js'

const entry = (note: Notice, place: EventPlace | null = null): EventEntry => ({ id: '1', at: '2026-12-08T10:00:00.000Z', level: 'warning', notice: note, place })
const spent = { fiveHour: { usedPercentage: 100, resetsAt: '2026-12-08T12:00:00Z' }, sevenDay: null }
const account = (key: string, fields: object = {}) => ({ key, name: null, agent: 'claude', needsLogin: false, status: { loggedIn: true }, limits: null, ...fields })
const accounts = (list: object[], active = 'a') => ({ active, accounts: list, pool: [], apps: [], login: null }) as unknown as AccountView
const ask = (questions: object[], fields: object = {}) => ({ id: 'tool-1', questions, ...fields })
const question = (multiSelect = false) => ({ question: 'Which way?', header: 'Way', multiSelect, options: [{ label: 'Left', description: '' }, { label: 'Right', description: '' }] })
const none: ClassifyInput = { sessions: [], fixes: {}, account: accounts([]) }
const kindOf = (note: Notice, input: ClassifyInput = none, place: EventPlace | null = null) => classify(entry(note, place), input)?.kind ?? null

describe('classify', () => {
  it('offers an answer by option to a single plain question, and none to several or a permission', () => {
    const place = { view: 'ask', project: 'p1', task: 'ABC-1' } as const
    const input = (shown: object) => ({ ...none, sessions: [{ task: 'ABC-1', sessionId: 's1', asking: true, ask: shown }] }) as unknown as ClassifyInput
    const answered = classify(entry(notice('eventLog.ask', { task: 'ABC-1' }), place), input(ask([question()])))
    expect(answered).toMatchObject({ kind: 'ask', key: 'ask|p1|ABC-1|tool-1', task: 'ABC-1', question: 'Which way?' })
    expect(answered?.action).toEqual({ kind: 'answer', project: 'p1', task: 'ABC-1', sessionId: 's1', ask: 'tool-1', question: 'Which way?', options: ['Left', 'Right'] })
    for (const shown of [ask([question(), question()]), ask([question(true)]), ask([question()], { permission: { tool: 'Bash', several: false } })]) {
      expect(classify(entry(notice('eventLog.ask', { task: 'ABC-1' }), place), input(shown))?.action).toBeNull()
    }
  })

  it('takes a session that stopped and waits to "needs you" with its words and no action, one key a stop (BTN-2137)', () => {
    const at = '2026-12-14T10:00:10.000Z'
    const place = { view: 'ask', project: 'p1', task: 'ABC-1' } as const
    const waits = (text: string) => classify(entry(notice('eventLog.waits', { task: 'ABC-1', session: 's1', at, text }), place), none)
    expect(waits('Which one?')).toMatchObject({ kind: 'ask', key: `ask|p1|ABC-1|stop|${at}`, project: 'p1', task: 'ABC-1', chat: null, question: 'Which one?', action: null })
    expect(waits('')?.question).toBeNull()
  })

  it('takes a task unattended mode skipped to "needs you", and leaves an open question card to its own notification (BTN-2139)', () => {
    const at = '2026-12-14T10:00:10.000Z'
    const place = { view: 'ask', project: 'p1', task: 'ABC-1' } as const
    const skipped = notice('eventLog.skipped', { task: 'ABC-1', session: 's1', at, text: 'Which one?' })
    expect(classify(entry(skipped, place), none)).toMatchObject({ kind: 'ask', key: `ask|p1|ABC-1|skip|${at}`, project: 'p1', task: 'ABC-1', question: 'Which one?', action: null })
    const asking = { ...none, sessions: [{ task: 'ABC-1', sessionId: 's1', asking: true, ask: ask([question()]) }] } as unknown as ClassifyInput
    expect(classify(entry(skipped, place), asking)).toBeNull()
  })

  it("takes a session's push to its task, one key per text (BTN-2053)", () => {
    const place = { view: 'ask', project: 'p1', task: 'ABC-1' } as const
    const pushed = classify(entry(notice('eventLog.push', { task: 'ABC-1', text: 'Tests are green' }), place), none)
    expect(pushed).toMatchObject({ kind: 'push', key: 'push|p1|ABC-1|Tests are green', project: 'p1', task: 'ABC-1', chat: null, action: null })
  })

  it("takes a project chat's push to the chat", () => {
    const chat = 'chat-1b425b210792'
    const place = { view: 'chat', project: 'p1', chat } as const
    const pushed = classify(entry(notice('eventLog.push', { project: 'p1', chat, name: 'Review', text: 'Done' }), place), none)
    expect(pushed).toMatchObject({ kind: 'push', key: `push|p1|${chat}|Done`, project: 'p1', task: null, chat: { id: chat, name: 'Review' } })
  })

  it('takes a session waiting for a secret to "needs you" with no action and no question, by the secret\'s name (BTN-2075)', () => {
    const chat = 'chat-1b425b210792'
    const [photos, mail] = ['photos-api-key', 'mail-password']
    const byChat = classify(entry(notice('eventLog.secret', { project: 'p1', chat, chatName: 'Photos', secret: photos }), { view: 'chat', project: 'p1', chat }), none)
    expect(byChat).toMatchObject({ kind: 'ask', key: `ask|p1|${chat}|secret|${photos}`, task: null, chat: { id: chat, name: 'Photos' }, question: null, action: null })
    const byTask = classify(entry(notice('eventLog.secret', { task: 'ABC-1', secret: mail }), { view: 'ask', project: 'p1', task: 'ABC-1' }), none)
    expect(byTask).toMatchObject({ kind: 'ask', key: `ask|p1|ABC-1|secret|${mail}`, task: 'ABC-1', chat: null, question: null, action: null })
  })

  it('tells each card of a browser apart: two presses of one button are two events (BTN-2209)', () => {
    const asks = (id: string) => classify(entry(notice('eventLog.consent', { task: 'ABC-1', id, kind: 'press', site: 'example.com', label: 'Pay' }), { view: 'ask', project: 'p1', task: 'ABC-1' }), none)
    expect(asks('c1')).toMatchObject({ kind: 'ask', key: 'ask|p1|ABC-1|secret|consent|c1', task: 'ABC-1', question: null, action: null })
    expect(asks('c2')?.key).not.toBe(asks('c1')?.key)
  })

  it('tells a project chat that asks by the chat, not as a task, and offers only to open it', () => {
    const chat = 'chat-1b425b210792'
    const place = { view: 'chat', project: 'p1', chat } as const
    const input = { ...none, sessions: [{ task: chat, sessionId: 's1', asking: true, ask: ask([question()]) }] } as unknown as ClassifyInput
    const asked = classify(entry(notice('eventLog.chatAsk', { project: 'p1', chat, name: 'Review the log' }), place), input)
    expect(asked).toMatchObject({ kind: 'ask', key: `ask|p1|${chat}|tool-1`, project: 'p1', task: null, chat: { id: chat, name: 'Review the log' }, question: 'Which way?', action: null })
    expect(classify(entry(notice('eventLog.chatAsk', { project: 'p1', chat }), place), input)?.chat).toEqual({ id: chat, name: null })
  })

  it('tells a limit with an account to switch to from one with none', () => {
    const limit = notice('eventLog.limit', { project: 'p1' })
    const other = accounts([account('a', { limits: spent }), account('b', { name: 'Spare' })])
    expect(classify(entry(limit), { ...none, account: other })).toMatchObject({ kind: 'limitSwitch', action: { kind: 'switch', account: 'b', name: 'Spare' } })
    const without = [
      accounts([account('a', { limits: spent }), account('b', { limits: spent })]),
      accounts([account('a', { limits: spent }), account('b', { needsLogin: true })]),
      accounts([account('a', { limits: spent }), account('b', { agent: 'codex' })]),
    ]
    for (const view of without) expect(classify(entry(limit), { ...none, account: view })).toMatchObject({ kind: 'limitWait', action: null })
  })

  it('tells a red main of the commit a fix landed as the fix red too', () => {
    const red = notice('eventLog.red', { project: 'p1', commit: 'abc1234', cis: [] })
    const fix = (commit: string, how = 'landed') => ({ id: 'P-FIX.1', red: 'fff0000', at: '', end: { at: '', how, commit } })
    const place = { view: 'ci', project: 'p1' } as const
    expect(kindOf(red, none, place)).toBe('red')
    expect(kindOf(red, { ...none, fixes: { p1: [fix('abc1234def')] } } as unknown as ClassifyInput, place)).toBe('fixRed')
    expect(kindOf(red, { ...none, fixes: { p1: [fix('abc1234def', 'unneeded')] } } as unknown as ClassifyInput, place)).toBe('red')
    expect(kindOf(red, { ...none, fixes: { p1: [fix('0001234')] } } as unknown as ClassifyInput, place)).toBe('red')
  })

  it('maps the other entries and leaves the rest out', () => {
    expect(kindOf(notice('eventLog.chainHeld', { project: 'p1' }))).toBe('chainHeld')
    expect(kindOf(notice('eventLog.chainAtStop', { project: 'p1' }))).toBe('chainAtStop')
    expect(kindOf(notice('eventLog.signInEnds', { key: 'a', at: '2026-12-10T00:00:00Z' }))).toBe('signInEnds')
    expect(kindOf(notice('eventLog.signInEnds', { key: 'a', at: '2026-12-10T00:00:00Z', folder: 'a', on: 'm1', machine: 'Build box' }))).toBe('signInEnds')
    expect(kindOf(notice('eventLog.resetEnds', { at: '2026-12-10T08:59:00.000Z', last: false, accounts: [] }))).toBe('resetEnds')
    expect(kindOf(notice('eventLog.chainEnded', { project: 'p1' }))).toBe('queueEmpty')
    expect(kindOf(notice('eventLog.update', { version: '0.6.0' }))).toBe('update')
    expect(kindOf(notice('eventLog.chainStarted', { project: 'p1' }))).toBeNull()
  })
})
