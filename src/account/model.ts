import type { CliCopyDownloads } from '../agent/cli-state.js'
import type { CliInstallView } from '../agent/cli-installer.js'
import type { OpenCodeMoveView } from '../opencode/upgrade.js'
import type { ActiveChain } from '../chain/dispatcher.js'
import type { RateLimits } from '../limits/model.js'
import type { SpentWindow } from '../changelog/limit.js'
import type { UsageHealth } from '../limits/usage.js'
import { screenText } from '../terminal-screen.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { COPILOT } from '../copilot/name.js'
import { OPENCODE } from '../opencode/name.js'
import { isLive, type AgentEntry } from '../sessions/agents.js'
import { APP_LABELS, type AppAccount } from './apps.js'
import { tokenNameOf } from './name.js'
import type { Transport } from './transport.js'
import type { AwsProfiles, AzureCredentials, CloudSummary, GcloudCredentials } from './cloud.js'
import type { AccountLevel } from './header-levels.js'
import type { ReadKeyLimit } from './keycheck.js'

/** A check turn refused on a spent limit: the window and the reset in the CLI's own words, each where told. */
export interface CheckSpent {
  window?: SpentWindow
  reset?: string
}

export type TokenSpent = CheckSpent & { at: string }

/**
 * A Claude folder on a long token of `claude setup-token` (BTN-1005, `docs/accounts.md`): `until` — the day it runs out,
 * null for a folder set up by hand; `sameAs` — the folder with a full sign-in of the same account; `refusedAt` — when a
 * session's request was last refused with it; `account` — the claude.ai account the token was said to be of: the hub's
 * for a machine's token (BTN-1002), the shared folder's when it was picked (BTN-2707); `auth status` gives a token none.
 */
export interface LongToken {
  until: string | null
  sameAs?: string
  account?: TokenAccountOf
  refusedAt?: string
}

/** Whose a key is: a provider's, or OpenCode's console (`opencode-go`, Zen's `opencode`). */
export type KeyKind = 'anthropic' | 'openai' | 'openrouter' | 'github' | 'opencode-go' | 'opencode'

/**
 * A key a folder keeps itself, as the page may know it (EKR-155, `docs/machines/machine-side.md`, "A key from another
 * place"): its kind, its last four characters, and its print on the hub's salt (`keyPrint`, EKR-159) — the same for one
 * key on the hub and every machine, so the copies of one key are one account; absent while no salt is known.
 */
export interface HeldKey {
  kind: KeyKind
  tail: string
  print?: string
}

/** A claude.ai account as `oauthAccount` of a full sign-in names it (`ClaudeAccount` of `src/limits/identity.ts`). */
export interface TokenAccountOf {
  account: string
  email: string | null
  /** Its organization, when the hub's folder names one: a token of another is refused (BTN-2679). */
  org?: string
}

export const GLOBAL_ACCOUNT = 'global'
/** The key of Codex's own account folder, `CODEX_HOME` or `~/.codex` (`AccountHomes`). */
export const CODEX_ACCOUNT = 'codex'
/** ChatGPT's `chatgpt_plan_type` of an account without a subscription. */
const FREE_PLAN = 'free'

/** What an account folder is signed in as, by its agent (`Agent.authStatus`). */
export interface AccountStatus {
  /** `null` means the Copilot CLI could not confirm or deny sign-in; launches remain allowed. */
  loggedIn: boolean | null
  authMethod: string | null
  email: string | null
  orgName: string | null
  subscriptionType: string | null
  /** OpenCode keeps its provider list in `subscriptionType`; this is the plan of its ChatGPT OAuth sign-in. */
  chatgptPlan?: string | null
  /**
   * The account of the sign-in, one for every sign-in to it, where the agent's own status names none (EKR-171): the
   * numeric GitHub user id of a Copilot folder and of an OpenCode folder signed in to `github-copilot` (`GithubUsers`).
   */
  account?: string
}

export interface CredentialTimes {
  accessExpiresAt: number | null
  loginExpiresAt: number | null
  erased: boolean
}

