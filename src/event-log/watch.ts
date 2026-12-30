import { folderNameOf } from '../account/name.js'
import { isCarryName, isFixName } from '../chain/fix.js'
import { isLaunch } from '../chain/launches.js'
import type { LaunchEntry } from '../chain/model.js'
import type { ContinuedWhy, LoggedPackageProblem, SessionAbout } from '../notice/en.js'
import { secretNames } from '../secret-requests/outcome.js'
import { notice, withoutDetails, type Notice } from '../notice/notice.js'
import type { EvenKeelState, FeedView, PackageProblem, ProjectPackages } from '../state.js'
import type { TrackerView } from '../tracker/health.js'
import { consentDraft } from './consent.js'
import type { EventDraft, EventLevel } from './model.js'
import { pageEvents, type EventsInput, type PageEvent } from './page-events.js'
import { resetChanges, resetConditions, resetKeyEnd, resetsNow, type ResetMark, type ResetsInput, type ResetsNow } from './resets.js'
import { skipDraft, stopsOf, type SkippedSession, type StopsInput } from './stops.js'

export type WatchInput = EventsInput &
  Pick<EvenKeelState, 'cliVersions' | 'configError' | 'secretRequests' | 'browserConsents' | 'machineSignIns'> &
  Pick<StopsInput, 'chain' | 'unattended'> & {
    packages: Pick<EvenKeelState['packages'], 'gateway' | 'projects'>
    account: Pick<EvenKeelState['account'], 'accounts' | 'pool'>
    trackers: Pick<TrackerView, 'title' | 'missingStatuses' | 'completionFailures'>[]
    config: { feeds: Record<string, Pick<FeedView, 'id' | 'key'>[]> } & ResetsInput['config']
    /** The release newer than the installed one (BTN-123); absent — a caller with no update check. */
    updates?: Pick<EvenKeelState['updates'], 'available'>
  }

/** How long before its end a sign-in is news (BTN-123): enough to sign in again on a weekday. */
export const SIGN_IN_NOTICE_MS = 3 * 24 * 3600_000

/**
 * How long a session's `PushNotification` call is news (BTN-2053): a session Even Keel starts reading late — a machine
 * that joins, a transcript read again — must not repeat an old one.
 */
export const PUSH_FRESH_MS = 10 * 60_000

/** As `PUSH_FRESH_MS`, for a token kept on a spent limit (BTN-2677): a machine back after long must not tell of it again. */
export const TOKEN_SPENT_FRESH_MS = 60 * 60_000

/** A chain as the log tells its changes: its pause, and the error it is held on unless another entry says it. */
interface ChainMark {
  paused: boolean
  error: Notice | null
}

/** What holds now: the events by their keys, and the chains. */
export interface Watched {
  conditions: Map<string, EventDraft>
  /** Keys seen with the conditions without an entry of their own: a CI red again but no longer held after a red main. */
  quiet: string[]
  /** Keys that stay remembered if an entry told them, though not held now: a stop of a session in a paused chain. */
  standing: string[]
  chains: Record<string, ChainMark>
  /** The limit resets by account (BTN-981). */
  resets: Record<string, ResetsNow>
  /** When (ms) a condition comes to hold with nothing in the state changing; `null` — none will. */
  due: number | null
}

/**
 * What the log remembers between looks, kept over a restart: when each event was last seen and each chain's mark,
 * its error by the code.
 */
export interface EventMemory {
  seen: Record<string, string>
  chains: Record<string, { paused: boolean; error: string | null }>
  /** A key of `seen` not held now, by the first look without it: it is kept until `BLINK_MS` past that. */
  gone?: Record<string, string>
  /** The limit resets last known by account (BTN-981); absent in a memory of an older version. */
  resets?: Record<string, ResetMark[]>
}

/** The conditions remembered over a restart, held as seen until `until` (ms) though not seen: `GRACE_MS` after the start. */
export interface Restored {
  keys: ReadonlySet<string>
  until: number
}

