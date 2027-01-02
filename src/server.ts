import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { BUILTIN_BODY_LIMITS, BUILTIN_QUERIES, BUILTIN_UPLOAD, builtinUpload } from './builtin/routes.js'
import { CHATS_BODY_LIMITS, CHATS_QUERIES } from './chats/routes.js'
import { checkReportOf } from './chain/checkreports.js'
import { filesOf } from './review/outsider.js'
import { SECRET_USE_PATH } from './secret-requests/exec.js'
import type { SecretUse } from './secret-requests/use.js'
import { DICTATION_BODY_BYTES } from './dictation/transcribe.js'
import { countDownload, downloadRunning } from './downloads.js'
import { formatEvent } from './events.js'
import { fromThisMachine, type GuardSettings, type Visitor } from './guard.js'
import { lets, needOf } from './access/needs.js'
import { permits, ROLES } from './access/rights.js'
import { accessRoute } from './access/routes.js'
import { englishOf, fail, noticeOf, type Notice } from './notice/notice.js'
import { isAppEndpoint } from './notify/webpush/devices.js'
import { oauthCallback, PROFILE_QUERIES } from './profiles/routes.js'
import { catchUpOf, COMMANDS } from './server-commands.js'
import { asksTunnel } from './browser/tunnel.js'
import { isReportKind } from './reports/model.js'
import { APP_BODY_LIMITS, appRoute, appTunnel, writerOf } from './server-app.js'
import { guardedServer } from './server-guard.js'
import { LAUNCH_QUERIES } from './service/launch-profiles.js'
import { commandTarget, draftFolderOf, draftOf, listOf, optionalProjectOf, optionalText, projectOf, recordingDetailsOf, taskOf, textOf } from './server-request.js'
import { eventWriter, readerGone, readJsonBody, sendFailure, sendFile, sendJson } from './server-response.js'
import { DICTATION_SETUP_QUERIES, LIVE_BODY_LIMITS, liveDictationRoute } from './server-dictation.js'
import { tabRoute } from './server-tab.js'
import { namedFilesOf, type UnshownPage } from './browser/unshown.js'
import type { ApprovalDecision } from './sessions/approvals.js'
import type { CallIo } from './sessions/callIo.js'
import { readCut } from './sessions/feed-cut.js'
import { HOOK_EVENTS, type MailEvent } from './sessions/mail.js'
import { mailAskOf, mailReceiptOf } from './sessions/mailHandouts.js'
import type { HookMail } from './sessions/mailRelay.js'
import type { EvenKeelState, ProjectCheck } from './state.js'
import type { RunningTests } from './sessions/test-run-guard.js'
import { serveStatic } from './static-files.js'
import { blockedChangeOf } from './storage/move.js'
import type { BlockedStateDb, BlockedStateDbChange } from './storage/move-model.js'
import { isTaskId, parsePeriodQuery, parseStatsFilter, type StatsAnswer } from './stats/model.js'
import { isChatName } from './chats/model.js'
import { parseChangeIds, parseCompareQuery, parseRulesQuery } from './stats/rules.js'
import { fileAskOf } from './leaks/file-model.js'
import { parseLeakInsideQuery, parseLeaksQuery } from './stats/leaks.js'
import { cardSubtree, type TaskCard } from './tracker/card.js'
import { updateProbeOf } from './updates/settle.js'
import type { TaskFile, TrackerVocabulary } from './tracker/source.js'
export type { ProfilesControl } from './profiles/routes.js'
export type { AccountControl, AnswerRequest, ChainControl, PackagesControl, SecretsControl, ServerDeps, SessionControl, SettingsControl, StatsSource, TallyControl, TaskControl } from './server-control.js'
export { answerOf } from './server-request.js'

import type { ServerDeps } from './server-control.js'

