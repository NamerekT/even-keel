import { StringDecoder } from 'node:string_decoder'
import type { AccountAgent, AccountWatcherOptions, Known, Running } from './watcher-options.js'
import { TerminalScreen } from '../terminal-screen.js'
import { NO_SIGN_IN, openCodeWayOf, SIGN_INS } from '../agent/providers.js'
import { fail, notice, NoticeError, noticeOf, sameNotice, type Notice } from '../notice/notice.js'
import { appSwitchProblem, type AppId } from './apps.js'
import { assertApiKey, keyProvider, type AccountHome } from './homes.js'
import { consoleKey, readAuth } from '../opencode/home.js'
import { OPENCODE } from '../opencode/name.js'
import { heldKeyOf } from './key-print.js'
import { checkGoKey } from '../opencode/go.js'
import { CreditChecks } from './credit.js'
import { PlanHolds } from './planHolds.js'
import { KeyChecks, type KeyLimit, type KeyVerdict } from './keycheck.js'
import type { BalanceVerdict } from './management.js'
import type { EditChoice } from './settingsLayer.js'
import { CLAUDE } from '../claude/name.js'
import type { AwsProfiles, AzureCredentials, CloudConnection, GcloudCredentials } from './cloud.js'
import { cloudErrorNotice } from './cloud-errors.js'
import { loginLogLine, stopLogin } from './login-run.js'
import { identityOf, otherSignIn, sameAccountMark, type AccountMark } from './sign-in-check.js'
import { CODEX } from '../codex/name.js'
import { noteTokenRefused, tokenOver, type LongToken } from './longToken.js'
import { addTokenAccount, replaceToken, type TokenAccounts } from './tokenAccount.js'
import {
  isApiKey,
  loginBlockNotice,
  loginCode,
  loginUrls,
  missingNotice,
  needsLogin,
  paysPerToken,
  renewBlock,
  removeProblem,
  secondFreeProblem,
  switchProblem,
  takesShared,
  withIdentity,
  type AccountEntry,
  type AccountLogin,
  type AccountStatus,
  type AccountView,
  type GlobalSignIn,
  type ReadBalance,
  type TokenAccountOf,
} from './model.js'

const MAX_OUTPUT_CHARS = 16 * 1024
const SHOWN_OUTPUT_CHARS = 2 * 1024
/** What a key refused or not checked says, by whose key it is (`keyProvider`). */
const REJECTED = {
  anthropic: 'account.apiKeyRejected',
  openai: 'account.codexKeyRejected',
  openrouter: 'account.openRouterKeyRejected',
  github: 'account.copilotTokenRejected',
} as const
const UNCHECKED = {
  anthropic: 'account.apiKeyUnchecked',
  openai: 'account.codexKeyUnchecked',
  openrouter: 'account.openRouterKeyUnchecked',
  github: 'account.copilotTokenUnchecked',
} as const

/**
 * A CLI that answered a check and then failed to spawn (ENOENT) is likely mid self-update, its link recreated seconds
 * later: the card keeps what it showed and the folder is checked again after this long; a second miss shows (EKR-186).
 */
export const CLI_GONE_RETRY_MS = 5_000

export type { AccountAgent, AccountWatcherOptions, AppControl, KeyOrganizations, ManagementKeys } from './watcher-options.js'

export class AccountWatcher {
  private known: Known[] = []
  private read = false
  /** Folders whose CLI failed to spawn right after a good check, waiting for `CLI_GONE_RETRY_MS`'s check. */
  private readonly cliGone = new Set<string>()
  private absent: string[] = []
  /** The CLI versions as of the last refresh, for it to tell the page when one changed (BTN-1502). */
  private clis = 'null'
  private current: AccountLogin | null = null
  private globalCheck: AccountView['globalCheck']
  private cliSignIns: AccountView['cliSignIns']
  /** `offerGlobals`: how often the CLI folders not added are read, when they were and which ones there were. */
  private globalsEvery: number | undefined
  private globalsAt: number | undefined
  private globalsSeen = ''
  private globals: GlobalSignIn[] = []
  /** The handovers of a signed-out shared folder already told (`succeeded`), while it stays listed. */
  private readonly handedOver = new Set<string>()
  private running: Running | undefined
  private output = ''
  private screen = new TerminalScreen()
  private timer: NodeJS.Timeout | undefined
  private readonly keys: KeyChecks
  private aws: AwsProfiles | undefined
  private gcloud: GcloudCredentials | undefined
  private azure: AzureCredentials | undefined
  /** The model each cloud account's check turn answered with, by folder key (BTN-822). */
  private readonly checkedModels = new Map<string, string | null>()
  private readonly credit: CreditChecks
  /** Each OpenRouter account's balance as last read, by folder key (BTN-868, BTN-1206). */
  private readonly balances = new Map<string, ReadBalance>()
  /** The account's own key `/credits` refused, by folder key: the balance is asked of the management key until it changes. */
  private readonly ownKeyRefused = new Map<string, string>()
  private batching = false
  private batched: AccountView | undefined

  private get tokens(): TokenAccounts {
    return { homes: this.options.homes, check: this.options.checkCloud, now: this.options.now }
  }

  constructor(private readonly options: AccountWatcherOptions) {
    this.keys = new KeyChecks(options.keyCheckMs)
    this.credit = new CreditChecks(options.creditCheckMs)
  }

  private readonly plans = new PlanHolds()

  /** Readable by the limits watcher without constructing `view`, which itself asks for limits and usage. */
  needsLogin(key: string): boolean {
    const known = this.known.find((entry) => entry.home.key === key)
    if (known === undefined) return true
    if (known.longToken !== null && tokenOver(known.longToken, this.options.now())) return true
    return needsLogin(known.status, this.options.homes.times(known.home), this.options.now()) || (isApiKey(known.status) && this.keys.rejected(key))
  }

  /** As `needsLogin`, but a folder not read yet is not broken: the choice of a folder must not jump at the start. */
  signInBroken(key: string): boolean {
    return this.known.some((entry) => entry.home.key === key) && this.needsLogin(key)
  }

