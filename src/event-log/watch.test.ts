import { describe, expect, it } from 'vitest'
import type { LaunchEntry } from '../chain/model.js'
import { NOTICE_LIMITS } from '../../web/src/i18n/noticeLength.js'
import { noticesRu } from '../../web/src/i18n/notices-ru.js'
import { en } from '../notice/en.js'
import { englishOf, notice, renderNotice } from '../notice/notice.js'
import { relativeUnder } from '../paths.js'
import type { EventsInput } from './page-events.js'
import { BLINK_MS, GRACE_MS, launchDraft, observe, settingsDrafts, stopDraft, watchedOf, type WatchInput } from './watch.js'

const none: WatchInput = {
  config: { shared: { ci: { guard: true, kinds: ['forgejo'] } }, projects: {}, feeds: {} },
  chain: { active: [], projects: {}, leftovers: {}, skipped: {} },
  ci: {},
  mainCi: {},
  fixes: {},
  sessions: [],
  tasks: [],
  forwards: {},
  works: {},
  cliVersions: [],
  packages: { gateway: null, projects: {} },
  account: { accounts: [], pool: [] },
  configError: null,
  trackers: [],
}
const chain = (fields: object = {}) => ({ project: 'p1', current: null, paused: false, error: null, ...fields }) as EventsInput['chain']['active'][number]
const withChain = (fields: object = {}): WatchInput => ({ ...none, chain: { ...none.chain, active: [chain(fields)] } })
const asking = (id: string): WatchInput =>
  ({ ...none, sessions: [{ task: 'ABC-1', sessionId: 's1', asking: true, ask: { id } }], tasks: [{ id: 'ABC-1', project: 'p1' }] }) as unknown as WatchInput
const at = (minutes: number) => new Date(Date.UTC(2026, 10, 5, 12, minutes))

/** The entries the step from `before` to `after` writes, after a quiet first look at `before`. */
function step(before: WatchInput, after: WatchInput) {
  const first = observe(null, watchedOf(before), at(0))
  return observe(first.memory, watchedOf(after), at(1)).drafts
}