/**
 * An OpenRouter account's balance as its own key (BTN-1206) or its management key (BTN-868) last read it, or that the
 * management key was refused, and when:
 * an answer that tells nothing keeps it.
 */
export type ReadBalance = { usd: number; at: string } | { rejected: true; at: string }

/**
 * A key changed right in an account folder's `settings.json` (BTN-1395): its value from the last transfer (`was`) and
 * in the folder (`now`) as JSON, absent where the key is not there. `env` gives the names of the variables that
 * differ in place of the values, which may be secrets.
 */
export interface SettingsEdit {
  key: string
  was?: string
  now?: string
  variables?: { added: string[]; removed: string[]; changed: string[] }
}

export interface AccountEntry {
  key: string
  /** The name the user gave the account (`AccountRecord.name`); the folder key stays its identity. */
  name: string | null
  /** The e-mail the folder was last signed in as (`AccountRecord.email`), named while its sign-in shows none (BTN-528). */
  lastEmail?: string | null
  /** The account the folder is named after, once another one signed in to it (`formerOwner`). */
  formerEmail?: string | null
  global: boolean
  /** The agent whose account folder it is (`src/agent/adapters.ts`). */
  agent: string
  status: AccountStatus | null
  error: Notice | null
  loginExpiresAt: string | null
  needsLogin: boolean
  /** A signed-out shared folder (`~/.claude`) something still holds: the folder that runs its account instead (BTN-2587). */
  worksIn?: string
  /** A machine's long-token folder that waits for the shared `~/.claude` sign-in to end (`withSpare`, BTN-2695). */
  spare?: true
  /** A signed-out folder's sign-in to run in a terminal, shown instead of the sign-in button (`Agent.terminalLogin`). */
  terminalLogin?: string
  sessions: string[]
  /** At least one session in this folder is actively working, rather than resting or waiting for an answer. */
  working?: boolean
  /** The projects whose sessions run on it by their provider's pool entry, their own or the shared one (`projectsByAccount`). */
  projects: string[]
  removing: boolean
  configPending: boolean
  /** Top-level keys of a Claude folder's `settings.json` changed right there since the last transfer, held there (BTN-901). */
  settingsEdits?: SettingsEdit[]
  /** The keys of the account's own layer, put on top of the global settings at every transfer (BTN-901). */
  ownSettings?: string[]
  apiKey: boolean
  /** An API account whose folder keeps the key itself, so the page can put a new one in its place (BTN-418). */
  keyReplaceable?: boolean
  /** The way of `SIGN_INS` the folder signed in by (BTN-2601); absent for an agent with one way, or a folder telling none. */
  signInMethod?: string
  /** The key the folder keeps itself, by kind, tail and print (EKR-155): what a key window elsewhere offers to take. */
  heldKey?: HeldKey
  /** The long token of `claude setup-token` a subscription folder runs on instead of a full sign-in (BTN-1005). */
  longToken?: LongToken
  /** The token just kept in this folder was checked while the account's limit was spent; while the service runs. */
  tokenSpent?: TokenSpent
  /** A claude.ai sign-in whose folder does not start Remote Control with its sessions (EKR-148). */
  remoteOff?: true
  /** The cloud a Claude folder runs on (BTN-822), read from its `settings.json`; `apiKey` is false for it. */
  cloud?: CloudSummary
  /** The model that answered the check turn when the account was added, while the service runs. */
  checkedModel?: string | null
  /** How its new Claude sessions run (`transportOf`); absent for an agent with one way only. */
  transport?: Transport
  limits: RateLimits | null
  usage: UsageHealth
  /** `limits` are older than a poll's interval and no poll has confirmed them since the start (BTN-631). */
  limitsOutdated?: boolean
  /** When an account whose limit nothing tells last hit it, by the chain's sessions since the start (BTN-342). */
  lastLimitAt?: string | null
  /** The spending cap a current chain is waiting out; absent or null when none is known. */
  spendingLimit?: { resetsAt: string | null } | null
  /**
   * When a session found the account's subscription refused to the CLI — its plan lapsed or unpaid while `auth status`
   * still names it (BTN-2013): no session starts in the folder while it is set (`PlanHolds`).
   */
  planLapsed?: string
  /** What is left of the limit set on the key itself, as last read (an OpenRouter key, BTN-847); absent — none known. */
  keyLimit?: ReadKeyLimit
  /** Present only for an account on an OpenRouter key: whether it has a management key for the balance (BTN-868). */
  managementKey?: boolean
  /** The account's balance as last read, or that the management key was refused; absent — not read or no key reads it. */
  balance?: ReadBalance
}

