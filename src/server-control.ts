import type { AccessControl } from './access/routes.js'
import type { CloudConnection } from './account/cloud.js'
import type { TokenAccountOf, TokenRequest } from './account/model.js'
import type { EditChoice } from './account/settingsLayer.js'
import type { ModelList } from './agent/contract.js'
import type { BadgeCheck } from './badge/check.js'
import type { BadgeSettings } from './badge/model.js'
import type { ConsentAnswer } from './browser/consents.js'
import type { FeedCut } from './sessions/feed-cut.js'
import type { BuiltinControl } from './builtin/control.js'
import type { BuiltinExports } from './builtin/export.js'
import type { BuiltinImports } from './builtin/import.js'
import type { CheckReport } from './chain/checkreports.js'
import type { StatusMoves } from './chain/moves.js'
import type { ChainRules } from './chain/rules.js'
import type { StopPlace } from './chain/stops.js'
import type { EventHub } from './events.js'
import type { GuardSettings } from './guard.js'
import type { Invite } from './link/hub.js'
import type { AddressChoice, MachineView } from './service/machine-network.js'
import type { MachineCard, MachinePage, ProjectPool } from './link/view.js'
import type { JoinRequest } from './jobs/model.js'
import type { ConnectRequest } from './service/machine-pool.js'
import type { HotkeyBindings } from './hotkeys.js'
import type { Language } from './language.js'
import type { NoticeKind } from './notice/kinds.js'
import type { LaunchProfilesControl } from './service/launch-profiles.js'
import type { StateDbControl } from './service/state-db.js'
import type { ProfilesControl } from './profiles/routes.js'
import type { RepoBranches } from './projects/branch.js'
import type { HeldRule, RuleFile, RuleFilePatch, RuleRef } from './projects/ruleFiles.js'
import type { UnshownPages } from './browser/unshown.js'
import type { ApprovalDecision } from './sessions/approvals.js'
import type { CallIo, CallIoQuery } from './sessions/callIo.js'
import type { Check } from './sessions/checks.js'
import type { TestRunGuard } from './sessions/test-run-guard.js'
import type { MailEvent } from './sessions/mail.js'
import type { ProtectionGroup } from './sessions/protection.js'
import type { MailReceipt } from './sessions/mailHandouts.js'
import type { HookMail } from './sessions/mailRelay.js'
import type { ChangelogOp, ChangelogView, FeedDraft, ProjectCheck, ProjectDraft, ProjectForm, ProjectTrust, SharedForm, Standard } from './state.js'
import type { Calibration } from './stats/calibration.js'
import type { CheckpointThreshold, SessionCheckpoint } from './stats/checkpoint.js'
import type { TallyServerDraft } from './stats/connect.js'
import type { TallyMode } from './stats/mode.js'
import type { AccountSpend, AccountTokens, PeriodQuery, StatsAnswer, StatsFilter, StatsHistory, StatsPeriod, StatsTaskDetail } from './stats/model.js'
import type { CompareQuery, RuleDiffFile, RulesQuery, StatsCompare, StatsRules } from './stats/rules.js'
import type { StatsSteps } from './stats/steps.js'
import type { NotifyControl } from './notify/control.js'
import type { ReportsControl } from './reports/control.js'
import type { LeakFile, LeakFileQuery, LeakGrowth } from './leaks/file-model.js'
import type { LeakApplyItem, LeakInside, LeakInsideQuery, LeakNormKey, LeaksInventory, LeaksQuery, LoadKind, StatsLeaks } from './stats/leaks.js'
import type { TaskCard } from './tracker/card.js'
import type { LabelChange } from './tracker/labels.js'
import type { Task, TaskStatus } from './tracker/model.js'
import type { TaskSearch } from './tracker/search.js'
import type { TaskFile, TrackerVocabulary } from './tracker/source.js'

export interface StatsSource {
  history(filter: StatsFilter): Promise<StatsAnswer<StatsHistory>>
  period(query: PeriodQuery): Promise<StatsAnswer<StatsPeriod>>
  steps(query: PeriodQuery): Promise<StatsAnswer<StatsSteps>>
  leaks(query: LeaksQuery): Promise<StatsAnswer<StatsLeaks>>
  leakInside(query: LeakInsideQuery): Promise<StatsAnswer<LeakInside>>
  task(task: string): Promise<StatsAnswer<StatsTaskDetail>>
  calibration(project: string, task: string | null): Promise<StatsAnswer<Calibration>>
  /** The agent's active seconds by task over all its turns, as the Time column of `/stats`; a task with no session is left out. */
  activeTimes(tasks: string[]): Promise<StatsAnswer<Record<string, number>>>
  checkpoints(): Promise<StatsAnswer<CheckpointThreshold[]>>
  spend(tz: string): Promise<StatsAnswer<Record<string, AccountSpend>>>
  tokens(tz: string): Promise<StatsAnswer<Record<string, AccountTokens>>>
  rules(query: RulesQuery): Promise<StatsAnswer<StatsRules>>
  ruleDiff(ids: string[]): Promise<StatsAnswer<RuleDiffFile[]>>
  compare(query: CompareQuery): Promise<StatsAnswer<StatsCompare>>
}