/** POST calls that answer with their own result rather than the state; each needs its action in `src/access/needs.ts`. */
export const QUERIES: Record<string, (deps: ServerDeps, body: Record<string, unknown>, request: IncomingMessage, visitor: Pick<Visitor, 'rights' | 'device'>) => Promise<unknown>> = {
  ...PROFILE_QUERIES,
  ...LAUNCH_QUERIES,
  ...BUILTIN_QUERIES,
  ...DICTATION_SETUP_QUERIES,
  ...CHATS_QUERIES,
  'tasks/known': async ({ tasks }, body) => ({ tasks: await tasks.known(listOf({ order: body.tasks }, 'request.taskList')) }),
  'tasks/search': ({ tasks }, body) =>
    tasks.search(
      textOf(body.text, 'text'),
      optionalProjectOf(body) ?? null,
      body.descriptions === true,
      Array.isArray(body.among) ? body.among.filter((each) => typeof each === 'string') : undefined,
    ),
  'changelog/open': ({ changelog }, body) => changelog(projectOf(body), textOf(body.milestone, 'milestone'), { op: 'open' }),
  'changelog/draft': ({ changelog }, body) => changelog(projectOf(body), textOf(body.milestone, 'milestone'), { op: 'draft' }),
  'changelog/again': ({ changelog }, body) => changelog(projectOf(body), textOf(body.milestone, 'milestone'), { op: 'again' }),
  'changelog/add': ({ changelog }, body) => changelog(projectOf(body), textOf(body.milestone, 'milestone'), { op: 'add' }),
  'changelog/edit': ({ changelog }, body) =>
    changelog(projectOf(body), textOf(body.milestone, 'milestone'), { op: 'edit', instruction: textOf(body.instruction, 'instruction') }),
  'changelog/write': ({ changelog }, body) => changelog(projectOf(body), textOf(body.milestone, 'milestone'), { op: 'write' }),
  'models/list': ({ models }, body) => models(textOf(body.account, 'account')),
  'rules/list': async ({ sharedRules }) => sharedRules(),
  'notify/push/key': async ({ notify }) => {
    if (notify === undefined) throw fail('notify.unknownChannel', { id: 'webpush' })
    return notify.pushKey()
  },
  'reports/list': async ({ reports }, body) => (await reports?.list(projectOf(body))) ?? { rows: [], total: 0 },
  'reports/page': async ({ reports }, body) => {
    const [kind, after] = [optionalText(body.kind, 'kind'), optionalText(body.after, 'after')]
    if (kind !== null && !isReportKind(kind)) throw fail('request.required', { field: 'kind' })
    return (await reports?.page({ project: projectOf(body), find: optionalText(body.find, 'find') ?? '', kind, after })) ?? { rows: [], next: null }
  },
  // The accounts are the hub's, not the project's: only who may see them there gets them here.
  'reports/get': async ({ reports }, body, _, { rights }) => {
    if (reports === undefined) throw fail('reports.gone', {})
    return reports.get(projectOf(body), textOf(body.report, 'report'), permits(rights, 'hub.accounts'))
  },
  'project/usual': async ({ usual }, body) =>
    (await usual?.(projectOf(body), textOf(body.session, 'session'), Array.isArray(body.commands) ? body.commands.filter((each) => typeof each === 'string') : [])) ?? {},
  'project/checks': async ({ checks }, body) =>
    (await checks?.(projectOf(body), Array.isArray(body.commands) ? body.commands.filter((each) => typeof each === 'string') : [])) ?? {},
  'project/branches': ({ settings }, body) => settings.branches(projectOf(body)),
  'project/git/changes': ({ settings }, body) => settings.gitChanges(projectOf(body)),
  'project/badge/check': ({ settings }, body) => settings.checkBadge(projectOf(body), textOf(body.url, 'url'), textOf(body.slug, 'slug')),
  'project/trust': async ({ settings }, body) => settings.trust(projectOf(body), typeof body.account === 'string' && body.account !== '' ? body.account : null),
  'machines/addresses': async ({ machines }) => machines?.addresses() ?? [],
  'machines/list': async ({ machines }) => (await machines?.list()) ?? [],
  'machines/admit': async ({ machineRequests }, body) => {
    if (machineRequests === undefined) throw fail('machines.requestGone', {})
    return { machine: await machineRequests.admit(textOf(body.request, 'request')) }
  },
  'machines/pool': async ({ pool }, body) => (await pool?.view(projectOf(body))) ?? { machines: [], others: [], servers: [] },
  'machines/cards': async ({ machineCards }) => (await machineCards?.()) ?? [],
  'machines/folder': async ({ pool }, body) => {
    if (pool === undefined) throw fail('machines.unknown', {})
    const of = body.project === undefined ? { remote: textOf(body.remote, 'remote') } : { project: projectOf(body) }
    return pool.probe(textOf(body.machine, 'machine'), textOf(body.folder, 'folder'), of)
  },
  'machines/source': async ({ pool }, body) => {
    if (body.project === undefined) return (await pool?.draftSource(draftFolderOf(body))) ?? { state: 'none' }
    return (await pool?.source(projectOf(body), textOf(body.machine, 'machine'))) ?? { state: 'none' }
  },
  'machines/address': async ({ pool }, body) => {
    if (pool === undefined) throw fail('machines.unknown', {})
    const url = textOf(body.url, 'url')
    if (body.project === undefined) return { state: await pool.draftAddress(draftFolderOf(body), url) }
    return { state: await pool.address(projectOf(body), textOf(body.machine, 'machine'), url) }
  },
  'machines/view': async ({ machinePage }, body) => {
    if (machinePage === undefined) throw fail('machines.unknown', {})
    return machinePage.view(textOf(body.machine, 'machine'))
  },
  'machines/invite': async ({ machines }, body) =>
    machines?.invite(
      typeof body.name === 'string' ? body.name : '',
      typeof body.address === 'string' ? body.address : undefined,
      typeof body.color === 'string' ? body.color : undefined,
      body.proxied === true,
    ),
  'forward/carry': ({ carry }, body) => carry(projectOf(body)),
  'forward/resolve': ({ resolveCarry }, body) => resolveCarry(projectOf(body)),
  'history/events': async ({ history }) => history?.events() ?? [],
  'history/task': async ({ history }, body) => history?.task(textOf(body.task, 'task')) ?? { runs: [], sessions: [] },
  'archive/page': async ({ history }, body) =>
    (await history?.archive?.(projectOf(body), body.after === null || body.after === undefined ? null : textOf(body.after, 'after'), body.focus === undefined ? undefined : textOf(body.focus, 'focus'))) ?? { tasks: [], next: null },
  'archive/has': async ({ history }, body) => (await history?.archiveHas?.(projectOf(body), listOf({ order: body.tasks }, 'request.taskList'))) ?? [],
  'outside/tasks': async ({ history }, body) => (await history?.outside?.(projectOf(body))) ?? [],
  'outside/archive': async ({ history }, body) =>
    (await history?.outsideArchive?.(projectOf(body), body.after === null || body.after === undefined ? null : textOf(body.after, 'after'))) ?? { tasks: [], next: null },
  'dictation/transcribe': async ({ dictation }, body) => {
    if (dictation === undefined) throw fail('dictation.off', {})
    return { text: await dictation.transcribe(textOf(body.audio, 'audio'), textOf(body.type, 'type'), recordingDetailsOf(body)) }
  },
  'chat/menu': async ({ chatMenu }, body) =>
    (await chatMenu?.(projectOf(body), optionalText(body.task, 'task'), optionalText(body.chat, 'chat'), optionalText(body.agent, 'agent') ?? undefined)) ?? [],
}