export interface AccountLogin {
  /** The agent signing in: a new account's too, which has no `target` yet. */
  agent: string
  /** The way of `SIGN_INS` it signs in by, so "Try again" starts the same one; absent for an agent with one way. */
  method?: string
  /** The e-mail a sign-in again must be of: the folder lets in only its own account (EKR-183). */
  as?: string
  target: string | null
  startedAt: string
  urls: string[]
  /**
   * The link the CLI asked to open in a browser (`Agent.login`'s `onLocalLink`): it signs in without a code, but only in
   * a browser of the computer the CLI runs on. Absent until then; never passed to a hub (`MachineLogin`).
   */
  localUrl?: string
  /** The one-time code a device sign-in printed (`loginCode`), for the user to enter on the sign-in page. */
  deviceCode: string | null
  output: string
  error: Notice | null
  codeSent: boolean
  /** Set on a run that issues a long token (`Agent.issueToken`, BTN-2562): what it was asked for. */
  token?: TokenAsk
  /**
   * The folder a token run's token goes into (`intoFolder`, BTN-2678), maybe another one of the account than the one
   * asked for; null — a new one. Absent on a full sign-in, and from a machine on a build before it.
   */
  into?: string | null
  /** `into` is null because the account's folder here is the shared `~/.claude`, which takes no token (BTN-2695). */
  intoShared?: true
  /** The token is out and its check turn runs. */
  checking?: true
}

/** A long token issued here, as the page asked for it, so "Try again" asks the same. */
export interface TokenAsk {
  name?: string
  /** The hub folder the token is said to be of (`account/token`'s `sameAs`). */
  sameAs?: string
  /** For a machine: the hub's account the token is of, else the machine's folder (`machines/token`). */
  account?: string
  folder?: string
  /** The folder's own token is replaced. */
  replace?: true
}

/** Where a token to be issued goes, as `addLongToken` takes it; through the link a left-out field may be null. */
export interface TokenRequest {
  name: string
  sameAs?: string | null
  account?: TokenAccountOf | null
  /** The folder whose own token is replaced. */
  replace?: string | null
  asked: TokenAsk
}

/** A global CLI folder signed in but not added as an account: its key (`global`, `codex`), its agent and its e-mail. */
export interface GlobalSignIn {
  key: string
  agent: string
  email: string
}