  /** The long token the account runs on, as of the last poll (BTN-1005). */
  longToken(key: string): LongToken | undefined {
    return this.known.find((entry) => entry.home.key === key)?.longToken ?? undefined
  }

  /**
   * The folder's e-mail as `view` shows it, its status's or the one its sign-in last showed, read without building the
   * view (BTN-1317): a view reads every folder's files.
   */
  shownEmailOf(key: string): string | null {
    const known = this.known.find((entry) => entry.home.key === key)
    if (known === undefined) return null
    return known.status?.email ?? this.options.signedInAs?.(key)?.last ?? null
  }

  /** The account its last status named (`AccountStatus.account`, EKR-171): a Copilot sign-in's GitHub user. */
  accountOf(key: string): string | undefined {
    return this.known.find((entry) => entry.home.key === key)?.status?.account
  }

  /** A session found the folder's subscription refused to the CLI, its plan run out or unpaid (BTN-2013). */
  planRefused(key: string, at: string): void {
    const home = this.options.homes.find(key)
    if (home !== undefined && this.plans.note(key, at, this.options.homes.times(home).loginExpiresAt)) this.options.onChange()
  }

  /** A session's request was refused as not signed in: on a long token the account needs a new one, as after a sign-out. */
  tokenRefused(key: string, at: string): void {
    const home = this.options.homes.find(key)
    if (home !== undefined && this.longToken(key) !== undefined && noteTokenRefused(home.dir, at)) void this.refresh()
  }

  /**
   * Runs `body` with one view for all its reads: a view reads every folder's files, and the machine's facts ask for it
   * per project and per task. `body` must not change the accounts.
   */
  batch<T>(body: () => T): T {
    if (this.batching) return body()
    this.batching = true
    try {
      return body()
    } finally {
      this.batching = false
      this.batched = undefined
    }
  }

  get view(): AccountView {
    if (!this.batching) return this.build()
    return (this.batched ??= this.build())
  }

  private build(): AccountView {
    const now = this.options.now()
    const accounts = this.known.map(({ home, status, error, keyHeld, heldKey, openRouter, cloud, longToken, remote }): AccountEntry => {
      const times = this.options.homes.times(home)
      const transport = this.options.transportOf(home, paysPerToken(status))
      const seen = this.options.signedInAs?.(home.key)
      const signedOut = this.needsLogin(home.key)
      const worksIn = this.worksIn(home.key)
      const terminalLogin = signedOut && !paysPerToken(status) ? this.options.agentOf(home).terminalLogin?.(home) : undefined
      const plan = this.plans.of(home.key, now, times.loginExpiresAt)
      return {
        key: home.key,
        name: this.options.nameOf(home.key),
        ...(seen?.last != null && status?.email == null && { lastEmail: seen.last }),
        ...(seen?.former != null && { formerEmail: seen.former }),
        global: home.global,
        agent: home.agent,
        status,
        error,
        loginExpiresAt: times.loginExpiresAt === null || times.erased ? null : new Date(times.loginExpiresAt).toISOString(),
        needsLogin: signedOut,
        ...(worksIn !== undefined && { worksIn }),
        ...(terminalLogin !== undefined && { terminalLogin }),
        sessions: this.options.sessionsIn(home.key),
        working: this.options.workingIn?.(home.key) ?? false,
        projects: this.options.projectsOn(home.key),
        removing: this.options.removing(home.key),
        configPending: this.options.configPending(home.key),
        ...this.settingsOf(home),
        apiKey: isApiKey(status),
        keyReplaceable: (keyHeld && (isApiKey(status) || status?.authMethod === 'subscription_key')) || (longToken !== null && !home.global),
        ...(heldKey !== null && { heldKey }),
        ...(longToken !== null && { longToken }),
        ...(cloud !== null && { cloud }),
        ...(remote === false && longToken === null && fullSignIn(home, status) && { remoteOff: true }),
        ...(this.checkedModels.has(home.key) && { checkedModel: this.checkedModels.get(home.key) ?? null }),
        ...(transport !== null && { transport }),
        limits: this.options.limits(home.key),
        usage: this.options.usage(home.key),
        ...(this.options.limitsOutdated?.(home.key) === true && { limitsOutdated: true }),
        lastLimitAt: this.options.lastLimit?.(home.key) ?? null,
        spendingLimit: this.credit.spendingLimit(home.key, now),
        ...(plan !== undefined && { planLapsed: plan }),
        ...(this.keys.limit(home.key) !== null && { keyLimit: this.keys.limit(home.key)! }),
        ...(openRouter && { managementKey: this.options.managementKeys.of(home.key) !== undefined }),
        ...(openRouter && this.balances.has(home.key) && { balance: this.balances.get(home.key)! }),
      }
    })
    return {
      active: this.options.active(),
      accounts,
      login: this.current,
      ...(this.globalCheck !== undefined && { globalCheck: this.globalCheck }),
      ...(this.cliSignIns !== undefined && { cliSignIns: this.cliSignIns }),
      ...(this.globals.length > 0 && { globals: this.globals }),
      ...(this.aws !== undefined && { aws: this.aws }),
      ...(this.gcloud !== undefined && { gcloud: this.gcloud }),
      ...(this.azure !== undefined && { azure: this.azure }),
      loginBlock: this.options.loginBlock(),
      apps: this.options.apps.list(),
      pool: this.options.pool().filter((entry) => accounts.some((account) => account.key === entry.account && account.agent === entry.provider)),
      missing: this.absent,
      ...(this.options.clis !== undefined && { clis: this.options.clis() }),
      ...(this.options.installer !== undefined && { installs: this.options.installer.commands(), install: this.options.installer.view() }),
    }
  }

  /** Runs the agent's official installer as the service's user; its output follows in `view().install` (BTN-1502). */
  installCli(agent: string): void {
    if (this.options.installer === undefined) throw fail('agent.installNone', { title: agent })
    this.options.installer.start(agent)
  }

  /** "Check again" on a machine elsewhere: its CLIs looked for anew, the panel's `clis` and `missing` with them. */
  async checkClis(): Promise<void> {
    await this.options.installer?.recheck()
  }