/** How long after a start the conditions remembered before it count as held: the state is read in parts then. */
export const GRACE_MS = 10 * 60_000

/**
 * A condition gone and back within this is the same one: the state is built from parts read each on its own, and a
 * failed or partial read may drop a condition from one or two builds (one each `EventHub.watch` window, 2 s). Longer —
 * a new entry: a conflict back after five minutes is news.
 */
export const BLINK_MS = 5_000

/** Problems that pass by themselves, one that is the agent's, not a problem to fix, and the browser's, which stops nothing: no entry. */
const UNLOGGED = new Set<PackageProblem['kind']>(['installing', 'probing', 'unsupported', 'browser'])

/** A chain paused on the limit or a red main: its event says so (`pageEvents`), the chain's own entry would repeat it. */
const toldElsewhere = (error: Notice) => error.code === 'chain.limitSpent' || (/^(ci|check)\./.test(error.code) && 'commit' in error.params)

/** A path relative to a folder, `null` outside it; the server passes `relativeUnder`, which the page's bundle cannot load. */
export type RelativeOf = (path: string, folder: string) => string | null

export function watchedOf(state: WatchInput, relative: RelativeOf = () => null, now: Date = new Date()): Watched {
  const conditions = new Map<string, EventDraft>()
  const quiet: string[] = []
  for (const event of pageEvents(state)) {
    if (event.kind === 'red') quiet.push(`${event.key}|ciRed`)
    conditions.set(event.kind === 'red' || event.kind === 'ciRed' ? `${event.key}|${event.kind}` : event.key, draftOf(event, relative, state.config.projects[event.project ?? '']?.repo))
  }
  // The installed CLI's way back to the checked version is its source in the settings; a daemon has none to press.
  for (const view of state.cliVersions) {
    const place = view.account === null ? { view: 'settings' as const, project: null } : null
    conditions.set(`cli|${view.agent}|${view.account ?? ''}|${view.installed}`, { level: 'warning', notice: view.notice, place })
  }
  const silent = new Map<string, { name: string; server: string; projects: string[] }>()
  for (const [project, found] of Object.entries(state.packages.projects)) {
    for (const [key, draft] of packageDrafts(project, found)) conditions.set(key, draft)
    for (const [name, cell] of Object.entries(found.cells)) {
      if (!cell.enabled) continue
      for (const problem of cell.problems) {
        if (problem.kind !== 'noResponse') continue
        for (const server of problem.servers) {
          const key = `packages||${name}|noResponse|${server}`
          const known = silent.get(key)
          if (known === undefined) silent.set(key, { name, server, projects: [project] })
          else if (!known.projects.includes(project)) known.projects.push(project)
        }
      }
    }
  }
  // One server is probed once for all the projects that have its package: one entry names them all (BTN-1248).
  for (const [key, { name, server, projects }] of silent) {
    const params = { project: projects[0]!, package: name, problem: 'noResponse' as const, detail: server, projects }
    conditions.set(key, { level: 'error', notice: notice('eventLog.packages', params), place: { view: 'packages', project: projects[0]! } })
  }
  const pooled = new Set(state.account.pool.map((entry) => entry.account))
  for (const entry of state.account.accounts) {
    const { state: health, since, reason } = entry.usage
    if (!pooled.has(entry.key) || entry.needsLogin || (health !== 'unread' && health !== 'off')) continue
    const code = health === 'off' ? 'eventLog.usageOff' : 'eventLog.usageUnread'
    conditions.set(`usage|${entry.key}|${health}:${since}`, {
      level: health === 'off' ? 'error' : 'warning',
      // The agent and the folder let the page open this account's sign-in (BTN-2599).
      notice: notice(code, { account: entry.key, agent: entry.agent, folder: entry.key }, reason === null ? {} : { cause: reason }),
      place: { view: 'accounts' },
    })
  }
  for (const [key, draft] of signInDrafts(state, now)) conditions.set(key, draft)
  for (const [key, draft] of tokenSpentDrafts(state, now)) conditions.set(key, draft)
  for (const [key, draft] of resetConditions(state, now)) conditions.set(key, draft)
  const release = state.updates?.available
  if (release != null) conditions.set(`update|${release.version}`, { level: 'info', notice: notice('eventLog.update', { version: release.version }), place: { view: 'settings', project: null } })
  for (const [key, draft] of missingStatusDrafts(state)) conditions.set(key, draft)
  for (const session of state.sessions) {
    const push = session.push
    if (push === undefined || !(now.getTime() - Date.parse(push.at) < PUSH_FRESH_MS)) continue
    const key = `push|${session.sessionId}|${push.id}`
    const chat = state.chats?.find((each) => each.id === session.task)
    if (chat !== undefined) {
      const params = { project: chat.project, chat: chat.id, ...(chat.name !== null && { name: chat.name }), text: push.text }
      conditions.set(key, { level: 'warning', notice: notice('eventLog.push', params), place: { view: 'chat', project: chat.project, chat: chat.id } })
      continue
    }
    const project = state.tasks.find((task) => task.id === session.task)?.project ?? null
    conditions.set(key, { level: 'warning', notice: notice('eventLog.push', { task: session.task, text: push.text }), place: { view: 'ask', project, task: session.task } })
  }
  // A session waits for a secret (BTN-2075): only its name, never more, goes to the log and the channels.
  for (const card of state.secretRequests ?? []) {
    const key = `secret|${card.id}`
    if (card.chat !== null) {
      const name = state.chats?.find((each) => each.id === card.chat)?.name ?? null
      const params = { project: card.project, chat: card.chat, ...(name !== null && { chatName: name }), secret: secretNames(card.fields) }
      conditions.set(key, { level: 'warning', notice: notice('eventLog.secret', params), place: { view: 'chat', project: card.project, chat: card.chat } })
    } else if (card.task !== null) {
      conditions.set(key, { level: 'warning', notice: notice('eventLog.secret', { task: card.task, secret: secretNames(card.fields) }), place: { view: 'ask', project: card.project, task: card.task } })
    }
  }
  for (const card of state.browserConsents ?? []) {
    const draft = consentDraft(card, (chat) => state.chats?.find((each) => each.id === chat)?.name ?? null)
    if (draft !== null) conditions.set(`consent|${card.id}`, draft)
  }
  const stops = stopsOf(state, now)
  for (const { key, project, task, session, stop } of stops.told) {
    conditions.set(key, { level: 'warning', notice: notice('eventLog.waits', { task, session, at: stop.at, text: stop.text }), place: { view: 'ask', project, task } })
  }
  const gateway = state.packages.gateway
  if (gateway !== null) conditions.set(`gateway|${JSON.stringify(gateway)}`, { level: 'error', notice: gateway, place: null })
  if (state.configError !== null) conditions.set(`config|${JSON.stringify(state.configError)}`, { level: 'error', notice: state.configError, place: { view: 'settings', project: null } })
  const chains: Record<string, ChainMark> = {}
  for (const chain of state.chain.active) {
    if (chain.fixOnly === true) continue
    // A pause another entry tells is no pause of the chain's own, nor is its end a resume.
    if (chain.paused && chain.error !== null && toldElsewhere(chain.error)) chains[chain.project] = { paused: false, error: null }
    else chains[chain.project] = { paused: chain.paused, error: chain.paused ? chain.error : null }
  }
  return { conditions, quiet, standing: stops.standing, chains, resets: resetsNow(state.account.accounts), due: stops.due }
}

