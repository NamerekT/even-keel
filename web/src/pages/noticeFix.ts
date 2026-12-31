import { guideUrl } from '../../../src/docs-site.js'
import type { MoveLevel } from '../../../src/notice/en.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { SignTarget } from '../signin/target.js'
import { fieldOf, type FieldError } from './settingsField.js'

type ProjectTab = 'repo' | 'tracker' | 'sessions' | 'machines' | 'ci'
type SharedTab = 'chain' | 'trackers' | 'models' | 'launch' |'sessions' | 'ci' | 'page' | 'signIn' | 'machines' | 'dictation' | 'database' | 'backup' | 'stats'

/**
 * Where the page fixes what a notice reports: a tab of a project's settings (`project` — the project a config error
 * names by its key; without it, the project the notice is shown at), a tab of Even Keel's settings, or the accounts;
 * `resume` — fixed outside the page, the chain of the project it is shown at is resumed to try again; `moves` — the
 * status moves of the task's source (`source`) or of its tracker profile (`profile`); `packages` — the project's
 * packages, with the add dialog of `plugin` over them while the catalog lacks it; `identity` — a dialog over the page
 * with the setup Git step's name and e-mail fields, so nothing typed on the page is left behind (BTN-1094); `enableProfile` — turns a
 * turned-off tracker profile on, `stopChains` — stops the chains (project ids) that keep a profile from turning off (BTN-830) or the active account from signing in again (BTN-1731);
 * `milestoneOrder` — the "Milestone order" block of the project's tracker window (BTN-792); `gitOn` — the "Turn on git"
 * dialog of the project it is shown at (BTN-1025); `takeOver` — the project's folder taken over, once confirmed, from
 * the machine `owner` (`name`) whose mark holds it, on `machine` (none — the hub's own) (BTN-1261); `signIn` — the
 * sign-in window with what the notice tells (`signin/target.ts`, BTN-2599); `guide` — fixed outside Even Keel, the
 * guide's section at `href` says how (BTN-1844); `copilotSettings` — Copilot's settings on GitHub (BTN-2729); `launch` — where the launch of `task` is chosen: its card, the settings
 * of its project or the shared ones (`launchPlace`, BTN-2113).
 */
export type NoticeFix =
  | { to: 'launch'; task: string }
  | { to: 'gitOn' }
  | { to: 'guide'; href: string }
  | { to: 'copilotSettings' }
  | ({ to: 'signIn' } & SignTarget)
  | { to: 'takeOver'; owner: string; name: string; machine?: string }
  | { to: 'enableProfile'; profile: string }
  | { to: 'stopChains'; projects: string[] }
  | { to: 'packages'; plugin?: string }
  | { to: 'identity' }
  | { to: 'project'; project?: string; tab: ProjectTab }
  | { to: 'shared'; tab: SharedTab }
  | { to: 'accounts' }
  | { to: 'resume' }
  | { to: 'tracker'; task: string }
  | { to: 'moves'; level: MoveLevel; task: string }
  | { to: 'milestoneOrder' }

export const PROFILES: NoticeFix = { to: 'shared', tab: 'trackers' }
export const COPILOT_SETTINGS = 'https://github.com/settings/copilot'
/** The guide's section on a proxy between a machine and its hub: buffering off and a long read timeout. */
export const PROXY_GUIDE = guideUrl('hub-machine', 'behind-a-proxy')
const PAGE: NoticeFix = { to: 'shared', tab: 'page' }
const SIGN_IN: NoticeFix = { to: 'shared', tab: 'signIn' }
const DICTATION: NoticeFix = { to: 'shared', tab: 'dictation' }
const ACCOUNTS: NoticeFix = { to: 'accounts' }
/** Why a folder's limits are not read that a new sign-in or key of that folder fixes (BTN-2599). */
export const SIGN_IN_REASONS: ReadonlySet<string> = new Set<Notice['code']>(['usage.chatGptExpired', 'usage.chatGptRevoked', 'usage.copilotSignIn', 'usage.goKeyExpired'])