const MAX_BODY_BYTES = 64 * 1024
/** An answer carries its files in base64. */
const MAX_ANSWER_BYTES = 64 * 1024 * 1024
const BODY_LIMITS: Record<string, number> = {
  '/api/session/answer': MAX_ANSWER_BYTES,
  '/api/dictation/transcribe': DICTATION_BODY_BYTES,
  ...LIVE_BODY_LIMITS,
  ...BUILTIN_BODY_LIMITS,
  ...CHATS_BODY_LIMITS,
  ...APP_BODY_LIMITS,
}

/** The blocked page's form of the state database's Postgres; `view` is `null` while the reason is something else. */
export interface BlockedStorage {
  view(): Promise<BlockedStateDb | null>
  change(body: BlockedStateDbChange): Promise<void>
}

/** How long the body of one request may come: a person's large file from a phone, over the 5 minutes Node.js gives by itself. */
const BODY_MS = 60 * 60_000

export function createEvenKeelServer(deps: ServerDeps): Server {
  const server = guardedServer(deps.guard, (request, response, visitor) => route(deps, request, response, visitor), {
    takes: asksTunnel,
    handle: (request, socket, head, visitor) => appTunnel(deps, request, socket, head, visitor),
  })
  server.requestTimeout = BODY_MS
  return server
}

/**
 * The page alone, for a service that started nothing — its storage is from a newer Even Keel or cannot be migrated:
 * `/api/events` sends the reason as the event `blocked`, the other API calls get 503 with it. `shown` is the page's own
 * wording of it, without a path and with the command that gets out (BTN-2019); the update process reads the 503's code.
 * While the reason is the Postgres of the state database, `/api/storage` is its form (BTN-2163); `tried` is when the
 * start last tried again for it.
 */
export function createBlockedServer(deps: { guard: () => GuardSettings; publicDir: string; reason: Notice; shown?: Notice; tried?: string; storage?: BlockedStorage }): Server {
  return guardedServer(deps.guard, async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    if (request.method === 'GET' && path === '/api/events') {
      eventWriter(response).write(formatEvent('blocked', { ...(deps.shown ?? deps.reason), tried: deps.tried }))
      return
    }
    const storage = path === '/api/storage' ? await deps.storage?.view() : null
    if (storage && request.method === 'GET') sendJson(response, 200, storage)
    else if (storage && request.method === 'POST') {
      try {
        await deps.storage!.change(blockedChangeOf(await readJsonBody(request, MAX_BODY_BYTES)))
        sendJson(response, 200, { ok: true })
      } catch (error) {
        sendFailure(response, error)
      }
    } else if (path.startsWith('/api/')) sendJson(response, 503, { error: englishOf(deps.reason), notice: deps.reason })
    else if (request.method === 'GET') await serveStatic(deps.publicDir, path, response)
    else response.writeHead(405).end()
  })
}

