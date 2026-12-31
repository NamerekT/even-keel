import type { AccountWatcherOptions, Known } from './watcher-options.js'
import { NO_SIGN_IN, SIGN_INS } from '../agent/providers.js'
import { fail, notice, NoticeError, noticeOf, sameNotice, type Notice } from '../notice/notice.js'
import { appSwitchProblem, type AppId } from './apps.js'
import { assertApiKey, keyProvider, type AccountHome } from './homes.js'
import { consoleKey, readAuth } from '../opencode/home.js'
import { OPENCODE } from '../opencode/name.js'
import { COPILOT } from '../copilot/name.js'
import { copilotOffText } from '../copilot/errors.js'
import { copilotOff, onlyCopilot } from '../opencode/support.js'
import { heldKeyOf } from './key-print.js'
import { PlanHolds } from './planHolds.js'
import type { KeyLimit } from './keycheck.js'
import { KeyWatch } from './key-watch.js'
import type { EditChoice } from './settingsLayer.js'
import { CLAUDE } from '../claude/name.js'
import type { AwsProfiles, AzureCredentials, CloudConnection, GcloudCredentials } from './cloud.js'
import { cloudErrorNotice } from './cloud-errors.js'
import { identityOf, sameAccountMark, type AccountMark } from './sign-in-check.js'
import { folderMark, type OwnFolders } from './own-folder.js'
import { fullFolder, fullSignIn, SignInRun } from './sign-in-run.js'
import { noteTokenRefused, tokenOver, type LongToken } from './longToken.js'
import { addTokenAccount, assertOnToken, intoFolder, newBesideShared, replaceToken, type TokenAccounts } from './tokenAccount.js'
import {
  isApiKey,
  loginBlockNotice,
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
  type AccountView,
  type CheckSpent,
  type GlobalSignIn,
  type TokenAccountOf,
  type TokenRequest,
  type TokenSpent,
} from './model.js'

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
  private readonly signIn: SignInRun
  private globalCheck: AccountView['globalCheck']
  private cliSignIns: AccountView['cliSignIns']
  /** `offerGlobals`: how often the CLI folders not added are read, when they were and which ones there were. */
  private globalsEvery: number | undefined
  private globalsAt: number | undefined
  private globalsSeen = ''
  private globals: GlobalSignIn[] = []
  /** The handovers of a signed-out shared folder already told (`succeeded`), while it stays listed. */
  private readonly handedOver = new Set<string>()
  private timer: NodeJS.Timeout | undefined
  private readonly money: KeyWatch
  private aws: AwsProfiles | undefined
  private gcloud: GcloudCredentials | undefined
  private azure: AzureCredentials | undefined
  /** The model each cloud account's check turn answered with, by folder key (BTN-822). */
  private readonly checkedModels = new Map<string, string | null>()
  /** Tokens kept while their account's limit was spent, by folder key (BTN-2677). */
  private readonly spentTokens = new Map<string, TokenSpent>()
  private batching = false
  private batched: AccountView | undefined

  private get folders(): OwnFolders {
    return { homes: this.options.homes, lastEmail: (key) => this.options.signedInAs?.(key)?.last ?? null, needsLogin: (key) => this.needsLogin(key) }
  }

  private get tokens(): TokenAccounts {
    const plan = (key: string) => this.known.find((known) => known.home.key === key)?.status?.subscriptionType ?? null
    return { ...this.folders, plan, check: this.options.checkCloud, now: this.options.now, ...(this.options.log !== undefined && { log: this.options.log }) }
  }

  constructor(private readonly options: AccountWatcherOptions) {
    this.money = new KeyWatch(options, (key) => this.known.find((known) => known.home.key === key)?.openRouter === true)
    this.signIn = new SignInRun(options, {
      known: () => this.known,
      accounts: () => this.view.accounts,
      markOf: (known) => this.markOf(known),
      check: (home) => this.check(home),
      claimShared: (home) => this.claimShared(home),
      refresh: () => this.refresh(),
      reread: () => this.reread(),
    })
  }

  private readonly plans = new PlanHolds()

  /** Readable by the limits watcher without constructing `view`, which itself asks for limits and usage. */
  needsLogin(key: string): boolean {
    const known = this.known.find((entry) => entry.home.key === key)
    if (known === undefined) return true
    if (known.longToken !== null && tokenOver(known.longToken, this.options.now())) return true
    return needsLogin(known.status, this.options.homes.times(known.home), this.options.now()) || (isApiKey(known.status) && this.money.rejected(key))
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

  /**
   * A Copilot folder's model list was read, or the read failed (BTN-2729): the CLI refuses it too while Copilot is off,
   * which holds the folder before any session, and its answer afterwards lets the folder go.
   */
  modelsRead(key: string, error?: Error): void {
    if (this.options.homes.find(key)?.agent !== COPILOT) return
    if (error !== undefined && copilotOffText(error.message)) this.planRefused(key, this.options.now().toISOString())
    if (this.plans.answered(key, error === undefined)) this.options.onChange()
  }

  /**
   * A session's request was refused as not signed in: on a long token the account needs a new one, as after a sign-out;
   * a key is checked at once rather than at the next hourly check (BTN-2719).
   */
  tokenRefused(key: string, at: string): void {
    const home = this.options.homes.find(key)
    if (home === undefined) return
    const noted = this.longToken(key) !== undefined && noteTokenRefused(home.dir, at)
    if (this.money.refused(key, at) || noted) void this.refresh()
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
    const accounts = this.known.map(({ home, status, error, keyHeld, heldKey, openRouter, cloud, longToken, remote, signInMethod }): AccountEntry => {
      const times = this.options.homes.times(home)
      const transport = this.options.transportOf(home, paysPerToken(status))
      const seen = this.options.signedInAs?.(home.key)
      const signedOut = this.needsLogin(home.key)
      const worksIn = this.worksIn(home.key)
      const terminalLogin = signedOut && !paysPerToken(status) ? this.options.agentOf(home).terminalLogin?.(home) : undefined
      const plan = this.plans.of(home.key, now, times.loginExpiresAt)
      // An OpenCode folder with another provider besides Copilot runs on that one: its Copilot's refusal holds nothing.
      const held = home.agent !== OPENCODE || onlyCopilot({ agent: home.agent, status }) ? plan : undefined
      const usage = this.options.usage(home.key)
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
        ...(signInMethod !== undefined && { signInMethod }),
        ...(remote === false && longToken === null && fullSignIn(home, status) && { remoteOff: true }),
        ...(this.checkedModels.has(home.key) && { checkedModel: this.checkedModels.get(home.key) ?? null }),
        ...(this.spentTokens.has(home.key) && { tokenSpent: this.spentTokens.get(home.key)! }),
        ...(transport !== null && { transport }),
        // A folder whose Copilot is off shows no numbers: the month's spend read by billing would pass for an allowance.
        limits: copilotOff({ agent: home.agent, status, usage, ...(held !== undefined && { planLapsed: held }) }) ? null : this.options.limits(home.key),
        usage,
        ...(this.options.limitsOutdated?.(home.key) === true && { limitsOutdated: true }),
        lastLimitAt: this.options.lastLimit?.(home.key) ?? null,
        spendingLimit: this.money.spendingLimit(home.key, now),
        ...(held !== undefined && { planLapsed: held }),
        ...(this.money.limit(home.key) !== null && { keyLimit: this.money.limit(home.key)! }),
        ...(openRouter && { managementKey: this.options.managementKeys.of(home.key) !== undefined }),
        ...(openRouter && this.money.balance(home.key) !== undefined && { balance: this.money.balance(home.key)! }),
      }
    })
    const move = this.options.openCodeMove?.view()
    return {
      active: this.options.active(),
      accounts,
      login: this.signIn.current,
      ...(move !== undefined && { openCodeMove: move }),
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
      ...(this.options.issuesToken?.() === true && { issuesToken: true as const }),
      ...(this.options.clis !== undefined && { clis: this.options.clis() }),
      ...(this.options.installer !== undefined && { installs: this.options.installer.commands(), install: this.options.installer.view() }),
    }
  }

  /** Runs the agent's official installer as the service's user; its output follows in `view().install` (BTN-1502). */
  installCli(agent: string): void {
    if (this.options.installer === undefined) throw fail('agent.installNone', { title: agent })
    this.options.installer.start(agent)
  }

  /** Moves this machine's own OpenCode 1.x to 2; its course follows in `view().openCodeMove` (BTN-2730). */
  moveOpenCode(): void {
    if (this.options.openCodeMove === undefined) throw fail('openCodeMove.none', {})
    this.options.openCodeMove.start()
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

  noteKeyLimit(key: string, limit: KeyLimit | null): void {
    this.money.noteKeyLimit(key, limit)
  }

  setManagementKey(key: string, value: string | null): Promise<void> {
    return this.money.setManagementKey(key, value)
  }

  readBalance(key: string): Promise<void> {
    return this.money.readBalance(key)
  }

  creditBackAfter(key: string, at: string, text?: string): string | null {
    return this.money.creditBackAfter(key, at, text)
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
    const keysChanged = await this.money.checkKeys(known)
    await this.money.checkCredit(homes)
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
    const mark = folderMark(this.folders, home)
    return { ...mark, email: status?.email ?? mark.email }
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
      if (to === undefined || (this.signIn.running?.home.key === home.key)) continue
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
    this.signIn.requireIdle()
    if (this.options.missing().includes(agent)) throw new NoticeError(missingNotice(agent))
    const known = SIGN_INS[agent]
    if (known !== undefined && (method === undefined || !known.includes(method))) throw fail('login.method', { method: method ?? '', known: [...known] })
    const pending = this.options.homes.pending(this.options.now(), agent)
    if (method !== NO_SIGN_IN) {
      this.signIn.begin(pending, true, method)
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
    this.signIn.requireIdle()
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
    const verdict = await this.money.accepted(agent, value, provider === 'opencode-go')
    const home = this.options.homes.addApiKey(name, value, agent, provider)
    this.money.noteKey(home.key, verdict)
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

  /** A long token of `claude setup-token`, into the account's own folder or a new one (`addTokenAccount`). */
  async addLongToken(name: string, token: string, sameAs?: string | null, account?: TokenAccountOf | null): Promise<void> {
    await this.takeToken(name, token, sameAs, account)
    await this.refresh()
  }

  /**
   * A Claude long token the CLI issues, driven from the page (BTN-2562): a sign-in under way, its token kept as
   * `addLongToken` keeps a pasted one, or with `replace` in the place of that folder's own.
   */
  issueToken({ name, sameAs, account, replace, asked }: TokenRequest): void {
    this.signIn.requireIdle()
    if (this.options.missing().includes(CLAUDE)) throw new NoticeError(missingNotice(CLAUDE))
    const replaced = replace == null ? undefined : this.options.homes.find(replace)
    if (replace != null) {
      if (replaced === undefined) throw fail('account.unknown', { key: replace })
      assertOnToken(this.options.homes, replaced)
    }
    const into = replaced?.key ?? intoFolder(this.tokens, sameAs, account)
    const goes = { into, ...(into === null && newBesideShared(this.tokens, sameAs, account) && { intoShared: true as const }) }
    const scratch = this.options.homes.pending(this.options.now(), CLAUDE)
    this.signIn.beginToken(scratch, replaced?.key ?? null, goes, asked, async (token, wanted, folder) => {
      if (replaced !== undefined) await this.takeReplacement(replaced, token, wanted)
      else await this.takeToken(name, token, folder ?? sameAs, account, wanted)
    })
  }

  /** The token refused as of an account already here goes into the folder that refusal named (BTN-2711). */
  keepRefusedToken(): void {
    this.signIn.keepRefused()
  }

  private async takeReplacement(home: AccountHome, token: string, wanted?: () => boolean): Promise<void> {
    this.noteSpent(home.key, await replaceToken(this.tokens, home, token, wanted))
  }

  private noteSpent(key: string, spent: CheckSpent | null): void {
    if (spent === null) this.spentTokens.delete(key)
    else this.spentTokens.set(key, { ...spent, at: this.options.now().toISOString() })
  }

  private async takeToken(name: string, token: string, sameAs?: string | null, account?: TokenAccountOf | null, wanted?: () => boolean): Promise<void> {
    const kept = await addTokenAccount(this.tokens, name, token, sameAs, account, wanted)
    if (kept === null) return
    const { home, made, spent } = kept
    this.noteSpent(home.key, spent)
    if (made) {
      this.options.name(home.key, name)
      this.claimShared(home)
    } else if (this.options.removing(home.key)) this.options.markRemoving(home.key, false)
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
      await this.takeReplacement(home, value)
      return this.refresh()
    }
    const next = this.options.homes.replacement(home, value)
    const verdict = await this.money.accepted(home.agent, next, home.agent === 'opencode' && consoleKey(readAuth(home.dir)) !== null)
    const known = this.options.organizations.of(key)
    if (known !== undefined && verdict.organization !== undefined && verdict.organization !== known) {
      throw fail('account.keyOtherOrganization', { agent: home.agent })
    }
    if ((await this.options.agentOf(home).replaceKey?.(home, next)) !== true) this.options.homes.replaceApiKey(home, next)
    this.money.noteKey(key, verdict)
    await this.refresh()
  }

  /**
   * A sign-in again in the account's folder. `method` — the way to take, else the folder's own (BTN-2601); refused when
   * the agent has several and neither names one. Through the link a left-out argument is null.
   */
  renew(key: string, method?: string | null): void {
    this.signIn.requireIdle()
    const home = this.options.homes.find(key)
    if (home === undefined) throw fail('account.unknown', { key })
    const ways = (SIGN_INS[home.agent] ?? []).filter((each) => each !== NO_SIGN_IN)
    const way = ways.length === 0 ? undefined : (method ?? this.options.agentOf(home).signInMethod?.(home))
    if (ways.length > 0 && (way === undefined || !ways.includes(way))) throw fail('login.method', { method: way ?? '', known: ways })
    const status = this.known.find((entry) => entry.home.key === key)?.status ?? null
    const target = { key, needsLogin: this.needsLogin(key), status }
    const blocked = key === this.options.active() ? renewBlock({ active: key, accounts: [target], loginBlock: this.options.loginBlock() }, key) : null
    if (blocked !== null) throw new NoticeError(loginBlockNotice(blocked))
    const identity = identityOf(status, this.markOf({ home, status } as Known).email)
    const own = identity === undefined ? undefined : { identity, copy: this.options.homes.copySignIn(home) }
    this.signIn.begin(home, false, way, own, this.options.homes.renewal(home, this.options.now()))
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

  private async drop(key: string): Promise<void> {
    const home = this.options.homes.find(key)!
    const status = this.known.find((known) => known.home.key === key)?.status
    // A token folder may hold a full sign-in under the token: that one is signed out, the token is only forgotten.
    const signsOut = this.longToken(home.key) === undefined || this.options.homes.holdsSignIn(home)
    if (!home.global && status?.loggedIn === true && !paysPerToken(status) && signsOut) await this.options.agentOf(home).logout(home)
    await this.options.homes.remove(home)
    this.options.forget(key)
    this.checkedModels.delete(key)
    this.spentTokens.delete(key)
    this.money.forget(key)
  }

  code(code: string): void {
    this.signIn.code(code)
  }

  cancel(): void {
    this.signIn.cancel()
  }

  private async check(home: AccountHome): Promise<Known> {
    const before = this.known.find((known) => known.home.key === home.key)
    // Read mid-sign-in, another account's e-mail would reach the ledger before `finish` refuses it (EKR-183).
    const running = this.signIn.running
    if (before !== undefined && running?.own !== undefined && running.finishing !== true && running.home.key === home.key) return before
    const apiKey = home.global ? null : this.options.homes.apiKeyOf(home)
    const keyHeld = apiKey !== null
    const openRouter = apiKey !== null && keyProvider(home.agent, apiKey) === 'openrouter'
    const consoleKind = home.agent === OPENCODE ? (consoleKey(readAuth(home.dir))?.provider ?? null) : null
    const heldKey = apiKey === null ? null : heldKeyOf(home.agent, apiKey, consoleKind, this.options.keySalt?.())
    const remote = home.agent === CLAUDE ? this.options.homes.remoteOn(home) : null
    const signInMethod = this.options.agentOf(home)?.signInMethod?.(home)
    const facts = { home, keyHeld, heldKey, openRouter, cloud: this.options.homes.cloudOf(home), longToken: this.options.homes.longTokenOf(home), remote, ...(signInMethod !== undefined && { signInMethod }) }
    if (!(await this.options.online(home))) return { ...facts, status: before?.status ?? null, error: before?.error ?? null }
    try {
      const told = withIdentity(await this.options.agentOf(home).authStatus(home), home.key)
      // The CLI names no account for a long token: the folder stays the one it was signed in as, so its sessions resume.
      const last = facts.longToken !== null && told.loggedIn && told.email === null ? this.options.signedInAs?.(home.key)?.last : undefined
      const status = last?.includes('@') === true ? { ...told, email: last } : told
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

  private claimShared(home: AccountHome): void {
    if (takesShared(this.options.pool(), this.options.homes.list(), home.agent)) this.options.makeShared(home.agent, home.key)
  }
}

/** The CLI's binary was not there to spawn: `spawn <bin> ENOENT`, under any wrapping of the failure. */
function spawnMissing(error: unknown): boolean {
  for (let at = error; at instanceof Object; at = (at as { cause?: unknown }).cause) {
    const { code, syscall } = at as { code?: unknown; syscall?: unknown }
    if (code === 'ENOENT' && typeof syscall === 'string' && syscall.startsWith('spawn')) return true
  }
  return false
}
