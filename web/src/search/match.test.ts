import { describe, expect, it } from 'vitest'
import { grouped, latin, markOf, needlesOf, ranked, rankOf, RANK, type Hit } from './match.js'

const task = (key: string, title: string, patch: Partial<Hit> = {}): Hit => ({
  id: `task:P:${key}`,
  kind: 'task',
  project: 'P',
  key,
  title,
  href: `/p/P?task=${key}`,
  open: { kind: 'card', task: key },
  ...patch,
})

const keys = (hits: readonly Hit[]) => hits.map((hit) => hit.key)

describe('the order of the search bar (BTN-2084)', () => {
  it('puts the whole key first, then the title start, then a piece of the title', () => {
    const hits = [task('ABC-1', 'Fix the chain order'), task('ABC-2', 'Chain order for parents'), task('ABC-30', 'The chain')]
    expect(keys(ranked(hits, needlesOf('chain'), null))).toEqual(['ABC-2', 'ABC-1', 'ABC-30'])
    expect(keys(ranked(hits, needlesOf('abc-2'), null))).toEqual(['ABC-2'])
  })

  it('finds a key by its number alone, with or without #', () => {
    const hits = [task('ABC-300', 'One'), task('XYZ-300', 'Two'), task('ABC-3000', 'Three')]
    expect(keys(ranked(hits, needlesOf('300'), null))).toEqual(['ABC-300', 'XYZ-300', 'ABC-3000'])
    expect(rankOf(hits[0]!, needlesOf('#300'))).toBe(RANK.key)
    expect(rankOf(hits[2]!, needlesOf('300'))).toBe(RANK.piece)
  })

  it('puts the open tasks above the closed ones of the same rank', () => {
    const hits = [task('ABC-1', 'Search bar', { closed: true }), task('ABC-2', 'Search index')]
    expect(keys(ranked(hits, needlesOf('search'), null))).toEqual(['ABC-2', 'ABC-1'])
  })

  it('keeps a better match of a closed task above a worse one of an open task', () => {
    const hits = [task('ABC-1', 'About the bar'), task('ABC-2', 'Bar', { closed: true })]
    expect(keys(ranked(hits, needlesOf('bar'), null))).toEqual(['ABC-2', 'ABC-1'])
  })

  it("puts the current project's tasks above the others of the same rank", () => {
    const hits = [task('XYZ-5', 'Limits', { project: 'Q' }), task('ABC-5', 'Limits')]
    expect(keys(ranked(hits, needlesOf('5'), 'P'))).toEqual(['ABC-5', 'XYZ-5'])
    expect(keys(ranked(hits, needlesOf('5'), null))).toEqual(['XYZ-5', 'ABC-5'])
  })

  it('matches a session by its key alone', () => {
    const session = task('ABC-5', 'Session', { kind: 'chat', keyOnly: true })
    expect(rankOf(session, needlesOf('session'))).toBe(0)
    expect(rankOf(session, needlesOf('abc-5'))).toBe(RANK.key)
  })

  it('weighs a match in the help below any match in the title (BTN-2087)', () => {
    const setting = (id: string, title: string, hint: string): Hit => ({ id, kind: 'setting', project: null, title, hint, href: '/settings', open: { kind: 'go' } })
    const hits = [setting('a', 'Keep warm', 'Pings the cache of a stopped session'), setting('b', 'Cache lifetime', 'How long the cache lives')]
    expect(rankOf(hits[0]!, needlesOf('cache'))).toBe(RANK.hint)
    expect(RANK.hint).toBeLessThan(RANK.piece)
    expect(ranked(hits, needlesOf('cache'), null).map((hit) => hit.id)).toEqual(['b', 'a'])
  })

  it('keeps a task a tracker found by its description below the title matches, whatever its piece holds (BTN-2096)', () => {
    const hits = [task('ABC-1', 'Retry loop', { snippet: 'the cache of a session' }), task('ABC-2', 'Login', { snippet: null }), task('ABC-3', 'Cache size')]
    expect(rankOf(hits[1]!, needlesOf('cache'))).toBe(RANK.description)
    expect(keys(ranked(hits, needlesOf('cache'), null))).toEqual(['ABC-3', 'ABC-1', 'ABC-2'])
    expect(rankOf(hits[0]!, needlesOf('abc-1'))).toBe(RANK.key)
  })
})

describe('the Russian layout (BTN-2084)', () => {
  it('turns a key typed in the Russian layout into Latin', () => {
    expect(latin('ИЕТ-300')).toBe('btn-300')
    expect(latin('фис-6')).toBe('abc-6')
  })

  it('finds a task by a key typed in the wrong layout and keeps Cyrillic titles', () => {
    const hits = [task('BTN-300', 'Поиск'), task('ABC-6', 'Цепочка задач')]
    expect(keys(ranked(hits, needlesOf('ИЕТ-300'), null))).toEqual(['BTN-300'])
    expect(keys(ranked(hits, needlesOf('цеп'), null))).toEqual(['ABC-6'])
    expect(markOf('BTN-300', needlesOf('ИЕТ-300'))).toEqual({ at: 0, length: 7 })
  })
})

describe('the groups (BTN-2084)', () => {
  it('cuts a long group with a tab and counts the rest', () => {
    const hits = Array.from({ length: 8 }, (_, index) => task(`ABC-${index + 1}`, 'x'))
    const page: Hit = { id: 'page:stats', kind: 'page', project: null, title: 'Stats', href: '/stats', open: { kind: 'go' } }
    const groups = grouped([page, ...hits], 6, (kind) => kind === 'task')
    expect(groups.map((group) => [group.kind, group.hits.length, group.more])).toEqual([
      ['task', 6, 2],
      ['page', 1, 0],
    ])
  })
})