/**
 * The one check of rights (BTN-2299, `docs/web/rights.md`), ahead of every API route: whether the request may go on. A
 * refused one is answered here; a route with no declared action is a 404 for the owner too.
 */
async function gate(deps: ServerDeps, request: IncomingMessage, response: ServerResponse, visitor: Visitor, url: URL): Promise<boolean> {
  const path = url.pathname
  const need = needOf(request.method ?? 'GET', path)
  if (need === undefined) {
    response.writeHead(404, { 'cache-control': 'no-store' }).end()
    return false
  }
  try {
    const body = () => readJsonBody(request, BODY_LIMITS[path] ?? MAX_BODY_BYTES)
    if (await lets(visitor.rights, need, { path, query: url.searchParams, body }, deps.places)) return true
  } catch (error) {
    sendFailure(response, error)
    return false
  }
  const notice = noticeOf(fail(ROLES.lead.has(need.action) ? 'auth.notAllowed' : 'auth.ownerOnly', {}))
  sendJson(response, 403, { error: englishOf(notice), notice })
  return false
}

async function route(deps: ServerDeps, request: IncomingMessage, response: ServerResponse, visitor: Visitor): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const path = url.pathname

  // A visitor not signed in has no rights to check: the sign-in's open routes and the 401 below take them.
  if (visitor.signedIn && path.startsWith('/api/') && !(await gate(deps, request, response, visitor, url))) return
  if (await accessRoute(deps.access, request, response, visitor)) return
  if (visitor.probe === true && request.method === 'GET' && path === '/api/state') {
    sendJson(response, 200, updateProbeOf(deps.getState() as EvenKeelState, new Date()))
    return
  }
  // A visitor not signed in gets the page's files only: the guard lets nothing else through, this holds it twice.
  if (!visitor.signedIn && (request.method !== 'GET' || path.startsWith('/api/'))) {
    response.writeHead(401, { 'cache-control': 'no-store' }).end()
    return
  }

  if (request.method === 'GET' && path === '/api/profiles/oauth/callback') return oauthCallback(deps.profiles, url.searchParams, response)

  if (await tabRoute(deps, request, response, url, visitor.device?.id)) return
  if (await appRoute(deps, request, response, url, visitor.device?.id)) return
  if (await liveDictationRoute(deps, request, response, path, visitor.device?.id)) return

  if (request.method === 'GET' && path === '/api/state') {
    sendJson(response, 200, deps.getState())
    return
  }

  if (request.method === 'GET' && path === '/api/tray') {
    sendJson(response, 200, deps.getTray())
    return
  }

  if (request.method === 'GET' && path === '/api/launches') {
    sendJson(response, 200, deps.launches())
    return
  }

  const badge = /^\/api\/projects\/([^/]+)\/badge\.svg$/.exec(path)
  if (request.method === 'GET' && badge !== null) {
    const svg = deps.badge?.(decodeURIComponent(badge[1]!), url.searchParams.get('theme') === 'light' ? 'light' : 'dark', url.searchParams.get('still') === '1')
    if (svg === undefined) response.writeHead(404).end()
    else response.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' }).end(svg)
    return
  }

  const checkpoint = /^\/api\/sessions\/([^/]+)\/checkpoint$/.exec(path)
  if (request.method === 'GET' && checkpoint !== null) {
    let found: Awaited<ReturnType<typeof deps.checkpoint>>
    try {
      found = await deps.checkpoint(decodeURIComponent(checkpoint[1]!))
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (found === undefined) response.writeHead(404).end()
    else sendJson(response, 200, found)
    return
  }

  const handoffNote = /^\/api\/sessions\/([^/]+)\/note$/.exec(path)
  if (request.method === 'GET' && handoffNote !== null) {
    let note: string | null | undefined
    try {
      note = await deps.handoffNote(decodeURIComponent(handoffNote[1]!))
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (note === undefined) response.writeHead(404).end()
    else sendJson(response, 200, note === null ? { note: false } : { note: true, path: note })
    return
  }

  const mergeCheck = /^\/api\/sessions\/([^/]+)\/check$/.exec(path)
  if (request.method === 'GET' && mergeCheck !== null) {
    const check = deps.mergeCheck(decodeURIComponent(mergeCheck[1]!))
    if (check === undefined) response.writeHead(404).end()
    else sendJson(response, 200, check)
    return
  }
  if (request.method === 'POST' && mergeCheck !== null) {
    let known: boolean
    try {
      const report = checkReportOf(await readJsonBody(request, MAX_BODY_BYTES))
      if (report === null) throw fail('request.required', { field: 'tree' })
      known = deps.checkReport(decodeURIComponent(mergeCheck[1]!), report)
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (known) sendJson(response, 200, { ok: true })
    else response.writeHead(404).end()
    return
  }

  if (request.method === 'POST' && path === SECRET_USE_PATH && deps.secretUse !== undefined) {
    let answer: SecretUse
    try {
      answer = await deps.secretUse(await readJsonBody(request, MAX_BODY_BYTES))
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, answer.status, answer.body)
    return
  }

  const outsider = /^\/api\/sessions\/([^/]+)\/outsider$/.exec(path)
  if (request.method === 'POST' && outsider !== null) {
    let held: string[] | undefined
    try {
      const files = filesOf(await readJsonBody(request, MAX_BODY_BYTES))
      if (files === null) throw fail('request.required', { field: 'files' })
      held = deps.outsiderFiles(decodeURIComponent(outsider[1]!), files)
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (held === undefined) response.writeHead(404).end()
    else sendJson(response, 200, { held })
    return
  }

  const testRun = /^\/api\/sessions\/([^/]+)\/tests$/.exec(path)
  if (request.method === 'POST' && testRun !== null) {
    let running: RunningTests | null
    try {
      const body = await readJsonBody(request, MAX_BODY_BYTES)
      running = (await deps.testRun?.(decodeURIComponent(testRun[1]!), textOf(body.command, 'command'), textOf(body.cwd, 'cwd'))) ?? null
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, 200, { running })
    return
  }

  const namedPages = /^\/api\/sessions\/([^/]+)\/pages$/.exec(path)
  if (request.method === 'POST' && namedPages !== null) {
    let pages: UnshownPage[]
    try {
      const files = namedFilesOf(await readJsonBody(request, MAX_BODY_BYTES))
      if (files === undefined) throw fail('request.required', { field: 'files' })
      pages = (await deps.unshownPages?.(decodeURIComponent(namedPages[1]!), files)) ?? []
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, 200, { pages })
    return
  }

  const standards = /^\/api\/sessions\/([^/]+)\/standards$/.exec(path)
  if (request.method === 'GET' && standards !== null) {
    const gates = deps.gates(decodeURIComponent(standards[1]!))
    if (gates === undefined) response.writeHead(404).end()
    else sendJson(response, 200, gates)
    return
  }

  const call = /^\/api\/sessions\/([^/]+)\/calls\/([^/]+)$/.exec(path)
  if (request.method === 'GET' && call !== null) {
    const subject = url.searchParams.get('subject') ?? undefined
    const gone = readerGone(response)
    let io: CallIo | undefined
    try {
      io = await deps.callIo(decodeURIComponent(call[1]!), decodeURIComponent(call[2]!), { subject, all: url.searchParams.get('all') === '1', ...(url.searchParams.get('start') === '1' ? { start: true } : {}) }, gone)
    } catch (error) {
      if (gone.aborted) return
      sendFailure(response, error)
      return
    }
    if (io === undefined) response.writeHead(404).end()
    else sendJson(response, 200, io)
    return
  }

  const sessionFile = /^\/api\/sessions\/([^/]+)\/(?:(images|shared)\/([^/]+)\/(\d+)|files\/([^/]+))$/.exec(path)
  if (request.method === 'GET' && sessionFile !== null) {
    const [, id, kind, tool, index, name] = sessionFile.map((part) => (part === undefined ? undefined : decodeURIComponent(part)))
    const gone = readerGone(response)
    countDownload(url.searchParams.get('download'), response)
    let found: TaskFile | undefined
    try {
      found = await (tool === undefined
        ? deps.inboxFile(id!, name!, gone)
        : kind === 'shared'
          ? deps.sharedFile(id!, tool, Number(index), gone)
          : deps.transcriptImage(id!, tool, Number(index), gone))
    } catch (error) {
      if (gone.aborted) return
      sendFailure(response, error)
      return
    }
    if (found === undefined) response.writeHead(404).end()
    else await sendFile(response, found)
    return
  }

  const download = /^\/api\/downloads\/([^/]+)$/.exec(path)
  if (request.method === 'GET' && download !== null) {
    sendJson(response, 200, { running: downloadRunning(decodeURIComponent(download[1]!)) })
    return
  }

  const session = /^\/api\/sessions\/([^/]+)(\/transcript)?$/.exec(path)
  if (request.method === 'GET' && session !== null) {
    const id = decodeURIComponent(session[1]!)
    const after = Math.max(0, Number.parseInt(url.searchParams.get('after') ?? '', 10) || 0)
    const gone = readerGone(response)
    let record: unknown
    try {
      record = await (session[2] === undefined ? deps.sessionRecord(id, gone) : deps.transcript(id, after, readCut(url.searchParams), gone))
    } catch (error) {
      if (gone.aborted) return
      sendFailure(response, error)
      return
    }
    if (record === undefined) response.writeHead(404).end()
    else sendJson(response, 200, record)
    return
  }

  const tools = /^\/api\/projects\/([^/]+)\/tools$/.exec(path)
  if (request.method === 'GET' && tools !== null) {
    let view: unknown
    try {
      view = await deps.tools(decodeURIComponent(tools[1]!))
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (view === undefined) response.writeHead(404).end()
    else sendJson(response, 200, view)
    return
  }

  const vocabulary = /^\/api\/projects\/([^/]+)\/vocabulary$/.exec(path)
  if (request.method === 'GET' && vocabulary !== null) {
    let found: TrackerVocabulary | undefined
    try {
      found = await deps.vocabulary(decodeURIComponent(vocabulary[1]!))
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (found === undefined) response.writeHead(404).end()
    else sendJson(response, 200, found)
    return
  }

  const calibration = /^\/api\/projects\/([A-Z][A-Z0-9]*)\/calibration$/.exec(path)
  if (request.method === 'GET' && calibration !== null) {
    const task = url.searchParams.get('task')
    if (task !== null && !isTaskId(task)) {
      sendFailure(response, fail('request.taskId', {}))
      return
    }
    sendJson(response, 200, await deps.stats.calibration(calibration[1]!, task))
    return
  }

  const card = /^\/api\/tasks\/([^/]+)$/.exec(path)
  if (request.method === 'GET' && card !== null) {
    let view: TaskCard | undefined
    try {
      const task = decodeURIComponent(card[1]!)
      if (!isTaskId(task)) throw fail('request.taskId', {})
      // The time comes with the card (BTN-1097): the page does not ask Tally itself. Stats off, failing or slow — no time.
      const [found, own] = await Promise.all([deps.tasks.card(task), activeTimesOf(deps.stats, [task])])
      if (found !== undefined) {
        const { descendants, ...shown } = found
        // A parent's subtasks are known only with its card: their times are a second read (BTN-1438).
        const times = descendants === undefined ? own : await activeTimesOf(deps.stats, [task, ...descendants.map((each) => each.id)])
        const subtree = cardSubtree(found, times)
        view = { ...shown, activeS: (times ?? own)?.[task] ?? null, ...(subtree === undefined ? {} : { subtree }) }
      }
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (view === undefined) response.writeHead(404).end()
    else sendJson(response, 200, view)
    return
  }

  const file = /^\/api\/tasks\/([^/]+)\/files\/([^/]+)$/.exec(path)
  if (request.method === 'GET' && file !== null) {
    let found: TaskFile | undefined
    try {
      const task = decodeURIComponent(file[1]!)
      if (!isTaskId(task)) throw fail('request.taskId', {})
      found = await deps.tasks.file(task, decodeURIComponent(file[2]!))
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (found === undefined) response.writeHead(404).end()
    else await sendFile(response, found)
    return
  }

  const stats = /^\/api\/stats\/(history|period|steps|leaks|leaks\/inside|checkpoints|spend|tokens|rules|rules\/diff|rules\/compare|task\/([^/]+))$/.exec(path)
  if (request.method === 'GET' && stats !== null) {
    let read: () => Promise<StatsAnswer<unknown>>
    try {
      if (stats[1] === 'history') {
        const filter = parseStatsFilter(url.searchParams)
        read = () => deps.stats.history(filter)
      } else if (stats[1] === 'period') {
        const query = parsePeriodQuery(url.searchParams)
        read = () => deps.stats.period(query)
      } else if (stats[1] === 'steps') {
        const query = parsePeriodQuery(url.searchParams)
        read = () => deps.stats.steps(query)
      } else if (stats[1] === 'leaks') {
        const query = parseLeaksQuery(url.searchParams)
        read = () => deps.stats.leaks(query)
      } else if (stats[1] === 'leaks/inside') {
        const query = parseLeakInsideQuery(url.searchParams)
        read = () => deps.stats.leakInside(query)
      } else if (stats[1] === 'checkpoints') {
        read = () => deps.stats.checkpoints()
      } else if (stats[1] === 'spend') {
        const { tz } = parseStatsFilter(url.searchParams)
        read = () => deps.stats.spend(tz)
      } else if (stats[1] === 'tokens') {
        const { tz } = parseStatsFilter(url.searchParams)
        read = () => deps.stats.tokens(tz)
      } else if (stats[1] === 'rules') {
        const query = parseRulesQuery(url.searchParams)
        read = () => deps.stats.rules(query)
      } else if (stats[1] === 'rules/diff') {
        const ids = parseChangeIds(url.searchParams)
        read = () => deps.stats.ruleDiff(ids)
      } else if (stats[1] === 'rules/compare') {
        const query = parseCompareQuery(url.searchParams)
        read = () => deps.stats.compare(query)
      } else {
        const task = decodeURIComponent(stats[2]!)
        // A project chat opens its sessions as a task does (BTN-2791).
        if (!isTaskId(task) && !isChatName(task)) throw fail('request.taskId', {})
        read = () => deps.stats.task(task)
      }
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, 200, await read())
    return
  }

  if (request.method === 'GET' && path === '/api/leaks/inventory' && deps.leaks !== undefined) {
    try {
      const query = parseLeaksQuery(url.searchParams)
      const inventory = await deps.leaks.inventory(query)
      if (inventory === null) throw fail('chain.unknownProject', { project: query.project })
      sendJson(response, 200, inventory)
    } catch (error) {
      sendFailure(response, error)
    }
    return
  }

  const leakFile = /^\/api\/leaks\/(file|growth)$/.exec(path)
  if (request.method === 'GET' && leakFile !== null && deps.leaks !== undefined) {
    try {
      const project = url.searchParams.get('project') ?? ''
      const ask = fileAskOf(url.searchParams)
      if (ask === null) throw fail('leaks.badFile', {})
      const query = { project, machine: url.searchParams.get('machine'), ask }
      const line = Number(url.searchParams.get('line') ?? 1)
      const answer = leakFile[1] === 'file' ? await deps.leaks.file(query, Number.isSafeInteger(line) && line > 0 ? line : 1) : await deps.leaks.growth(query)
      if (answer === null) throw fail('chain.unknownProject', { project })
      sendJson(response, 200, answer)
    } catch (error) {
      sendFailure(response, error)
    }
    return
  }

  const mail = /^\/api\/sessions\/([^/]+)\/mail$/.exec(path)
  if (request.method === 'POST' && mail !== null) {
    let delivery: HookMail | null | undefined
    let context: string | null = null
    let inboxWanted = false
    let ask: string | undefined
    try {
      const body = await readJsonBody(request, MAX_BODY_BYTES)
      const receipt = mailReceiptOf(body)
      const known = receipt !== undefined && deps.mailReceipt?.(decodeURIComponent(mail[1]!), receipt) === true
      if (receipt !== undefined && body.event === undefined) return void response.writeHead(known ? 204 : 404).end()
      if (!HOOK_EVENTS.includes(body.event as MailEvent)) throw fail('request.required', { field: 'event' })
      const sessionId = decodeURIComponent(mail[1]!)
      ask = mailAskOf(body)
      delivery = await deps.mail(sessionId, body.event as MailEvent, ask)
      if (delivery !== undefined) {
        const tool = typeof body.tool === 'string' ? body.tool : null
        context = deps.mailContext?.(sessionId, body.event as MailEvent, tool, body.failed === true) ?? null
        inboxWanted = deps.inboxWanted?.(sessionId) === true
      }
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (delivery === undefined) response.writeHead(404).end()
    else {
      const finish = (delivered: boolean) => {
        response.off('finish', sent)
        response.off('close', closed)
        response.off('error', closed)
        delivery?.finish(delivered)
      }
      const sent = () => finish(true)
      const closed = () => finish(false)
      response.once('finish', sent)
      response.once('close', closed)
      response.once('error', closed)
      if (response.destroyed) closed()
      else {
        try {
          sendJson(response, 200, { message: delivery?.message ?? null, ...(ask === undefined || delivery === null ? {} : { mail: delivery!.ids }), ...(context === null ? {} : { context }), ...(inboxWanted ? { inbox: true } : {}) })
        } catch (error) {
          closed()
          throw error
        }
      }
    }
    return
  }

  // The session's own key comes only from a hook on this machine, never over the network (BTN-1322); by EVEN_KEEL_HOST's
  // own address it comes from that address, not loopback (EKR-197).
  const inbox = /^\/api\/sessions\/([^/]+)\/inbox$/.exec(path)
  if (request.method === 'POST' && inbox !== null) {
    const local = fromThisMachine({ remote: request.socket.remoteAddress, local: request.socket.localAddress })
    if (deps.inbox === undefined || !local) {
      response.writeHead(404).end()
      return
    }
    try {
      const body = await readJsonBody(request, MAX_BODY_BYTES)
      const known = deps.inbox(decodeURIComponent(inbox[1]!), textOf(body.socket, 'socket'), textOf(body.token, 'token'))
      response.writeHead(known ? 204 : 400).end()
    } catch (error) {
      sendFailure(response, error)
    }
    return
  }

  const permission = /^\/api\/sessions\/([^/]+)\/permission$/.exec(path)
  if (request.method === 'POST' && permission !== null) {
    let decision: ApprovalDecision | null | undefined
    try {
      const body = await readJsonBody(request, MAX_BODY_BYTES)
      const { input, since } = body
      if (typeof input !== 'object' || input === null || Array.isArray(input)) throw fail('request.required', { field: 'input' })
      if (typeof since !== 'number') throw fail('request.required', { field: 'since' })
      decision = deps.permission(decodeURIComponent(permission[1]!), textOf(body.tool, 'tool'), input as Record<string, unknown>, since)
    } catch (error) {
      sendFailure(response, error)
      return
    }
    if (decision === undefined) response.writeHead(404).end()
    else sendJson(response, 200, { decision })
    return
  }

  if (request.method === 'POST' && path === '/api/project/check') {
    let check: ProjectCheck
    try {
      const body = await readJsonBody(request, MAX_BODY_BYTES)
      check = await deps.settings.check(draftOf(body), { tracker: body.askTracker !== false })
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, 200, check)
    return
  }

  if (request.method === 'POST' && path === BUILTIN_UPLOAD) {
    let attached: unknown
    try {
      attached = await builtinUpload(deps, url.searchParams, request)
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, 200, attached)
    return
  }

  const query = request.method === 'POST' ? QUERIES[path.slice('/api/'.length)] : undefined
  if (query !== undefined) {
    let result: unknown
    try {
      await deps.catchUp?.()
      result = await query(deps, await readJsonBody(request, BODY_LIMITS[path] ?? MAX_BODY_BYTES), request, visitor)
    } catch (error) {
      sendFailure(response, error)
      return
    }
    sendJson(response, 200, result)
    return
  }

  if (request.method === 'POST' && path.startsWith('/api/')) {
    const name = path.slice('/api/'.length)
    const command = COMMANDS[name]
    if (command === undefined) {
      response.writeHead(404).end()
      return
    }
    try {
      const body = await readJsonBody(request, BODY_LIMITS[path] ?? MAX_BODY_BYTES)
      if (catchUpOf(name) === 'whole') await deps.catchUp?.(true)
      // Before the command: the session may ask for a tab as soon as it has the answer.
      if (name === 'session/answer') deps.apps?.wrote(projectOf(body), taskOf(body), writerOf(body), visitor.device?.id)
      await command(deps, body)
      if (path.startsWith('/api/chain/') || path === '/api/session/answer') {
        console.log(`page: ${path.slice('/api/'.length)} ${commandTarget(body)}`.trimEnd())
      }
    } catch (error) {
      sendFailure(response, error)
      return
    }
    // The person waits for this frame: it skips the window the background changes wait out (BTN-2068). `state` is the
    // number the `stateBuilt` mark reaches once the page's state carries the command (BTN-2066).
    sendJson(response, 200, { ok: true, state: deps.hub.settleNow('state', deps.getState) })
    return
  }

  if (request.method === 'GET' && path === '/api/events') {
    streamEvents(deps, response, visitor.device?.id, url.searchParams.get('app'))
    return
  }

  if (request.method === 'GET') {
    await serveStatic(deps.publicDir, path, response)
    return
  }

  response.writeHead(405).end()
}

/** How long the card waits for Tally's time before it goes without one. */
const CARD_TIME_WAIT_MS = 1_500

/** Tally's active seconds by task; `null` — stats off, failing or late. */
async function activeTimesOf(stats: ServerDeps['stats'], tasks: string[]): Promise<Record<string, number> | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), CARD_TIME_WAIT_MS)))
  const read = stats.activeTimes(tasks).then((answer) => (answer.state === 'ok' ? answer.data : null), () => null)
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Tagged by the device's token: signing the device out closes its stream (`EventHub.closeTagged`). `app` — the id of the
 * desktop app whose page this is: its pushes come by the same stream (`AppPushes`).
 */
function streamEvents(deps: ServerDeps, response: ServerResponse, device: string | undefined, app: string | null): void {
  const writer = eventWriter(response)
  const unsubscribe = deps.hub.join('state', deps.getState(), writer.write, writer.end, device)
  response.once('close', unsubscribe)
  if (app !== null && isAppEndpoint(`app:${app}`) && deps.notify !== undefined) response.once('close', deps.notify.appOpened(app, writer.write))
}

