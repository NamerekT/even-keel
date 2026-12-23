import type { EventDraft, EventEntry } from '../../../src/event-log/model.js'
import { observe, watchedOf } from '../../../src/event-log/watch.js'
import { notice, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'

/** `?event=` comes this long after the first state, so the page sees it come and shows its toast (`EventToasts`). */
export const EVENT_MS = 2_000

/** The state after the event `?event=…` names, with the entries the service's log would write of it (BTN-350). */
export function fakeEvent(state: EvenKeelState, event: string): EvenKeelState {
  const next = changedBy(state, event)
  const now = new Date()
  const drafts = observe(observe(null, watchedOf(state), now).memory, watchedOf(next), now).drafts
  return { ...next, eventLog: [...next.eventLog, ...entriesOf([...drafts, ...toldBy(state, event)], next.eventLog, now)] }
}

/** The entries the service writes when told, not seen in the state: a copy to another tracker that stopped (BTN-1193). */
function toldBy(state: EvenKeelState, event: string): EventDraft[] {
  const project = state.projects[0]
  if (event !== 'exportFailed' || project === undefined) return []
  return [exportFailed(project)]
}

const exportFailed = (project: string): EventDraft => ({
  level: 'warning',
  notice: notice('eventLog.exportFailed', { project, tracker: 'GitHub' }, { detail: 'HTTP 502: Bad Gateway' }),
  place: { view: 'tracker', project },
})

function entriesOf(drafts: EventDraft[], log: EventEntry[], now: Date): EventEntry[] {
  const last = Number(log.at(-1)?.id ?? 0)
  return drafts.map((draft, index) => ({ id: String(last + index + 1), at: now.toISOString(), ...draft }))
}

/** A day of the log: the chain, its launches, a red main and its fix, a question, the settings, a copy to another tracker, a CLI to check, a package and an account. */
export function fakeEventLog(projects: string[]): EventEntry[] {
  const [first = 'ABC', second = 'DEMO'] = projects
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)
  const drafts: [number, EventDraft][] = [
    [540, { level: 'info', notice: notice('eventLog.chainStarted', { project: first }), place: { view: 'project', project: first } }],
    [539, { level: 'info', notice: notice('eventLog.launch', { task: `${first}-1` }), place: { view: 'task', project: first, task: `${first}-1` } }],
    [500, { level: 'info', notice: notice('eventLog.continued', { task: `${first}-1`, why: 'answer' }), place: { view: 'task', project: first, task: `${first}-1` } }],
    [480, { level: 'info', notice: notice('eventLog.handoff', { task: `${first}-1`, why: 'checkpoint' }), place: { view: 'task', project: first, task: `${first}-1` } }],
    [470, { level: 'info', notice: notice('eventLog.projectSettings', { project: second }), place: { view: 'settings', project: second } }],
    [
      460,
      {
        level: 'info',
        notice: notice('eventLog.exportStarted', { project: second, tracker: 'GitHub', place: 'example/demo', newKey: 'DEMOGH', total: 14 }),
        place: { view: 'tracker', project: second },
      },
    ],
    [455, exportFailed(second)],
    [440, { level: 'info', notice: notice('eventLog.exportContinued', { project: second, tracker: 'GitHub', total: 14 }), place: { view: 'tracker', project: second } }],
    [430, { level: 'info', notice: notice('eventLog.exportFinished', { project: second, tracker: 'GitHub', copied: 14 }), place: { view: 'tracker', project: second } }],
    [428, { level: 'info', notice: notice('eventLog.trackerSwitched', { project: second, tracker: 'GitHub', from: 'DEMO', to: 'DEMOGH' }), place: { view: 'project', project: second } }],
    [415, { level: 'warning', notice: notice('eventLog.statusGone', { project: first, tracker: 'Huly', status: 'Review' }), place: { view: 'tracker', project: first } }],
    [400, { level: 'error', notice: notice('eventLog.red', { project: first, commit: 'a1b2c3d', cis: ['github'] }), place: { view: 'ci', project: first } }],
    [398, { level: 'info', notice: notice('eventLog.stopped', { task: `${first}-2` }), place: { view: 'project', project: first } }],
    [
      310,
      {
        level: 'warning',
        notice: notice('agent.uncheckedVersion', { title: 'Claude Code', installed: '2.1.320', checked: '2.1.316' }),
        place: { view: 'settings', project: null },
      },
    ],
    [
      260,
      {
        level: 'warning',
        notice: notice('eventLog.packages', { project: second, package: 'context7', problem: 'noKey', detail: 'CONTEXT7_API_KEY' }),
        place: { view: 'packages', project: second },
      },
    ],
    [180, { level: 'warning', notice: notice('eventLog.usageUnread', { account: 'global' }), place: { view: 'accounts' } }],
    [120, { level: 'warning', notice: notice('eventLog.ask', { task: `${second}-4` }), place: { view: 'ask', project: second, task: `${second}-4` } }],
    [
      100,
      {
        level: 'warning',
        notice: notice('eventLog.skipped', { task: `${second}-4`, session: 'fake', at: ago(110).toISOString(), text: 'The old export has no owner. Do I remove it?' }),
        place: { view: 'ask', project: second, task: `${second}-4` },
      },
    ],
    [
      80,
      {
        level: 'warning',
        notice: notice('eventLog.waits', { task: `${second}-4`, session: 'fake', at: ago(80).toISOString(), text: 'Two ways are open: keep the old endpoint or drop it. Which one do I take?' }),
        place: { view: 'ask', project: second, task: `${second}-4` },
      },
    ],
    [
      45,
      {
        level: 'error',
        notice: notice('eventLog.chainHeld', { project: second }, { cause: notice('chain.empty', { project: second }) }),
        place: { view: 'project', project: second },
      },
    ],
    [30, { level: 'warning', notice: notice('eventLog.limitStopped', { task: `${first}-2` }), place: { view: 'task', project: first, task: `${first}-2` } }],
    [28, { level: 'warning', notice: notice('eventLog.limitHeld', { task: `${second}-4` }), place: { view: 'task', project: second, task: `${second}-4` } }],
    [26, { level: 'warning', notice: notice('eventLog.limitStopped', { project: second, own: 'carry' }), place: { view: 'project', project: second } }],
    [12, { level: 'info', notice: notice('eventLog.settings', {}), place: { view: 'settings', project: null } }],
  ]
  return drafts.map(([minutes, draft], index) => ({ id: String(index + 1), at: ago(minutes).toISOString(), ...draft }))
}

