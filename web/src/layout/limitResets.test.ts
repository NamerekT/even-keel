import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import type { ActiveChain } from '../../../src/chain/model.js'
import type { LimitReset } from '../../../src/limits/resets.js'
import type { EvenKeelState, MachineCard } from '../../../src/state.js'
import { lastResets, resetHold, resetLine, resetRows } from './limitResets.js'

const NOW = new Date(2026, 11, 23, 12, 0)
const at = (day: number, hour = 8, minute = 59) => new Date(2026, 11, day, hour, minute).toISOString()
const full = (expiresAt: string | null): LimitReset => ({ clears: ['fiveHour', 'sevenDay', 'model'], expiresAt })
const fable = (expiresAt: string | null): LimitReset => ({ clears: ['model'], expiresAt })

function entry(key: string, list: LimitReset[], over: Record<string, unknown> = {}): AccountEntry {
  return {
    key, agent: 'claude', name: key, status: { email: `${key}@example.com` },
    limits: {
      fiveHour: { usedPercentage: 0, resetsAt: at(23, 15) }, sevenDay: { usedPercentage: 64, resetsAt: at(26) },
      models: { weeks: [{ model: 'Fable', usedPercentage: 0, resetsAt: null }], updatedAt: NOW.toISOString() },
      updatedAt: NOW.toISOString(), source: 'usage',
      resets: { available: list.length, applicable: null, list, updatedAt: NOW.toISOString() }, ...over,
    },
  } as unknown as AccountEntry
}

describe("the account row's line of limit resets (BTN-981)", () => {
  it('names one reset by its kind and end, several by their count and the first end', () => {
    expect(resetLine(entry('a', [full(at(30))]), NOW, 3)).toEqual({ long: 'Full reset ends Dec 30, 08:59', short: 'Full reset, Dec 30', stage: 'far' })
    expect(resetLine(entry('a', [fable(at(26)), full(at(30))]), NOW, 3)).toEqual({ long: '2 resets, first ends Dec 26, 08:59', short: '2 resets, Dec 26', stage: 'soon' })
  })

  it('says today and tomorrow in words', () => {
    expect(resetLine(entry('a', [full(at(23, 23))]), NOW, 3)).toEqual({ long: 'Full reset ends today at 23:59', short: 'Full reset, today', stage: 'last' })
    expect(resetLine(entry('a', [full(at(24))]), NOW, 3)!.long).toBe('Full reset ends tomorrow at 08:59')
  })

  it('has no date and no colour where the provider gave no date', () => {
    expect(resetLine(entry('a', [full(null), full(null)]), NOW, 3)).toEqual({ long: '2 resets', short: '2 resets', stage: 'far' })
  })

  it('is absent without a reset or without a reading', () => {
    expect(resetLine(entry('a', []), NOW, 3)).toBeNull()
    expect(resetLine({ ...entry('a', []), limits: null }, NOW, 3)).toBeNull()
  })
})

describe('the list of resets', () => {
  it('gives each its kind, end, time left and what it gives back now', () => {
    const { rows, more } = resetRows(entry('a', [fable(at(26)), full(null)]), NOW, 3)
    expect(more).toBeNull()
    expect(rows).toEqual([
      { title: 'Fable reset', until: 'until Dec 26, 08:59', left: '2d 20h left', near: true, gives: [], none: 'nothing used on Fable' },
      { title: 'Full reset', until: 'no date given', left: null, near: false, gives: [{ name: 'Week', percent: 64 }], none: 'nothing to give back' },
    ])
  })

  it('shows the five nearest and says of the rest how many and until when', () => {
    const { rows, more } = resetRows(entry('a', [24, 25, 26, 27, 28, 29, 30].map((day) => full(at(day)))), NOW, 3)
    expect(rows).toHaveLength(5)
    expect(more).toBe('2 more, the last until Dec 30, 08:59')
    expect(resetRows(entry('a', Array.from({ length: 6 }, () => full(null))), NOW, 3).more).toBe('1 more')
  })
})

describe('the last day in the header', () => {
  it('names the accounts whose reset ends within a day, each with its mark', () => {
    const accounts = [entry('a', [full(at(23, 23))]), entry('b', [fable(at(24))]), entry('c', [full(at(26))])]
    expect(lastResets(accounts, null, NOW)).toEqual([
      { id: 'reset.last:a', stamp: new Date(2026, 11, 23, 23, 59).toISOString(), text: 'a: a full reset burns today' },
      { id: 'reset.last:b', stamp: new Date(2026, 11, 24, 8, 59).toISOString(), text: 'b: a Fable reset burns tomorrow' },
    ])
  })

  it('is gone once seen, until another reset has its last day', () => {
    const [seen] = lastResets([entry('a', [full(at(23, 23))])], null, NOW)
    const state = { noticesDismissed: { [seen!.id]: seen!.stamp } } as unknown as EvenKeelState
    expect(lastResets([entry('a', [full(at(23, 23))])], state, NOW)).toEqual([])
    expect(lastResets([entry('a', [full(at(24))])], state, NOW)).toHaveLength(1)
  })
})