describe('observe', () => {
  it('takes the first look as old news and writes what comes after it', () => {
    const first = observe(null, watchedOf(asking('q1')), at(0))
    expect(first.drafts).toEqual([])
    expect(observe(first.memory, watchedOf(asking('q1')), at(1)).drafts).toEqual([])
    expect(step(none, asking('q1'))).toEqual([
      { level: 'warning', notice: notice('eventLog.ask', { task: 'ABC-1' }), place: { view: 'ask', project: 'p1', task: 'ABC-1' } },
    ])
  })

  describe("a session's push (BTN-2053)", () => {
    const pushing = (id: string, minute: number, text = 'Tests are green'): WatchInput =>
      ({ ...none, sessions: [{ task: 'ABC-1', sessionId: 's1', push: { id, at: at(minute).toISOString(), text } }], tasks: [{ id: 'ABC-1', project: 'p1' }] }) as unknown as WatchInput
    const look = (input: WatchInput, minute: number) => watchedOf(input, undefined, at(minute))

    it('writes a fresh push as a warning that opens the chat', () => {
      const first = observe(null, look(none, 0), at(0))
      expect(observe(first.memory, look(pushing('t1', 1), 1), at(1)).drafts).toEqual([
        { level: 'warning', notice: notice('eventLog.push', { task: 'ABC-1', text: 'Tests are green' }), place: { view: 'ask', project: 'p1', task: 'ABC-1' } },
      ])
    })

    it('writes each call once and the next call again', () => {
      const first = observe(null, look(none, 0), at(0))
      const one = observe(first.memory, look(pushing('t1', 1), 1), at(1))
      const same = observe(one.memory, look(pushing('t1', 1), 2), at(2))
      expect(same.drafts).toEqual([])
      expect(observe(same.memory, look(pushing('t2', 3, 'Again'), 3), at(3)).drafts).toHaveLength(1)
    })

    it('leaves out a push older than ten minutes: a transcript read again is no news', () => {
      const first = observe(null, look(none, 0), at(0))
      expect(observe(first.memory, look(pushing('t1', 1), 12), at(12)).drafts).toEqual([])
    })

    it("puts a project chat's push under its project and opens the chat", () => {
      const chat = 'chat-1b425b210792'
      const input = { ...pushing('t1', 1), sessions: [{ task: chat, sessionId: 's2', push: { id: 't1', at: at(1).toISOString(), text: 'Done' } }], chats: [{ id: chat, project: 'p1', name: 'Review' }] } as unknown as WatchInput
      const first = observe(null, look(none, 0), at(0))
      expect(observe(first.memory, look(input, 1), at(1)).drafts).toEqual([
        { level: 'warning', notice: notice('eventLog.push', { project: 'p1', chat, name: 'Review', text: 'Done' }), place: { view: 'chat', project: 'p1', chat } },
      ])
    })
  })

  it('writes a session that waits for a secret once, by its name, opening its chat or its task (BTN-2075)', () => {
    const chat = 'chat-1b425b210792'
    const [photos, mail] = ['photos-api-key', 'mail-password']
    const card = { fields: [{ name: photos, mask: true }], why: 'w', service: 's', project: 'p1', since: '2026-12-10T10:00:00Z' }
    const waiting = {
      ...none,
      secretRequests: [{ ...card, id: 'r1', task: null, chat }, { ...card, id: 'r2', fields: [{ name: mail, mask: true }], task: 'ABC-1', chat: null }],
      chats: [{ id: chat, project: 'p1', name: 'Photos' }],
    } as unknown as WatchInput
    expect(step(none, waiting)).toEqual([
      { level: 'warning', notice: notice('eventLog.secret', { project: 'p1', chat, chatName: 'Photos', secret: photos }), place: { view: 'chat', project: 'p1', chat } },
      { level: 'warning', notice: notice('eventLog.secret', { task: 'ABC-1', secret: mail }), place: { view: 'ask', project: 'p1', task: 'ABC-1' } },
    ])
    expect(step(waiting, waiting)).toEqual([])
  })

  it("writes each card of a session's browser once, with the site and what it is about to do (BTN-2209)", () => {
    const chat = 'chat-1b425b210792'
    const card = { project: 'p1', tab: 'main', site: 'example.com', address: 'https://example.com/', since: '2026-12-22T10:00:00Z' }
    const waiting = {
      ...none,
      browserConsents: [{ ...card, id: 'c1', kind: 'open', task: 'ABC-1', chat: null }, { ...card, id: 'c2', kind: 'press', label: 'Pay', task: null, chat }],
      chats: [{ id: chat, project: 'p1', name: 'Photos' }],
    } as unknown as WatchInput
    expect(step(none, waiting)).toEqual([
      { level: 'warning', notice: notice('eventLog.consent', { task: 'ABC-1', id: 'c1', kind: 'open', site: 'example.com' }), place: { view: 'ask', project: 'p1', task: 'ABC-1' } },
      { level: 'warning', notice: notice('eventLog.consent', { project: 'p1', chat, chatName: 'Photos', id: 'c2', kind: 'press', site: 'example.com', label: 'Pay' }), place: { view: 'chat', project: 'p1', chat } },
    ])
    expect(step(waiting, waiting)).toEqual([])
  })

  it("names the secret a session's browser is to type and the whole address (BTN-2210)", () => {
    const card = { project: 'p1', tab: 'main', site: 'example.com', address: 'https://example.com/login', since: '2026-12-22T10:00:00Z', id: 'c1', kind: 'secret', secret: 'shop', origin: 'https://example.com', task: 'ABC-1', chat: null }
    const waiting = { ...none, browserConsents: [card] } as unknown as WatchInput
    expect(step(none, waiting)).toEqual([
      { level: 'warning', notice: notice('eventLog.consent', { task: 'ABC-1', id: 'c1', kind: 'secret', site: 'https://example.com', secret: 'shop' }), place: { view: 'ask', project: 'p1', task: 'ABC-1' } },
    ])
  })

  it("names the files a session's browser is to give away and the site they go to (BTN-2211)", () => {
    const card = { project: 'p1', tab: 'main', site: 'example.com', address: 'https://example.com/send', since: '2026-12-22T10:00:00Z', id: 'c1', kind: 'file', files: ['a.txt', 'b.txt'], task: 'ABC-1', chat: null }
    const [event] = step(none, { ...none, browserConsents: [card] } as unknown as WatchInput)
    expect(event!.notice).toEqual(notice('eventLog.consent', { task: 'ABC-1', id: 'c1', kind: 'file', site: 'example.com', files: ['a.txt', 'b.txt'] }))
    expect(renderNotice(event!.notice, en)).toBe('waits for your yes: give a.txt, b.txt to example.com')
  })

  it('gives each kind of event its level and place', () => {
    const red = { ...none, fixes: { p1: [{ id: 'ABC-FIX.1', red: 'abc1234def', at: '2026-11-05T11:00:00Z', end: null }] } } as WatchInput
    expect(step(none, red)).toEqual([
      { level: 'error', notice: notice('eventLog.red', { project: 'p1', commit: 'abc1234', cis: [] }), place: { view: 'ci', project: 'p1' } },
    ])
    expect(step(none, withChain({ limitUntil: '2026-11-05T14:00:00Z' }))).toEqual([
      { level: 'info', notice: notice('eventLog.chainStarted', { project: 'p1' }), place: { view: 'project', project: 'p1' } },
      { level: 'warning', notice: notice('eventLog.limit', { project: 'p1' }), place: { view: 'project', project: 'p1' } },
    ])
    const hold = notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] })
    expect(step(none, { ...none, forwards: { p1: { into: 'p2', behind: 2, hold, held: true } } } as WatchInput)).toEqual([
      { level: 'error', notice: notice('eventLog.conflict', { project: 'p1', into: 'p2' }), place: { view: 'project', project: 'p1' } },
    ])
    const chat = 'chat-1b425b210792'
    const chatting = (name: string | null) =>
      ({ ...none, sessions: [{ task: chat, sessionId: 's1', asking: true, ask: { id: 'q1' } }], chats: [{ id: chat, project: 'p1', name }] }) as unknown as WatchInput
    expect(step(none, chatting('Review the log'))).toEqual([
      { level: 'warning', notice: notice('eventLog.chatAsk', { project: 'p1', chat, name: 'Review the log' }), place: { view: 'chat', project: 'p1', chat } },
    ])
    expect(step(none, chatting(null))).toEqual([{ level: 'warning', notice: notice('eventLog.chatAsk', { project: 'p1', chat }), place: { view: 'chat', project: 'p1', chat } }])
  })

  it('names the folder of left work relative to the project, whole when it lies outside', () => {
    const left = (path: string): WatchInput =>
      ({
        ...none,
        config: { ...none.config, projects: { p1: { ci: none.config.shared.ci, repo: 'D:/Projects/repo' } } },
        chain: { ...none.chain, projects: { p1: { order: [], waiting: [], backlog: [], error: null } } },
        works: { p1: { 'ABC-1': { path, branch: 'b', files: 0, ahead: 1 } } },
      }) as unknown as WatchInput
    const text = (path: string) => [...watchedOf(left(path), (inner, outer) => relativeUnder(inner, outer, 'win32')).conditions.values()][0]?.notice
    expect(text('d:\\projects\\repo\\.claude\\worktrees\\abc-1')).toEqual(notice('eventLog.unmerged', { task: 'ABC-1', path: '.claude/worktrees/abc-1' }))
    expect(text('E:\\slots\\abc-1')).toEqual(notice('eventLog.unmerged', { task: 'ABC-1', path: 'E:\\slots\\abc-1' }))
  })

  it('writes the same question again only when the session asks a new one', () => {
    const first = observe(null, watchedOf(asking('q1')), at(0))
    const quiet = observe(first.memory, watchedOf(none), at(1))
    expect(quiet.drafts).toEqual([])
    expect(observe(quiet.memory, watchedOf(asking('q2')), at(2)).drafts).toHaveLength(1)
  })

  it('writes an event gone and back as a new one, unless it blinked out of one read', () => {
    const conflict = { ...none, forwards: { p1: { into: 'p2', behind: 2, hold: notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] }), held: true } } } as WatchInput
    const first = observe(null, watchedOf(none), at(0))
    const came = observe(first.memory, watchedOf(conflict), at(1))
    const gone = observe(came.memory, watchedOf(none), at(2))
    expect(observe(gone.memory, watchedOf(conflict), at(7)).drafts.map((each) => each.notice.code)).toEqual(['eventLog.conflict'])
    const blink = new Date(at(2).getTime() + BLINK_MS - 1)
    expect(observe(gone.memory, watchedOf(conflict), blink).drafts).toEqual([])
    // A blink is counted from the first read without it, not from when it was last seen.
    const later = observe(gone.memory, watchedOf(none), at(3))
    expect(observe(later.memory, watchedOf(conflict), new Date(at(3).getTime() + 1)).drafts).toHaveLength(1)
  })

  it('gives the conditions remembered over a restart the grace after the start, and only them', () => {
    const conflict = { ...none, forwards: { p1: { into: 'p2', behind: 2, hold: notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] }), held: true } } } as WatchInput
    const restored = { keys: new Set(['conflict|p1|p2']), until: at(0).getTime() + GRACE_MS }
    const start = observe({ seen: { 'conflict|p1|p2': at(0).toISOString() }, chains: {} }, watchedOf(none), at(0), restored)
    expect(observe(start.memory, watchedOf(conflict), at(9), restored).drafts).toEqual([])
    const after = observe(start.memory, watchedOf(none), at(10), restored)
    expect(observe(after.memory, watchedOf(conflict), at(11), restored).drafts).toHaveLength(1)
    const ask = observe(observe(start.memory, watchedOf(asking('q1')), at(1), restored).memory, watchedOf(none), at(2), restored)
    expect(observe(ask.memory, watchedOf(asking('q1')), at(3), restored).drafts).toHaveLength(1)
  })

  it('writes a CI that comes to hold the chain once more, as an error', () => {
    const view = (kind: string, status: string) => ({ kind, remote: kind, current: { commit: 'abc1234', title: '', manual: false, tasks: [], runs: [{ run: { id: 1, commit: 'abc1234', status }, jobs: [] }] } })
    const optional = { ...none, ci: { p1: [view('forgejo', 'success'), view('github', 'failure')] } } as unknown as WatchInput
    const both = { ...none, ci: { p1: [view('forgejo', 'failure'), view('github', 'failure')] } } as unknown as WatchInput
    expect(step(none, optional).map((each) => [each.notice.code, each.level])).toEqual([['eventLog.ciRed', 'warning']])
    expect(step(optional, both).map((each) => [each.notice.code, each.level])).toEqual([['eventLog.red', 'error']])
    expect(step(both, optional)).toEqual([])
  })

  it('writes one red main after the rerun verdict and none while the old red is still visible', () => {
    const red = { ...none, ci: { p1: [{ kind: 'forgejo', current: { commit: 'abc1234', runs: [{ run: { status: 'failure' } }] } }] } } as unknown as WatchInput
    const judging = { ...red, mainCi: { p1: { pushes: {}, judging: 'abc1234' } } }
    let memory = observe(null, watchedOf(none), at(0)).memory
    for (const [minute, state] of [[1, judging], [2, none], [3, judging]] as const) {
      const next = observe(memory, watchedOf(state), at(minute))
      expect(next.drafts).toEqual([])
      memory = next.memory
    }
    const verdict = observe(memory, watchedOf(red), at(4))
    expect(verdict.drafts.map((draft) => draft.notice.code)).toEqual(['eventLog.red'])
    expect(observe(verdict.memory, watchedOf(red), at(5)).drafts).toEqual([])
  })

  it('keeps an uncounted CI failure quiet on repeated polls, and reports a later failure anew', () => {
    const red = { ...none, ci: { p1: [{ kind: 'github', current: { commit: 'abc1234', runs: [{ run: { status: 'failure' } }] } }] } } as unknown as WatchInput
    const first = observe(observe(null, watchedOf(none), at(0)).memory, watchedOf(red), at(1))
    expect(first.drafts.map((draft) => draft.notice.code)).toEqual(['eventLog.ciRed'])
    expect(observe(first.memory, watchedOf(red), at(2)).drafts).toEqual([])
    const gone = observe(first.memory, watchedOf(none), at(2))
    const expired = observe(gone.memory, watchedOf(none), at(3))
    expect(observe(expired.memory, watchedOf(red), at(4)).drafts.map((draft) => draft.notice.code)).toEqual(['eventLog.ciRed'])
  })

  it('writes a chain started, paused, resumed and stopped, and a pause on an error as one', () => {
    expect(step(withChain(), withChain({ paused: true })).map((each) => [each.notice.code, each.level])).toEqual([['eventLog.chainPaused', 'info']])
    expect(step(withChain({ paused: true }), withChain()).map((each) => each.notice.code)).toEqual(['eventLog.chainResumed'])
    expect(step(withChain(), none).map((each) => each.notice.code)).toEqual(['eventLog.chainStopped'])
    const error = notice('chain.empty', { project: 'p1' })
    expect(step(withChain(), withChain({ paused: true, error }))).toEqual([
      { level: 'error', notice: notice('eventLog.chainHeld', { project: 'p1' }, { cause: error }), place: { view: 'project', project: 'p1' } },
    ])
    expect(step(withChain({ paused: true }), withChain({ paused: true, error })).map((each) => each.notice.code)).toEqual(['eventLog.chainHeld'])
  })

  it('leaves a pause on the limit or a red main to their own entries, and a fix-only chain out', () => {
    const limit = notice('chain.limitSpent', { until: '20:00' })
    expect(step(withChain(), withChain({ paused: true, error: limit })).map((each) => each.notice.code)).toEqual(['eventLog.limit'])
    const check = notice('check.fixNotStarted', { commit: 'abc1234' })
    expect(step(withChain(), withChain({ paused: true, error: check })).map((each) => each.notice.code)).toEqual(['eventLog.red'])
    expect(step(none, withChain({ fixOnly: true }))).toEqual([])
  })

  it('writes one stop on the limit once, whatever its reset time comes to (BTN-944)', () => {
    const spent = (until: string) => withChain({ paused: true, error: notice('chain.limitSpent', { until }) })
    expect(step(withChain({ limitUntil: '2026-11-14T06:59:00Z' }), withChain({ limitUntil: '2026-11-14T07:00:00Z' }))).toEqual([])
    expect(step(spent('07:59'), spent('08:00'))).toEqual([])
    expect(step(withChain({ limitUntil: '2026-11-14T07:00:00Z' }), withChain({ modelWeek: { model: 'Fable', until: null } }))).toEqual([])
    const first = observe(null, watchedOf(withChain({ limitUntil: '2026-11-14T07:00:00Z' })), at(0))
    const out = observe(first.memory, watchedOf(withChain()), at(1))
    expect(observe(out.memory, watchedOf(withChain({ limitUntil: '2026-11-21T07:00:00Z' })), at(2)).drafts.map((each) => each.notice.code)).toEqual(['eventLog.limit'])
  })

  it('writes a CLI on a version not checked, a gateway that does not listen and settings that do not parse', () => {
    const cli = { agent: 'claude', account: null, installed: '2.2.0', checked: '2.1.0', notice: notice('text', { text: 'claude 2.2.0' }) }
    const gateway = notice('text', { text: 'gateway down' })
    const config = notice('text', { text: 'broken' })
    const daemon = { ...cli, account: 'global', notice: notice('text', { text: 'daemon 2.2.0' }) }
    expect(step(none, { ...none, cliVersions: [cli, daemon], packages: { gateway, projects: {} }, configError: config })).toEqual([
      { level: 'warning', notice: cli.notice, place: { view: 'settings', project: null } },
      { level: 'warning', notice: daemon.notice, place: null },
      { level: 'error', notice: gateway, place: null },
      { level: 'error', notice: config, place: { view: 'settings', project: null } },
    ])
  })

  it('writes the problems of a project\'s packages that do not pass by themselves, as errors while they hold the chain', () => {
    const cell = (problems: object[], enabled = true) => ({ choice: null, enabled, own: {}, problems })
    const packages = (blocked: boolean, cells: object, problems: object[] = []) =>
      ({ ...none, packages: { gateway: null, projects: { p1: { cells, problems, blocked, tracker: null } } } }) as unknown as WatchInput
    const place = { view: 'packages', project: 'p1' }
    expect(step(none, packages(true, { huly: cell([{ kind: 'notInstalled' }]) }, [{ kind: 'noTrackerMcp', server: 'huly' }]))).toEqual([
      { level: 'error', notice: notice('eventLog.packages', { project: 'p1', problem: 'noTrackerMcp', detail: 'huly' }), place },
      { level: 'error', notice: notice('eventLog.packages', { project: 'p1', package: 'huly', problem: 'notInstalled', detail: '' }), place },
    ])
    expect(step(none, packages(false, { kb: cell([{ kind: 'noKey', variables: ['KB_TOKEN', 'KB_URL'] }]) }))).toEqual([
      { level: 'warning', notice: notice('eventLog.packages', { project: 'p1', package: 'kb', problem: 'noKey', detail: 'KB_TOKEN, KB_URL' }), place },
    ])
    const failed = notice('text', { text: 'npm failed' })
    expect(step(none, packages(true, { kb: cell([{ kind: 'installFailed', notice: failed }]) }))[0]!.notice).toEqual(
      notice('eventLog.packages', { project: 'p1', package: 'kb', problem: 'installFailed', detail: '' }, { cause: failed }),
    )
    // npm's whole output stays in the service log; the row says what failed and why in a line (EKR-187).
    const output = ['Command failed: node npm-cli.js view @scope/server@latest version --json', 'npm error code ECONNREFUSED', ...Array(20).fill('npm error at ClientRequest.<anonymous> (minipass-fetch/lib/index.js:130:14)')].join('\n')
    const npm = notice('packages.npmFailed', { spec: '@scope/server@latest', code: 'ECONNREFUSED' }, { detail: output })
    const row = step(none, packages(true, { kb: cell([{ kind: 'installFailed', notice: npm }]) }))[0]!.notice
    expect(row).toEqual(notice('eventLog.packages', { project: 'p1', package: 'kb', problem: 'installFailed', detail: '' }, { cause: { ...npm, detail: undefined } }))
    expect(renderNotice(row, noticesRu)).toBe('пакет kb — установка не удалась: npm не смог установить @scope/server@latest (npm registry недоступен)')
    expect(renderNotice(row, en).length).toBeLessThan(NOTICE_LIMITS.en)
    const passing = { a: cell([{ kind: 'installing' }]), b: cell([{ kind: 'probing' }]), c: cell([{ kind: 'unsupported', agent: 'codex' }]), d: cell([{ kind: 'notInstalled' }], false), e: cell([{ kind: 'browser', notice: notice('browser.offline', {}) }]) }
    expect(step(none, packages(true, passing))).toEqual([])
  })

  it('writes a server that does not answer once for all the projects that have it, not once a project (BTN-1248)', () => {
    const cell = (problems: object[]) => ({ choice: null, enabled: true, own: {}, problems })
    const silent = (projects: string[], servers = ['huly']) =>
      ({
        ...none,
        packages: {
          gateway: null,
          projects: Object.fromEntries(projects.map((project) => [project, { cells: { huly: cell([{ kind: 'noResponse', servers }]) }, problems: [], blocked: true, tracker: null }])),
        },
      }) as unknown as WatchInput
    const entry = (detail: string, projects: string[]) => ({
      level: 'error',
      notice: notice('eventLog.packages', { project: projects[0]!, package: 'huly', problem: 'noResponse', detail, projects }),
      place: { view: 'packages', project: projects[0] },
    })
    expect(step(none, silent(['p1', 'p2', 'p3']))).toEqual([entry('huly', ['p1', 'p2', 'p3'])])
    expect(step(silent(['p1', 'p2', 'p3']), silent(['p2', 'p3']))).toEqual([])
    expect(step(silent(['p1']), silent(['p1', 'p2']))).toEqual([])
    expect(step(none, silent(['p1', 'p2'], ['huly', 'kb']))).toEqual([entry('huly', ['p1', 'p2']), entry('kb', ['p1', 'p2'])])
  })

  it('writes a sign-in that ends within three days once, and a release newer than the installed one (BTN-123)', () => {
    const account = (key: string, loginExpiresAt: string | null, fields: object = {}) => ({ key, name: null, needsLogin: false, loginExpiresAt, usage: { state: 'ok' }, ...fields })
    const accounts = [account('a', '2026-11-07T12:00:00Z'), account('b', '2026-11-10T12:00:00Z'), account('c', '2026-11-05T11:00:00Z'), account('d', '2026-11-06T00:00:00Z', { needsLogin: true }), account('e', null)]
    const state = { ...none, account: { accounts, pool: [] }, updates: { available: { version: '0.6.0', tag: 'v0.6.0', url: '' } } } as unknown as WatchInput
    const keys = [...watchedOf(state, () => null, at(0)).conditions].map(([key, draft]) => [key, draft.notice.code])
    expect(keys).toEqual([
      ['signIn|a|2026-11-07T12:00:00Z', 'eventLog.signInEnds'],
      ['update|0.6.0', 'eventLog.update'],
    ])
  })

  it("names the agent and the folder of an account's notice, for its sign-in to open (BTN-2599)", () => {
    const account = { key: 'a', agent: 'codex', name: 'Work', needsLogin: false, loginExpiresAt: '2026-11-07T12:00:00Z', usage: { state: 'off', reason: null, since: null } }
    const state = { ...none, account: { accounts: [account], pool: [{ account: 'a' }] } } as unknown as WatchInput
    const folder = { agent: 'codex', folder: 'a' }
    expect([...watchedOf(state, () => null, at(0)).conditions.values()].map((draft) => draft.notice)).toEqual(expect.arrayContaining([
      notice('eventLog.usageOff', { account: 'a', ...folder }),
      notice('eventLog.signInEnds', { key: 'Work', at: account.loginExpiresAt, ...folder }),
    ]))
  })

  it("writes a sign-in about to end in a machine's folder, naming the machine, and none where no date is told (BTN-2602)", () => {
    const folder = (key: string, fields: object = {}) => ({ key, agent: 'claude', email: `${key}@example.com`, signedIn: true, ...fields })
    const end = '2026-11-07T12:00:00Z'
    const machineSignIns = [{ machine: 'm1', name: 'Build box', accounts: [
      folder('work', { name: 'Work', loginExpiresAt: end }), folder('mail', { loginExpiresAt: end }), folder('older'),
      folder('out', { signedIn: false, loginExpiresAt: end }), folder('later', { loginExpiresAt: '2026-11-20T00:00:00Z' }),
    ] }]
    const state = { ...none, account: { accounts: [], pool: [] }, machineSignIns } as unknown as WatchInput
    const about = { at: end, agent: 'claude', on: 'm1', machine: 'Build box' }
    expect([...watchedOf(state, () => null, at(0)).conditions].map(([key, draft]) => [key, draft.notice])).toEqual([
      [`signIn|m1|work|${end}`, notice('eventLog.signInEnds', { key: 'Work', folder: 'work', ...about })],
      [`signIn|m1|mail|${end}`, notice('eventLog.signInEnds', { key: 'mail@example.com', folder: 'mail', ...about })],
    ])
  })

  it('warns once of a token just kept on a spent limit, in a folder of the hub or of a machine (BTN-2677)', () => {
    const tokenSpent = { at: at(0).toISOString(), window: 'sevenDay', reset: 'Dec 31, 4pm' }
    const accounts = [{ key: 'a', agent: 'claude', name: 'Work', needsLogin: false, loginExpiresAt: null, usage: { state: 'ok' }, tokenSpent }]
    const machineSignIns = [{ machine: 'm1', name: 'Build box', accounts: [{ key: 'mail', agent: 'claude', email: 'mail@example.com', signedIn: true, tokenSpent: { at: at(0).toISOString() } }] }]
    const state = { ...none, account: { accounts, pool: [] }, machineSignIns } as unknown as WatchInput
    expect([...watchedOf(state, () => null, at(1)).conditions.values()]).toEqual([
      { level: 'warning', place: { view: 'accounts' }, notice: notice('eventLog.tokenSpent', { key: 'Work', window: 'sevenDay', reset: 'Dec 31, 4pm' }) },
      { level: 'warning', place: { view: 'accounts' }, notice: notice('eventLog.tokenSpent', { key: 'mail@example.com', machine: 'Build box' }) },
    ])
    // A machine back after a long while still holds it: no news by then.
    expect([...watchedOf(state, () => null, at(90)).conditions]).toEqual([])
  })

  it("names a token folder's spent limit by the token's account (BTN-2707)", () => {
    const full = { key: 'global', agent: 'claude', name: 'Work', status: { email: 'john.doe@example.com' }, needsLogin: false, loginExpiresAt: null, usage: { state: 'ok' } }
    const token = { ...full, key: 'token', name: null, status: { email: null }, longToken: { until: null, sameAs: 'global' }, tokenSpent: { at: at(0).toISOString() } }
    const state = { ...none, account: { accounts: [full, token], pool: [] } } as unknown as WatchInput
    expect([...watchedOf(state, () => null, at(1)).conditions.values()].map((draft) => draft.notice)).toEqual([notice('eventLog.tokenSpent', { key: 'Work' })])
  })

  it('writes the accounts of a pool whose limits are not read, as the usage banner tones them', () => {
    const entry = (key: string, state: string, fields: object = {}) => ({ key, agent: 'claude', needsLogin: false, usage: { state, reason: null, since: '2026-11-05T11:00:00Z' }, ...fields })
    const accounts = (list: object[], pool = ['a', 'b', 'c', 'd', 'e']) => ({ ...none, account: { accounts: list, pool: pool.map((account) => ({ account })) } }) as unknown as WatchInput
    const reason = notice('text', { text: 'no answer' })
    const list = [entry('a', 'unread', { usage: { state: 'unread', reason, since: '2026-11-05T11:00:00Z' } }), entry('b', 'off'), entry('c', 'ok'), entry('d', 'unread', { needsLogin: true }), entry('x', 'off')]
    expect(step(none, accounts(list))).toEqual([
      { level: 'warning', notice: notice('eventLog.usageUnread', { account: 'a', agent: 'claude', folder: 'a' }, { cause: reason }), place: { view: 'accounts' } },
      { level: 'error', notice: notice('eventLog.usageOff', { account: 'b', agent: 'claude', folder: 'b' }), place: { view: 'accounts' } },
    ])
    const again = [entry('a', 'unread', { usage: { state: 'unread', reason: null, since: '2026-11-05T12:00:00Z' } })]
    expect(step(accounts([entry('a', 'unread')]), accounts(again))).toHaveLength(1)
  })

  it('writes a status named in the chain rules once when the tracker stops listing it, again only after it came back (BTN-1771)', () => {
    const missing = (byReader: Record<string, string[]>): WatchInput => ({
      ...none,
      config: { ...none.config, projects: { p1: none.config.shared }, feeds: { p1: [{ id: 'f1', key: 'WEB' }] } },
      trackers: [{ title: 'Huly', missingStatuses: byReader }],
    })
    const gone = (status: string, feed?: string) => ({
      level: 'warning',
      notice: notice('eventLog.statusGone', { project: 'p1', tracker: 'Huly', status, ...(feed === undefined ? {} : { feed }) }),
      place: { view: 'tracker', project: 'p1' },
    })
    expect(step(missing({}), missing({ p1: ['Todo'], f1: ['Closed'], removed: ['Done'] }))).toEqual([gone('Todo'), gone('Closed', 'WEB')])
    expect(step(missing({ p1: ['Todo'] }), missing({ p1: ['Todo'] }))).toEqual([])
    expect(step(missing({ p1: ['Todo'] }), missing({ p1: ['Todo', 'Done'] }))).toEqual([gone('Done')])
    const first = observe(null, watchedOf(missing({})), at(0))
    const lost = observe(first.memory, watchedOf(missing({ p1: ['Todo'] })), at(1))
    const back = observe(lost.memory, watchedOf(missing({})), at(2))
    const cleared = observe(back.memory, watchedOf(missing({})), at(3))
    expect([lost.drafts, back.drafts, cleared.drafts]).toEqual([[gone('Todo')], [], []])
    expect(observe(cleared.memory, watchedOf(missing({ p1: ['Todo'] })), at(4)).drafts).toEqual([gone('Todo')])
  })

  it('says whether what it remembers changed, not only when it was last seen', () => {
    const first = observe(null, watchedOf(asking('q1')), at(0))
    expect(first.changed).toBe(true)
    expect(observe(first.memory, watchedOf(asking('q1')), at(1)).changed).toBe(false)
    expect(observe(first.memory, watchedOf(none), at(1)).changed).toBe(false)
    expect(observe(first.memory, watchedOf(withChain()), at(1)).changed).toBe(true)
  })
})