export interface ChainControl {
  start(project: string): Promise<void>
  resume(project: string): void | Promise<void>
  stop(project: string): void
  /** "Stop after this task": on — the chain stops once its current task is done and cleaned up instead of taking the next. */
  stopAfter(project: string, on: boolean): void
  dequeue(project: string): void
  /** `stops` — the stop blocks the drop moved along (BTN-980). */
  reorder(project: string, order: string[], stops?: (Omit<StopPlace, 'until'> & { id: string })[]): void
  /** A stop block of the chain (BTN-980): put, moved, timed anew (`null` — a plain one) or taken away. */
  addStop(project: string, place: StopPlace): string
  moveStop(project: string, id: string, place: Omit<StopPlace, 'until'>): void
  timeStop(project: string, id: string, until: string | null): void
  removeStop(project: string, id: string): void
  requeue(order: string[], folders?: import('./projects/folders.js').ProjectFolder[]): void
  skip(project: string, task: string): void
  unskip(project: string, task: string): void
  restart(project: string, task: string, confirmed?: import('./sessions/silence.js').SilentRestart): void
  dismiss(project: string, task: string): void
  /** "Accept as answer" (BTN-885): the last message of the task's session `sessionId` goes on it as a comment, the task to Done. */
  accept(project: string, task: string, sessionId: string): Promise<void>
  /** "Close without pushing" (BTN-1582): the task whose landing waits for the remote goes to Done, the next sync pushes. */
  closeUnpushed(project: string, task: string): Promise<void>
  /** "Reassign" (BTN-1270): the task of a machine gone moves to another machine, from its pushed branch. */
  reassign(project: string, task: string): Promise<void>
  setUnattended(on: boolean): void
  setTrimTools(on: boolean): void
}

/**
 * What an `AccountControl` member that answers nothing returns: the hub's own account folders answer at once, while a
 * machine's through the link (`remoteServices`) answer with the command's promise, which rejects with the machine's
 * refusal. A caller awaits it, or returns it to a route that does (BTN-2014).
 */
export type Done = void | Promise<void>

/**
 * Whose a long token pasted for a machine elsewhere is (BTN-2561): the hub's folder `account` or the machine's own
 * `folder`; neither tells one — no one's, and `name` names the new folder.
 */
export interface MachineTokenOwner {
  account?: string
  folder?: string
  name?: string
}

export interface AccountControl {
  discoverGlobal(agent: string): Promise<void>
  /** The setup's check of every hidden global folder at once (BTN-1939). */
  discoverGlobals(): Promise<void>
  useGlobal(agent: string): Promise<void>
  /** `method` — the agent's way to sign in, for an agent with several (`Agent.login`). */
  add(agent: string, method?: string): Done
  /** An account of the agent paying from a key: Anthropic's for Claude, OpenAI's for Codex, either for OpenCode. */
  addApiKey(name: string, key: string, agent: string, provider?: string): Promise<void>
  /** A Claude account on a cloud, checked by one short turn before it is kept (BTN-822). */
  addCloud(name: string, connection: CloudConnection): Promise<void>
  /**
   * A Claude subscription account on a long token of `claude setup-token`, checked by one short turn (BTN-1005);
   * `account` — the hub's account a machine's token is of (BTN-1002). Through the link a left-out argument is null.
   */
  addLongToken(name: string, token: string, sameAs?: string | null, account?: TokenAccountOf | null): Promise<void>
  /** The same token issued by the CLI here, as a sign-in under way: `code` and `cancel` are its too (BTN-2562). */
  issueToken(request: TokenRequest): Done
  /** The issued token refused as of an account already here, into that account's folder (BTN-2711). */
  keepRefusedToken(): Done
  /** The AWS profiles of the service's user into `AccountView.aws`, for the cloud form. */
  readAws(): Done
  /** The Google Cloud credentials of the service's user into `AccountView.gcloud`, for the Vertex form (BTN-823). */
  readGcloud(): Done
  /** The Azure sign-in of the service's user into `AccountView.azure`, for the Foundry form (BTN-824). */
  readAzure(): Done
  /** A new key in the folder of an API account, its name, roles and pools kept (BTN-418). */
  replaceApiKey(account: string, key: string): Promise<void>
  /** The key the folder keeps itself, for another machine through the hub (EKR-155); no page route reads it. */
  readApiKey(account: string): Promise<string>
  /** An OpenRouter account's management key for its balance, checked first; null removes it (BTN-868). */
  setManagementKey(account: string, key: string | null): Promise<void>
  /** A sign-in again in the folder; `method` — the way, else the folder's own (BTN-2601). */
  renew(account: string, method?: string): Done
  switchTo(account: string): Done
  switchApp(app: string, account: string): Promise<void>
  remove(account: string): Promise<void>
  keep(account: string): Done
  /** The name the page shows for the account; blank — its default. */
  rename(account: string, name: string): Done
  /** A key changed right in a Claude folder's `settings.json` (BTN-901): made shared, kept as the account's own, or dropped. */
  resolveSettingsEdit(account: string, keys: string | readonly string[], choice: EditChoice): Promise<void>
  /** A key of the account's own settings layer goes; the global value comes back. */
  dropOwnSetting(account: string, key: string): Promise<void>
  /** Remote Control from the account's next session, for a claude.ai sign-in (EKR-148). */
  enableRemote(account: string): Promise<void>
  code(code: string): Done
  cancel(): Done
  /** The agent's official installer, run as the service's user (BTN-1502). */
  installCli(agent: string): Done
  /** The machine's own OpenCode 1.x moved to 2 (BTN-2730): only the request, the commands are the machine's own. */
  moveOpenCode(): Done
  /** The CLIs looked for and asked their version anew, for "Check again" on a machine elsewhere. */
  checkClis(): Promise<void>
  /** The copy the hub runs downloaded again, for "Try downloading again" on a machine elsewhere (BTN-2015). */
  copyAgain(agent: string): Done
}