describe('a chain that waits for a limit a reset would open', () => {
  const spent = { sevenDay: { usedPercentage: 100, resetsAt: at(26, 7, 48) } }
  const lane = (over: Partial<ActiveChain>) => ({ project: 'P', current: null, paused: false, error: null, ...over }) as ActiveChain
  const state = (active: ActiveChain[], accounts: AccountEntry[], over: Record<string, unknown> = {}) => ({
    chain: { active }, sessions: [], account: { accounts, active: 'b', headerLevels: { P: [{ account: 'a', source: 'project' }, { account: 'b', source: 'shared' }] } }, ...over,
  }) as unknown as EvenKeelState

  it('names the account whose window the lane waits for, and its reset', () => {
    const found = resetHold(state([lane({ limitUntil: at(26, 7, 48) })], [entry('a', [fable(at(24)), full(at(30))], spent), entry('b', [full(at(30))])]), 'P')
    expect(found).toMatchObject({ entry: { key: 'a' }, reset: full(at(30)), until: at(26, 7, 48) })
  })

  it('says nothing when no reset empties that window, or the wait is not of that account', () => {
    expect(resetHold(state([lane({ limitUntil: at(26, 7, 48) })], [entry('a', [fable(at(24))], spent)]), 'P')).toBeNull()
    expect(resetHold(state([lane({ limitUntil: at(23, 14, 0) })], [entry('a', [full(at(30))], spent)]), 'P')).toBeNull()
    expect(resetHold(state([lane({})], [entry('a', [full(at(30))], spent)]), 'P')).toBeNull()
    expect(resetHold(state([lane({ limitUntil: at(26, 7, 48), paused: true })], [entry('a', [full(at(30))], spent)]), 'P')).toBeNull()
  })

  it("takes a model's own week, whose end may be unknown", () => {
    const week = { models: { weeks: [{ model: 'Fable', usedPercentage: 100, resetsAt: null }], updatedAt: NOW.toISOString() } }
    const found = resetHold(state([lane({ modelWeek: { model: 'Fable', until: null } })], [entry('a', [fable(at(24))], week)]), 'P')
    expect(found).toMatchObject({ entry: { key: 'a' }, until: null })
  })

  it('takes a session stopped by the limit, on the account it ran on', () => {
    const limit = { at: NOW.toISOString(), account: 'b', resetsAt: at(26, 7, 48), lastReplyAt: null, then: 'relay' as const, acted: null }
    const held = (over: object = {}) => lane({ current: { task: 'P-1', sessionId: 's', since: NOW.toISOString(), limit: { ...limit, ...over } } })
    const accounts = [entry('a', []), entry('b', [full(at(30))], spent)]
    expect(resetHold(state([held()], accounts), 'P')).toMatchObject({ entry: { key: 'b' } })
    expect(resetHold(state([held({ acted: 'relay' })], accounts), 'P')).toBeNull()
  })

  it("finds the account of a hold's folder, on a machine elsewhere by that machine's (BTN-2584)", () => {
    const limit = { at: NOW.toISOString(), resetsAt: at(26, 7, 48), lastReplyAt: null, then: 'relay' as const, acted: null }
    const held = (account: string, machine?: string) => lane({ ...(machine !== undefined && { machine }), current: { task: 'P-1', sessionId: 's', since: NOW.toISOString(), limit: { ...limit, account } } })
    const accounts = [entry('a', []), entry('b', [full(at(30))], spent)]
    expect(resetHold(state([held('b/b@example.com')], accounts), 'P')).toMatchObject({ entry: { key: 'b' } })
    // The folder "a" there runs the hub's account "b".
    const folder = { key: 'a', agent: 'claude', email: null, signedIn: true, name: null, linked: 'b', limits: entry('a', [full(at(30))], spent).limits }
    const card = { id: 'desk', own: false, accounts: [folder], active: 'a', pool: [] } as unknown as MachineCard
    const found = resetHold(state([held('a/a@example.com', 'desk')], accounts, { ownMachine: 'hub' }), 'P', [card], NOW)
    expect(found).toMatchObject({ entry: { key: 'b' } })
  })

  it('keeps one mark through the jitter of the same end and takes a new one for the next wait', () => {
    const stamp = (until: Date) => {
      const window = { sevenDay: { usedPercentage: 100, resetsAt: until.toISOString() } }
      return resetHold(state([lane({ limitUntil: until.toISOString() })], [entry('a', [full(at(30))], window)]), 'P')!.stamp
    }
    expect(stamp(new Date(2026, 11, 26, 6, 59, 59))).toBe(stamp(new Date(2026, 11, 26, 7, 0, 0)))
    expect(stamp(new Date(2026, 11, 26, 12, 0))).not.toBe(stamp(new Date(2026, 11, 26, 7, 0)))
  })
})