/** A token just kept while its account's limit was spent (BTN-2677): said as a warning, since nothing failed. */
function tokenSpentDrafts(state: WatchInput, now: Date): [string, EventDraft][] {
  const found = [
    ...state.account.accounts.map((entry) => ({ folder: entry.key, name: folderNameOf(state.account.accounts, entry.key), spent: entry.tokenSpent, machine: undefined })),
    ...(state.machineSignIns ?? []).flatMap((each) =>
      each.accounts.map((account) => ({ folder: `${each.machine}|${account.key}`, name: account.name ?? account.email ?? account.key, spent: account.tokenSpent, machine: each.name }))),
  ]
  return found.flatMap(({ folder, name, spent, machine }): [string, EventDraft][] => {
    if (spent === undefined || !(now.getTime() - Date.parse(spent.at) < TOKEN_SPENT_FRESH_MS)) return []
    const { at, ...told } = spent
    const params = { key: name, ...told, ...(machine !== undefined && { machine }) }
    return [[`tokenSpent|${folder}|${at}`, { level: 'warning', notice: notice('eventLog.tokenSpent', params), place: { view: 'accounts' } }]]
  })
}

/** The sign-ins about to end, the hub's and those of the machines elsewhere (BTN-2602), each by its folder and end. */
function signInDrafts(state: WatchInput, now: Date): [string, EventDraft][] {
  const soon = (end: string) => Date.parse(end) - now.getTime() > 0 && Date.parse(end) - now.getTime() <= SIGN_IN_NOTICE_MS
  const draft = (params: { key: string; at: string; agent: string; folder: string; on?: string; machine?: string }): EventDraft =>
    ({ level: 'warning', notice: notice('eventLog.signInEnds', params), place: { view: 'accounts' } })
  const hub = state.account.accounts.flatMap((entry): [string, EventDraft][] => {
    const at = entry.loginExpiresAt
    if (entry.needsLogin || at === null || !soon(at)) return []
    return [[`signIn|${entry.key}|${at}`, draft({ key: entry.name ?? entry.key, at, agent: entry.agent, folder: entry.key })]]
  })
  const elsewhere = (state.machineSignIns ?? []).flatMap((each) => each.accounts.flatMap((account): [string, EventDraft][] => {
    const at = account.loginExpiresAt
    if (!account.signedIn || at === undefined || !soon(at)) return []
    const about = { key: account.name ?? account.email ?? account.key, at, agent: account.agent, folder: account.key, on: each.machine, machine: each.name }
    return [[`signIn|${each.machine}|${account.key}|${at}`, draft(about)]]
  }))
  return [...hub, ...elsewhere]
}