const BY_CODE: Partial<Record<Notice['code'], NoticeFix>> = {
  // The state database's Postgres (BTN-2163): its address and password are fixed in its settings.
  'storage.serverLost': { to: 'shared', tab: 'database' },
  'storage.moveFailed': { to: 'shared', tab: 'database' },
  'browser.sitesOldMachine': { to: 'shared', tab: 'machines' },
  'storage.backupFailed': { to: 'shared', tab: 'backup' },
  'storage.backupCheckFailed': { to: 'shared', tab: 'backup' },
  'memory.mirrorPrivate': { to: 'shared', tab: 'backup' },
  'memory.mirrorBehind': { to: 'shared', tab: 'backup' },
  'dictation.liveKey': DICTATION,
  'dictation.ownKey': DICTATION,
  'dictation.ownFailed': DICTATION,
  'dictation.refusedKey': DICTATION,
  'dictation.off': DICTATION,
  'agent.copyMissing': { to: 'shared', tab: 'models' },
  'agent.copyFailed': { to: 'shared', tab: 'models' },
  'machines.copyMissing': { to: 'shared', tab: 'models' },
  'copilot.binaryMissing': { to: 'shared', tab: 'models' },
  'agent.opencodeMoving': { to: 'shared', tab: 'models' },
  'machines.profileAgent': { to: 'project', tab: 'machines' },
  'git.noBranch': { to: 'project', tab: 'repo' },
  'pool.hubNoRepository': { to: 'project', tab: 'repo' },
  'git.wrongBranch': { to: 'project', tab: 'repo' },
  'project.gitDirty': { to: 'project', tab: 'repo' },
  'forward.foreign': { to: 'project', tab: 'repo' },
  'chain.emptyLabels': { to: 'project', tab: 'tracker' },
  'chain.emptyStatus': { to: 'project', tab: 'tracker' },
  'prompt.empty': { to: 'project', tab: 'sessions' },
  'chain.modelUnavailable': { to: 'project', tab: 'sessions' },
  'chain.opencodeCopilot': { to: 'project', tab: 'sessions' },
  'copilot.modelUnavailable': { to: 'project', tab: 'sessions' },
  'chain.limitSpent': { to: 'project', tab: 'sessions' },
  'changelog.limitSpent': { to: 'project', tab: 'sessions' },
  'usage.goKeyExpired': ACCOUNTS,
  'account.planLapsed': ACCOUNTS,
  'account.copilotOff': { to: 'copilotSettings' },
  'account.activeGone': ACCOUNTS,
  'account.sharedPool': { to: 'shared', tab: 'launch' },
  'profiles.paused': PROFILES,
  'task.relabelFailed': PROFILES,
  'ci.noToken': PROFILES,
  'ci.denied': PROFILES,
  'ci.rerunDenied': PROFILES,
  'review.denied': PROFILES,
  'git.readOnly': PROFILES,
  'config.token': SIGN_IN,
  'machines.buffered': { to: 'guide', href: PROXY_GUIDE },
  'config.tokenShape': SIGN_IN,
  'builtin.fileTooLarge': PAGE,
  'claude.untrusted': { to: 'resume' },
  'claude.trustWriteFailed': { to: 'resume' },
  'git.missing': { to: 'resume' },
  'git.noIdentity': { to: 'identity' },
  'git.found': { to: 'gitOn' },
  'chain.packagesNotReady': { to: 'packages' },
  'packages.lost': { to: 'packages' },
  'packages.lostMarketplace': { to: 'packages' },
  'order.later': { to: 'milestoneOrder' },
  'order.against': { to: 'milestoneOrder' },
}


/** The place a notice is fixed at: its own, or that of its first reason (the items, then the cause); `null` — none on the page. */
export function noticeFixOf(notice: Notice | null | undefined): NoticeFix | null {
  if (notice === null || notice === undefined) return null
  if (notice.code === 'tracker.completeRefused') {
    const { task, level } = notice.params
    return level === undefined ? { to: 'tracker', task } : { to: 'moves', level, task }
  }
  // Every refused landing's advice is Resume once fixed; a cause with a place of its own (a read-only profile) leads there (BTN-1996).
  if (notice.code === 'landing.refused') return noticeFixOf(notice.cause) ?? { to: 'resume' }
  if (notice.code === 'chain.unknownModel' || notice.code === 'chain.profileAgent' || notice.code === 'chain.noAccount') return { to: 'launch', task: notice.params.task }
  if (notice.code === 'machines.folderTaken') return { to: 'takeOver', owner: notice.params.owner, name: notice.params.name }
  if (notice.code === 'machines.accountAbsent' || notice.code === 'machines.accountSignedOut') {
    const { account, machine, agent } = notice.params
    if (machine === '') return null
    const folder = notice.code === 'machines.accountSignedOut' ? notice.params.folder : undefined
    // A machine of an older version names no agent or folder: "Add account" there asks them.
    if (agent === undefined || (notice.code === 'machines.accountSignedOut' && folder === undefined)) return { to: 'signIn', on: machine }
    return { to: 'signIn', agent, account, ...(folder !== undefined && { folder }), on: machine }
  }
  if (notice.code === 'account.signedOut' || notice.code === 'account.loginExpired') {
    const { account, agent, folder } = notice.params
    return account === undefined || agent === undefined || folder === undefined ? ACCOUNTS : { to: 'signIn', agent, account, folder }
  }
  // A notice that names the folder opens its sign-in (BTN-2599): a refused key its new key, a sign-in run out its way.
  if (notice.code === 'account.keyRejected' || notice.code === 'account.needsLogin' || notice.code === 'eventLog.signInEnds') {
    const { account, agent, folder, on, key } = notice.params as { account?: string; agent?: string; folder?: string; on?: string; key?: string }
    // A machine's folder is named to the window: the hub has no entry of it to name it by (BTN-2602).
    const named = on === undefined ? account : key
    if (agent !== undefined && folder !== undefined) return { to: 'signIn', agent, folder, ...(named !== undefined && { account: named }), ...(on !== undefined && { on }) }
    return notice.code === 'account.keyRejected' ? ACCOUNTS : null
  }
  if (notice.code === 'copilot.notSignedIn') return { to: 'signIn', agent: 'copilot' }
  // Limits not read because the sign-in or its key is gone: that folder's sign-in.
  if ((notice.code === 'eventLog.usageOff' || notice.code === 'eventLog.usageUnread') && notice.cause !== undefined && SIGN_IN_REASONS.has(notice.cause.code)) {
    const { account, agent, folder } = notice.params
    if (agent !== undefined && folder !== undefined) return { to: 'signIn', agent, folder, account }
  }
  // A machine-only account can be a project's without the hub (BTN-1986): the button leads to that field, not to the hub's sign-in.
  if (notice.code === 'machines.accountNotOnHub') {
    const { project } = notice.params
    return project === undefined ? null : { to: 'project', project, tab: 'sessions' }
  }
  if (notice.code === 'profiles.disabled')return { to: 'enableProfile', profile: notice.params.id }
  if (notice.code === 'profiles.chainsRunning') return { to: 'stopChains', projects: notice.params.projects.split(',').filter((each) => each !== '') }
  if (notice.code === 'account.renewChainsRunning') return { to: 'stopChains', projects: notice.params.projects }
  if (notice.code === 'statusMove.refused' || notice.code === 'statusMove.outside' || notice.code === 'statusMove.notDone') {
    return { to: 'moves', level: notice.params.level, task: notice.params.task }
  }
  const own = BY_CODE[notice.code]
  if (own !== undefined) return own
  for (const item of notice.items ?? []) {
    const fix = noticeFixOf(item)
    if (fix !== null) return fix
  }
  return noticeFixOf(notice.cause)
}