describe('settingsDrafts', () => {
  const raw = (shared: object, projects: object[]) => ({ version: 28, ...shared, projects })
  const p1 = { id: 'p1', key: 'ABC', repo: 'D:/abc' }

  it('writes Even Keel\'s settings and each project changed, added or removed', () => {
    expect(settingsDrafts(raw({}, [p1]), raw({}, [p1]))).toEqual([])
    expect(settingsDrafts(raw({}, [p1]), raw({ parallel: 2 }, [p1]))).toEqual([
      { level: 'info', notice: notice('eventLog.settings', {}), place: { view: 'settings', project: null } },
    ])
    expect(settingsDrafts(raw({}, [p1]), raw({}, [{ ...p1, branch: 'dev' }]))).toEqual([
      { level: 'info', notice: notice('eventLog.projectSettings', { project: 'p1' }), place: { view: 'settings', project: 'p1' } },
    ])
    const p2 = { id: 'p2', key: 'XYZ', repo: 'D:/xyz' }
    expect(settingsDrafts(raw({}, [p1]), raw({}, [p2]))).toEqual([
      { level: 'info', notice: notice('eventLog.projectAdded', { project: 'p2' }), place: { view: 'project', project: 'p2' } },
      { level: 'info', notice: notice('eventLog.projectRemoved', { key: 'ABC' }), place: null },
    ])
  })
})