/**
 * A project's package problems by their keys: of the set as a whole and of its enabled packages, as /tools counts them.
 * A server that does not answer is no setting of the project: `watchedOf` writes it once for all of them.
 */
function packageDrafts(project: string, found: ProjectPackages): [string, EventDraft][] {
  const level: EventLevel = found.blocked ? 'error' : 'warning'
  const named: [string | null, PackageProblem][] = [
    ...found.problems.map((problem): [null, PackageProblem] => [null, problem]),
    ...Object.entries(found.cells).flatMap(([name, cell]) => (cell.enabled ? cell.problems.map((problem): [string, PackageProblem] => [name, problem]) : [])),
  ]
  return named.flatMap(([name, problem]) => {
    if (UNLOGGED.has(problem.kind) || problem.kind === 'noResponse') return []
    const detail = problem.kind === 'noKey' ? problem.variables.join(', ') : problem.kind === 'noTrackerMcp' ? problem.server : problem.kind === 'lost' ? (problem.marketplace ?? '') : ''
    const params = { project, ...(name !== null && { package: name }), problem: problem.kind as LoggedPackageProblem, detail }
    // A failed install's detail is npm's whole output: the service log has it, the row only what failed (EKR-187).
    const cause = problem.kind === 'installFailed' ? { cause: withoutDetails(problem.notice) } : {}
    return [[`packages|${project}|${name ?? ''}|${JSON.stringify(problem)}`, { level, notice: notice('eventLog.packages', params, cause), place: { view: 'packages', project } }]]
  })
}

