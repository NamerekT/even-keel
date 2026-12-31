import { isProjectAction, permits, type Action, type Rights } from './rights.js'

/**
 * The action each route and command of the page asks for (BTN-2299, `docs/web/rights.md`). A route that is not here
 * answers 404 to everyone, the owner too, so a new one cannot go live undeclared.
 */

/** A field that names what the request is about; the project is found from it. */
type Field = 'project' | 'task' | 'other' | 'session' | 'sessionId' | 'chat' | 'secret' | 'consent'

export interface Need {
  action: Action
  /** Every one of them must be of a project where the action is allowed. */
  by: readonly Field[]
  /** Where the route itself reads those fields. */
  from: 'body' | 'query' | 'path'
}

/**
 * The project something belongs to. None — not known, which only an owner passes. Several — it may be of any of them (a
 * task's key two projects share), and the action must be allowed in every one.
 */
export interface Places {
  task(key: string): Promise<readonly string[]>
  session(id: string): Promise<readonly string[]>
  chat(id: string): Promise<readonly string[]>
  /** A card that asks for a secret. */
  secret(id: string): Promise<readonly string[]>
  /** A card that asks for a consent of the sessions' browser. */
  consent(id: string): Promise<readonly string[]>
}

type Declared = [Action, ...Field[]]

const OWN: Record<string, Declared> = Object.fromEntries(
  [
    'key', 'passkey/options', 'passkey', 'passkey/register/options', 'passkey/register', 'passkey/remove', 'devices', 'devices/revoke',
    'devices/revoke-others', 'invite/open', 'invite/wait', 'invites/create', 'invites/admit', 'invites/decline', 'invites/cancel', 'sign-out',
  ].map((name) => [`auth/${name}`, ['self']]),
)