/** A chain's pause on a pull request description that lies outside the task folder, as the service holds it (BTN-1149). */
export function refusedNoteError(task: string): Notice {
  const full = `D:\\work\\abc\\.claude\\worktrees\\${task.toLowerCase()}\\.temp\\note-link\\pull.md`
  const cause = notice('review.noNote', { path: '.temp/note-link/pull.md', reason: 'outside', limit: 65_536, full })
  return notice('review.notOpened', { task }, { cause })
}

/**
 * A chain's pause the service holds as a wrapper (BTN-1150): on a cause with its own advice (`pulls`), with no cause
 * and the wrapper's own advice (`tracker`), and on a cause naming a path inside the project's folder (`dirty`).
 */
function wrapperError(event: 'pulls' | 'tracker' | 'dirty', project: string, task: string): Notice {
  if (event === 'tracker') return notice('chain.noTrackerMcp', { project, server: 'huly' })
  if (event === 'pulls') {
    const cause = notice('review.noToken', { remote: 'origin', kind: 'forgejo', web: 'https://git.example.com' })
    return notice('review.notReady', { project }, { cause })
  }
  const folder = `.claude/worktrees/${task.toLowerCase()}`
  const cause = notice('review.dirty', { path: folder, full: `D:\\work\\abc\\${folder.replaceAll('/', '\\')}` }, { detail: ' M src/app.ts\n?? src/scratch.ts' })
  return notice('review.notOpened', { task }, { cause })
}

/** The state after the event `?event=limit|red|ciRed|redBoth|noNote|pulls|tracker|dirty|ask|conflict|work` names (`exportFailed` is `toldBy`); the first chain, CI, session and project get it. */
function changedBy(state: EvenKeelState, event: string): EvenKeelState {
  const [first, second] = state.projects
  if (event === 'limit') {
    const active = state.chain.active[0]
    if (active === undefined) return state
    const limited = { ...active, current: null, limitUntil: new Date(Date.now() + 95 * 60_000).toISOString() }
    return { ...state, chain: { ...state.chain, active: [limited, ...state.chain.active.slice(1)] } }
  }
  if (event === 'red' || event === 'ciRed' || event === 'redBoth') {
    const [project, views] = Object.entries(state.ci).find(([, each]) => each.some((view) => view.current !== null)) ?? []
    if (project === undefined || views === undefined) return state
    const at = views.findIndex((view) => view.current !== null && (event !== 'ciRed' || view.kind === 'github'))
    if (at < 0) return state
    const view = views[at]!
    const form = state.config.projects[project]!
    const config = { ...state.config, projects: { ...state.config.projects, [project]: { ...form, ci: { ...form.ci, kinds: ['forgejo' as const] } } } }
    const commit = view.current!.commit
    const changed = views.map((each, index) => {
      const counted = each.kind === 'forgejo'
      if (each.current === null || (event !== 'redBoth' && index !== at)) return { ...each, counted }
      const runs = each.current.runs.map((one, place) => ({ ...one, run: { ...one.run, commit, ...(place === 0 ? { status: 'failure' as const } : {}) } }))
      return { ...each, counted, current: { ...each.current, commit, runs } }
    })
    return { ...state, config, ci: { ...state.ci, [project]: changed } }
  }
  if (event === 'noNote') {
    const active = state.chain.active[0]
    const task = active?.current?.task
    if (active === undefined || task === undefined) return state
    const held = { ...active, paused: true, error: refusedNoteError(task) }
    return { ...state, chain: { ...state.chain, active: [held, ...state.chain.active.slice(1)] } }
  }
  if (event === 'pulls' || event === 'tracker' || event === 'dirty') {
    const active = state.chain.active[0]
    if (active === undefined) return state
    const held = { ...active, paused: true, error: wrapperError(event, active.project, active.current?.task ?? 'ABC-5') }
    return { ...state, chain: { ...state.chain, active: [held, ...state.chain.active.slice(1)] } }
  }
  if (event === 'ask') {
    const at = state.sessions.findIndex((session) => !session.asking)
    if (at < 0) return state
    return { ...state, sessions: state.sessions.map((session, index) => (index === at ? { ...session, asking: true, lamp: 'waiting' as const } : session)) }
  }
  if (event === 'conflict' && first !== undefined && second !== undefined) {
    const hold = notice('forward.conflict', { from: first, into: second, files: ['src/app.ts'] })
    return { ...state, forwards: { ...state.forwards, [first]: { into: second, behind: 2, hold, held: true } } }
  }
  if (event === 'work' && first !== undefined) {
    const task = state.chain.projects[first]?.backlog.find((id) => state.works[first]?.[id] === undefined)
    if (task === undefined) return state
    const work = { path: `D:/work/${first.toLowerCase()}/.claude/worktrees/${task.toLowerCase()}`, branch: `${task.toLowerCase()}/task`, files: 12, ahead: 0 }
    return { ...state, works: { ...state.works, [first]: { ...state.works[first], [task]: work } } }
  }
  return state
}