/**
 * A status the chain rules of a project or feed name that its tracker no longer lists (BTN-1771): a key a status, so a
 * second one gone is news of its own and one that comes back writes nothing. A reader of no project now has none.
 */
function missingStatusDrafts(state: WatchInput): [string, EventDraft][] {
  const owners = new Map<string, { project: string; feed?: string }>()
  for (const [project, feeds] of Object.entries(state.config.feeds)) for (const feed of feeds) owners.set(feed.id, { project, feed: feed.key })
  return state.trackers.flatMap((tracker) =>
    Object.entries(tracker.missingStatuses ?? {}).flatMap(([reader, statuses]) => {
      const owner = owners.get(reader) ?? (Object.hasOwn(state.config.projects, reader) ? { project: reader } : undefined)
      if (owner === undefined) return []
      const { project, feed } = owner
      return statuses.map((status): [string, EventDraft] => [
        `statusGone|${reader}|${status.toLowerCase()}`,
        {
          level: 'warning',
          notice: notice('eventLog.statusGone', { project, tracker: tracker.title, status, ...(feed === undefined ? {} : { feed }) }),
          place: { view: 'tracker', project },
        },
      ])
    }),
  )
}

function draftOf(event: PageEvent, relative: RelativeOf, repo?: string): EventDraft {
  if (event.kind === 'limit') return { level: 'warning', notice: notice('eventLog.limit', { project: event.project }), place: { view: 'project', project: event.project } }
  if (event.kind === 'hold') return aboutSession(event.project, event.task, (about) => notice(event.credit ? 'eventLog.creditHeld' : 'eventLog.limitHeld', about))
  if (event.kind === 'red' || event.kind === 'ciRed') {
    const params = { project: event.project, commit: event.commit, cis: event.cis }
    return event.kind === 'red'
      ? { level: 'error', notice: notice('eventLog.red', params), place: { view: 'ci', project: event.project } }
      : { level: 'warning', notice: notice('eventLog.ciRed', params), place: { view: 'ci', project: event.project } }
  }
  if (event.kind === 'ask') return { level: 'warning', notice: notice('eventLog.ask', { task: event.task }), place: { view: 'ask', project: event.project, task: event.task } }
  if (event.kind === 'chatAsk') {
    const params = { project: event.project, chat: event.chat, ...(event.name !== null && { name: event.name }) }
    return { level: 'warning', notice: notice('eventLog.chatAsk', params), place: { view: 'chat', project: event.project, chat: event.chat } }
  }
  if (event.kind === 'conflict') {
    return { level: 'error', notice: notice('eventLog.conflict', { project: event.project, into: event.into }), place: { view: 'project', project: event.project } }
  }
  const params = { task: event.task, path: (repo === undefined ? null : relative(event.path, repo)) ?? event.path }
  return {
    level: 'warning',
    notice: event.files > 0 ? notice('eventLog.uncommitted', params) : notice('eventLog.unmerged', params),
    place: event.backlog ? { view: 'backlog', project: event.project } : { view: 'task', project: event.project, task: event.task },
  }
}

/** A warning about a running task's session; a fix of main or a carry has no task, so it names the project (BTN-781). */
function aboutSession(project: string, task: string, said: (about: SessionAbout) => Notice): EventDraft {
  if (isFixName(task)) return { level: 'warning', notice: said({ project, own: 'fix' }), place: { view: 'project', project } }
  if (isCarryName(task)) return { level: 'warning', notice: said({ project, own: 'carry' }), place: { view: 'project', project } }
  return { level: 'warning', notice: said({ task }), place: { view: 'task', project, task } }
}

/**
 * The entries of the step from what the log remembers to what holds now. With nothing remembered yet everything is old
 * news, as a page's first state was. A condition not held now is kept a `BLINK_MS` from the first look without it, one
 * of `restored` until its end, one of a limit reset until the reset ends: a reading that failed for a while or a week
 * that emptied must not tell of it twice. `changed` — whether the memory is worth saving: more than when things were seen.
 */