  /** "Try downloading again" on a machine elsewhere whose own download of the hub's copy failed (BTN-2015). */
  copyAgain(agent: string): void {
    if (this.options.copyAgain === undefined) throw new Error('No copy of the CLI is downloaded here')
    this.options.copyAgain(agent)
  }

  /**
   * The agents whose CLI is not found right now. `view` names them as of the last poll, up to a minute old, while the
   * page's CLI copy is read live: a CLI installed meanwhile closed the install window but left "CLI not found" (BTN-639).
   */
  missingNow(): string[] {
    return this.options.missing()
  }

  emailOf(key: string): string | null {
    return this.known.find((known) => known.home.key === key)?.status?.email ?? null
  }

  /** The account pays per token, with a key or on a cloud: no plan limits to poll or wait out. */
  apiKey(key: string): boolean {
    return paysPerToken(this.known.find((known) => known.home.key === key)?.status ?? null)
  }

  /**
   * The key's own limit, read between the hourly checks by a read of its spend (`readOpenRouterKey`, BTN-847); null — the
   * key has none. The page hears of a change at once.
   */
  noteKeyLimit(key: string, limit: KeyLimit | null): void {
    if (this.keys.noteLimit(key, limit, this.options.now())) this.options.onChange()
  }

  /**
   * Keeps an OpenRouter account's management key once it reads the balance (BTN-868), or removes it on an empty value;
   * a refused key or no answer is thrown and nothing is written. The page hears only that the account has one.
   */
  async setManagementKey(key: string, value: string | null): Promise<void> {
    if (this.options.homes.find(key) === undefined) throw fail('account.unknown', { key })
    if (this.known.find((known) => known.home.key === key)?.openRouter !== true) throw fail('account.managementKeyNotOpenRouter', {})
    const next = value?.trim() ?? ''
    if (next === '') {
      this.options.managementKeys.forget(key)
      if (this.ownKeyRefused.has(key)) this.balances.delete(key)
      this.options.onChange()
      return
    }
    const verdict = await this.options.readBalance(next)
    if (verdict.state === 'rejected') throw fail('account.managementKeyRejected', {})
    if (verdict.state === 'unknown') throw fail('account.managementKeyUnchecked', { reason: verdict.reason })
    this.options.managementKeys.save(key, next)
    this.balances.set(key, { usd: verdict.usd, at: this.options.now().toISOString() })
    this.options.onChange()
  }

  /** Reads the balance of an account on an OpenRouter key, between the hourly checks; the page hears of a change. */
  async readBalance(key: string): Promise<void> {
    if (this.known.find((known) => known.home.key === key)?.openRouter !== true) return
    if (await this.noteBalance(key)) this.options.onChange()
  }

  /** True when the balance changed; an answer that tells nothing, or a key replaced meanwhile, keeps the last one. */
  private async noteBalance(key: string): Promise<boolean> {
    const verdict = await this.balanceOf(key)
    if (verdict === null) return false
    if (verdict === 'none') return this.balances.delete(key)
    const at = this.options.now().toISOString()
    const before = this.balances.get(key)
    const next: ReadBalance = verdict.state === 'ok' ? { usd: verdict.usd, at } : { rejected: true, at }
    this.balances.set(key, next)
    return before === undefined || ('usd' in before ? !('usd' in next) || before.usd !== next.usd : 'usd' in next)
  }

  /**
   * The balance as the account's own key reads it, OpenRouter answering `/credits` to it too (BTN-1206), else as its
   * management key does: null — nothing learned, `none` — the own key is refused and there is no management key.
   */
  private async balanceOf(key: string): Promise<Exclude<BalanceVerdict, { state: 'unknown' }> | 'none' | null> {
    const home = this.options.homes.find(key)
    const own = home === undefined ? null : this.options.homes.apiKeyOf(home)
    if (own !== null && this.ownKeyRefused.get(key) !== own) {
      const verdict = await this.options.readBalance(own)
      if (verdict.state === 'ok') return this.options.homes.apiKeyOf(home!) === own ? verdict : null
      if (verdict.state === 'rejected') this.ownKeyRefused.set(key, own)
    }
    const managementKey = this.options.managementKeys.of(key)
    if (managementKey === undefined) return own !== null && this.ownKeyRefused.get(key) === own ? 'none' : null
    const verdict = await this.options.readBalance(managementKey)
    if (verdict.state === 'unknown' || this.options.managementKeys.of(key) !== managementKey) return null
    return verdict
  }

  /** When an API key can pay again after a credit or spending refusal at `at`; asking keeps it checked. */
  creditBackAfter(key: string, at: string, text?: string): string | null {
    return this.credit.restoredAfter(key, at, this.options.now(), text)
  }

  /** The folders have been read once since the start; before that `view` lists none of them. */
  get ready(): boolean {
    return this.read
  }

  start(): void {
    if (this.timer !== undefined) return
    const tick = () => {
      void this.refresh().finally(() => {
        this.timer = setTimeout(tick, this.options.intervalMs)
      })
    }
    tick()
  }

  async refresh(): Promise<void> {
    if (await this.reread()) this.options.onChange()
  }

  /** Re-reads every folder; true — the view changed and nobody has been told yet. */
  private async reread(): Promise<boolean> {
    await this.removeFinished()
    const homes = this.options.homes.list()
    const known = await Promise.all(homes.map((home) => this.check(home)))
    const keysChanged = await this.checkKeys(known)
    await this.checkCredit(homes)
    const globalsChanged = await this.checkGlobals()
    const absent = this.options.missing()
    const clis = JSON.stringify(this.options.clis?.() ?? null)
    const first = !this.read
    this.read = true
    const same = !first && !keysChanged && !globalsChanged && JSON.stringify(known) === JSON.stringify(this.known) && absent.join() === this.absent.join() && clis === this.clis
    if (!same) {
      this.known = known
      this.absent = absent
      this.clis = clis
    }
    const retired = await this.retireShared()
    return !same || retired
  }