export interface AccountView {
  /** Launch choices by project for the header; other pages show only `active`, the Even Keel account. */
  headerLevels?: Record<string, AccountLevel[]>
  /** By project, its and Even Keel's levels alone (`inheritedLevels`): "All machines" when machines diverge (BTN-1805). */
  inheritedLevels?: Record<string, AccountLevel[]>
  /** Result of an explicit Add account check; hidden folders are never polled as accounts. */
  globalCheck?: { agent: string; account: { key: string; status: AccountStatus } | null }
  /** The setup's check of every hidden global folder (`account/discoverAll`, BTN-1939): those signed in. */
  cliSignIns?: { key: string; agent: string; status: AccountStatus }[]
  /** A machine elsewhere's CLI folders not added, signed in (`AccountWatcher.offerGlobals`, BTN-1568). */
  globals?: GlobalSignIn[]
  /** The AWS profiles the service's user has, read when the cloud form asks (`account/aws`). */
  aws?: AwsProfiles
  /** The Google Cloud credentials the service's user has, read when the Vertex form asks (`account/gcloud`). */
  gcloud?: GcloudCredentials
  /** The Azure sign-in the service's user has, read when the Foundry form asks (`account/azure`). */
  azure?: AzureCredentials
  /** The account holding the Even Keel role: the shared provider's entry of the shared pool, Claude's or Codex's. */
  active: string
  accounts: AccountEntry[]
  login: AccountLogin | null
  loginBlock: LoginBlock | null
  apps: AppAccount[]
  /** Every pool entry of the config: the account folders it names cannot be removed. */
  pool: PoolEntry[]
  /** The agents whose CLI is not found (`Agent.installed`): no account of theirs is added from the page. */
  missing: string[]
  /** A Claude long token can be issued here (`Agent.issueToken`); absent — it is only pasted. */
  issuesToken?: true
  /** By agent, the version of the CLI its sessions run on, `null` — none found (`cliReport`, BTN-1502). */
  clis?: Record<string, string | null>
  /** By agent, the official installer's command for each CLI the service's user can install here (`CliInstaller.commands`). */
  installs?: Record<string, string>
  /** The install the page started, under way or the last one ended (`CliInstaller.view`). */
  install?: CliInstallView | null
  /** The machine's own OpenCode 1.x and its move to 2 (BTN-2730); absent — nothing to move and no move to tell of. */
  openCodeMove?: OpenCodeMoveView
  /** By agent, the downloads of Even Keel's copies under way or failed (BTN-2012): the hub shows a machine elsewhere's. */
  copies?: Record<string, CliCopyDownloads>
}

/** A pool entry naming an account folder for a provider: the shared pool's (`project` null) or a project's own. */
export interface PoolEntry {
  project: string | null
  provider: string
  account: string
  /** The shared pool's built-in default (`DEFAULT_ACCOUNTS`), which no setting picked: it does not keep the folder from removal. */
  byDefault?: true
}

export interface LoginBlocker {
  name: string
  status: 'busy' | 'waiting'
  waitingFor: string | null
}

export interface LoginBlock {
  chains: string[]
  sessions: LoginBlocker[]
}

/** A link counts once something follows it, so a link cut by a chunk is not taken in pieces. */
const URL_PATTERN = /https:\/\/[^\s"'<>\u001b]+(?=[\s"'<>\u001b])/g
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/
/** Codex's code is the line under "Enter this one-time code", OpenCode's follows "Enter code:"; a code counts once its line ends. */
const DEVICE_CODE = /(?:one-time code[^\n]*\n[ \t]*|Enter code:[ \t]*)([A-Z0-9]+(?:-[A-Z0-9]+)*)[ \t]*\n/g

export function parseAuthStatus(text: string): AccountStatus {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw fail('claude.statusNotJson', {}, { detail: text.trim().slice(0, 200) })
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw fail('claude.statusNotObject', {})
  const fields = body as Record<string, unknown>
  if (typeof fields.loggedIn !== 'boolean') throw fail('claude.statusNoFlag', {})
  return {
    loggedIn: fields.loggedIn,
    authMethod: stringOf(fields.authMethod),
    email: stringOf(fields.email),
    orgName: stringOf(fields.orgName),
    subscriptionType: stringOf(fields.subscriptionType),
  }
}

/** An API account signs in with a key from its folder's `settings.json`, not with claude.ai (`docs/accounts.md`). */
export function isApiKey(status: AccountStatus | null): boolean {
  return status?.authMethod === 'api_key' || status?.authMethod === 'api_key_helper'
}

/** A cloud account (BTN-822): the CLI says `third_party` for a folder whose `settings.json` turns a cloud on. */
export function isCloud(status: AccountStatus | null): boolean {
  return status?.authMethod === 'third_party'
}

/** A key or a cloud pays per token: no plan limits, no claude.ai sign-in to renew or sign out of. */
export function paysPerToken(status: AccountStatus | null): boolean {
  return isApiKey(status) || isCloud(status)
}

/** An API or cloud account has no e-mail: its folder key stands in for it wherever an account is told apart by e-mail. */
export function withIdentity(status: AccountStatus, key: string): AccountStatus {
  return status.loggedIn && status.email === null && paysPerToken(status) ? { ...status, email: key } : status
}

/** A sign-in CLI's output as its terminal would show it: a spinner redrawn in place stays one line (BTN-1968). */
export function cleanOutput(raw: string): string {
  return screenText(raw)
}

export function loginUrls(output: string): string[] {
  const found = cleanOutput(output).match(URL_PATTERN) ?? []
  return [...new Set(found.map((url) => url.replace(TRAILING_PUNCTUATION, '')))]
}

/** The one-time code a device sign-in printed, Codex's or OpenCode's: the last one, `null` when there is none yet. */
export function loginCode(output: string): string | null {
  return [...cleanOutput(output).matchAll(DEVICE_CODE)].at(-1)?.[1] ?? null
}

export function parseCredentialTimes(text: string | undefined): CredentialTimes {
  const none = { accessExpiresAt: null, loginExpiresAt: null, erased: false }
  if (text === undefined) return none
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return none
  }
  const oauth = (body as { claudeAiOauth?: unknown } | null)?.claudeAiOauth
  if (typeof oauth !== 'object' || oauth === null) return none
  const { expiresAt, refreshTokenExpiresAt } = oauth as Record<string, unknown>
  const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  return { accessExpiresAt: time(expiresAt), loginExpiresAt: time(refreshTokenExpiresAt), erased: expiresAt === 0 }
}

