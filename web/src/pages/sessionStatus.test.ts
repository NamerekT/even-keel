import { afterEach, describe, expect, it } from 'vitest'
import type { LimitHold } from '../../../src/chain/relay.js'
import { setLanguage, t } from '../i18n/index.js'
import { fakeAccount, FAKE_LIMITS } from '../live/fakeAccounts.js'
import { session } from '../live/fakeSessions.js'
import { backgroundTip, cardAction, lampLabel, limitPlan, rowAction, sessionStatus } from './sessionStatus.js'
import { formatMoment } from '../format.js'

const now = new Date('2026-01-01T12:00:00Z')
const hold: LimitHold = { at: now.toISOString(), account: 'ci-key', resetsAt: null, lastReplyAt: null, then: 'relay', acted: null }
const accounts = fakeAccount('api', false, FAKE_LIMITS).accounts

afterEach(() => setLanguage('en'))

describe('session limit text', () => {
  it.each(['en', 'ru'] as const)('shows a temporary refusal and its next retry in %s', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'waiting'), apiErrorKind: 'transient' as const }
    expect(sessionStatus(view)).toBe(language === 'en' ? 'waiting to retry' : 'ждёт повтора')
    const plan = limitPlan({ ...hold, resetsAt: '2026-01-01T12:15:00Z', then: 'resume' }, now, view, accounts)
    expect(plan).toContain(formatMoment('2026-01-01T12:15:00Z', now))
    expect(plan).toContain(language === 'en' ? 'same session' : 'эту же сессию')
    expect(sessionStatus({ ...view, lamp: 'working' })).toBe(t.lamp.working)
  })
  it.each(['en', 'ru'] as const)('does not ask for a reply while the tracker refuses closure (%s)', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'waiting'), asking: false, ask: null }
    expect(sessionStatus(view, true)).toBe(language === 'en' ? 'tracker refused closure' : 'трекер не даёт закрыть')
    expect(sessionStatus({ ...view, asking: true }, true)).toBe(t.lamp.waiting)
  })
  it.each(['en', 'ru'] as const)('tells a session whose merge is being landed apart from one that asks (%s, BTN-1779)', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'waiting'), asking: false, ask: null }
    const text = language === 'en' ? 'merging into the main branch' : 'вливается в основную ветку'
    expect(sessionStatus(view, false, true)).toBe(text)
    expect(lampLabel('working', view, now, true)).toBe(text)
    expect(sessionStatus({ ...view, asking: true }, false, true)).toBe(t.lamp.waiting)
    expect(lampLabel('working', { ...view, lamp: 'working' }, now, true)).toBeUndefined()
  })
  it.each(['claude', 'codex', 'opencode', 'copilot'])('uses the %s session account to recognize a key without Remote Control', (agent) => {
    const view = { ...session('ABC-5', 0, 'limit'), agent, account: 'ci-key', remoteOff: null }
    expect(limitPlan(hold, now, view, accounts)).toBe(t.session.creditOut)
  })

  it('does not tell a Copilot token to top up credit: it waits for its monthly allowance', () => {
    const view = { ...session('ABC-5', 0, 'limit'), agent: 'copilot', account: 'ci-key' }
    const copilot = accounts.map((entry) => (entry.key === 'ci-key' ? { ...entry, agent: 'copilot' } : entry))
    expect(limitPlan(hold, now, view, copilot)).toBe(t.session.limitUnknown)
  })

  it.each(['en', 'ru'] as const)('tells a session waiting for its background command from a working one, with the command and the hang time (%s)', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'working'), background: { command: 'npm test', hangsAt: '2026-01-01T12:30:00Z' } }
    expect(sessionStatus(view)).toBe(language === 'en' ? 'waiting on background' : 'ждёт фоновую команду')
    expect(cardAction(view)).toMatchObject({ kind: 'text', text: t.session.chat.background('npm test') })
    expect(cardAction({ ...view, background: null })).toBe(view.action)
    const tip = backgroundTip(view.background, now)
    expect(tip).toContain('npm test')
    expect(tip).toContain(formatMoment('2026-01-01T12:30:00Z', now))
    expect(backgroundTip({ command: null, hangsAt: '2026-01-01T11:30:00Z' }, now)).toContain(language === 'en' ? 'took it for hung' : 'сочёл её зависшей')
    expect(backgroundTip({ command: null, hangsAt: null }, now)).not.toContain('npm test')
  })

  it.each(['en', 'ru'] as const)('says when a session asleep until its own alarm goes on (%s, BTN-2462)', (language) => {
    setLanguage(language)
    const wakeAt = new Date(Date.now() + 5 * 60_000).toISOString()
    const view = { ...session('ABC-5', 0, 'working'), wake: { at: wakeAt } }
    const time = formatMoment(wakeAt, new Date())
    const status = language === 'en' ? `continues at ${time}` : `продолжит в ${time}`
    expect(sessionStatus(view)).toBe(status)
    expect(lampLabel('working', view, now)).toBe(status)
    expect(cardAction(view)).toMatchObject({ kind: 'text', text: t.session.chat.asleep(time) })
  })

  it.each(['en', 'ru'] as const)('puts the chain\'s limit wait on the row of a session Even Keel stopped, with the reset time (%s, BTN-1936)', (language) => {
    setLanguage(language)
    const stopped = { ...session('ABC-5', 0, 'finished'), account: 'john@example.com' }
    const held = { ...hold, account: 'john@example.com', resetsAt: '2026-01-01T14:59:00Z', then: 'resume' as const }
    expect(rowAction(stopped, held, now, accounts)).toEqual({ at: held.at, kind: 'error', text: t.session.limitResume(formatMoment(held.resetsAt, now)) })
    expect(rowAction(stopped, null, now, accounts)).toBe(stopped.action)
    // The CLI's own refusal stays the line of a session that hit the limit itself.
    const refused = session('ABC-5', 0, 'limit')
    expect(rowAction(refused, held, now, accounts)).toBe(refused.action)
  })

  it('keeps a known monthly reset for a Copilot key', () => {
    const view = { ...session('ABC-5', 0, 'limit'), agent: 'copilot', account: 'ci-key' }
    const monthly = { ...hold, resetsAt: '2026-02-01T00:00:00Z' }
    expect(limitPlan(monthly, now, view, accounts)).toContain('After the limit resets')
    expect(limitPlan({ ...monthly, then: 'resume' }, now, view, accounts)).toContain('continues this session')
  })

  it('does not use another account or Remote Control as proof of an API key', () => {
    for (const account of ['global', 'missing', null]) {
      const view = { ...session('ABC-5', 0, 'limit'), account, remoteOff: 'api-key' as const }
      expect(limitPlan(hold, now, view, accounts)).toBe(t.session.limitUnknown)
    }
  })

  it.each(['en', 'ru'] as const)('describes the spending cap, its reset and early checks in %s', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'limit'), apiErrorKind: 'spend' as const, account: 'ci-key' }
    expect(sessionStatus(view)).toBe(language === 'en' ? 'spending limit' : 'лимит трат')
    expect(limitPlan(hold, now, view, accounts)).toBe(t.session.spendWait(null))
    const plan = limitPlan({ ...hold, resetsAt: '2026-11-01T00:00:00Z' }, now, view, accounts)
    expect(plan).toContain(language === 'en' ? 'Nov 1' : '1 нояб.')
    expect(plan).toContain('5')
    expect(sessionStatus({ ...view, lamp: 'working' })).toBe(t.lamp.working)
  })

  it.each(['en', 'ru'] as const)('distinguishes credit from usage limits in %s', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'limit'), apiErrorKind: 'credit' as const }
    expect(sessionStatus(view)).toBe(language === 'en' ? 'out of credit' : 'кончился кредит')
    expect(sessionStatus({ ...view, apiErrorKind: 'limit' })).toBe(t.lamp.limit)
    expect(sessionStatus({ ...view, lamp: 'working' })).toBe(t.lamp.working)
  })
})

describe('a turn a restart broke off (BTN-1966)', () => {
  it.each(['en', 'ru'] as const)('says so in the status, the lamp tip and the row in %s', (language) => {
    setLanguage(language)
    const view = { ...session('ABC-5', 0, 'waiting'), cutOff: true as const, action: { at: '2026-01-01T11:59:00Z', kind: 'tool' as const, text: 'Edit review.txt' } }
    const short = language === 'en' ? 'turn broke off by a restart' : 'ход оборвал перезапуск'
    expect(sessionStatus(view)).toBe(short)
    expect(lampLabel('waiting', view, now)).toBe(short)
    expect(cardAction(view)).toMatchObject({ kind: 'error', text: short })
    expect(rowAction(view, null, now, accounts)).toMatchObject({ kind: 'error', text: short })
  })

  it('leaves a session that is not waiting to its own lamp', () => {
    const view = { ...session('ABC-5', 0, 'working'), cutOff: true as const }
    expect(sessionStatus(view)).toBe(t.lamp.working)
    expect(cardAction(view)).toBe(view.action)
  })
})