  /**
   * The folder that runs the account of the signed-out shared folder `key` (`~/.claude`, `~/.codex`) in its place
   * (BTN-2587): a full sign-in of the same account; `undefined` — the folder is not such, or nothing replaces it.
   */
  worksIn(key: string): string | undefined {
    const shared = this.known.find((each) => each.home.key === key)
    if (shared === undefined || !shared.home.global || !this.needsLogin(key)) return undefined
    const mark = this.markOf(shared)
    return this.known.find((each) =>
      !each.home.global && each.home.agent === shared.home.agent && fullFolder(each) && !this.needsLogin(each.home.key) &&
      !this.options.removing(each.home.key) && sameAccountMark(mark, this.markOf(each)))?.home.key
  }

  private markOf({ home, status }: Known): AccountMark {
    return { email: status?.email ?? this.options.signedInAs?.(home.key)?.last ?? null, ...this.options.homes.accountMark(home) }
  }

  /**
   * What the signed-out shared folder held goes to the one that works in its place (BTN-2587): its roles, projects, name
   * and link with the hub's account. Then its registration goes, the folder and its files staying, once no app and no
   * live session holds it. True — a folder left the list.
   */
  private async retireShared(): Promise<boolean> {
    let retired = false
    for (const { home } of [...this.known]) {
      const to = this.worksIn(home.key)
      if (to === undefined || (this.running?.home.key === home.key)) continue
      try {
        const move = `${home.key}\n${to}`
        if (!this.handedOver.has(move)) {
          const name = this.options.nameOf(home.key)
          if (name !== null && this.options.nameOf(to) === null) this.options.name(to, name)
          this.options.succeeded(home.agent, home.key, to)
          this.handedOver.add(move)
        }
        if (!this.options.sessionsKnown() || this.options.sessionsIn(home.key).length > 0) continue
        await this.options.apps.refresh()
        if (this.options.apps.list().some((app) => app.account === home.key || app.error !== null && home.agent === CLAUDE)) continue
        await this.drop(home.key)
        this.known = this.known.filter((each) => each.home.key !== home.key)
        this.handedOver.delete(move)
        retired = true
      } catch (error) {
        this.options.onError(error)
      }
    }
    return retired
  }

  /**
   * A new account of the agent, signed in in a folder of its own by `method` (`SIGN_INS`); `NO_SIGN_IN` places the folder
   * at once, named after the agent.
   */
  add(agent: string, method?: string): void {
    this.requireIdle()
    if (this.options.missing().includes(agent)) throw new NoticeError(missingNotice(agent))
    const known = SIGN_INS[agent]
    if (known !== undefined && (method === undefined || !known.includes(method))) throw fail('login.method', { method: method ?? '', known: [...known] })
    const pending = this.options.homes.pending(this.options.now(), agent)
    if (method !== NO_SIGN_IN) {
      this.begin(pending, true, method)
      return
    }
    this.claimShared(this.options.homes.place(pending, agent))
    void this.refresh().catch((error: unknown) => this.options.onError(error))
  }

  /**
   * A machine elsewhere (BTN-1568): its CLI folders not added (`availableGlobals`) are read for a sign-in every `everyMs`
   * and at once when one is added or forgotten, and the signed-in ones go into `view.globals`, so the hub offers "Use it"
   * for its account of the same e-mail instead of a new sign-in. The hub never reads its own hidden folders so.
   */
  offerGlobals(everyMs: number): void {
    this.globalsEvery = everyMs
    this.globalsAt = undefined
  }

  /** True when the signed-in folders not added changed. */
  private async checkGlobals(): Promise<boolean> {
    if (this.globalsEvery === undefined) return false
    const homes = this.options.homes.availableGlobals()
    const seen = homes.map((home) => home.key).join()
    const now = this.options.now().getTime()
    if (seen === this.globalsSeen && this.globalsAt !== undefined && now - this.globalsAt < this.globalsEvery) return false
    this.globalsAt = now
    this.globalsSeen = seen
    const absent = this.options.missing()
    const found = await Promise.all(homes.filter((home) => !absent.includes(home.agent)).map(async (home): Promise<GlobalSignIn[]> => {
      // An agent this installation does not run (left out of `AGENTS`) has no adapter: its folder offers nothing.
      const status = await this.options.agentOf(home)?.authStatus(home).catch(() => null)
      return status?.loggedIn === true && status.email !== null ? [{ key: home.key, agent: home.agent, email: status.email }] : []
    }))
    const next = found.flat()
    const changed = JSON.stringify(next) !== JSON.stringify(this.globals)
    this.globals = next
    return changed
  }

  async discoverGlobal(agent: string): Promise<void> {
    this.globalCheck = { agent, account: null }
    const home = this.options.homes.availableGlobals().find((each) => each.agent === agent)
    if (home !== undefined && !this.options.missing().includes(agent)) {
      const status = await this.options.agentOf(home).authStatus(home)
      if (status.loggedIn) this.globalCheck = { agent, account: { key: home.key, status } }
    }
    this.options.onChange()
  }

  /**
   * The setup's check (BTN-1939): every hidden global folder of an installed agent is read for a sign-in once, without
   * polling its limits, and the signed-in ones go into `view.cliSignIns`, so Quick can take the one it finds.
   */
  async discoverGlobals(): Promise<void> {
    const absent = this.options.missing()
    const homes = this.options.homes.availableGlobals().filter((home) => !absent.includes(home.agent))
    const found = await Promise.all(homes.map(async (home) => {
      const status = await this.options.agentOf(home)?.authStatus(home).catch(() => null)
      return status?.loggedIn === true ? [{ key: home.key, agent: home.agent, status }] : []
    }))
    this.cliSignIns = found.flat()
    this.options.onChange()
  }

  async useGlobal(agent: string): Promise<void> {
    this.requireIdle()
    await this.discoverGlobal(agent)
    const candidate = this.globalCheck?.account
    if (candidate === null || candidate === undefined) throw fail('account.unknown', { key: agent })
    const refused = secondFreeProblem(this.view.accounts, agent, candidate.status)
    if (refused !== undefined) throw new NoticeError(refused)
    const home = this.options.homes.availableGlobals().find((each) => each.key === candidate.key)!
    const shared = takesShared(this.options.pool(), this.options.homes.list(), home.agent)
    await this.options.homes.register(home)
    if (shared) this.options.makeShared(home.agent, home.key)
    this.globalCheck = undefined
    this.cliSignIns = this.cliSignIns?.filter((each) => each.key !== home.key)
    await this.refresh()
  }