describe('launchDraft', () => {
  it('writes a session launched for a task, and no release or outcome of the launch log', () => {
    expect(launchDraft({ at: '2026-11-05T12:00:00Z', project: 'p1', task: 'ABC-1', sessionId: 's1' })).toEqual({
      level: 'info',
      notice: notice('eventLog.launch', { task: 'ABC-1' }),
      place: { view: 'task', project: 'p1', task: 'ABC-1' },
    })
    expect(launchDraft({ at: '2026-11-05T12:00:00Z', project: 'p1', task: 'ABC-1', sessionId: 's1', reason: 'skip' })).toBeNull()
  })

  it('writes a fix of main or a carry as a session of the project, not of a task named so (BTN-781)', () => {
    expect(launchDraft({ at: '2026-11-05T12:00:00Z', project: 'p1', task: 'ABC-FIX', sessionId: 's2' })).toEqual({
      level: 'info',
      notice: notice('eventLog.fixLaunch', { project: 'p1' }),
      place: { view: 'project', project: 'p1' },
    })
    expect(launchDraft({ at: '2026-11-05T12:00:00Z', project: 'p1', task: 'ABC-FIX.2', sessionId: 's3' })?.notice).toEqual(notice('eventLog.fixLaunch', { project: 'p1' }))
    expect(launchDraft({ at: '2026-11-05T12:00:00Z', project: 'p1', task: 'EKR-CARRY', sessionId: 's4' })).toEqual({
      level: 'info',
      notice: notice('eventLog.carryLaunch', { project: 'p1' }),
      place: { view: 'project', project: 'p1' },
    })
  })

  const at = '2026-11-07T23:40:00Z'
  const task = (entry: Partial<LaunchEntry>) => launchDraft({ at, project: 'p1', task: 'ABC-1', sessionId: 's1', ...entry })

  it('writes the same session going on as continued, with what moved it (BTN-853)', () => {
    expect(task({ reason: 'answer', previous: 's1' })).toEqual({
      level: 'info',
      notice: notice('eventLog.continued', { task: 'ABC-1', why: 'answer' }),
      place: { view: 'task', project: 'p1', task: 'ABC-1' },
    })
    expect(task({ reason: 'resume', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1', why: 'resume' }))
    expect(task({ reason: 'resume', cause: 'limit', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1', why: 'limit' }))
    expect(task({ reason: 'resume', cause: 'credit', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1', why: 'credit' }))
    expect(task({ reason: 'resume', cause: 'mainFixed', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1', why: 'mainFixed' }))
    expect(task({ reason: 'resume', cause: 'transient', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1', why: 'transient' }))
    expect(task({ reason: 'review', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1', why: 'review' }))
    expect(task({ reason: 'restart', previous: 's1' })?.notice).toEqual(notice('eventLog.continued', { task: 'ABC-1' }))
  })

  it('writes a new session in place of the previous one as a handoff, with its cause (BTN-853)', () => {
    expect(task({ sessionId: 's2', reason: 'checkpoint', previous: 's1' })).toEqual({
      level: 'info',
      notice: notice('eventLog.handoff', { task: 'ABC-1', why: 'checkpoint' }),
      place: { view: 'task', project: 'p1', task: 'ABC-1' },
    })
    expect(task({ sessionId: 's2', reason: 'restart', previous: 's1' })?.notice).toEqual(notice('eventLog.handoff', { task: 'ABC-1', why: 'restart' }))
    expect(task({ sessionId: 's2', reason: 'restart', cause: 'message', previous: 's1' })?.notice).toEqual(notice('eventLog.handoff', { task: 'ABC-1', why: 'message' }))
    expect(task({ sessionId: 's2', reason: 'relay', cause: 'mainFixed', previous: 's1' })?.notice).toEqual(notice('eventLog.handoff', { task: 'ABC-1', why: 'mainFixed' }))
    expect(task({ sessionId: 's2', reason: 'review', cause: 'review', previous: 's1' })?.notice).toEqual(notice('eventLog.handoff', { task: 'ABC-1', why: 'review' }))
    expect(task({ sessionId: 's2', reason: 'relay', previous: 's1' })?.notice).toEqual(notice('eventLog.handoff', { task: 'ABC-1' }))
  })

  it('writes a session started on pull request feedback, with no previous one, as a launch', () => {
    expect(task({ reason: 'review' })?.notice).toEqual(notice('eventLog.launch', { task: 'ABC-1' }))
  })

  it('writes a pull request opened on the session\'s mark as sent for review, not as a launch (BTN-863)', () => {
    expect(task({ reason: 'opened' })).toEqual({
      level: 'info',
      notice: notice('eventLog.reviewOpened', { task: 'ABC-1' }),
      place: { view: 'task', project: 'p1', task: 'ABC-1' },
    })
  })
})

describe('a running task stopped on the limit (EKR-246)', () => {
  const stop = (task: string) => launchDraft({ at: '2026-12-22T15:48:03Z', project: 'p1', task, sessionId: 's1', reason: 'limitStop' })

  it('writes the stop Even Keel made itself as a warning, a fix or a carry about its project', () => {
    expect(stop('ABC-1')).toEqual({ level: 'warning', notice: notice('eventLog.limitStopped', { task: 'ABC-1' }), place: { view: 'task', project: 'p1', task: 'ABC-1' } })
    expect(stop('ABC-FIX')).toEqual({ level: 'warning', notice: notice('eventLog.limitStopped', { project: 'p1', own: 'fix' }), place: { view: 'project', project: 'p1' } })
    expect(stop('EKR-CARRY')).toEqual({ level: 'warning', notice: notice('eventLog.limitStopped', { project: 'p1', own: 'carry' }), place: { view: 'project', project: 'p1' } })
  })

  it('says a stop on an exhausted allowance without claiming that anything was paid', () => {
    expect(englishOf(stop('ABC-1')!.notice)).not.toMatch(/paid|usage beyond|money/i)
  })
})

describe('stopDraft', () => {
  it('names the task of a stopped session, and the project for a fix of main or a carry (BTN-781)', () => {
    expect(stopDraft('p1', 'ABC-1')).toEqual({ level: 'info', notice: notice('eventLog.stopped', { task: 'ABC-1' }), place: { view: 'project', project: 'p1' } })
    expect(stopDraft('p1', 'ABC-FIX.1')).toEqual({ level: 'info', notice: notice('eventLog.fixStopped', { project: 'p1' }), place: { view: 'project', project: 'p1' } })
    expect(stopDraft('p1', 'EKR-CARRY')).toEqual({ level: 'info', notice: notice('eventLog.carryStopped', { project: 'p1' }), place: { view: 'project', project: 'p1' } })
  })
})