export interface TaskControl {
  /** `undefined` — no connected tracker gives a card for the task. */
  card(task: string): Promise<TaskCard | undefined>
  /** `undefined` — no connected tracker gives the file, or the task has no such file. */
  file(task: string, file: string): Promise<TaskFile | undefined>
  /** "Into the chain": puts the missing required label on and moves the task out of the backlog status. */
  ready(task: string): Promise<void>
  /** "To the backlog": the mirror of `ready`, refused for a task with a live session. */
  unready(task: string): Promise<void>
  /** "Answer, into the chain" (BTN-2431): the answer as a comment, the question label off, then `ready`; repeated after a failure, it does what is left. */
  answer(task: string, text: string): Promise<void>
  relabel(task: string, change: LabelChange): Promise<void>
  /** What the task's sessions run on, kept by Even Keel (`TaskRuns`): the command's fields, checked here; nothing set — as its project says. */
  setRun(task: string, run: Record<string, unknown>): Promise<void>
  /** `milestone` is an id from the card's `milestones`; `null` — out of any. */
  moveMilestone(task: string, milestone: string | null): Promise<void>
  /** The keys among these that name a task of some project's tracker, open or closed: a chat's keys that open a card. */
  known(tasks: string[]): Promise<string[]>
  /**
   * The search bar's tasks beyond the page (BTN-2085): one request to each tracker of `project`, or of every project for
   * `null`; `descriptions` — the descriptions too (BTN-2096); `among` — only these tasks (BTN-2348).
   */
  search(text: string, project: string | null, descriptions?: boolean, among?: string[]): Promise<TaskSearch>
  /** Reads the project's tasks from its tracker now, out of turn. */
  refresh(project: string): Promise<void>
}

export interface AnswerRequest {
  project: string
  task: string
  sessionId: string
  /** The id of the question with options (`Ask`) answered; `null` — a reply to a turn that ended in plain text. */
  ask: string | null
  answers: Record<string, string>
  text: string
  files: { name: string; data: Uint8Array }[]
  /** "New session with this message": the reply starts a new session with the handoff instead of resuming (BTN-757). */
  renew: boolean
}

export interface SessionControl {
  answer(request: AnswerRequest): Promise<void>
  /** The chat's "Dismiss": the session's returned messages leave the chat window. */
  dismissMail(sessionId: string): void
  /** The chat's "Stop the command" (BTN-2129): the shell command of call `tool` ends, the session goes on. `title` — as the page shows it. */
  stopCommand(sessionId: string, tool: string, title: string): Promise<void>
  /** The sign-in card's "Sign in" (BTN-2024): the session waits for its folder's sign-in, then goes on. */
  signIn(sessionId: string): void
  /** The sign-in card's "Don't continue": the session is left as it is. */
  cancelSignIn(sessionId: string): void
  /** A new token or key went into the hub's account folder: the cards waiting for it go on (BTN-2600). */
  secretReplaced(account: string): void
}