  async addApiKey(name: string, key: string, agent: string, provider?: string): Promise<void> {
    if (provider !== undefined && (agent !== 'opencode' || provider !== 'opencode-go')) throw fail('request.required', { field: 'provider' })
    const value = assertApiKey(key, agent)
    const verdict = await this.accepted(agent, value, provider === 'opencode-go')
    const home = this.options.homes.addApiKey(name, value, agent, provider)
    this.noteKey(home.key, verdict)
    this.options.name(home.key, name)
    this.claimShared(home)
    await this.refresh()
  }

  /** Reads the AWS profiles of the service's user for the cloud form; the page gets them in `view.aws`. */
  readAws(): void {
    this.aws = this.options.awsProfiles()
    this.options.onChange()
  }

  /** Reads the Google Cloud credentials of the service's user for the Vertex form, into `view.gcloud` (BTN-823). */
  readGcloud(): void {
    this.gcloud = this.options.gcloud()
    this.options.onChange()
  }

  /** Reads the Azure sign-in of the service's user for the Foundry form's Entra ID way, into `view.azure` (BTN-824). */
  readAzure(): void {
    this.azure = this.options.azure()
    this.options.onChange()
  }

  /**
   * A cloud account (BTN-822): the folder is made, one short turn runs on it, and a refusal removes it again with the
   * cloud's own reason (`cloudErrorNotice`), so no account is added that cannot run a session.
   */
  async addCloud(name: string, connection: CloudConnection): Promise<void> {
    const home = this.options.homes.addCloud(name, connection)
    let model: string | null
    try {
      model = (await this.options.checkCloud(home)).model
    } catch (reason) {
      await this.options.homes.remove(home)
      const text = reason instanceof Error ? reason.message : String(reason)
      const known = cloudErrorNotice(text, this.options.whose(), connection.cloud)
      throw known === undefined ? fail('account.cloudCheckFailed', { reason: text.slice(0, 500) }) : new NoticeError(known)
    }
    this.checkedModels.set(home.key, model)
    this.options.name(home.key, name)
    this.claimShared(home)
    await this.refresh()
  }

  /** A subscription account on a long token of `claude setup-token`, checked by one short turn (`addTokenAccount`). */
  async addLongToken(name: string, token: string, sameAs?: string | null, account?: TokenAccountOf | null): Promise<void> {
    const home = await addTokenAccount(this.tokens, name, token, sameAs, account)
    this.options.name(home.key, name)
    this.claimShared(home)
    await this.refresh()
  }

  /**
   * The key a folder keeps itself, for the hub to hand to another machine (EKR-155): only as the link's answer, never
   * shown or logged. A folder of the agent's own, or one keeping no key, has none to give.
   */
  async readApiKey(key: string): Promise<string> {
    const home = this.options.homes.find(key)
    if (home === undefined) throw fail('account.unknown', { key })
    const held = home.global ? null : this.options.homes.apiKeyOf(home)
    if (held === null) throw fail('account.keyNotHeld', { agent: home.agent })
    return held
  }

  /**
   * A new key in the folder of an API account (BTN-418): its name, roles and pools stay. Checked as a new account's key
   * is, and refused when the account's organization is known and the key's is another one. Running sessions go on with
   * the key they started with; new ones read the new one.
   */
  async replaceApiKey(key: string, value: string): Promise<void> {
    const home = this.options.homes.find(key)
    if (home === undefined) throw fail('account.unknown', { key })
    if (this.options.homes.longTokenOf(home) !== null) {
      await replaceToken(this.tokens, home, value)
      return this.refresh()
    }
    const next = this.options.homes.replacement(home, value)
    const verdict = await this.accepted(home.agent, next, home.agent === 'opencode' && consoleKey(readAuth(home.dir)) !== null)
    const known = this.options.organizations.of(key)
    if (known !== undefined && verdict.organization !== undefined && verdict.organization !== known) {
      throw fail('account.keyOtherOrganization', { agent: home.agent })
    }
    if ((await this.options.agentOf(home).replaceKey?.(home, next)) !== true) this.options.homes.replaceApiKey(home, next)
    this.noteKey(key, verdict)
    await this.refresh()
  }

  /** The provider's verdict on a key it takes; a refusal or no answer is thrown. */
  private async accepted(agent: string, key: string, go = false): Promise<KeyVerdict & { state: 'ok' }> {
    if (go) {
      const verdict = await checkGoKey(key, 15_000)
      if (verdict.state === 'rejected') throw fail('account.goKeyRejected', {})
      if (verdict.state === 'unknown') throw fail('account.goKeyUnchecked', { reason: verdict.reason })
      return verdict
    }
    const verdict = await this.options.checkKey(agent, key)
    const provider = keyProvider(agent, key)
    if (verdict.state === 'rejected') throw fail(REJECTED[provider], {})
    if (verdict.state === 'unknown') throw fail(UNCHECKED[provider], { reason: verdict.reason })
    if (verdict.management === true) throw fail('account.openRouterManagementKey', {})
    return verdict
  }

  /** True when the verdict or the key's limit changed. */
  private noteKey(key: string, verdict: KeyVerdict): boolean {
    const changed = this.keys.note(key, verdict, this.options.now())
    if (verdict.state === 'ok' && verdict.organization !== undefined && verdict.organization !== this.options.organizations.of(key)) {
      this.options.organizations.note(key, verdict.organization)
    }
    return changed
  }

