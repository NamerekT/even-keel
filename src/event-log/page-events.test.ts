import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import type { CiView } from '../ci/model.js'
import { pageEvents, type EventsInput } from './page-events.js'

const none: EventsInput = { config: { shared: { ci: { guard: true, kinds: ['forgejo', 'github'] } }, projects: {} }, chain: { active: [], projects: {}, leftovers: {}, skipped: {} }, ci: {}, mainCi: {}, fixes: {}, sessions: [], tasks: [], forwards: {}, works: {} }
const chain = (fields: object) => ({ project: 'p1', current: null, paused: false, error: null, ...fields })
const view = (status: 'failure' | 'success', commit = 'abc1234'): CiView =>
  ({
    kind: 'forgejo',
    remote: 'origin',
    current: { commit, title: '', manual: false, tasks: [], runs: [{ run: { id: 7, commit, status }, jobs: [] }] },
  }) as unknown as CiView

describe('pageEvents', () => {
  it('waits for the chain verdict before reporting a counted red CI, including the initial rerun request', () => {
    const input = { ...none, mainCi: { p1: { pushes: {}, judging: 'abc1234' } }, ci: { p1: [view('failure')], p2: [view('failure')] } }
    expect(pageEvents(input)).toEqual([{ key: 'red|p2|abc1234', kind: 'red', project: 'p2', cis: ['forgejo'], commit: 'abc1234' }])
    expect(pageEvents({ ...input, ci: { p1: [view('failure', 'def5678')] } })).toHaveLength(1)
    expect(pageEvents({ ...input, mainCi: {}, ci: { p1: [view('failure')] } })).toHaveLength(1)
    expect(pageEvents({ ...input, ci: {} })).toEqual([])
  })

  it('keeps uncounted CI warnings during a counted rerun, using the current settings', () => {
    const config = { ...none.config, projects: { p1: { ci: { guard: true, kinds: ['forgejo'] as const } } } }
    const input = { ...none, config, mainCi: { p1: { pushes: {}, judging: 'abc1234' } }, ci: { p1: [view('failure'), { ...view('failure'), kind: 'github' as const }] } }
    expect(pageEvents(input)).toEqual([{ key: 'red|p1|abc1234', kind: 'ciRed', project: 'p1', cis: ['github'], commit: 'abc1234' }])
    const off = { ...config, projects: { p1: { ci: { guard: false, kinds: ['forgejo'] as const } } } }
    expect(pageEvents({ ...input, config: off })).toEqual([{ key: 'red|p1|abc1234', kind: 'ciRed', project: 'p1', cis: ['forgejo', 'github'], commit: 'abc1234' }])
  })

  it('reports an uncounted red CI without promising that the next task waits', () => {
    const config = { ...none.config, projects: { p1: { ci: { guard: true, kinds: ['forgejo'] as const } } } }
    const github = { ...view('failure'), kind: 'github' as const, remote: 'github' }
    expect(pageEvents({ ...none, config, ci: { p1: [view('success'), github] } })).toEqual([
      { key: 'red|p1|abc1234', kind: 'ciRed', project: 'p1', cis: ['github'], commit: 'abc1234' },
    ])
    expect(pageEvents({ ...none, config, ci: { p1: [view('failure'), github] } })).toEqual([
      { key: 'red|p1|abc1234', kind: 'red', project: 'p1', cis: ['forgejo', 'github'], commit: 'abc1234' },
    ])
  })

  it('uses shared CI settings and treats every CI as uncounted with the guard off', () => {
    for (const ci of [{ guard: false, kinds: ['forgejo'] as const }, { guard: true, kinds: [] }]) {
      const config = { ...none.config, shared: { ci } }
      expect(pageEvents({ ...none, config, ci: { p1: [view('failure')] } }).map((event) => event.kind)).toEqual(['ciRed'])
    }
  })

  it('sees nothing in a quiet state', () => {
    expect(pageEvents(none)).toEqual([])
  })

  it('sees a chain that waits for the limit or paused on it', () => {
    const waits = pageEvents({ ...none, chain: { ...none.chain, active: [chain({ limitUntil: '2026-10-22T20:00:00Z' })] } })
    expect(waits).toEqual([{ key: 'limit|p1', kind: 'limit', project: 'p1', until: '2026-10-22T20:00:00Z' }])
    const paused = pageEvents({ ...none, chain: { ...none.chain, active: [chain({ paused: true, error: notice('chain.limitSpent', { until: '20:00' }) })] } })
    expect(paused).toEqual([{ key: 'limit|p1', kind: 'limit', project: 'p1' }])
  })

  it('sees a chain that waits for the week of its model (BTN-816)', () => {
    const waits = pageEvents({ ...none, chain: { ...none.chain, active: [chain({ modelWeek: { model: 'Fable', until: null } })] } })
    expect(waits).toEqual([{ key: 'limit|p1', kind: 'limit', project: 'p1' }])
  })

  it('sees a red main once, by its run, its fix or a failed check of it', () => {
    const red = { key: 'red|p1|abc1234', kind: 'red', project: 'p1', cis: [], commit: 'abc1234' }
    expect(pageEvents({ ...none, ci: { p1: [view('failure')] } })).toEqual([{ ...red, cis: ['forgejo'] }])
    expect(pageEvents({ ...none, ci: { p1: [view('success')] } })).toEqual([])
    const check = notice('check.fixNotStarted', { commit: 'abc1234' })
    expect(pageEvents({ ...none, chain: { ...none.chain, active: [chain({ paused: true, error: check })] } })).toEqual([red])
    const fix = { id: 'ABC-FIX.1', red: 'abc1234def', at: '2026-10-22T19:00:00Z', end: null }
    expect(pageEvents({ ...none, ci: { p1: [view('failure')] }, fixes: { p1: [fix] } })).toEqual([{ ...red, cis: ['forgejo'] }])
    expect(pageEvents({ ...none, fixes: { p1: [{ ...fix, end: { at: '2026-10-22T19:30:00Z', how: 'landed', commit: null } }] } })).toEqual([])
  })

  it('takes an open carry of a release for no red main, and still sees a fix open before it', () => {
    const carry = { id: 'EKR-CARRY.1', red: 'fed4321abc', at: '2026-10-24T14:46:00Z', end: null }
    expect(pageEvents({ ...none, fixes: { p1: [carry] } })).toEqual([])
    const fix = { id: 'ABC-FIX.1', red: 'abc1234def', at: '2026-10-24T14:40:00Z', end: null }
    expect(pageEvents({ ...none, fixes: { p1: [fix, carry] } })).toEqual([{ key: 'red|p1|abc1234', kind: 'red', project: 'p1', cis: [], commit: 'abc1234' }])
  })

  it('sees a session that asks, under the project of its task', () => {
    const input = { ...none, sessions: [{ task: 'ABC-1', sessionId: 's1', asking: true }], tasks: [{ id: 'ABC-1', project: 'p1', title: 'Fix it' }] } as unknown as EventsInput
    expect(pageEvents(input)).toEqual([{ key: 'ask|s1', kind: 'ask', project: 'p1', task: 'ABC-1' }])
    const asked = { ...input, sessions: [{ task: 'ABC-1', sessionId: 's1', asking: true, ask: { id: 'q2' } }] } as unknown as EventsInput
    expect(pageEvents(asked).map((each) => each.key)).toEqual(['ask|s1|q2'])
  })

  it('sees a project chat that asks, under its project and by its name', () => {
    const chat = 'chat-1b425b210792'
    const input = { ...none, sessions: [{ task: chat, sessionId: 's1', asking: true, ask: { id: 'q1' } }], chats: [{ id: chat, project: 'p1', name: 'Review the log' }] } as unknown as EventsInput
    expect(pageEvents(input)).toEqual([{ key: 'ask|s1|q1', kind: 'chatAsk', project: 'p1', chat, name: 'Review the log' }])
    // A chat the service no longer keeps has no project to show it in: the question stays the session's.
    expect(pageEvents({ ...input, chats: [] })).toEqual([{ key: 'ask|s1|q1', kind: 'ask', project: null, task: chat }])
  })

  it('sees a carry held by a conflict', () => {
    const hold = notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] })
    const input = { ...none, forwards: { p1: { into: 'p2', behind: 2, hold, held: true } } }
    expect(pageEvents(input)).toEqual([{ key: 'conflict|p1|p2', kind: 'conflict', project: 'p1', into: 'p2' }])
  })

  it('hides a conflict assigned to the agent and sees it again when the agent is skipped', () => {
    const hold = notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] })
    const forward = { into: 'p2', behind: 2, hold, held: true }
    const conflict = pageEvents({ ...none, forwards: { p1: forward } })
    const assigned = pageEvents({ ...none, forwards: { p1: { ...forward, agent: 'ABC-CARRY' } } })
    expect(assigned).toEqual([])
    expect(conflict).toHaveLength(1)
  })

  it('sees work left in the folder of a task out of the chain, but not of one in it or with a pull request', () => {
    const work = (files: number, ahead: number) => ({ path: 'D:/work/abc/.claude/worktrees/abc-1', branch: 'abc-1/task', files, ahead })
    const order = { order: ['ABC-2'], waiting: ['ABC-3'], backlog: ['ABC-1'], error: null }
    const input = (works: EventsInput['works'], extra: object = {}) =>
      ({ ...none, chain: { ...none.chain, projects: { p1: { ...order, ...extra } } }, works }) as EventsInput
    expect(pageEvents(input({ p1: { 'ABC-1': work(49, 0) } }))).toEqual([
      { key: 'work|p1|ABC-1', kind: 'work', project: 'p1', task: 'ABC-1', path: work(0, 0).path, files: 49, ahead: 0, backlog: true },
    ])
    expect(pageEvents(input({ p1: { 'ABC-9': work(0, 2) } }))).toEqual([
      { key: 'work|p1|ABC-9', kind: 'work', project: 'p1', task: 'ABC-9', path: work(0, 0).path, files: 0, ahead: 2, backlog: false },
    ])
    expect(pageEvents(input({ p1: { 'ABC-2': work(1, 0), 'ABC-3': work(1, 0) } }))).toEqual([])
    const reviews = [{ task: 'ABC-9', number: 7, url: 'https://example.com/pull/7', feedback: false }]
    expect(pageEvents(input({ p1: { 'ABC-9': work(0, 2) } }, { reviews }))).toEqual([])
    expect(pageEvents(input({ p1: { 'ABC-1': work(1, 0) } }, { error: notice('chain.unknownProject', { project: 'p1' }) }))).toEqual([])
  })

  it('sees the work of a closed task only once its cleanup left it, and none while a session works in the folder', () => {
    const work = { path: 'D:/work/abc/.claude/worktrees/abc-9', branch: 'abc-9/task', files: 3, ahead: 1 }
    const done = { id: 'ABC-9', project: 'p1', title: 'Done', status: { name: 'Done', category: 'Won' } }
    const leftover = { task: 'ABC-9', at: '2026-10-23T18:00:00Z', notice: notice('cleanup.worktreeKept', { path: work.path }) }
    const projects = { p1: { order: [], waiting: [], backlog: [], error: null } }
    const input = (extra: object, leftovers: object = {}) =>
      ({ ...none, chain: { active: [], projects, leftovers, skipped: {} }, works: { p1: { 'ABC-9': work } }, ...extra }) as unknown as EventsInput
    expect(pageEvents(input({ tasks: [done] }))).toEqual([])
    expect(pageEvents(input({ tasks: [done] }, { p1: [leftover] })).map((each) => each.key)).toEqual(['work|p1|ABC-9'])
    expect(pageEvents(input({ sessions: [{ task: 'ABC-9', sessionId: 's1', asking: false, lamp: 'working' }] }))).toEqual([])
  })
})