/** Every POST by its path after `/api/`: the page's commands and queries, and the sign-in. Their fields are in the body. */
const POSTS: Record<string, Declared> = {
  ...OWN,
  'auth/invites/origin': ['hub.people'],
  'auth/sign-in/off': ['hub.people'],

  'chain/start': ['project.work', 'project'],
  'chain/resume': ['project.work', 'project'],
  'chain/stop': ['project.stop', 'project'],
  'chain/stopAfter': ['project.stop', 'project'],
  'chain/dequeue': ['project.stop', 'project'],
  'chain/order': ['project.work', 'project'],
  'chain/queue': ['hub.projects'],
  // A stop block stops the chain where it stands.
  'chain/stop/add': ['project.stop', 'project'],
  'chain/stop/move': ['project.stop', 'project'],
  'chain/stop/time': ['project.stop', 'project'],
  'chain/stop/remove': ['project.stop', 'project'],
  'chain/skip': ['project.work', 'project'],
  'chain/unskip': ['project.work', 'project'],
  'chain/restart': ['project.work', 'project'],
  'chain/dismiss': ['project.work', 'project'],
  'chain/reassign': ['project.work', 'project'],
  'chain/accept': ['project.work', 'project'],
  'chain/closeUnpushed': ['project.work', 'project'],
  'chain/unattended': ['hub.settings'],
  'chain/trim': ['hub.settings'],
  'chain/refresh': ['project.view', 'project'],

  'task/ready': ['project.work', 'task'],
  'task/unready': ['project.work', 'task'],
  'task/answer': ['project.work', 'task'],
  'task/labels': ['project.work', 'task'],
  'task/run': ['project.work', 'task'],
  'task/milestone': ['project.work', 'task'],
  'tasks/known': ['hub.everything'],
  // With no project named it searches all of them.
  'tasks/search': ['project.view', 'project'],

  'session/answer': ['project.work', 'project', 'sessionId'],
  'session/mail/dismiss': ['project.work', 'sessionId'],
  'session/command/stop': ['project.work', 'sessionId'],
  'session/signin': ['project.work', 'sessionId'],
  'session/signin/cancel': ['project.work', 'sessionId'],

  'project/settings': ['project.settings', 'project'],
  'project/add': ['hub.projects'],
  'project/check': ['hub.projects'],
  'project/remove': ['hub.projects'],
  'project/branch/adopt': ['project.settings', 'project'],
  'project/branch/restore': ['project.settings', 'project'],
  'project/branches': ['project.settings', 'project'],
  'project/git': ['project.settings', 'project'],
  'project/git/changes': ['project.settings', 'project'],
  'project/trust': ['project.settings', 'project'],
  'project/feed/add': ['hub.trackers'],
  'project/feed/profile': ['hub.trackers'],
  'project/feed/remove': ['project.settings', 'project'],
  'project/feed/rules': ['project.settings', 'project'],
  'project/moves': ['project.settings', 'project'],
  'project/milestone-order': ['project.settings', 'project'],
  'project/badge': ['project.settings', 'project'],
  'project/badge/check': ['project.settings', 'project'],
  'project/usual': ['project.view', 'project'],
  'reports/list': ['project.view', 'project'],
  'reports/page': ['project.view', 'project'],
  'reports/get': ['project.view', 'project'],
  'reports/settings': ['project.settings', 'project'],
  'project/checks': ['project.view', 'project'],
  'leaks/norms': ['project.settings', 'project'],
  'leaks/apply': ['project.settings', 'project'],
  'leaks/return': ['project.settings', 'project'],
  'changelog/open': ['project.work', 'project'],
  'changelog/draft': ['project.work', 'project'],
  'changelog/again': ['project.work', 'project'],
  'changelog/add': ['project.work', 'project'],
  'changelog/edit': ['project.work', 'project'],
  'changelog/write': ['project.work', 'project'],
  'forward/carry': ['project.work', 'project'],
  'forward/resolve': ['project.work', 'project'],

  settings: ['hub.settings'],
  'view/tests': ['hub.settings'],
  'hotkeys/save': ['hub.settings'],
  'notices/dismiss': ['hub.settings'],
  // Without a project these two set the value every project inherits.
  'notices/mute': ['project.settings', 'project'],
  'rules/set': ['project.settings', 'project'],
  'rules/list': ['hub.settings'],
  'stats/tally': ['hub.settings'],
  'storage/server': ['hub.settings'],
  'storage/local': ['hub.settings'],
  'storage/backup': ['hub.settings'],
  'config/settleConflict': ['hub.settings'],
  'demo/start': ['hub.projects'],
  'demo/again': ['hub.projects'],
  'demo/remove': ['hub.projects'],
  'git/check': ['hub.settings'],
  'git/identity': ['hub.settings'],
  'git/init': ['hub.projects'],
  'job/retry': ['hub.projects'],
  'job/cancel': ['hub.projects'],
  'job/close': ['hub.projects'],

  // A channel gets every project's events (BTN-2309 makes them a person's own).
  'notify/events': ['hub.settings'],
  'notify/quiet': ['hub.settings'],
  'notify/preview': ['hub.settings'],
  'notify/resets': ['hub.settings'],
  'notify/channel/rename': ['hub.settings'],
  'notify/channel/remove': ['hub.settings'],
  'notify/channel/test': ['hub.settings'],
  'notify/act': ['hub.settings'],
  'notify/project': ['project.settings', 'project'],
  'notify/push/key': ['hub.settings'],
  'notify/push/add': ['hub.settings'],
  'notify/push/remove': ['hub.settings'],
  'notify/push/dismissed': ['hub.settings'],
  'notify/telegram/start': ['hub.settings'],
  'notify/telegram/connect': ['hub.settings'],
  'notify/telegram/cancel': ['hub.settings'],
  'notify/oneway/add': ['hub.settings'],

  'updates/dismiss': ['hub.updates'],
  'updates/mute': ['hub.updates'],
  'updates/install': ['hub.updates'],
  'updates/revert': ['hub.updates'],
  'updates/restart': ['hub.updates'],
  'updates/seen': ['hub.updates'],
  'updates/warm': ['hub.updates'],

  'account/add': ['hub.accounts'],
  'account/discover': ['hub.accounts'],
  'account/discoverAll': ['hub.accounts'],
  'account/global': ['hub.accounts'],
  'account/api': ['hub.accounts'],
  'account/cloud': ['hub.accounts'],
  'account/token': ['hub.accounts'],
  'account/setupToken': ['hub.accounts'],
  'account/tokenKeep': ['hub.accounts'],
  'account/aws': ['hub.accounts'],
  'account/gcloud': ['hub.accounts'],
  'account/azure': ['hub.accounts'],
  'account/key': ['hub.accounts'],
  'account/management-key': ['hub.accounts'],
  'account/renew': ['hub.accounts'],
  'account/switch': ['hub.accounts'],
  'account/app': ['hub.accounts'],
  'account/remove': ['hub.accounts'],
  'account/keep': ['hub.accounts'],
  'account/name': ['hub.accounts'],
  'account/settings-edit': ['hub.accounts'],
  'account/own-setting': ['hub.accounts'],
  'account/remote': ['hub.accounts'],
  'account/code': ['hub.accounts'],
  'account/cancel': ['hub.accounts'],
  'account/installCli': ['hub.accounts'],
  'account/moveOpenCode': ['hub.accounts'],
  'cli/download': ['hub.accounts'],
  'cli/system': ['hub.accounts'],
  'cli/checked': ['hub.accounts'],
  'cli/check': ['hub.accounts'],
  'models/list': ['hub.use'],
  'launch/check': ['hub.use'],
  'launch/models': ['hub.use'],
  'launch/save': ['hub.settings'],
  'launch/remove': ['hub.settings'],
  'dictation/transcribe': ['hub.use'],
  'dictation/live': ['hub.use'],
  'dictation/setup': ['hub.settings'],
  'dictation/models': ['hub.settings'],

  'machines/addresses': ['hub.machines'],
  'machines/list': ['hub.machines'],
  'machines/cards': ['hub.machines'],
  'machines/view': ['hub.machines'],
  'machines/folder': ['hub.machines'],
  'machines/source': ['hub.machines'],
  'machines/address': ['hub.machines'],
  'machines/invite': ['hub.machines'],
  'machines/admit': ['hub.machines'],
  'machines/decline': ['hub.machines'],
  'machines/revoke': ['hub.machines'],
  'machines/join': ['hub.machines'],
  'machines/connect': ['hub.machines'],
  'machines/enable': ['hub.machines'],
  'machines/remotes': ['hub.machines'],
  'machines/settings': ['hub.machines'],
  'machines/pool': ['project.settings', 'project'],
  'machines/run': ['hub.machines'],
  'machines/capacity': ['hub.machines'],
  'machines/color': ['hub.machines'],
  'machines/update': ['hub.machines'],
  'machines/memory': ['hub.machines'],
  'machines/ownConfig': ['hub.machines'],
  'machines/gitIdentity': ['hub.machines'],
  'machines/mainFolder': ['hub.machines'],
  'machines/removeFolder': ['hub.machines'],
  'machines/takeOver': ['hub.machines'],
  'machines/login': ['hub.accounts'],
  'machines/useGlobal': ['hub.accounts'],
  'machines/code': ['hub.accounts'],
  'machines/token': ['hub.accounts'],
  'machines/setupToken': ['hub.accounts'],
  'machines/sharedToken': ['hub.accounts'],
  'machines/tokenKeep': ['hub.accounts'],
  'machines/cancel': ['hub.accounts'],
  'machines/installCli': ['hub.accounts'],
  'machines/moveOpenCode': ['hub.accounts'],
  'machines/checkClis': ['hub.accounts'],
  'machines/copyAgain': ['hub.accounts'],
  'machines/account/remove': ['hub.accounts'],
  'machines/account/keep': ['hub.accounts'],
  'machines/account/app': ['hub.accounts'],
  'machines/account/name': ['hub.accounts'],
  'machines/account/switch': ['hub.accounts'],
  'machines/account/key': ['hub.accounts'],
  'machines/account/link': ['hub.accounts'],
  'machines/account/unlink': ['hub.accounts'],
  'machines/key': ['hub.accounts'],
  'machines/sharedKey': ['hub.accounts'],

  // The catalog runs commands on the machines: only which of its packages are on is the project's.
  'packages/install': ['hub.settings'],
  'packages/update': ['hub.settings'],
  'packages/check': ['hub.settings'],
  'packages/remove': ['hub.settings'],
  'packages/marketplace': ['hub.settings'],
  'packages/plugin': ['hub.settings'],
  'packages/server': ['hub.settings'],
  'packages/import': ['hub.settings'],
  'packages/default': ['hub.settings'],
  'packages/scripts': ['hub.settings'],
  'packages/key': ['hub.settings'],
  'packages/project': ['project.settings', 'project'],
  'packages/setting': ['project.settings', 'project'],

  'secrets/set': ['hub.settings'],
  'secrets/remove': ['hub.settings'],
  'secrets/update': ['hub.settings'],
  'secret/give': ['project.work', 'secret'],
  'secret/decline': ['project.work', 'secret'],
  'secret/replace': ['project.settings', 'project'],
  'secret/remove': ['project.settings', 'project'],
  'secret/unbind': ['project.settings', 'project'],
  'siteOffer/see': ['project.work', 'project'],
  'siteOffer/close': ['project.work', 'project'],
  'consent/answer': ['project.work', 'consent'],
  'consent/ownSite': ['project.settings', 'consent'],
  'consent/askAgain': ['project.settings', 'project'],

  'profiles/check': ['hub.trackers'],
  'profiles/save': ['hub.trackers'],
  'profiles/projects': ['hub.trackers'],
  'profiles/statuses': ['hub.trackers'],
  'profiles/oauth/start': ['hub.trackers'],
  'profiles/oauth/status': ['hub.trackers'],
  'profiles/oauth/cancel': ['hub.trackers'],
  'profiles/remove': ['hub.trackers'],
  'profiles/default': ['hub.trackers'],
  'profiles/disable': ['hub.trackers'],
  'profiles/handSessions': ['hub.trackers'],
  'profiles/rules': ['hub.trackers'],
  'profiles/moves': ['hub.trackers'],
  'profiles/link': ['hub.trackers'],
  'huly/install': ['hub.trackers'],

  'builtin/create': ['project.work', 'project'],
  'builtin/edit': ['project.work', 'task'],
  'builtin/description': ['project.work', 'task'],
  'builtin/patch': ['project.work', 'task'],
  'builtin/labels': ['project.work', 'task'],
  'builtin/milestone': ['project.work', 'project'],
  'builtin/relate': ['project.work', 'task', 'other'],
  'builtin/unrelate': ['project.work', 'task', 'other'],
  'builtin/comment': ['project.work', 'task'],
  'builtin/uncomment': ['project.work', 'task'],
  'builtin/search': ['project.view', 'project'],
  'builtin/delete': ['project.deleteTask', 'task'],
  'builtin/detach': ['project.work', 'task'],
  'builtin/estimate': ['project.work', 'task'],
  'builtin/components': ['project.view', 'project'],
  'builtin/component': ['project.settings', 'project'],
  'builtin/component/delete': ['project.settings', 'project'],
  'builtin/labels/list': ['project.view', 'project'],
  'builtin/label': ['project.settings', 'project'],
  'builtin/label/delete': ['project.settings', 'project'],
  'builtin/milestones': ['project.view', 'project'],
  'builtin/milestone/save': ['project.settings', 'project'],
  'builtin/milestone/delete': ['project.settings', 'project'],
  // An export goes by any tracker profile the request names.
  'builtin/export/plan': ['hub.trackers'],
  'builtin/export/start': ['hub.trackers'],
  'builtin/export/state': ['project.settings', 'project'],
  'builtin/export/retry': ['hub.trackers'],
  'builtin/export/switch': ['hub.trackers'],
  'builtin/transfers': ['project.settings', 'project'],
  'builtin/transfer': ['hub.trackers'],
  'builtin/import/plan': ['project.settings', 'project'],
  'builtin/import/planStop': ['project.settings', 'project'],
  'builtin/import/start': ['project.settings', 'project'],
  'builtin/import/state': ['project.settings', 'project'],
  'builtin/import/switch': ['project.settings', 'project'],

  'chats/list': ['project.view', 'project'],
  'chats/archive': ['project.view', 'project'],
  'chats/chat': ['project.view', 'chat'],
  'chats/continuations': ['project.view', 'chat'],
  'chats/machines': ['project.work', 'project'],
  'chats/create': ['project.work', 'project'],
  'chats/remember': ['project.work', 'project'],
  'chats/send': ['project.work', 'chat'],
  'chats/packages': ['project.work', 'chat'],
  'chats/renew': ['project.work', 'chat'],
  'chats/continue': ['project.work', 'chat'],
  'chats/rename': ['project.work', 'chat'],
  'chats/read': ['project.work', 'chat'],
  'chats/hide': ['project.work', 'chat'],
  'chats/delete': ['project.work', 'chat'],
  'chat/menu': ['project.work', 'project'],

  'history/events': ['hub.everything'],
  'history/task': ['project.view', 'task'],
  'archive/page': ['project.view', 'project'],
  'archive/has': ['project.view', 'project'],
  'outside/tasks': ['project.view', 'project'],
  'outside/archive': ['project.view', 'project'],

  // `SECRET_USE_PATH`: by the session's launch key.
  'secrets/use': ['hub.hooks'],
  'tab/open': ['project.work', 'session'],
  'tab/close': ['project.work', 'session'],
  'tab/engine': ['project.work', 'session'],
  'tab/warm': ['project.work', 'session'],
  'tab/download-act': ['project.work', 'session'],
  'tab/sign-out': ['project.work', 'session'],
  'tab/keep': ['project.work', 'session'],
  // They name a watch, which `tab/watch` gave to this device alone (`TabWatches`).
  'tab/input': ['self'],
  'tab/files': ['self'],
  // The desktop app of this device alone (`Apps`), which asks the person's rights in each project itself.
  'app/say': ['self'],
  'app/move': ['project.work', 'session'],
  // The same with a live dictation: `dictation/live` gave its name to this device alone.
  'dictation/audio': ['self'],
}