  /** `method` — the way of an agent with several (`SIGN_INS`); unsaid, the one the folder's own sign-in tells. */
  renew(key: string, method?: string): void {
    this.requireIdle()
    const home = this.options.homes.find(key)
    if (home === undefined) throw fail('account.unknown', { key })
    const status = this.known.find((entry) => entry.home.key === key)?.status ?? null
    const target = { key, needsLogin: this.needsLogin(key), status }
    const blocked = key === this.options.active() ? renewBlock({ active: key, accounts: [target], loginBlock: this.options.loginBlock() }, key) : null
    if (blocked !== null) throw new NoticeError(loginBlockNotice(blocked))
    const identity = identityOf(status, this.options.signedInAs?.(key)?.last ?? null)
    const own = identity === undefined ? undefined : { identity, copy: this.options.homes.copySignIn(home) }
    // `??`: an unsaid method comes over the link as null.
    const way = method ?? (home.agent === OPENCODE ? openCodeWayOf(status) : undefined)
    this.begin(home, false, way, own, this.options.homes.renewal(home, this.options.now()))
  }

  switchTo(key: string): void {
    const problem = switchProblem(this.view, key)
    if (problem !== undefined) throw new NoticeError(problem)
    this.options.activate(key)
  }

  async switchApp(app: string, key: string): Promise<void> {
    await this.options.apps.refresh()
    const problem = appSwitchProblem(this.view, app, key)
    if (problem !== undefined) throw new NoticeError(problem)
    const home = this.options.homes.find(key)!
    await this.options.prepare(home)
    this.options.apps.point(app as AppId, home)
    await this.options.apps.refresh()
  }

  async remove(key: string): Promise<void> {
    const problem = removeProblem(this.view, key)
    if (problem !== undefined) throw new NoticeError(problem)
    if (!this.options.sessionsKnown() || this.options.sessionsIn(key).length > 0) {
      this.options.markRemoving(key, true)
      this.options.onChange()
      return
    }
    await this.drop(key)
    await this.refresh()
  }

  keep(key: string): void {
    if (!this.options.removing(key)) throw fail('account.notRemoving', { key })
    this.options.markRemoving(key, false)
    this.options.onChange()
  }

  private settingsOf(home: AccountHome): Pick<AccountEntry, 'settingsEdits' | 'ownSettings'> {
    const settings = this.options.settings
    if (settings === undefined || home.global || home.agent !== CLAUDE) return {}
    const edits = settings.changes(home)
    const own = settings.own(home.key)
    return { ...(edits.length > 0 && { settingsEdits: edits }), ...(own.length > 0 && { ownSettings: own }) }
  }

  /** An edit right in the folder's `settings.json`: made shared, kept as the account's own or dropped, then transferred. */
  async resolveSettingsEdit(key: string, settings: string | readonly string[], choice: EditChoice): Promise<void> {
    const home = this.claudeHome(key)
    this.options.settings?.resolve(home, settings, choice)
    await this.options.prepare(home)
    this.options.onChange()
  }

  /** Remote Control for the account's next sessions (EKR-148); the live ones stay as they are (invariant 1). */
  async enableRemote(key: string): Promise<void> {
    const known = this.known.find((each) => each.home.key === key)
    if (known === undefined || !fullSignIn(known.home, known.status)) throw fail('account.remoteNoSignIn', { key })
    this.options.homes.enableRemote(known.home)
    await this.refresh()
  }

  /** A key of the account's own layer goes, and the global value comes back at once. */
  async dropOwnSetting(key: string, setting: string): Promise<void> {
    const home = this.claudeHome(key)
    this.options.settings?.dropOwn(home, setting)
    await this.options.prepare(home)
    this.options.onChange()
  }

  private claudeHome(key: string): AccountHome {
    const home = this.options.homes.find(key)
    if (home === undefined || home.global || home.agent !== CLAUDE) throw fail('account.unknown', { key })
    return home
  }

  /** Only the name the page shows: the folder and its key stay as they are; a blank name goes back to the default. */
  rename(key: string, name: string): void {
    if (this.options.homes.find(key) === undefined) throw fail('account.unknown', { key })
    this.options.name(key, name)
    this.options.onChange()
  }

  private async removeFinished(): Promise<void> {
    if (!this.options.sessionsKnown()) return
    const view = this.view
    for (const entry of view.accounts) {
      if (!entry.removing || entry.sessions.length > 0 || removeProblem(view, entry.key) !== undefined) continue
      try {
        await this.drop(entry.key)
      } catch (error) {
        this.options.onError(error)
      }
    }
  }

  /** Asks each API account's provider about its key once per `keyCheckMs`; true when a verdict or a key's limit changed. */
  private async checkKeys(known: Known[]): Promise<boolean> {
    const now = this.options.now()
    const due = known.filter(({ home, status }) => isApiKey(status) && this.keys.due(home.key, now))
    const changes = await Promise.all(
      due.map(async ({ home, openRouter }) => {
        const key = this.options.homes.apiKeyOf(home)
        if (key === null) return false
        const checked = this.options.checkKey(home.agent, key).then((verdict) => this.noteKey(home.key, verdict))
        const [noted, balance] = await Promise.all([checked, openRouter ? this.noteBalance(home.key) : false])
        return noted || balance
      }),
    )
    return changes.includes(true)
  }

  private async checkCredit(homes: AccountHome[]): Promise<void> {
    const now = this.options.now()
    await Promise.all(
      this.credit.due(now).map(async (account) => {
        const home = homes.find((each) => each.key === account)
        const key = home === undefined ? null : this.options.homes.apiKeyOf(home)
        if (home === undefined || key === null) return
        const verdict = await this.options.checkCredit(home.agent, key)
        if (verdict.state === 'unknown') this.options.onError(new Error(`credit check of ${account}: ${verdict.reason}`))
        this.credit.note(account, verdict, now)
      }),
    )
  }

  private async drop(key: string): Promise<void> {
    const home = this.options.homes.find(key)!
    const status = this.known.find((known) => known.home.key === key)?.status
    if (!home.global && status?.loggedIn === true && !paysPerToken(status) && this.longToken(home.key) === undefined) await this.options.agentOf(home).logout(home)
    await this.options.homes.remove(home)
    this.options.forget(key)
    this.keys.forget(key)
    this.credit.forget(key)
    this.checkedModels.delete(key)
    this.options.organizations.forget(key)
    this.options.managementKeys.forget(key)
    this.balances.delete(key)
    this.ownKeyRefused.delete(key)
  }