describe('a red main of several CIs', () => {
  const config = { ...none.config, projects: { p1: { ci: { guard: true, kinds: ['forgejo'] as const } } } }
  const failures = (forgejo: boolean, github: boolean, commit = 'abc1234') => pageEvents({
    ...none, config, ci: { p1: [
      view(forgejo ? 'failure' : 'success', commit),
      { ...view(github ? 'failure' : 'success'), kind: 'github', remote: 'github' },
    ] },
  })

  it('is one event of the same commit whichever CI fails first, held by the counted one', () => {
    for (const guardFirst of [true, false]) {
      const first = failures(guardFirst, !guardFirst)
      const both = failures(true, true)
      expect(first.map((each) => [each.key, each.kind])).toEqual([['red|p1|abc1234', guardFirst ? 'red' : 'ciRed']])
      expect(both.map((each) => [each.key, each.kind, (each as { cis: string[] }).cis])).toEqual([['red|p1|abc1234', 'red', ['forgejo', 'github']]])
    }
    expect(failures(false, false)).toEqual([])
  })

  it('keeps different projects and commits separate', () => {
    expect(failures(true, false, 'def5678')[0]!.key).toBe('red|p1|def5678')
    const input = { ...none, ci: { p1: [view('failure'), { ...view('failure'), remote: 'other' }], p2: [view('failure')] } }
    expect(pageEvents(input)).toHaveLength(2)
    expect(pageEvents(input)[0]).toMatchObject({ cis: ['forgejo'] })
    expect(failures(true, true, 'def5678')).toHaveLength(2)
  })

  it('sees a running task its agent refused on the limit once a refusal, not a temporary error or a stop told by the journal (EKR-246)', () => {
    const hold = { at: '2026-12-22T15:48:00Z', account: 'main', resetsAt: '2026-12-22T17:00:00Z', lastReplyAt: null, then: 'relay', acted: null }
    const held = (limit: object, task = 'ABC-1') => pageEvents({ ...none, chain: { ...none.chain, active: [chain({ current: { task, sessionId: 's1', since: hold.at, limit: { ...hold, ...limit } } })] } })
    const event = { key: 'hold|p1|ABC-1|2026-12-22T15:48:00Z', kind: 'hold', project: 'p1', task: 'ABC-1', credit: false }
    expect(held({})).toEqual([event])
    expect(held({ resetsAt: null })).toEqual([event])
    expect(held({ credit: true })).toEqual([{ ...event, credit: true }])
    expect(held({ transient: true })).toEqual([])
    expect(held({ acted: 'relay' })).toEqual([])
    expect(held({ overage: { session: {}, stopped: false } })).toEqual([])
    expect(held({ overage: { session: {}, stopped: true } })).toEqual([])
  })
})