const route = (method: 'GET' | 'POST', path: RegExp, action: Action, from: Need['from'] = 'path', ...by: Field[]) => ({ method, path, need: { action, by, from } })

/** The routes read by a pattern of their path, or with their fields in the query. A named group is the field. */
const ROUTES = [
  route('GET', /^auth\/state$/, 'self'),
  route('GET', /^(state|events|launches|tray)$/, 'hub.everything'),
  route('GET', /^downloads\/[^/]+$/, 'self'),
  route('GET', /^profiles\/oauth\/callback$/, 'hub.trackers'),
  route('GET', /^sessions\/[^/]+\/(checkpoint|note|check|standards)$/, 'hub.hooks'),
  route('POST', /^sessions\/[^/]+\/(check|outsider|mail|inbox|permission|tests|pages)$/, 'hub.hooks'),
  route('GET', /^projects\/[A-Z][A-Z0-9]*\/calibration$/, 'hub.hooks'),
  route('GET', /^sessions\/(?<session>[^/]+)(\/transcript|\/calls\/[^/]+|\/(images|shared)\/[^/]+\/\d+|\/files\/[^/]+)?$/, 'project.view', 'path', 'session'),
  route('GET', /^projects\/(?<project>[^/]+)\/(badge\.svg|tools|vocabulary)$/, 'project.view', 'path', 'project'),
  route('GET', /^(tasks|stats\/task)\/(?<task>[^/]+)$/, 'project.view', 'path', 'task'),
  route('GET', /^tasks\/(?<task>[^/]+)\/files\/[^/]+$/, 'project.view', 'path', 'task'),
  route('GET', /^stats\/(history|period|steps|leaks|leaks\/inside|checkpoints|spend|tokens|rules|rules\/diff|rules\/compare)$/, 'hub.everything'),
  route('GET', /^leaks\/(inventory|file|growth)$/, 'hub.everything'),
  route('POST', /^builtin\/attach$/, 'project.work', 'query', 'task'),
  route('GET', /^tab\/watch$/, 'project.work', 'query', 'session'),
  route('GET', /^tab\/download$/, 'project.view', 'query', 'session'),
  route('GET', /^tab\/downloads$/, 'project.view', 'query', 'session'),
  // Where the person has been in the browser they drive: as `tab/watch`.
  route('GET', /^tab\/(sites|kept)$/, 'project.work', 'query', 'session'),
  route('GET', /^app\/line$/, 'self'),
  // By the channel the hub named to this app alone (`Apps.watch`).
  route('POST', /^app\/tab(\/frame|\/file)?$/, 'self'),
  // As `tab/input`: by the watch.
  route('POST', /^tab\/file$/, 'self'),
  // By the key `tab/watch` gave to this page alone: the frame that asks has no sign-in of its own (BTN-2369).
  route('GET', /^tab\/asset$/, 'self'),
]