  code(code: string): void {
    if (this.running === undefined || this.running.finishing === true || this.current === null) throw fail('login.none', {})
    this.running.child.stdin.write(`${code}\n`)
    this.current = { ...this.current, codeSent: true }
    this.options.onChange()
  }

  cancel(): void {
    const running = this.running
    if (running !== undefined && running.finishing !== true && this.current !== null) this.logEnd('cancelled')
    this.running = undefined
    this.current = null
    if (running !== undefined) stopLogin(running.child)
    if (running?.adding) this.discard(running.home)
    if (running?.renewal !== undefined && running.exited !== true) this.discard(running.renewal)
    this.options.onChange()
  }

  private async check(home: AccountHome): Promise<Known> {
    const before = this.known.find((known) => known.home.key === home.key)
    // Read mid-sign-in, another account's e-mail would reach the ledger before `finish` refuses it (EKR-183).
    if (before !== undefined && this.running?.own !== undefined && this.running.finishing !== true && this.running.home.key === home.key) return before
    const apiKey = home.global ? null : this.options.homes.apiKeyOf(home)
    const keyHeld = apiKey !== null
    const openRouter = apiKey !== null && keyProvider(home.agent, apiKey) === 'openrouter'
    const consoleKind = home.agent === OPENCODE ? (consoleKey(readAuth(home.dir))?.provider ?? null) : null
    const heldKey = apiKey === null ? null : heldKeyOf(home.agent, apiKey, consoleKind, this.options.keySalt?.())
    const remote = home.agent === CLAUDE ? this.options.homes.remoteOn(home) : null
    const facts = { home, keyHeld, heldKey, openRouter, cloud: this.options.homes.cloudOf(home), longToken: this.options.homes.longTokenOf(home), remote }
    if (!(await this.options.online(home))) return { ...facts, status: before?.status ?? null, error: before?.error ?? null }
    try {
      const status = withIdentity(await this.options.agentOf(home).authStatus(home), home.key)
      this.cliGone.delete(home.key)
      return { ...facts, status, error: null }
    } catch (reason) {
      const ranBefore = before !== undefined && before.status !== null && before.error === null
      if (ranBefore && spawnMissing(reason) && !this.cliGone.has(home.key)) {
        this.cliGone.add(home.key)
        this.options.onError(reason)
        setTimeout(() => void this.refresh().catch((error: unknown) => this.options.onError(error)), CLI_GONE_RETRY_MS).unref?.()
        return { ...facts, status: before.status, error: null }
      }
      this.cliGone.delete(home.key)
      const error = noticeOf(reason)
      if (!sameNotice(error, before?.error ?? null)) this.options.onError(reason)
      return { ...facts, status: before?.status ?? null, error }
    }
  }

  private requireIdle(): void {
    if (this.running !== undefined) throw fail('login.running', {})
  }

  private begin(home: AccountHome, adding: boolean, method?: string, own?: Running['own'], renewal?: AccountHome): void {
    const onLocalLink = (localUrl: string) => {
      if (this.running !== running || this.current === null) return
      this.current = { ...this.current, localUrl }
      this.options.onChange()
    }
    let child: Running['child']
    try {
      child = this.options.agentOf(home).login(renewal ?? home, method, onLocalLink)
    } catch (error) {
      if (renewal !== undefined) this.discard(renewal)
      throw error
    }
    const running: Running = { child, home, adding, ...(own !== undefined && { own }), ...(renewal !== undefined && { renewal }) }
    this.running = running
    this.output = ''
    this.screen = new TerminalScreen()
    const as = own?.identity.email ?? null
    this.current = {
      agent: home.agent,
      ...(method !== undefined && { method }),
      ...(as !== null && { as }),
      target: adding ? null : home.key,
      startedAt: this.options.now().toISOString(),
      urls: [],
      deviceCode: null,
      output: '',
      error: null,
      codeSent: false,
    }
    const timeout = setTimeout(() => {
      const minutes = Math.round(this.options.loginTimeoutMs / 60_000)
      if (this.running === running) this.logEnd(`timed out after ${minutes} min`)
      this.fail(running, notice('login.timeout', { minutes }))
      stopLogin(child)
    }, this.options.loginTimeoutMs)

    const reader = (decoder: StringDecoder) => (chunk: Buffer) => {
      if (this.running !== running || this.current === null) return
      const text = decoder.write(chunk)
      this.output = (this.output + text).slice(-MAX_OUTPUT_CHARS)
      this.screen.write(text)
      const urls = [...new Set([...this.current.urls, ...loginUrls(this.output)])]
      const deviceCode = loginCode(this.output) ?? this.current.deviceCode
      this.current = { ...this.current, urls, deviceCode, output: this.screen.text().trim().slice(-SHOWN_OUTPUT_CHARS) }
      this.options.onChange()
    }
    child.stdout.on('data', reader(new StringDecoder('utf8')))
    child.stderr.on('data', reader(new StringDecoder('utf8')))
    child.on('error', (error) => {
      clearTimeout(timeout)
      const absent = (error as NodeJS.ErrnoException).code === 'ENOENT'
      this.fail(running, absent ? missingNotice(home.agent) : notice('login.startFailed', {}, { detail: error.message }))
    })
    child.on('close', (code) => {
      clearTimeout(timeout)
      if (code === 0 && this.running === running) {
        running.exited = true
        void this.finish(running)
        return
      }
      const lastLine = this.screen.text().trim().split('\n').at(-1) ?? ''
      if (this.running === running) this.logEnd(`exited with code ${String(code)}`)
      this.fail(running, notice('login.exited', { code: String(code) }, { detail: lastLine }))
    })
    this.options.onChange()
  }