/**
 * The command that adds a folder outside the machine's folders of projects to them (BTN-2126), run on the machine
 * itself; `null` — the notice and its reasons name none, as from a machine older than the list.
 */
export function addFolderOf(notice: Notice | null | undefined): string | null {
  if (notice === null || notice === undefined) return null
  if (notice.code === 'pool.outside') return notice.params.command ?? null
  for (const item of notice.items ?? []) {
    const command = addFolderOf(item)
    if (command !== null) return command
  }
  return addFolderOf(notice.cause)
}

const PROJECT_TABS: Record<ProjectTab, readonly string[]> = {
  repo: ['repo', 'branch', 'mergeInto', 'carryAgent', 'slot', 'changelog', 'color', 'priority', 'waitForTasks'],
  tracker: ['tracker', 'trackerProject', 'fillMilestone', 'sessionLabels', 'sessionComponents', 'componentRequired', 'chain'],
  sessions: ['profile', 'provider', 'accounts', 'brief', 'prompt', 'beforeStart', 'promptLanguage', 'browserOwn', 'browserAllowed', 'cacheTtl', 'contextHandoffs', 'checkpointTokens', 'checkpointShares'],
  machines: ['width', 'componentLanes'],
  ci: ['check', 'afterGreen', 'ci', 'landingHold', 'pullRequests'],
}

const SHARED_TABS: Record<Exclude<SharedTab, 'trackers'>, readonly string[]> = {
  chain: ['parallel', 'switchOnLimit', 'brief', 'fillMilestone', 'defaultGit', 'chain'],
  models: ['execution', 'cli', 'cliCheck', 'claudeResets', 'prompt', 'promptLanguage'],
  launch: ['provider', 'accounts', 'profile', 'profiles'],
  sessions: ['hiddenSkills', 'browserAskForeign', 'browserAskRisky', 'browserRisky', 'browserAskSend', 'browserAskFiles', 'context', 'contextHandoffs', 'checkpointTokens', 'checkpointShares', 'cacheTtl', 'keepWarm', 'chatSessions'],
  ci: ['ci', 'landingHold'],
  page: ['language', 'browserVideo', 'attachmentLimit'],
  signIn: ['allowedHosts'],
  machines: ['machinesAddress'],
  dictation: [],
  database: [],
  backup: ['backupDir', 'backupKeep', 'backup', 'memoryMirror'],
  stats: ['stats'],
}

/** The settings tab of the field a config error points at (`fieldOf`); a field of a provider (`accounts.claude`) goes by its head. */
export function fieldFixOf({ project, field }: FieldError): NoticeFix | null {
  const head = field.split('.')[0]!
  if (project === null) {
    const tab = (Object.keys(SHARED_TABS) as (keyof typeof SHARED_TABS)[]).find((each) => SHARED_TABS[each].includes(head))
    return tab === undefined ? null : { to: 'shared', tab }
  }
  const tab = (Object.keys(PROJECT_TABS) as ProjectTab[]).find((each) => PROJECT_TABS[each].includes(head))
  return tab === undefined ? null : { to: 'project', project, tab }
}

/** Where the page fixes the config error of the state: the tab of the field it names. */
export function configFixOf({ config, configError }: Pick<EvenKeelState, 'config' | 'configError'>): NoticeFix | null {
  if (configError === null) return null
  const keys = config.trackers.flatMap((tracker) => (tracker.projectKey === null ? [] : [tracker.projectKey.key]))
  const at = fieldOf(configError, keys)
  return at === null ? null : fieldFixOf(at)
}