/** What a request of the API needs; `undefined` — no such route is declared. `path` — with its `/api/`. */
export function needOf(method: string, path: string): Need | undefined {
  const name = path.slice('/api/'.length)
  const found = ROUTES.find((each) => each.method === method && each.path.test(name))
  if (found !== undefined) return found.need
  if (method !== 'POST' || !Object.hasOwn(POSTS, name)) return undefined
  const [action, ...by] = POSTS[name]!
  return { action, by, from: 'body' }
}

/** Every POST declared by its name after `/api/`, for the test that none of them is left of a command that is gone. */
export const declaredPosts = (): string[] => Object.keys(POSTS)

/** The body's field a chat's and a card's commands name it by. */
const BODY_FIELD: Partial<Record<Field, string>> = { chat: 'id', secret: 'id', consent: 'id' }

export interface AskedRequest {
  /** With its `/api/`. */
  path: string
  query: URLSearchParams
  body(): Promise<Record<string, unknown>>
}

/**
 * Whether these rights let the request through. An owner passes before anything is read or looked up; for anyone else
 * the project comes from what the request names, and one that cannot be told is refused.
 */
export async function lets(rights: Rights, need: Need, request: AskedRequest, places: Places | undefined): Promise<boolean> {
  if (!isProjectAction(need.action) || rights.owner) return permits(rights, need.action)
  if (need.by.length === 0) return false
  const read = await valuesOf(need, request)
  for (const field of need.by) {
    const value = read(field)
    if (typeof value !== 'string' || value === '') return false
    const projects = await projectsBy(field, value, places)
    if (projects.length === 0 || !projects.every((project) => permits(rights, need.action, project))) return false
  }
  return true
}

async function valuesOf(need: Need, request: AskedRequest): Promise<(field: Field) => unknown> {
  if (need.from === 'query') return (field) => request.query.get(field)
  if (need.from === 'body') {
    const body = await request.body()
    return (field) => body[BODY_FIELD[field] ?? field]
  }
  const name = request.path.slice('/api/'.length)
  const groups = ROUTES.find((each) => each.need === need)?.path.exec(name)?.groups
  return (field) => (groups?.[field] === undefined ? undefined : decodeURIComponent(groups[field]))
}

async function projectsBy(field: Field, value: string, places: Places | undefined): Promise<readonly string[]> {
  if (field === 'project') return [value]
  if (places === undefined) return []
  switch (field) {
    case 'task':
    case 'other':
      return places.task(value)
    case 'session':
    case 'sessionId':
      return places.session(value)
    default:
      return places[field](value)
  }
}