export interface SettingsControl {
  /** Writes into the config file the project's settings that differ from `base`, the values the form started from. */
  save(project: string, form: ProjectForm, base: ProjectForm): void | Promise<void>
  /** Writes into the config file the shared settings that differ from `base`. */
  saveShared(form: SharedForm, base: SharedForm): void
  /**
   * What the wizard's draft comes to: the repository, the config with it, the tracker's answer, Claude Code's trust;
   * `tracker: false` — the page holds the tracker's answer, the tracker is not asked (BTN-737).
   */
  check(draft: ProjectDraft, options: { tracker: boolean }): Promise<ProjectCheck>
  /** Claude Code's trust in the project's checkout as the Claude account folder `account` (blank — the project's own) sees it. */
  trust(project: string, account: string | null): Promise<ProjectTrust>
  /**
   * The main checkout's branches for the main branch field; reading them notes a checkout moved by hand (BTN-754).
   * `null` — the hub has no folder of the project (BTN-2466).
   */
  branches(project: string): Promise<RepoBranches | null>
  /**
   * "Make it the main branch": the checkout's branch becomes the project's, git is not touched; of a `machine`
   * elsewhere, the branch its folder stands on is saved as a new one (BTN-1567).
   */
  adoptBranch(project: string, machine?: string): Promise<void>
  /** "Put the folder back": the main checkout, or the `machine` elsewhere's folder, goes onto the project's branch. */
  restoreBranch(project: string, machine?: string): Promise<void>
  /**
   * Starts the job that creates the wizard's project (BTN-1048): the folder, the clone or the first commit, the entry on
   * its main branch, the trust and the packages; the page follows it in `state.jobs`. A draft the check refuses starts none.
   */
  add(draft: ProjectDraft): void | Promise<void>
  /** Drops the project from the config; refuses while its chain, sessions or places still hold it. */
  remove(project: string): void
  /**
   * Turns git on for a project without git (BTN-884), only between its tasks; there is no way back (BTN-1063). The folder
   * made a repository on the project's branch, `slot` — how many slots its tasks take, 0 — a worktree each; work done in
   * a repository while git was off goes into one commit with `commit`, or refuses the switch (BTN-1054). `branch` — the
   * project's main branch becomes this one first: the branch of a repository its agent made (BTN-1025).
   */
  turnGitOn(project: string, options: { slot: number; commit: boolean; branch?: string }): Promise<void>
  /** What turning git on would commit as work done without git: `git status --porcelain` lines, none for a fresh repository. */
  gitChanges(project: string): Promise<{ files: string[] }>
  /** Adds an extra task feed to the project (BTN-66); refuses one the config would not parse. */
  addFeed(project: string, draft: FeedDraft): void
  /** Drops the project's feed; the archive keeps the closed tasks it gave. */
  removeFeed(project: string, feed: string): void
  /** `null` — the feed reads on its tracker's default profile; refused once the chain has started its tasks. */
  linkFeed(project: string, feed: string, profile: string | null): void
  /** The feed's own chain rule keys (BTN-553), all of them at once; refuses ones that clash with its profile's. */
  feedRules(project: string, feed: string, rules: Partial<ChainRules>): void
  /** A tracker profile's status moves (BTN-554), all at once; refuses a status its rules would not take. */
  profileMoves(id: string, moves: StatusMoves): Promise<void>
  /** A task source's own status moves: the project's main tracker with `feed` null, else the feed; checked the same way. */
  sourceMoves(project: string, feed: string | null, moves: StatusMoves): Promise<void>
  /** The project's own milestone order by label (BTN-792), all of it at once; an empty list goes back to the automatic order. */
  milestoneOrder(project: string, labels: string[]): void
  /** The project's README badge (BTN-917), all of it at once; `null` — none. Refuses a bad address or name. */
  badge(project: string, badge: BadgeSettings | null): void
  /** The project's own Leaks norms (BTN-2029) from the page's "Norms" modal; a norm left out stays, `null` — back to Even Keel's. */
  leakNorms(project: string, values: Partial<Record<LeakNormKey, number | null>>): void
  /** The "Connected but barely used" window's "Apply" (BTN-2032): checked whole before anything changes. */
  applyLeaks(project: string, items: LeakApplyItem[]): Promise<void>
  /** Project settings' "Return" of a postponed or kept item: it is judged again at once. */
  returnLeak(project: string, kind: LoadKind, name: string): Promise<void>
  /** The badge dialog's "Check" of a Worker's address and name with the push secret: a push, then a read of the picture. */
  checkBadge(project: string, url: string, slug: string): Promise<BadgeCheck>
  /** The toast's "Close": no toast for this version, a later one shows it again. */
  dismissUpdate(version: string): void
  /** A banner's "Got it" (BTN-759): its ids with the stamps of what they said; one comes back once its stamp changes. */
  dismissNotices(entries: Record<string, string>): void
  /** The hotkeys window (BTN-880): the browser's whole layout at once, only what differs from the defaults; empty — the defaults. */
  saveHotkeys(browser: string, bindings: HotkeyBindings): void
  /** "Don't show again" and the "Notices" switches: one kind, `project` `null` for Even Keel's; `shown` `null` — back to Even Keel's. */
  muteNotice(project: string | null, kind: NoticeKind, shown: boolean | null): void
  /** The switches of one rules file (BTN-2183): `project` `null` — Even Keel's; a field `null` — back to what the level inherits. */
  setRuleFile(project: string | null, rule: RuleRef, patch: RuleFilePatch): void
  /** The "Test" fold of the projects list (`home`) or the "Test projects" switch of /stats (BTN-1364): kept in the database, each its own. */
  showTests(page: 'home' | 'stats', on: boolean): void
  /** The toast's "Don't show again": no toasts about new versions until the switch on /settings. */
  muteUpdates(): void
  /** The update window's "Update" to the latest release (BTN-163): waits for the chains, then the update process takes over. */
  installUpdate(): Promise<void>
  /** Its "Revert" to the version the last update came from. */
  revertUpdate(): Promise<void>
  /** "Restart" where the build on disk is newer than the running service (BTN-2275): the wait of an update, the same code. */
  restartService(): Promise<void>
  /** "Close" on how the last update or revert ended. */
  closeUpdateResult(): void
  /**
   * The update process before it stops the service (BTN-1527): keep-warm pings every session whose cache would go cold
   * within `ms`, and the answer comes once the pings are answered.
   */
  warmAhead(ms: number): Promise<void>
}

/** The page's commands on packages (`src/packages/service.ts`); a project is named by its key. */
export interface PackagesControl {
  install(name: string): Promise<void>
  update(name: string): Promise<void>
  checkAll(): Promise<void>
  remove(name: string): void
  addMarketplace(): Promise<void>
  addPlugin(plugin: string, marketplace: string, project?: string): void
  addServer(name: string, entry: Record<string, unknown>, project?: string): void
  importRepo(project: string): void
  choose(project: string, name: string, choice: 'on' | 'off' | null): void
  setDefault(name: string, on: boolean): void
  setScripts(name: string, on: boolean): void
  setSetting(name: string, key: string, value: string | null, project?: string): void
  setKey(name: string, value: string): void
}

/** The `.env` credentials the page writes (`src/secrets/`): the page token alone, the stats classifier's together. */
export interface SecretsControl {
  set(name: string, value: string): void
  remove(name: string): void
  /** `null` removes the variable. */
  update(values: Record<string, string | null>): void
}

/** The secrets sessions ask for (BTN-2075): the chat's banner answers a request, the project settings keep the given ones. */
export interface AskedSecretsControl {
  /** `values` — the typed value of each field by its name; an empty or absent one declines that field. */
  give(id: string, values: Record<string, string>, forProject: boolean): Promise<void>
  decline(id: string): void
  replace(project: string, name: string, value: string): Promise<void>
  remove(project: string, name: string): Promise<void>
  /** The secret is no longer typed on the origin without a question (BTN-2210). */
  unbind(project: string, name: string, origin: string): Promise<void>
}