export function observe(
  memory: EventMemory | null,
  watched: Watched,
  now: Date,
  restored?: Restored,
): { drafts: EventDraft[]; memory: EventMemory; changed: boolean } {
  const stamp = now.toISOString()
  const time = now.getTime()
  const chains = Object.fromEntries(Object.entries(watched.chains).map(([project, mark]) => [project, { paused: mark.paused, error: mark.error?.code ?? null }]))
  const held = new Set([...watched.conditions.keys(), ...watched.quiet])
  const standing = new Set(watched.standing)
  const seen: Record<string, string> = {}
  const gone: Record<string, string> = {}
  const { drafts: resetDrafts, resets } = resetChanges(memory?.resets ?? {}, watched.resets, now)
  let changed = memory === null || JSON.stringify(chains) !== JSON.stringify(memory.chains) || JSON.stringify(resets) !== JSON.stringify(memory.resets ?? {})
  const kept = (key: string, since: string) => (restored?.keys.has(key) === true && time < restored.until) || time - Date.parse(since) < BLINK_MS
  for (const [key, last] of Object.entries(memory?.seen ?? {})) {
    if (held.has(key)) continue
    if (standing.has(key) || (resetKeyEnd(key) ?? 0) > time) {
      seen[key] = last
      continue
    }
    const since = memory?.gone?.[key] ?? stamp
    if (kept(key, since)) {
      seen[key] = last
      gone[key] = since
    } else changed = true
  }
  const known = (key: string) => {
    const since = memory?.gone?.[key]
    return memory?.seen[key] !== undefined && (since === undefined || kept(key, since))
  }
  const drafts: EventDraft[] = []
  if (memory !== null) drafts.push(...chainDrafts(memory.chains, watched.chains))
  for (const [key, draft] of watched.conditions) {
    if (!known(key)) {
      changed = true
      if (memory !== null) drafts.push(draft)
    }
    seen[key] = stamp
  }
  for (const key of watched.quiet) {
    if (!known(key)) changed = true
    seen[key] = stamp
  }
  drafts.push(...resetDrafts)
  return { drafts, memory: { seen, chains, gone, resets }, changed }
}

function chainDrafts(before: EventMemory['chains'], after: Record<string, ChainMark>): EventDraft[] {
  const drafts: EventDraft[] = []
  const entry = (code: 'eventLog.chainStarted' | 'eventLog.chainStopped' | 'eventLog.chainPaused' | 'eventLog.chainResumed', project: string): EventDraft => ({
    level: 'info',
    notice: notice(code, { project }),
    place: { view: 'project', project },
  })
  for (const [project, mark] of Object.entries(after)) {
    const was = before[project]
    if (was === undefined) drafts.push(entry('eventLog.chainStarted', project))
    if (mark.error !== null) {
      if (mark.error.code !== was?.error) drafts.push({ level: 'error', notice: notice('eventLog.chainHeld', { project }, { cause: mark.error }), place: { view: 'project', project } })
    } else if (was !== undefined && mark.paused !== was.paused) drafts.push(entry(mark.paused ? 'eventLog.chainPaused' : 'eventLog.chainResumed', project))
  }
  for (const project of Object.keys(before)) if (after[project] === undefined) drafts.push(entry('eventLog.chainStopped', project))
  return drafts
}

type RawSettings = Record<string, unknown>