  private async finish(running: Running): Promise<void> {
    try {
      if (running.adding) {
        const agent = this.options.agentOf(running.home)
        const status = await agent.authStatus(running.home)
        const own = await this.folderOfAccount(running.home, status)
        const others = this.view.accounts.filter((entry) => entry.key !== own?.home.key)
        const refused = own?.signedOut === false ? notice('account.alreadyAdded', { account: own.name }) : secondFreeProblem(others, running.home.agent, status)
        if (refused !== undefined) {
          await agent.logout(running.home).catch((error: unknown) => this.options.onError(error))
          this.fail(running, refused)
          return
        }
        if (own !== undefined) {
          this.revive(running.home, own.home)
        } else {
          const home = this.options.homes.place(running.home, status.email ?? running.home.agent)
          if (fullSignIn(home, status)) this.options.homes.enableRemote(home)
          else this.options.homes.share(home)
          this.claimShared(home)
        }
      } else {
        if (running.own !== undefined && (await this.refusedOther(running, running.own))) return
        if (running.renewal !== undefined) this.options.homes.takeSignIn(running.renewal, running.home)
      }
    } catch (error) {
      running.adding = false
      this.fail(running, notice('login.setupFailed', { dir: running.home.dir }, { cause: noticeOf(error) }))
      return
    } finally {
      if (running.renewal !== undefined) this.discard(running.renewal)
    }
    // The window closes in the same change that brings the account, not seconds before it (EKR-180).
    const open = this.running === running
    if (open) {
      running.finishing = true
      running.adding = false
    }
    const changed = await this.reread()
    if (open && this.running === running) {
      this.running = undefined
      this.current = null
      this.options.onChange()
    } else if (changed) {
      this.options.onChange()
    }
  }

  /**
   * The folder that is already the account just signed in to (BTN-2567), Claude's and Codex's full sign-ins only: a
   * signed-out one first, to take the sign-in; else one that works. A signed-out global folder is neither, as the
   * apps share it and no sign-in is written there.
   */
  private async folderOfAccount(pending: AccountHome, status: AccountStatus): Promise<{ home: AccountHome; signedOut: boolean; name: string } | undefined> {
    if (pending.agent !== CLAUDE && pending.agent !== CODEX) return undefined
    const signed = { email: status.email, ...this.options.homes.accountMark(pending) }
    const found: { home: AccountHome; signedOut: boolean; name: string }[] = []
    for (const known of this.known) {
      const { home } = known
      if (home.agent !== pending.agent || !fullFolder(known)) continue
      const mark = this.markOf(known)
      const { email } = mark
      if (!sameAccountMark(mark, signed)) continue
      const now = (await this.check(home)).status
      const signedOut = needsLogin(now, this.options.homes.times(home), this.options.now())
      if (signedOut && home.global) continue
      found.push({ home, signedOut, name: this.options.nameOf(home.key) ?? email ?? home.key })
    }
    return found.find((each) => each.signedOut) ?? found[0]
  }

  /** The new sign-in moves into the account's signed-out folder; its name, roles, projects and history stay. */
  private revive(pending: AccountHome, home: AccountHome): void {
    try {
      this.options.homes.takeSignIn(pending, home)
    } finally {
      this.discard(pending)
    }
    if (this.options.removing(home.key)) this.options.markRemoving(home.key, false)
  }

  /**
   * Another account signed in to the folder (EKR-183): signed out, which also clears a Keychain item, and the folder's
   * own sign-in files put back as they were. Signed in in a `renewal` folder, the folder itself was never touched. An
   * agent that takes the sign-in back itself (`undoLogin`) is left to it, its failure included: signing the folder out
   * would drop the account's own sign-in, which no file brings back there.
   */
  private async refusedOther(running: Running, own: NonNullable<Running['own']>): Promise<boolean> {
    const agent = this.options.agentOf(running.home)
    const at = running.renewal ?? running.home
    const refused = otherSignIn(own.identity, await agent.authStatus(at))
    if (refused === undefined) return false
    if (!(await this.undone(agent, at))) {
      await agent.logout(at).catch((error: unknown) => this.options.onError(error))
      if (running.renewal === undefined) this.options.homes.putBackSignIn(own.copy)
    }
    if (this.running === running) this.logEnd(`refused: another account signed in, the folder ${running.renewal === undefined ? 'put back' : 'kept'}`)
    this.fail(running, refused)
    void this.refresh()
    return true
  }

  private async undone(agent: AccountAgent, home: AccountHome): Promise<boolean> {
    try {
      return (await agent.undoLogin?.(home)) === true
    } catch (error) {
      this.options.onError(error)
      return true
    }
  }

  private logEnd(ending: string): void {
    if (this.current !== null) this.options.log?.(loginLogLine(this.current, ending, this.output))
  }

  private fail(running: Running, error: Notice): void {
    if (this.running !== running || this.current === null) return
    this.running = undefined
    this.current = { ...this.current, error }
    if (running.adding) this.discard(running.home)
    if (running.renewal !== undefined) this.discard(running.renewal)
    this.options.onChange()
  }

  private claimShared(home: AccountHome): void {
    if (takesShared(this.options.pool(), this.options.homes.list(), home.agent)) this.options.makeShared(home.agent, home.key)
  }

  private discard(home: AccountHome): void {
    try {
      void this.options.homes.remove(home).catch((error: unknown) => this.options.onError(error))
    } catch (error) {
      this.options.onError(error)
    }
  }
}

/** A folder signed in, or to be, with the account's own full sign-in: not a key, a cloud or a long token. */
const fullFolder = ({ keyHeld, cloud, longToken }: Known): boolean => !keyHeld && cloud === null && longToken === null

/** A claude.ai sign-in, the only one Remote Control runs on: no key, no cloud, no long-lived token (EKR-148). */
function fullSignIn(home: AccountHome, status: AccountStatus | null): boolean {
  return home.agent === CLAUDE && status?.loggedIn === true && status.authMethod === 'claude.ai'
}

/** The CLI's binary was not there to spawn: `spawn <bin> ENOENT`, under any wrapping of the failure. */
function spawnMissing(error: unknown): boolean {
  for (let at = error; at instanceof Object; at = (at as { cause?: unknown }).cause) {
    const { code, syscall } = at as { code?: unknown; syscall?: unknown }
    if (code === 'ENOENT' && typeof syscall === 'string' && syscall.startsWith('spawn')) return true
  }
  return false
}