/** What the sessions' browsers wait for a person's yes to (BTN-2209): the chat's banner answers a card. */
export interface ConsentsControl {
  answer(id: string, answer: ConsentAnswer): Promise<void>
  /** The card's site joins the project's own ones, and the card has its yes (BTN-2448). */
  own(id: string): Promise<void>
  /** Takes the site off them again. */
  askAgain(project: string, site: string): void
}

/** Where Tally writes (BTN-247): the page's stats setup and the stats settings. */
export interface TallyControl {
  /** `server` checks the connection first; `null` fields — the ones `.env` has. */
  set(mode: TallyMode, server: TallyServerDraft | null): Promise<void>
}

export interface ServerDeps {
  /** The page's sign-in, `/api/auth/*` (BTN-1619); without it those routes answer 404. */
  access?: AccessControl
  /** Which project a request is about, for the check of a person's role in it (BTN-2299); without it only an owner passes there. */
  places?: import('./access/needs.js').Places
  cli?: { download(agent: string, source: 'checked' | 'latest'): void; system(agent: string): void; checked(agent: string): void; check(): Promise<void> }
  /** The Huly client installed on demand (BTN-666): "Retry" after a failed install. */
  hulyClient?: { install(): void }
  /** "Make a copy now" of the backup's settings (BTN-1083): refused while a copy runs. */
  backup?: { copyNow(): void }
  /** "Keep this" and "Take the other" of a global configuration conflict (BTN-1692): refused once it is settled or changed. */
  configConflicts?: { settleConfig(file: string, hash: string, take: 'kept' | 'other'): Promise<void> }
  /** The machines elsewhere (BTN-1242): their window is BTN-1056; without it the calls answer nothing. */
  machines?: {
    addresses(): AddressChoice[]
    /**
     * `address` — "Hub address for machines" as the window chose it, written before the string is issued; `color` —
     * the machine's colour picked with its name (BTN-1263); `proxied` — a hub behind a proxy that ends TLS, a string
     * without the fingerprint (BTN-1286).
     */
    invite(name: string, address?: string, color?: string, proxied?: boolean): Promise<Invite & { command: string }>
    revoke(machine: string): Promise<void>
    list(): Promise<MachineView[]>
    /** "Take the folder over" (BTN-1244), confirmed on the page: `owner` is the machine its refusal named; no `machine` — the own one. */
    takeOver(machine: string | undefined, project: string, owner: string): Promise<void>
    /** A sign-in on a machine elsewhere (BTN-1245): again in its folder `account` when it has one, else a new account. */
    login(machine: string, agent: string, account?: string, method?: string): Promise<void>
    /** Its CLI folder of `agent`, signed in but not added, made its account without a new sign-in (BTN-1568). */
    useGlobal(machine: string, agent: string): Promise<void>
    code(machine: string, code: string): Promise<void>
    cancel(machine: string): Promise<void>
    /** The agent's official installer on a machine elsewhere, run as its service's user (BTN-1502). */
    installCli(machine: string, agent: string): Promise<void>
    moveOpenCode(machine: string): Promise<void>
    checkClis(machine: string): Promise<void>
    /** Its own download of the copy the hub runs, again after it failed (BTN-2015). */
    copyAgain(machine: string, agent: string): Promise<void>
    /** A long token on a machine elsewhere (BTN-1002), tied to the claude.ai account `owner` tells, if it tells one. */
    token(machine: string, token: string, owner: MachineTokenOwner): Promise<void>
    /**
     * The long token the hub's folder `from` runs on, on a machine elsewhere (BTN-1501): the page never holds it.
     * `folder` — the machine's folder its refusal named (BTN-2711).
     */
    sharedToken(machine: string, from: string, folder?: string): Promise<void>
    /** The token the machine's CLI issued and the machine refused, into the folder the refusal named (BTN-2711). */
    tokenKeep(machine: string): Promise<void>
    /** A long token the machine's CLI issues (BTN-2562), for `owner` as `token`'s; `replace` — its `folder`'s own. */
    setupToken(machine: string, owner: MachineTokenOwner & { replace?: boolean }): Promise<void>
  }
  /** A machine elsewhere's accounts from its view (BTN-1584): remove, keep, VS Code, the name, Even Keel's account. */
  machineAccounts?: import('./service/machine-account-commands.js').MachineAccountCommands
  /** The machines asking to join by the address (BTN-1620): "Admit" answers the id of the machine it lets in. */
  machineRequests?: {
    admit(request: string): Promise<string>
    decline(request: string): void
  }
  /** The section "Machines" of a project's settings (BTN-1271): its pool, "Connect" as a job of steps, a machine turned on or off. */
  pool?: {
    view(project: string): Promise<ProjectPool>
    connect(project: string, request: ConnectRequest): Promise<void>
    enable(project: string, machine: string, enabled: boolean): Promise<void>
    /** A machine elsewhere's own values in the project (BTN-994). */
    settings(project: string, machine: string, values: import('./link/view.js').MachineProjectSettings): Promise<void>
    /** "Connect" of the window "Add a machine" (BTN-1263): the machine that joined into several projects, one job. */
    join(machine: string, requests: JoinRequest[]): Promise<void>
    /** What a folder on a machine elsewhere is to a project with the remote, before it is made (BTN-1297), or to a project made (BTN-1298). */
    probe(machine: string, folder: string, of: import('./service/machine-pool.js').ProbeOf): Promise<import('./machine/folder-check.js').FolderProbe>
    /** What the git server holds of the project, asked where its folder is (BTN-2726); `machine` — the one being connected. */
    source(project: string, machine: string): Promise<import('./link/view.js').GitSource>
    /** What an address typed for a project without a remote holds, asked from the machine of its folder (BTN-2726). */
    address(project: string, machine: string, url: string): Promise<import('./link/view.js').AddressState>
    /** `source` and `address` of a project the wizard has not made yet, asked from its main machine (BTN-2728). */
    draftSource(of: import('./service/machine-pool.js').DraftFolder): Promise<import('./link/view.js').GitSource>
    draftAddress(of: import('./service/machine-pool.js').DraftFolder, url: string): Promise<import('./link/view.js').AddressState>
    /** "Add remotes" of a project's clone already on a machine elsewhere (BTN-1806): the hub folder's remotes it lacks. */
    addRemotes(project: string, machine: string, folder: string): Promise<void>
    /** A machine elsewhere's launch level (BTN-2106), its own with no project, else the project's there; as the page sent it. */
    run(machine: string, project: string | null, level: Record<string, unknown>): Promise<void>
  }
  /** The page of one machine (BTN-1272): its view, its capacity (the own one's is `parallel`), its colour and git's name and e-mail there (BTN-1503). */
  machinePage?: {
    view(machine: string): Promise<MachinePage>
    capacity(machine: string, capacity: number): Promise<void>
    color(machine: string, color: string | null): Promise<void>
    gitIdentity(machine: string, name: string, email: string): Promise<void>
    /** The main one of a machine elsewhere's folders of projects, or one taken off its list (BTN-2126). */
    mainFolder(machine: string, folder: string): Promise<void>
    removeFolder(machine: string, folder: string): Promise<void>
    /** "Update" to the hub's build (BTN-1609). */
    update(machine: string): Promise<void>
    /** The card "Other projects' memory" (BTN-1648): the machine's whole list of folders bound to projects' memory. */
    memoryFolders(machine: string, folders: import('./link/view.js').MemoryFolderView[]): Promise<void>
    /** "Own configuration" (BTN-1745): the machine's `settings.json` and `CLAUDE.md` out of the sync, or back in. */
    ownConfig(machine: string, on: boolean): Promise<void>
  }
  /** The header's machines panel (BTN-1051): every machine with what only the hub knows of it. */
  machineCards?: () => Promise<MachineCard[]>
  /** The first run's Git step and the wizard's "Make it a repository" (BTN-731). */
  git?: { check(): Promise<void>; identity(name: string, email: string): Promise<void>; init(repo: string, branch: string): Promise<void> }
  /** The windows of step jobs (BTN-1048): "Retry" of a failed step, "Cancel", closing a finished one. */
  jobs?: { retry(id: string): void; cancel(id: string): Promise<void>; close(id: string): void }
  /** The demo on the first run (BTN-776): its project goes into the state's `demo`. */
  demo?: { start(language?: Language): Promise<unknown>; again(language?: Language): Promise<unknown>; remove(): Promise<void> }
  /**
   * Brings the hub's mirror of its machine up to date before a command or a query runs: they refuse by what the mirror
   * says of a session (`docs/machines/pool.md`, "The mirror"). Absent — nothing to catch up with. `whole` — a command: the
   * machine reads its facts anew even when its last read is fresh (BTN-1475).
   */
  catchUp?: (whole?: boolean) => Promise<void>
  hub: EventHub
  publicDir: string
  getState: () => unknown
  getTray: () => { language: Language | null; asking: number; paused: number }
  control: ChainControl
  account: AccountControl
  sessions: SessionControl
  settings: SettingsControl
  packages: PackagesControl
  secrets: SecretsControl
  askedSecrets: AskedSecretsControl
  consents: ConsentsControl
  /** The chat's hint of a local site (BTN-2225): a person saw it in the chat `place`, or closed it for good. */
  siteOffers?: { see(project: string, place: string): Promise<void>; close(project: string): Promise<void> }
  tally: TallyControl
  /** The "State database" settings (BTN-2163); a machine's page has none. */
  stateDb?: StateDbControl
  profiles: ProfilesControl
  /** The launch profiles (BTN-2104): their check, save and delete. */
  launchProfiles: LaunchProfilesControl
  /** The page's commands on the built-in tracker's tasks (BTN-767); without it they are refused. */
  builtin?: BuiltinControl
  /** The copy of a built-in project's tasks into another tracker (BTN-1073) and the switch to it (BTN-1074); without it they are refused. */
  builtinExports?: Pick<BuiltinExports, 'plan' | 'start' | 'state' | 'switch' | 'retry' | 'transfers' | 'transfer'>
  /** The import of a project's whole history into the built-in tracker and the switch to it (BTN-1405); without it they are refused. */
  builtinImports?: Pick<BuiltinImports, 'plan' | 'stopPlan' | 'start' | 'state' | 'switch'>
  /** The project chats (BTN-1230); without them their calls are refused. */
  chats?: import('./chats/chats.js').ProjectChats
  /**
   * The `/` menu's entries a Claude or Codex session (`agent`, BTN-1737; absent — Claude) expands itself (BTN-1695);
   * `task` null — a project chat's, `chat` its id for its own choice of packages (BTN-1716). Without it, none.
   */
  chatMenu?: (project: string, task: string | null, chat: string | null, agent?: string) => Promise<import('./sessions/commands.js').MenuEntry[]>
  /** Settings → Dictation (BTN-2379); without it `dictation/setup` is refused and no models are listed. */
  dictationSetup?: import('./server-dictation.js').DictationSetupRoutes
  /** The chat microphone's recordings to text through a model (BTN-1391); without it `dictation/transcribe` is refused. */
  dictation?: Pick<import('./dictation/transcribe.js').Dictation, 'transcribe'>
  /** Dictation whose words come as they are said (BTN-1532); without it its routes are refused. */
  dictationLive?: import('./server-dictation.js').LiveDictationRoutes
  launches: () => unknown
  /**
   * What the state leaves out (BTN-1256): the whole event log, a task's every run and session, and a page of the
   * project's closed tasks past `after` (BTN-1445), paged until `focus` is among them where one is given, and the open
   * tasks the rules keep out of both the chain and the backlog (BTN-1428).
   */
  history?: {
    events(): unknown
    task(task: string): unknown
    archive?(project: string, after: string | null, focus?: string): Promise<unknown>
    /** Those of these tasks, ones that left the state, that are the chain's archive's (BTN-2111). */
    archiveHas?(project: string, ids: string[]): Promise<Task[]>
    outside?(project: string): Promise<unknown>
    /** The closed ones an excluding label or a left-out milestone kept out, past `after` (BTN-1673). */
    outsideArchive?(project: string, after: string | null): Promise<unknown>
  }
  /** This read and the five below let go of the machine once `signal` says that the browser closed the request (EKR-237). */
  sessionRecord: (sessionId: string, signal?: AbortSignal) => Promise<unknown>
  /** Lines of the whole transcript from index `after` on, and its last turn; `cut` — a part by its compactions (BTN-1920). */
  transcript: (sessionId: string, after: number, cut?: FeedCut, signal?: AbortSignal) => Promise<unknown>
  /** Picture `index` of the result of call `tool` in the session's transcript; `undefined` — none. */
  transcriptImage: (sessionId: string, tool: string, index: number, signal?: AbortSignal) => Promise<TaskFile | undefined>
  /** The arguments and output of call `tool` for the chat's opened call (BTN-2079); `undefined` — no such call. */
  callIo: (sessionId: string, tool: string, query: CallIoQuery, signal?: AbortSignal) => Promise<CallIo | undefined>
  /** The live pictures of the sessions' tabs and a person's input into them (BTN-2208, `docs/browser/live.md`); without it their routes answer 404. */
  tabs?: import('./server-tab.js').TabRoutes
  /** The desktop apps and the sessions' tabs in them (BTN-2365, `docs/browser/app.md`); without it their routes answer 404. */
  apps?: import('./server-app.js').AppRoutes
  /** A file the user sent the session, by its name; `undefined` — the transcript names no such file or it is gone. */
  inboxFile: (sessionId: string, name: string, signal?: AbortSignal) => Promise<TaskFile | undefined>
  /** File `index` the session sent the user by call `tool` (`SendUserFile`); `undefined` — no such file, outside its folders, or gone. */
  sharedFile: (sessionId: string, tool: string, index: number, signal?: AbortSignal) => Promise<TaskFile | undefined>
  /** For the agent-bridge hook; `undefined` for a session the chain did not start. */
  checkpoint: (sessionId: string) => Promise<SessionCheckpoint | undefined>
  /** For the checkpoint mark hook: the note the turn wrote near its end (`noteWritten`), `null` — none; `undefined` as above. */
  handoffNote: (sessionId: string) => Promise<string | null | undefined>
  /**
   * For the shell hook (BTN-2423): the full test run the session already has in the background, when `command` in `cwd`
   * would begin the same one beside it; `null` — none, not known for sure, or a session of another machine.
   */
  testRun?: TestRunGuard
  /** For the `browser` package's hook (BTN-2574): of the files a chat's message names, those `tab_open` takes and no tab shows; empty for a session of another machine. */
  unshownPages?: UnshownPages
  /**
   * For the merge hook: the project's check commands to run before the merge, empty — none, its main branch and its
   * standards (BTN-359); `undefined` for a session the chain did not start.
   * `git: false` — a project without git: the `agent-bridge` hook refuses its sessions' calls of git (BTN-1052).
   * `ownAddress: true` — the project's Protection group is on: the same hook refuses requests to Even Keel's address (BTN-1127).
   * `outsider: true` — the task came from an outsider's issue: the hook sends the branch's files to `outsiderFiles` (BTN-1207).
   * `refuse` — the push and delete groups of the project's Protection that are on: the same hook refuses them by the
   * command's words, beside the agent's own rules (BTN-2758).
   * `rules` — the rules files with switches of their own (BTN-2183), one turned off too: to a session of an agent that
   * does not load them the hook gives every other one on the disk (BTN-2185).
   */
  mergeCheck: (sessionId: string) => { commands: string[]; branch: string; standards: Standard[]; rules?: HeldRule[]; git?: false; ownAddress?: true; refuse?: ProtectionGroup[]; outsider?: true } | undefined
  /**
   * For the standards hook (`gates.mjs`): the standards, rules, `git`, `ownAddress` and `refuse` as `mergeCheck` has
   * them, of a chain session and of a project chat alike (BTN-2201, BTN-2202): a chat merges no task, so `mergeCheck`
   * does not know it, and the command bans ask here then. `undefined` for any other session.
   */
  gates: (sessionId: string) => { standards: Standard[]; rules: HeldRule[]; git?: false; ownAddress?: true; refuse?: ProtectionGroup[] } | undefined
  /**
   * For the merge hook (BTN-1207): of the branch's changed `files`, those an outsider's task may not merge by itself;
   * any — the chain is paused on the task. Empty for a task of no outsider, `undefined` for a session the chain did not start.
   */
  outsiderFiles: (sessionId: string, files: string[]) => string[] | undefined
  /** For `ek-secret` (BTN-2077, `SECRET_USE_PATH`): a secret's value by the session's launch key; the body as it came. */
  secretUse?: (body: unknown) => Promise<import('./secret-requests/use.js').SecretUse>
  /** For the merge hook: the check before the merge passed on a tree (EKR-103); `false` for a session the chain did not start. */
  checkReport: (sessionId: string, report: CheckReport) => boolean
  /**
   * For the mailbox hook: reserves the chat's messages until the response finishes, as one text;
   * `null` — none wait, or the task is over (BTN-558); `undefined` for a session the chain did not start (BTN-181).
   * `ask` — the request of another machine, which tells with `mailReceipt` whether the hook got the answer (EKR-216).
   */
  mail: (sessionId: string, event: MailEvent, ask?: string) => Promise<HookMail | null> | undefined
  /** What became of the mail another machine's hooks asked for; `false` for a session the chain did not start. */
  mailReceipt?: (sessionId: string, receipt: MailReceipt) => boolean
  /**
   * What else the mailbox hook puts into the context at a tool call, asked only for a session `mail` knows: the
   * request for the README badge's status line (BTN-932), the note after a `PushNotification` or a `SendUserFile` call
   * (`tool`, the hook's `tool_name` after a call, BTN-2059, BTN-2204; `failed` — it ended with an error); `null` — nothing.
   */
  mailContext?: (sessionId: string, event: MailEvent, tool: string | null, failed: boolean) => string | null
  /**
   * The machine knows no inbox for a session `mail` knows (a restart forgot it, BTN-1506): the answer asks the hook to
   * report it again.
   */
  inboxWanted?: (sessionId: string) => boolean
  /**
   * For the inbox hook at a session's start (BTN-1322): remembers the session's inbox socket and its token in memory;
   * `false` — no socket's address or no token. Any session is taken: its start may come before the launch log has it.
   */
  inbox?: (sessionId: string, socket: string, token: string) => boolean
  /**
   * For the permission hook started at `since` (ms): the user's decision on the tool call the session waits to have
   * approved; `null` — not yet; `undefined` for a session the chain did not start, or a call whose dialog is gone (BTN-269).
   */
  permission: (sessionId: string, tool: string, input: Record<string, unknown>, since: number) => ApprovalDecision | null | undefined
  /** `undefined` for a project the config does not know. */
  tools: (project: string) => Promise<unknown>
  /** The rules files every project inherits (`~/.claude/rules`), for the general settings (BTN-2184). */
  sharedRules: () => RuleFile[]
  /** By the project's id; `undefined` when the config does not know it or its tracker is off or names nothing. */
  vocabulary: (projectId: string) => Promise<TrackerVocabulary | undefined>
  /** The statuses of a tracker profile (BTN-554); `undefined` — no such profile, its kind moves none, or the tracker named none. */
  profileStatuses: (id: string) => Promise<TaskStatus[] | undefined>
  /** The models of the account folder `key` for the model fields (`Agent.models`); `null` — none known. */
  models: (key: string) => Promise<ModelList | null>
  tasks: TaskControl
  /** An operation on the milestone's changelog draft; its newest version (`src/changelog/drafts.ts`). */
  changelog: (project: string, milestone: string, op: ChangelogOp) => Promise<ChangelogView>
  /** "Carry now": the release project's branch into the branch of the project it merges into (BTN-172). */
  carry: (project: string) => Promise<void>
  /** "Resolve with the agent": a session resolves the release project's held conflict (BTN-369). */
  resolveCarry: (project: string) => Promise<void>
  stats: StatsSource
  /**
   * The usual seconds of a session feed's commands, by command, `/api/project/usual` (BTN-1303): the median of each in
   * the project's other sessions. Stats off, failing or no such project — none.
   */
  usual?: (project: string, session: string, commands: string[]) => Promise<Record<string, number>>
  /** What each of a session feed's commands checks, `/api/project/checks` (BTN-1304); a command of no check is left out. */
  checks?: (project: string, commands: string[]) => Promise<Record<string, Check>>
  /**
   * The Leaks page's findings Even Keel counts itself, `/api/leaks/inventory` (BTN-2031), a file of one of them around
   * `line` and how it grew, `/api/leaks/file` and `/api/leaks/growth` (BTN-2523); absent — 404. `null` — no such project.
   */
  leaks?: {
    inventory(query: LeaksQuery): Promise<LeaksInventory | null>
    file(query: LeakFileQuery, line: number): Promise<LeakFile | null>
    growth(query: LeakFileQuery): Promise<LeakGrowth | null>
  }
  /** The page's "Notifications" group and the actions channels send back (BTN-123); absent — its commands do nothing. */
  notify?: NotifyControl
  /** The reports of a project's days and weeks (BTN-2430, `docs/reports.md`); absent — it has none. */
  reports?: ReportsControl
  /** The project's README badge as SVG, for the page's preview (BTN-915), `still` for its PNG (BTN-920); `undefined` — no such project. */
  badge?: (project: string, theme: 'dark' | 'light', still: boolean) => string | undefined
  /** Read per request: `allowedHosts` is live. */
  guard: () => GuardSettings
}