/** The entries of a change of the settings, in the shape of the config file (`ConfigStore.raw`). */
export function settingsDrafts(before: RawSettings, after: RawSettings): EventDraft[] {
  const drafts: EventDraft[] = []
  const shared = (raw: RawSettings) => JSON.stringify({ ...raw, projects: undefined })
  if (shared(before) !== shared(after)) drafts.push({ level: 'info', notice: notice('eventLog.settings', {}), place: { view: 'settings', project: null } })
  const was = projectsOf(before)
  const now = projectsOf(after)
  for (const [id, entry] of now) {
    const old = was.get(id)
    if (old === undefined) drafts.push({ level: 'info', notice: notice('eventLog.projectAdded', { project: id }), place: { view: 'project', project: id } })
    else if (JSON.stringify(old) !== JSON.stringify(entry)) {
      drafts.push({ level: 'info', notice: notice('eventLog.projectSettings', { project: id }), place: { view: 'settings', project: id } })
    }
  }
  for (const [id, entry] of was) {
    if (!now.has(id)) drafts.push({ level: 'info', notice: notice('eventLog.projectRemoved', { key: String(entry.key ?? id) }), place: null })
  }
  return drafts
}

function projectsOf(raw: RawSettings): Map<string, Record<string, unknown>> {
  const list = Array.isArray(raw.projects) ? (raw.projects as Record<string, unknown>[]) : []
  return new Map(list.filter((entry) => typeof entry.id === 'string').map((entry) => [entry.id as string, entry]))
}

/**
 * The entry of a session launched, from the launch log; its releases and outcomes are no launch. A fix of main or a
 * carry has no task: its entry names the project (BTN-781). A task's entry with a `previous` session is the same
 * session going on, or a new one in its place by a handoff (BTN-853). A pull request opened on the session's mark is
 * no launch: the task is out for review (BTN-863); nor is a stop Even Keel made on a spent allowance (EKR-246). Of the
 * releases only unattended mode's own skip has an entry, with how the last message of `session` begins.
 */
export function launchDraft(entry: LaunchEntry, session?: SkippedSession): EventDraft | null {
  const { project, task, sessionId, previous, reason, cause } = entry
  const place = { view: 'task', project, task } as const
  if (reason === 'skip' && entry.unanswered === true) return skipDraft(entry, session)
  if (reason === 'opened') return { level: 'info', notice: notice('eventLog.reviewOpened', { task }), place }
  if (reason === 'limitStop') return aboutSession(project, task, (about) => notice('eventLog.limitStopped', about))
  if (!isLaunch(entry)) return null
  if (isFixName(task)) return { level: 'info', notice: notice('eventLog.fixLaunch', { project }), place: { view: 'project', project } }
  if (isCarryName(task)) return { level: 'info', notice: notice('eventLog.carryLaunch', { project }), place: { view: 'project', project } }
  if (previous === sessionId) {
    const why = continuedWhy(entry)
    return { level: 'info', notice: notice('eventLog.continued', { task, ...(why === undefined ? {} : { why }) }), place }
  }
  if (previous !== undefined) {
    const why = cause ?? (reason === 'restart' || reason === 'checkpoint' ? reason : undefined)
    return { level: 'info', notice: notice('eventLog.handoff', { task, ...(why === undefined ? {} : { why }) }), place }
  }
  return { level: 'info', notice: notice('eventLog.launch', { task }), place }
}

/** What moved a session that goes on, from its entry: a resume keeps its cause, or `resume` for a log from before it (BTN-862). */
function continuedWhy(entry: LaunchEntry): ContinuedWhy | undefined {
  if (entry.reason === 'answer' || entry.reason === 'review') return entry.reason
  if (entry.reason !== 'resume') return undefined
  const cause = entry.cause
  return cause === 'limit' || cause === 'credit' || cause === 'mainFixed' || cause === 'transient' || cause === 'landing' || cause === 'cutOff' || cause === 'packages' ? cause : 'resume'
}

/** The entry of a session the chain stopped mid-turn: a red main or subscription overage (invariant 1). */
export function stopDraft(project: string, task: string): EventDraft {
  const said = isFixName(task) ? notice('eventLog.fixStopped', { project }) : isCarryName(task) ? notice('eventLog.carryStopped', { project }) : notice('eventLog.stopped', { task })
  return { level: 'info', notice: said, place: { view: 'project', project } }
}