export function needsLogin(status: AccountStatus | null, times: CredentialTimes, now: Date): boolean {
  if (status?.loggedIn === false || times.erased) return true
  return times.loginExpiresAt !== null && times.loginExpiresAt <= now.getTime()
}

export function folderName(email: string | null, taken: string[]): string {
  const base = folderBase(email)
  const used = new Set([...taken.map((name) => name.toLowerCase()), GLOBAL_ACCOUNT, CODEX_ACCOUNT])
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}-${index}`)) index++
  return `${base}-${index}`
}

/** Whether the folder `key` bears the name `folderName` gives a sign-in of `email`, numbered or not. */
export function namedAfter(key: string, email: string): boolean {
  const base = folderBase(email)
  const lower = key.toLowerCase()
  return lower === base || (lower.startsWith(`${base}-`) && /^\d+$/.test(lower.slice(base.length + 1)))
}

function folderBase(email: string | null): string {
  const local = (email ?? '').split('@')[0]!.toLowerCase()
  return local.replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '') || 'account'
}

/** Machine accounts have no profile email; their folder identifies them in the current view and the ledger alike. */
export function accountId(key: string, email: string | null): string {
  return email === null ? key : `${key}/${email}`
}

export function activeEntry(view: AccountView): AccountEntry | undefined {
  return view.accounts.find((entry) => entry.key === view.active)
}

export function switchProblem(view: AccountView, key: string): Notice | undefined {
  const target = view.accounts.find((entry) => entry.key === key)
  if (target === undefined) return notice('account.unknown', { key })
  if (key === view.active) return notice('account.alreadyActive', { key })
  if (target.removing) return notice('account.removing', { account: target.status?.email ?? key })
  if (copilotFree(target)) return copilotFreeRefused()
  if (target.needsLogin || target.status == null || target.status.loggedIn === false) return notice('account.needsLogin', { account: target.status?.email ?? key, agent: target.agent, folder: key })
  return freeHeld(view.accounts, key)
}

export function removeProblem(view: AccountView, key: string): Notice | undefined {
  const target = view.accounts.find((entry) => entry.key === key)
  if (target === undefined) return notice('account.unknown', { key })
  if (key === view.active) return notice('account.activeKept', {})
  const named = view.pool.filter((entry) => entry.account === key && entry.byDefault !== true)
  if (named.some((entry) => entry.project === null)) return notice('account.sharedPool', { agent: target.agent })
  const projects = [...new Set([...named.map((entry) => entry.project!), ...target.projects])]
  if (projects.length > 0) return notice('account.projectPool', { agent: target.agent, projects })
  if (view.login?.target === key && view.login.error === null) return notice('account.signInRunning', {})
  const user = target.global ? undefined : view.apps.find((app) => app.account === key)
  if (user !== undefined) return notice('account.usedByApp', { app: APP_LABELS[user.app] })
  return undefined
}

/** The name of the project chat a session is bound to, its title or else its id; `undefined` — no chat's. */
export type ChatName = (sessionId: string) => string | undefined

/**
 * A session as a list names it: by its chat (`chatName`), as a Claude chat's name the CLI lists floats — its prompt,
 * then a kebab form of its title (BTN-1777); else by its name, else by its id's start.
 */
export function sessionLabel(agent: AgentEntry, chatName: ChatName = () => undefined): string {
  return chatName(agent.sessionId) ?? agent.name ?? agent.sessionId.slice(0, 8)
}

export function liveSessions(agents: AgentEntry[], key: string, chatName?: ChatName): string[] {
  return agents
    .filter((agent) => (agent.account ?? GLOBAL_ACCOUNT) === key && isLive(agent))
    .map((agent) => sessionLabel(agent, chatName))
}

export function loginBlock(chains: Pick<ActiveChain, 'project' | 'paused'>[], agents: AgentEntry[], active: string, chatName?: ChatName): LoginBlock | null {
  const running = chains.filter((chain) => !chain.paused).map((chain) => chain.project)
  const busy = agents.flatMap((agent): LoginBlocker[] => {
    if ((agent.account ?? GLOBAL_ACCOUNT) !== active) return []
    if (agent.state === 'done' || agent.state === 'stopped' || agent.state === 'failed') return []
    if (agent.status !== 'busy' && agent.status !== 'shell' && agent.status !== 'waiting') return []
    const status = agent.status === 'waiting' ? 'waiting' : 'busy'
    return [{ name: sessionLabel(agent, chatName), status, waitingFor: agent.waitingFor ?? null }]
  })
  return running.length === 0 && busy.length === 0 ? null : { chains: running, sessions: busy }
}

/**
 * What keeps the folder `key` from signing in again: only the active folder is held, and a running chain only while it
 * holds a live sign-in — a folder signed out or with its login run out has no tokens to guard, and no chain session
 * starts in it until it signs in (BTN-1731). Its sessions in the middle of a turn hold it either way.
 */
export function renewBlock(
  view: { active: string; accounts: readonly Pick<AccountEntry, 'key' | 'needsLogin' | 'status'>[]; loginBlock: LoginBlock | null },
  key: string,
): LoginBlock | null {
  const block = key === view.active ? view.loginBlock : null
  if (block === null) return null
  const target = view.accounts.find((entry) => entry.key === key)
  const signedOut = target !== undefined && (target.needsLogin || target.status?.loggedIn === false)
  if (!signedOut) return block
  return block.sessions.length === 0 ? null : { chains: [], sessions: block.sessions }
}

export function loginBlockNotice(block: LoginBlock): Notice {
  if (block.chains.length > 0) return notice('account.renewChainsRunning', { projects: block.chains })
  return notice('account.sessionsBusy', { sessions: block.sessions.map((session) => session.name) })
}

/**
 * Why no session starts in the account folder `key` — the active one, where Claude sessions start, unless given. The
 * view lists no folder before the first read of the accounts: ask only once they are read.
 */
export function launchBlock(view: AccountView, key = view.active): Notice | undefined {
  const active = view.accounts.find((entry) => entry.key === key)
  if (active === undefined) return key === view.active ? notice('account.activeGone', { key }) : notice('account.homeGone', { key })
  if (copilotFree(active)) return copilotFreeRefused()
  if (view.login !== null && view.login.target === key && view.login.error === null) return notice('account.signingIn', {})
  // The agent and the folder let the page open this very sign-in (BTN-2560).
  const folder = { agent: active.agent, folder: active.key }
  if (active.status?.loggedIn === false) return notice('account.signedOut', { account: tokenNameOf(active, view.accounts) ?? active.name ?? active.lastEmail ?? active.key, ...folder })
  if (copilotOff(active)) return notice('account.copilotOff', { account: tokenNameOf(active, view.accounts) ?? active.status?.email ?? active.name ?? active.key })
  if (active.planLapsed !== undefined) return notice('account.planLapsed', { account: active.status?.email ?? active.name ?? active.key })
  if (active.needsLogin) {
    const account = tokenNameOf(active, view.accounts) ?? active.status?.email ?? active.key
    // An API folder has no login to renew: its key was refused and a new one is the fix.
    if (active.apiKey) return active.keyReplaceable === true ? notice('account.keyRejected', { account, ...folder }) : notice('account.keyRejectedOutside', { account })
    return notice('account.loginExpired', { account, ...folder })
  }
  return freeHeld(view.accounts, key)
}

/**
 * Why no chat starts or goes on in the account folder `key` (BTN-2716): the holds of `launchBlock` that stay until
 * the plan changes. The rest is for the session to say, with a sign-in on the chat's card; a lapsed plan's hold only
 * spaces out unattended launches, and the user's own message is the retry, refused at no cost.
 */
export function chatBlock(accounts: AccountEntry[], key: string): Notice | undefined {
  const entry = accounts.find((each) => each.key === key)
  if (entry === undefined) return undefined
  return copilotFree(entry) ? copilotFreeNote() : freeHeld(accounts, key)
}

/**
 * Free ChatGPT folders past the first identity in folder order. That identity may have one folder per agent.
 */
export function extraFree(accounts: AccountEntry[]): string[] {
  const [first, ...rest] = freeChatGpt(accounts)
  if (first === undefined) return []
  const agents = new Set([first.agent])
  return rest.filter(entry => {
    if (!sameEmail(first.status!, entry.status!) || agents.has(entry.agent)) return true
    agents.add(entry.agent)
    return false
  }).map(entry => entry.key)
}

/**
 * Whether an account of the agent just added takes the shared pool's entry for it: it does while that entry names no
 * folder of the agent, so an install that signed in only from the page does not stay on a built-in folder that was
 * never there (BTN-227).
 */
export function takesShared(pool: PoolEntry[], homes: { key: string; agent: string }[], agent: string): boolean {
  const shared = pool.find((entry) => entry.project === null && entry.provider === agent)?.account
  return shared === undefined || !homes.some((home) => home.key === shared && home.agent === agent)
}

/** Why no account of the agent is added: its CLI is not found, with where to get it. */
export function missingNotice(agent: string): Notice {
  if (agent === OPENCODE) return notice('login.opencodeMissing', {})
  if (agent === COPILOT) return notice('login.copilotMissing', {})
  return notice(agent === CODEX ? 'login.codexMissing' : 'login.claudeMissing', {})
}

/**
 * Why a free ChatGPT sign-in is not added. The same identity in another agent shares its allowance.
 */
export function secondFreeProblem(accounts: AccountEntry[], agent: string, status: AccountStatus): Notice | undefined {
  if (!isFree(agent, status)) return undefined
  const free = freeChatGpt(accounts)
  const first = free[0]
  if (first === undefined) return undefined
  const account = first.status?.email ?? first.key
  const same = sameEmail(first.status!, status)
  if (same && !free.some(entry => entry.agent === agent && sameEmail(entry.status!, status))) return undefined
  return notice(same ? 'account.sameFree' : 'account.secondFree', { account })
}

function freeHeld(accounts: AccountEntry[], key: string): Notice | undefined {
  const first = freeChatGpt(accounts)[0]
  if (first === undefined || !extraFree(accounts).includes(key)) return undefined
  return notice('account.extraFree', { account: first.status?.email ?? first.key })
}

function freeChatGpt(accounts: AccountEntry[]): AccountEntry[] {
  return accounts.filter((entry) => isFree(entry.agent, entry.status))
}

function isFree(agent: string, status: AccountStatus | null): boolean {
  if (status?.loggedIn !== true) return false
  if (agent === CODEX) return status.subscriptionType === FREE_PLAN && !isApiKey(status)
  return agent === OPENCODE && status.authMethod === 'oauth' && status.chatgptPlan === FREE_PLAN
}

function sameEmail(left: AccountStatus, right: AccountStatus): boolean {
  return !!left.email && !!right.email && left.email.toLowerCase() === right.email.toLowerCase()
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
import { copilotFree, copilotFreeNote, copilotFreeRefused, copilotOff } from '../opencode/support.js'
