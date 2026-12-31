import type { Standard, ProjectSettings, OwnKey, OwnValues, CiSettings, SlotCleanup, CacheTtl, ContextScale, StatsConfig, CheckpointShares, ProjectForm, SharedForm } from './state/settings.js'
export type { Standard, ProjectSettings, OwnKey, OwnValues, CiSettings, SlotCleanup, CacheTtl, ContextScale, StatsConfig, CheckpointShares, ProjectForm, SharedForm } from './state/settings.js'
import type { AccountView } from './account/model.js'
import type { LinkedNames, ModelLacks } from './agent/model-links.js'
import type { BadgeStatus } from './badge/status.js'
import type { ActiveChain, Leftover, ProjectOrder } from './chain/dispatcher.js'
import type { HeldFacts } from './chain/held.js'
import type { LandingFacts } from './chain/landing-hold.js'
import type { LimitSpent } from './chain/limitNotice.js'
import type { FixEpisode, LaunchDay, TaskSession } from './chain/launches.js'
import type { MainCiView } from './chain/model.js'
import type { StatusMoves } from './chain/moves.js'
import type { ChainRules } from './chain/rules.js'
import type { CiView } from './ci/model.js'
import type { Language } from './language.js'
import type { RateLimits } from './limits/model.js'
import type { UsageHealth } from './limits/usage.js'
import type { Notice } from './notice/notice.js'
import type { BackupView } from './storage/backup-model.js'
import type { BackgroundWait, Lamp } from './sessions/agents.js'
import type { Ask } from './sessions/ask.js'
import type { SessionMail } from './sessions/mail.js'
import type { RunProfile } from './sessions/profiles.js'
import type { SessionPush } from './sessions/push.js'
import type { MachineLevels, TaskRun } from './sessions/runs.js'
import type { SecretPlace, SecretReaders } from './secrets/catalog.js'
import type { TallyHealth, TallyMode } from './stats/mode.js'
import type { RemoteOff } from './sessions/remote.js'
import type { ApiErrorKind, CacheWindow, FeedLine, Stage, TokenTotals } from './sessions/transcript.js'
import type { TrackerView } from './tracker/health.js'
import type { ParentTask, Task } from './tracker/model.js'
import type { UpdatesView } from './updates/release.js'

/**
 * Why a task pinned to machines (BTN-1623) waits: `busy` — a machine of its list is online, none free; `offline` — none
 * is on the link; `gone` — every one is revoked or out of the pool; `none` — the pool has no machine of a system it asks
 * for (BTN-2512); `elsewhere` — a machine off the list holds it.
 */
export type PinWait = 'busy' | 'offline' | 'off' | 'gone' | 'none' | 'elsewhere'

/** A hook or `settings.json` of the global configuration changed on two machines (BTN-1692): the page's banner. */
export interface ConfigConflictView {
  /** The file in the configuration repository, `/` between its parts. */
  file: string
  /** The machine the conflict was met on, as its commits name it; `null` — not known. */
  machine: string | null
  /** When it was met (ISO). */
  since: string
  /** What the banner says: `memory.configConflict`, or `memory.configConflictAnywhere` without the machine. */
  notice: Notice
  /** The file as the conflict left it, sent back with the choice: a choice made after the file changed is refused. */
  hash: string
  /** The version the file holds, the newer one; cut past `CONFIG_CONFLICT_TEXT`. */
  kept: string
  /** The other version; cut so too. */
  other: string
}

/** A task held by a machine gone (BTN-1270). */
export interface StrandedTask {
  /** The machine holding it; the page names it by `machineNames`. */
  machine: string
  /** The remote has its branch, so it can move; `null` — not known yet, or the remote did not answer. */
  pushed: boolean | null
  /** The machine never launched it (BTN-1974): it moves without its branch, `pushed` is not asked. */
  unlaunched?: true
}

/** A project's chats and its last movement, for the rail (`projectPulses`). Moments are to the minute. */
export interface ProjectPulse {
  /** The chats waiting for the user. */
  waiting: number
  /** The chats with an answer the user has not opened. */
  unread: number
  /** The last word of its chats, archived ones too; absent — it never had one. */
  chatAt?: string
  /** The latest of its launches and its chats' last word. */
  movedAt: string
}

/** What keep-warm did for a waiting session (`src/sessions/keepwarm.ts`): its last ping that read the cache and their count. */
export interface KeptWarm {
  at: string
  pings: number
}

/** A user line with the chat's message, the session's last row with no answer after it: `id` — the transcript's row. */
export interface UnansweredMail {
  id: string
  text: string
  at: string
}

/** A live session's packages with MCP servers, by name. */
export interface SessionPackagesView {
  active: string[]
  /** What it gets with the user's next message; absent — it has all of it already. */
  wanted?: string[]
  /** Packages on for it whose servers did not connect; one on in the whole project shows its problem on the packages page too. */
  failed?: string[]
}

export interface SessionView {
  task: string
  sessionId: string
  /** The session this one is a resume's copy of: the same talk under a new id (EKR-238); absent — it is no copy, or a restart forgot it. */
  copyOf?: string
  /** The agent the session runs on (`src/agent/adapters.ts`). */
  agent: string
  /** The model of its last answer, from the transcript; `null` — it has not answered yet. */
  model: string | null
  /** The model's name in its agent's catalogue (`TranscriptSummary.modelTitle`); absent — none. */
  modelTitle?: string
  /** The reasoning effort of its last answer, from the transcript; `null` — none written yet, or its agent writes none. */
  effort: string | null
  cwd: string
  /** The git branch of the session's last line, for the head of the chat window. */
  branch: string | null
  lamp: Lamp
  /**
   * A message is bringing up a new process for it (`ResumeHolds.starting`, BTN-2239), from the stop of the old one until
   * its turn is seen; the lamp may still be the old turn's. Absent — it does not start, a message typed into a live one too.
   */
  starting?: true
  /** Its lamp is `error` and it has no process left (a failed or killed job): nothing runs, the task may go (BTN-1855). */
  ended?: true
  /**
   * Its last turn broke off with no answer, its process gone mid-turn, as a restart of Even Keel kills it (`AgentEntry.cutOff`,
   * BTN-1966): the session waits, and only a message makes it go on. Absent — the turn ended, or the lamp is not `waiting`.
   */
  cutOff?: true
  /** The packages with MCP servers it works with (BTN-2319); absent — not known, or the session is over. */
  packages?: SessionPackagesView
  /** The last line of the session's last response is `CHECKPOINT: <path>`: it waits to be handed over, not for an answer. */
  checkpoint: boolean
  /** Its last response ends with `NO CHANGES:`, `TASK DONE`, `CHANGE MACHINE:` or `PULL REQUEST:`: Even Keel acts on it, nobody is asked. */
  marked?: true
  waitingFor: string | null
  /** What the CLI dialog the session hangs on before its first turn asks for: not mid-turn, nobody in the background answers it. */
  startupDialog: string | null
  /** Since when its live turn has written nothing and is taken for hung (`AgentEntry.hungSince`); answering or "New session" ends it. */
  hungSince: string | null
  /** Last write of a live working turn; shared by the countdown and the confirmed early restart. */
  silentSince?: string | null
  /** Its turn has ended and it waits for its own background command, the lamp still `working`; absent or `null` — it does not. */
  background?: BackgroundWait | null
  /**
   * Its turn has ended and it starts the next one by itself at `at` (BTN-2462), the lamp `working`: nobody is asked, yet a
   * message goes in at once, as to any session between turns. Absent — it does not.
   */
  wake?: { at: string }
  /** The session waits on a question with options the user has not answered (`AskUserQuestion`, `ask_user`). */
  asking: boolean
  /** That question, for the answer panel of the chat window: from the transcript, or from the job file while the CLI has not written it there. */
  ask: Ask | null
  /** The last calls whose approval the CLI stopped waiting for (EKR-140): a question of the tracker on one of them expired. */
  expiredApprovals?: string[]
  /** The chat's message the session got mid-turn and never answered (`TranscriptSummary.unansweredMail`); absent — none. */
  unansweredMail?: UnansweredMail
  /** The answers about secrets its model got (`TranscriptSummary.secretsHeard`, BTN-2401); absent — not known. */
  secretsHeard?: import('./secret-requests/outcome.js').SecretHeard[]
  apiError: string | null
  apiErrorKind: ApiErrorKind | null
  apiErrorNotice?: Notice
  /** When the transcript wrote the error (`apiErrorKind` `auth`, `plan`, `model`, `error`); absent otherwise. */
  apiErrorAt?: string
  /** The session stands on a failed launch and the task's launch has moved on: a new session takes it over (BTN-2734). */
  relaunch?: true
  startedAt: string
  lastActivityAt: string | null
  /** The moment a list of sessions goes by, the hub's (`RaisedMoments`, BTN-2271); absent — a finished session, or a machine's own view. */
  raisedAt?: string
  contextTokens: number
  /** The model's context window, from the transcript or the agent's own answer; `null` while unknown. */
  contextWindow: number | null
  cache: CacheWindow | null
  /** A change of its MCP tools loses that cache (`TranscriptSummary.toolsBreakCache`): what the chat's packages menu warns of. */
  toolsBreakCache?: true
  /** The cache trial gave its lifetime (`byTrial`, BTN-1412); absent — it did not, or the trial is off. */
  cacheTrial?: boolean
  /** The keep-warm pings of the current stretch of idleness (EKR-143); absent or `null` — none. Forgotten on a restart. */
  warm?: KeptWarm | null
  tokens: TokenTotals
  stage: Stage | null
  action: FeedLine | null
  /** Its live turn waits on the result of a tool call, the transcript's `Turn.tool`; absent — it does not, or the model is at work. */
  onTool?: boolean
  /** Its last turn has ended, the transcript's `Turn.ended`, though a background job may keep it busy; absent — not known to. */
  turnEnded?: boolean
  feed: FeedLine[]
  /** The session's own status line for the README badge (`TranscriptSummary.badgeStatus`); absent — its agent writes none. */
  badgeStatus?: BadgeStatus | null
  /** Its last `PushNotification` call (`TranscriptSummary.push`, BTN-2053); absent — none, or its agent has no such tool. */
  push?: SessionPush
  /** The key of its account folder on its machine, only with a refused sign-in (BTN-2024) or with no `account` (BTN-2116). */
  folder?: string
  remoteUrl: string | null
  remoteOff: RemoteOff | null
  /** The e-mail its account folder is signed in as; `null` — signed out, or a sign-in that tells none. */
  account: string | null
}

/** What `history/task` answers (BTN-1256): every run of a task, as `taskSessions` has them, and their sessions. */
export interface TaskHistory {
  runs: TaskSession[]
  sessions: SessionView[]
}

/**
 * Why an open task is in neither the chain nor the backlog (BTN-1428): an excluding label, a milestone the rules leave
 * out, or a status they count as closed. A task with several is filed under the first in this order.
 */
export type OutsideReason = 'label' | 'milestone' | 'status'

/** A task of `outside/tasks` (BTN-1428). */
export interface OutsideTask {
  task: Task
  reason: OutsideReason
  /** The excluding label it carries, as the tracker spells it; only for `label`. */
  label?: string
}

/** `archive/page` (BTN-1445): closed tasks of the project the state does not hold, the last closed first. */
export interface ArchivePage {
  tasks: Task[]
  /** The cursor of the next page; `null` — the archive has no more. */
  next: string | null
}

export interface SessionRecord {
  sessionId: string
  startedAt: string | null
  lastActivityAt: string | null
  /** The agent of the account folder it was found in (`src/agent/adapters.ts`); the agent's own record leaves it to the service. */
  agent: string
  /** The model, its catalogue name and the reasoning effort of its last answer, as `SessionView` has them. */
  model: string | null
  modelTitle?: string
  effort: string | null
  contextTokens: number
  /** The record's own window, falling back to the last window observed by the session monitor. */
  contextWindow: number | null
  tokens: TokenTotals
  stage: Stage | null
  feed: FeedLine[]
  workdir: string | null
  branch: string | null
  apiError: string | null
  apiErrorNotice?: Notice
  /** The e-mail of the account the session ran on. */
  account: string | null
}

/** Task link templates (`TrackerSetup.issueUrl`): `{id}` — the task id, `{number}` — its number. */
export interface TrackerUrls {
  default: string | null
  /** By the prefix of the task ids (`idPrefixOf`): projects with one prefix are on one tracker project. */
  projects: Record<string, string | null>
  /** The page of each project and each feed in its tracker (`TrackerSetup.projectUrl`), by the project's or the feed's id; `null` — none. */
  pages: Record<string, string | null>
}

/** A tracker the settings can pick, and the key a project on it names its tracker project with. */
export interface TrackerChoice {
  name: string
  /** The name on the page: `GitHub`, not `github`. */
  title: string
  /** `alias` — the value names the tracker's project in place of the key (Huly), see `TrackerProjectKey.alias`. */
  projectKey: { key: string; example: string; optional: boolean; alias: boolean } | null
  /** Its tasks move into the built-in tracker with their whole history (`TrackerAdapter.imports`, BTN-1406). */
  imports?: true
}

export type { DraftMachine, FolderPlace, ProjectDraft, ProjectCheck, ProjectTrust, RepoSource, SourceRead } from './projects/state.js'
export type { AddressState, FolderProbe, GitSource } from './link/view.js'
export type { CloneProgress } from './git/clone-progress.js'
export type { JobStep, StepJob } from './jobs/model.js'
export type { BranchChoice, BranchDrift, BranchMove, RepoBranches } from './projects/branch.js'
export type { RemoteBranchList } from './projects/remote-branches.js'
export type { AddressChoice, MachineAbout, MachineAccount, MachineBuildView, MachineCard, MachineCardAccount, MachineInvite, MachineLogin, MachinePage, MachineProject, MachineRequest, MachineSignIn, MachineView, MachineProjectSettings, PoolMachine, PoolServer, ProjectHome, ProjectPool, ServerOverride } from './link/view.js'
import type { BranchDrift } from './projects/branch.js'

/** How a release project's branch goes into the branch of the project it merges into (`mergeInto`, BTN-172). */
export interface ForwardView {
  into: string
  /** The commits of the release branch the other branch lacks; `null` — not read yet. */
  behind: number | null
  /** Why they wait; `null` — nothing waits. */
  hold: Notice | null
  /** A conflict holds them until "Carry now", the agent's session or a merge by hand. */
  held: boolean
  /** The last carry: when, how many commits, and its push that failed. */
  last?: { at: string; commits: number; push: Notice | null }
  /** The session that resolves the held conflict or is about to (BTN-369), a session of the chain of `into`. */
  agent?: string
  /** The files of the held conflict with their conflict lines (EKR-134), kept in memory with the hold; after a restart, those its carry session keeps (EKR-135). */
  conflict?: ConflictFile[]
}

/** A file of a held carry's conflict: the lines inside its conflict blocks; `null` — deleted on one side, no markers. */
export interface ConflictFile {
  path: string
  lines: number | null
}

/** The config file as the settings show it: the saved values, all applied on the fly. */
export interface ConfigView {
  shared: SharedForm
  projects: Record<string, ProjectForm>
  /** The launch profiles every level chooses from (BTN-2104). */
  profiles: RunProfile[]
  trackers: TrackerChoice[]
  /** The projects' extra task feeds (BTN-66), by project; a project without any is left out. */
  feeds: Record<string, FeedView[]>
  /**
   * Projects and feeds the chain has started a task of: their tracker, tracker project and profile stay, since the ids of
   * their tasks would no longer reach their records. Another tracker's tasks come in as a feed.
   */
  trackerLocked: string[]
  /** The last move of the default agent since the start that replaced the shared launch profile (BTN-2550). */
  profileSwap?: ProfileSwap
}

/** The names of the profile that was chosen and of the one in its place; `at` tells one swap from the next. */
export interface ProfileSwap {
  from: string
  to: string
  at: string
}

/** An extra task feed of a project (BTN-66): its own tracker, a key for the ids where the tracker has none, a place in it. */
export interface FeedView {
  id: string
  tracker: string
  key: string
  /** By the tracker's project key; none where the key names it. */
  place?: string
  /** The chain rule keys the feed sets itself (BTN-553), over its profile's and the shared ones; none — it sets none. */
  chain?: Partial<ChainRules>
  /** The status moves the feed sets itself (BTN-554), over its profile's; none — it sets none. */
  moves?: StatusMoves
  /** The prefix of the feed's task ids (`idPrefixOf`): a task of the project is the feed's by it; none — the feed's key. */
  prefix?: string
}

/** A feed the page adds: a new id is given by the service. */
export interface FeedDraft {
  tracker: string
  key: string
  place: string | null
  /** The profile it reads on; `null` — its tracker's default. */
  profile: string | null
}

/** A repository a checkout's remote points at. */
export interface RemoteRef {
  /** The same for every url of one repository: host and path in lower case, or a local remote's resolved path. */
  id: string
  /** What a group of its projects is titled with: `owner/repo`, or a local remote's folder name. */
  path: string
}

/** `uid` — the task's name across projects, which the state stream keys the tasks by (`stateTasks`); a fake state has none. */
export type ProjectTask = Task & { project: string; uid?: string }

/** The folder of a project without git found a repository of its own (BTN-1025). */
export interface FoundRepository {
  /** The branch its `HEAD` points at; `null` — detached, or a `.git` file that points elsewhere. */
  branch: string | null
  /** When its `.git` was made, epoch ms: the page's "Not now" holds only for this repository, not one made anew. */
  since: number
}

/** Work in a task's worktree or slot that no commit of the project's main branch holds (BTN-298). */
export interface TaskWork {
  path: string
  branch: string
  /** The files left out of a commit; those git ignores (`.temp/`) are not counted. */
  files: number
  /** The commits of the branch the main branch does not have. */
  ahead: number
}

/** The lines a task's branch changed against the main branch, its working tree with them (`branchDiffOf`). */
export interface BranchDiff {
  added: number
  removed: number
}

/** Git on the service's machine as the first run's Git step checks it (BTN-731). */
export interface GitSetupView {
  /** The version `git --version` gives; `null` — git does not start from the service. */
  version: string | null
  /** The name and e-mail commits are made as, which sessions commit and merge with; `null` — unset. */
  name: string | null
  email: string | null
  /** Git does not start: the command that installs it with the package manager found on the service's machine (EKR-54); absent — none found. */
  install?: string
  /** Git does not start on Windows: how Even Keel was started, which says what makes it see a git installed since. */
  restart?: WindowsStart
}

/**
 * How Even Keel runs on Windows: the tray host and a Windows service read `PATH` anew when they restart node (EKR-57),
 * node in a terminal keeps that terminal's.
 */
export type WindowsStart = { by: 'tray' } | { by: 'service'; name: string } | { by: 'console' }

/** A chain's lane as the page gets it: `spent` — its current task's account has its limit spent, so "New session" is held (BTN-1359). */
export type ActiveChainView = ActiveChain & { spent?: LimitSpent }

/** What a machine's icon shows of it (BTN-1595): `process.platform` of its system, and Even Keel run in Docker there. */
export interface MachineKind {
  platform?: string
  container?: true
}

export interface EvenKeelState {
  /** The checkout commit captured at hub startup; absent for an npm install. */
  hubCommit?: string
  protection?: Record<string, import('./ci/protection-model.js').RemoteProtection[]>
  /** By project, the issue templates of its repository that put its intake label on for any author (BTN-1130). */
  intakeTemplates?: Record<string, import('./tracker/templates.js').TemplateHit[]>
  startedAt: string
  /** The platform of the service's machine (`process.platform`): the page's example paths follow it (BTN-634). */
  platform: string
  /** The projects by their ids, as every map of a project here names them: two projects may share a key (BTN-271). */
  projects: string[]
  /** The person's folders of projects (BTN-2660), their projects in a row in `projects`; none — left out. */
  folders?: import('./projects/folders.js').ProjectFolder[]
  /** The key of each project; an old link of the page names a project by it. */
  projectKeys: Record<string, string>
  /** What the page shows each project by (`projectLabel`): its key, with its name where another project has the key. */
  projectLabels: Record<string, string>
  /** The prefix of each project's task ids (`idPrefixOf`): its key, or its tracker project's where that is another one. */
  taskPrefixes: Record<string, string>
  /** The prefixes of the names tasks had in trackers their projects left (BTN-1294): a card opens by such a key too. */
  formerPrefixes?: readonly string[]
  /** The demo on the first run (BTN-776); `null` — there is none. Its project is in `projects` like any. */
  demo: import('./demo/model.js').DemoView | null
  config: ConfigView
  /** The projects whose main checkout stood off their main branch when last read: the settings opened or the chain started (BTN-754). */
  branchDrift: Record<string, BranchDrift>
  /** By project and machine elsewhere of its pool, the folders that stand off its main branch, as the machines' facts last said (BTN-1567). */
  machineDrift?: Record<string, Record<string, BranchDrift>>
  chain: {
    active: ActiveChainView[]
    /** How many chains run at once (`parallel` in the config). */
    parallel: number
    queue: string[]
    /** Those of the queue that wait for new tasks (BTN-2666); none — no key. */
    awaiting?: string[]
    projects: Record<string, ProjectOrder>
    skipped: Record<string, string[]>
    leftovers: Record<string, Leftover[]>
    /** By project, its landings not gone through yet (BTN-1582), without the message for the session; none — no key. */
    landings?: Record<string, LandingFacts[]>
    /** By project and task, the user's answers kept until the chain is back at the task (BTN-2187); none — absent. */
    answers?: Record<string, Record<string, HeldFacts>>
  }
  /** The tasks of every project with its project: a task of a tracker project two projects share is here for each. */
  tasks: ProjectTask[]
  /**
   * By project, how many closed tasks its trackers have beyond the closed ones in `tasks` (BTN-1445): the archive's
   * older pages, which come by `archive/page`. A project none of whose trackers pages its closed tasks has no key.
   */
  archiveMore?: Record<string, number>
  /** What the tasks' sessions run on where the card set it (BTN-983), by project and task; a task that runs as its project says has no key. */
  runs: Record<string, Record<string, TaskRun>>
  /** By machine elsewhere, its own launch level and its projects' there (BTN-2106); a machine without any has no key. */
  runLevels?: Record<string, MachineLevels>
  /** By machine elsewhere and project, why that machine takes none of the project's tasks by its levels (BTN-2106). */
  runBlocks?: Record<string, Record<string, Notice>>
  /**
   * By provider, the models of `runs` the account their task would start on does not have, by the list Even Keel last
   * read (BTN-2042): `RunLabelTag` shows them as written, marked. Absent or no key — nothing known to be missing.
   */
  missingModels?: Record<string, string[]>
  /** What the models of the launch profiles and of `runs` are called in the accounts (BTN-2105), where not as written. */
  modelNames?: LinkedNames
  /** The accounts those models are known not to be in (BTN-2113): the launch choice marks them and says the chain would wait. */
  modelLacks?: ModelLacks
  /** The tasks with subtasks of each project, open and closed, for the "Parents" view (BTN-1041); a project without any has no key. */
  parents?: Record<string, ParentTask[]>
  /** The live sessions, those of open tasks and those that moved lately (BTN-1256); a task's older ones come by `history/task`. */
  sessions: SessionView[]
  limits: RateLimits | null
  usage: UsageHealth
  account: AccountView
  trackers: TrackerView[]
  trackerUrls: TrackerUrls
  /** The CIs of each project that has any; a project without CI has no key. */
  ci: Record<string, CiView[]>
  /** What the chain knows of each project's main for the CI panel (BTN-829); a project without CI has no key. */
  mainCi: Record<string, MainCiView>
  /** The remotes of each project's checkout: Home groups the projects that share one (BTN-207). */
  remotes: Record<string, RemoteRef[]>
  /**
   * The other projects whose checkout is of the same repository (`sameRepository`, BTN-285): what "Merges into" offers.
   * A project not read yet has no key.
   */
  sameRepository: Record<string, string[]>
  /**
   * Whether each project's PR mode would have where to open pull requests, by the same remotes (EKR-7): `null` — it
   * would; else `review.noRemote`, `review.unsupportedHost` or `review.noToken`. A project not read yet has no key.
   */
  pullReadiness: Record<string, Notice | null>
  launches: LaunchDay[]
  /**
   * The sessions of each task by its id; a fix of a red main by the id of its episode (`fixes`). Only the open tasks and
   * those that moved lately (BTN-1256): the rest come by `history/task`.
   */
  taskSessions: Record<string, TaskSession[]>
  /** The newest run of each task left out of `taskSessions`; absent — an older service. */
  ranAt?: Record<string, string>
  /** The fixes of each project's red main, oldest first (BTN-153). */
  fixes: Record<string, FixEpisode[]>
  /** The work left in each project's task folders, by project and task; a task with nothing there has no key (BTN-298). */
  works: Record<string, Record<string, TaskWork>>
  /**
   * The lines each task's branch changed against the main branch, by project and task, for the chat's foot (BTN-1424):
   * every task worktree or slot, a clean one with zeros; kept through its session's turns, unlike `works`. Absent — an
   * older service.
   */
  diffs?: Record<string, Record<string, BranchDiff>>
  context: ContextScale
  configError: Notice | null
  packages: PackagesView
  /** The credentials of the "Access" tab of /settings (BTN-131). */
  secrets: SecretsView
  /** The trackers' profiles of the same tab (BTN-200). */
  profiles: ProfilesView
  language: Language | null
  unattended: boolean
  trimTools: boolean
  /** The "Test" fold of the projects list (`home`) and the "Test projects" switch of /stats (BTN-1364): `false` — test projects hidden there. */
  showTests: { home: boolean; stats: boolean }
  /** Where Tally writes (BTN-247); `null` — not chosen yet: the page offers the stats setup before anything else. */
  tally: TallyMode | null
  /** Where the state database of this run is (BTN-2163): its folder, or the Postgres of `EVEN_KEEL_DB_*`. Absent — an older service. */
  stateDb?: 'local' | 'server'
  /** The collector's last run, for `/status` (BTN-66). */
  tallyHealth: TallyHealth
  /**
   * The chat microphone records and the service transcribes (BTN-1391): "After you stop" of Settings → Dictation is on and
   * filled in. Read live; absent or `false` — the browser's own recognition.
   */
  dictation?: boolean
  /** The chat microphone's words come as they are said (BTN-1532): "Live" is on and has its key. Read live; it goes before `dictation`. */
  dictationLive?: boolean
  /** The Huly client's install into the data folder (BTN-666) while it runs or after it failed; `null` — none. */
  hulyClient?: Notice | null
  updates: UpdatesView
  /** The channel kinds this version sends through and each notification channel's lamp (BTN-123); absent — a fake state. */
  notify?: import('./notify/model.js').NotifyView
  /** The automatic copies of the state database (BTN-1083). */
  backup?: BackupView
  /** The state database is in a Postgres and its connection is lost now (BTN-2161); `null` or absent — it is not. */
  databaseLost?: Notice | null
  /** The warning that the memory mirror must be private, while one is set (BTN-1649); `null` or absent — no mirror. */
  memoryMirror?: Notice | null
  /**
   * The conflicts of the global configuration's hooks and `settings.json` a person settles (BTN-1692), met on any
   * machine: the hub's copy holds them all. Absent — an older service.
   */
  configConflicts?: ConfigConflictView[]
  /**
   * What the rail says of each project's chats and when anything last moved there (BTN-2528), so no tab reads the chats
   * of every project; a project with no chat and no launch ever is left out. Absent — an older service.
   */
  pulse?: Record<string, ProjectPulse>
  /**
   * The page's "Got it" marks (BTN-759): a banner's id and the stamp of what it said when closed; it comes back once
   * the stamp changes. Kept in `service_state`, so every device sees them.
   */
  noticesDismissed?: Record<string, string>
  /**
   * The page's hotkeys of each browser that changed one (BTN-880), by the id it keeps in its `localStorage`; a browser
   * not here has the defaults. Every tab gets them all and picks its own.
   */
  hotkeys?: Record<string, import('./hotkeys.js').HotkeyBindings>
  /** The Leaks page's postponed and kept items by project (BTN-2032), for the project's settings; a project without any is left out. */
  leakChoices?: Record<string, import('./stats/leaks.js').LeakChoice[]>
  /** The hint that a local site can be watched beside the chat (BTN-2225): where it was seen, where it is closed. */
  siteHint?: import('./browser/site-offers.js').SiteHintView
  /** The installed CLIs whose version is not the one Even Keel was last checked against (BTN-249): a banner each until closed. */
  cliVersions: CliVersionView[]
  cliCopies?: Record<string, import('./agent/cli-state.js').CliCopyView>
  /** Git on the service's machine; absent until its first read. */
  git?: GitSetupView
  /** The projects without git whose folder has become a repository of its own (BTN-1025), by id; absent — an older service. */
  gitFound?: Record<string, FoundRepository>
  /** The accounts of each machine elsewhere that posted its facts, and its sign-in under way (BTN-1245); absent — an older service. */
  machineSignIns?: import('./link/view.js').MachineSignIn[]
  /** The hub's machine and the machines elsewhere that have OpenCode 1 or a move to 2 to tell of, the hub first (BTN-2730); absent — an older service. */
  openCodeMoves?: import('./opencode/move-places.js').OpenCodeMovePlace[]
  /** The chats' sign-in cards (BTN-2024): a session on a refused sign-in, or a wait for its sign-in; absent — an older service. */
  signIns?: import('./sessions/signins.js').SignInCard[]
  /** The sessions' open secret requests (BTN-2075): a banner over the chat's field; absent — an older service. */
  secretRequests?: import('./secret-requests/requests.js').SecretRequestCard[]
  /** What the sessions' browsers wait for a person's yes to (BTN-2209): a banner over the chat's field; absent — an older service. */
  browserConsents?: import('./browser/consents.js').ConsentCard[]
  /** The secrets given to sessions, by project, names and dates only (BTN-2075); a project without any is left out. */
  keptSecrets?: Record<string, import('./secret-requests/store.js').KeptSecretView[]>
  /** The machines asking to join by the address (BTN-1620): a window in every tab; absent — an older service. */
  machineRequests?: import('./link/view.js').MachineRequest[]
  /**
   * The hub's name of each machine it ever had, the own one too (BTN-993): what the page labels a lane and a session
   * by, the revoked ones too; absent — an older service.
   */
  machineNames?: Record<string, string>
  /** When each revoked machine of `machineNames` was revoked, epoch ms (BTN-2047); absent — an older service. */
  machineRevoked?: Record<string, number>
  /**
   * The machines the hub has now (BTN-1552): the own one first, then the joined ones not revoked. More than one — the
   * page shows machines (`severalMachines`); absent — an older service, counted by `machineNames`.
   */
  liveMachines?: string[]
  /** The colour of each machine of `machineNames`, its own or the palette's (BTN-1272); absent — an older service. */
  machineColors?: Record<string, string>
  /**
   * What each machine's icon shows beside its colour (BTN-1595): its system and Docker, the own one's from the hub
   * itself; a machine that never reported is not there. The hub is `ownMachine`. Absent — an older service.
   */
  machineKinds?: Record<string, MachineKind>
  /** The hub's own machine, whose page sets `parallel` as its capacity; absent — an older service. */
  ownMachine?: string
  /**
   * By project and task, the tasks a machine elsewhere holds while it is away or revoked (BTN-1270): the page offers to
   * move them. Absent — an older service.
   */
  stranded?: Record<string, Record<string, StrandedTask>>
  /**
   * By project, why a queued one waits while a place is free (BTN-1975): machines off the link hold its tasks. Absent —
   * none waits so, or an older service.
   */
  queueWaits?: Record<string, Notice>
  /**
   * By project, the machines that take its tasks (BTN-1623): the pool's turned on and not revoked, the own one of a
   * project with none. Absent — an older service.
   */
  pools?: Record<string, string[]>
  /**
   * By project, every machine of its list, turned on or off, not revoked (BTN-2424): what a task may be pinned to and a
   * chat started on. Absent — an older service.
   */
  projectMachines?: Record<string, string[]>
  /**
   * By project and task, why a task pinned to machines waits (`docs/machines/pins.md`): `busy`,
   * `offline`, `off`, `gone`, `none` or `elsewhere`; a task that waits for nothing is not there. Absent — an older service.
   */
  pinWaits?: Record<string, Record<string, PinWait>>
  /** The work the service does in steps while a window shows it (BTN-1048): a project being created; absent — an older service. */
  jobs?: import('./jobs/model.js').StepJob[]
  /** The automatic CLI check of each agent (BTN-569): waiting, running or its last result; empty while the setting is off. */
  cliChecks: CliCheckView[]
  /** The chat mailbox of each live session whose hooks ask for mail or that has messages to show, by session id (BTN-181). */
  mailbox: Record<string, SessionMail>
  /** The tasks the changelog written last accounts for, by project and milestone (BTN-209). */
  changelogs: Record<string, Record<string, string[]>>
  /** How each release project's branch goes into the project it merges into, by the release project (BTN-172). */
  forwards: Record<string, ForwardView>
  /**
   * The event log's newest entries, oldest first (BTN-350): the service writes it also while no page is open; the page's
   * toasts are its new entries. The log page asks for the whole log by `history/events` (BTN-1256).
   */
  eventLog: import('./event-log/model.js').EventEntry[]
}

/**
 * A CLI whose version differs from the one Even Keel was last checked against (BTN-249, `src/agent/versions.ts`), or an
 * account's daemon on another version than the pin (BTN-250).
 */
export interface CliVersionView {
  /** The agent's name in `AGENTS`. */
  agent: string
  /** The account folder of a daemon; `null` — the installed CLI. */
  account: string | null
  /** The version the installed CLI or the daemon runs. */
  installed: string
  checked: string
  notice: Notice
}

/** One agent's automatic CLI check (`src/cli-check/scheduler.ts`). */
export interface CliCheckView {
  /** The agent's name in `AGENTS`. */
  agent: string
  /** When the check began waiting, began running or ended. */
  at: number
  notice: Notice
}

/** How a changelog version came: the first draft, "write again", the user's edit, the new tasks added. */
export type ChangelogKind = 'draft' | 'again' | 'edit' | 'add'

/** One version of a milestone's changelog draft (BTN-209): the history of the dialog, not a copy of the file. */
export interface ChangelogVersion {
  /** The project key. */
  project: string
  milestone: string
  /** From 1, per project and milestone. */
  number: number
  kind: ChangelogKind
  /** The section, Markdown. */
  text: string
  /** What the page shows the changes against; `null` — nothing, the whole text is new. */
  base: string | null
  /** The user's words of an edit. */
  instruction: string | null
  /** The ids of the tasks the version accounts for. */
  tasks: string[]
  /** How many of the milestone's tasks were open. */
  open: number
  /** ISO. */
  at: string
  /** When it was written to the file, by which commit (empty when the file already had the text). */
  written: { at: string; commit: string } | null
  /** What the agent's turn that wrote it cost; `null` — kept before the cost was. */
  spend: ChangelogSpend | null
}

/** What a turn of its own cost (`Agent.write`). */
export interface TurnSpend {
  /** The model that answered, as the agent names it; `null` — the agent does not say. */
  model: string | null
  tokens: TokenTotals
  /** In dollars at API prices, as the agent counts it; `null` — the agent counts none (Codex). */
  cost: number | null
  durationMs: number
}

/** A changelog turn's cost and the account folder whose limits or credit paid it. */
export interface ChangelogSpend extends TurnSpend {
  account: string
}

/** Every turn of a milestone's changelog versions together. */
export interface ChangelogSpent {
  turns: number
  /** Of the turns with a cost. */
  cost: number
  /** Turns whose agent counts no cost: only their tokens are in. */
  unpriced: number
  tokens: TokenTotals
}

/** What the page asks of the milestone's changelog draft (`src/changelog/drafts.ts`). */
export type ChangelogOp = { op: 'open' } | { op: 'draft' } | { op: 'again' } | { op: 'add' } | { op: 'edit'; instruction: string } | { op: 'write' }

/** A milestone's changelog draft as the page shows it: its newest version, or what a first draft would start from. */
export interface ChangelogView {
  /** The project key. */
  project: string
  milestone: string
  /** The changelog file, relative to the repository's root. */
  file: string
  /** The milestone's newest tag; `null` — not released. */
  released: string | null
  /**
   * The version is written and its section released by the tag since (EKR-129): the window shows the file's released
   * section instead of the version, `null` there when the file has none, and offers only "Add N". `null` — not frozen.
   */
  frozen: { section: string | null } | null
  /** `null` — no draft yet: opening writes none, the user asks for it (`draft`). */
  version: ChangelogVersion | null
  /** Only without a version: the milestone's done and open tasks and the milestone's section the file has now. */
  start: ChangelogStart | null
  spent: ChangelogSpent
}

/** What a milestone's first draft would start from. */
export interface ChangelogStart {
  done: number
  open: number
  /** The section in the file, Markdown; `null` — the file has none. */
  section: string | null
}

/** The packages sessions get (`src/packages/`): the catalog, each project's set and its problems, the keys. */
export interface PackagesView {
  /** The MCP gateway could not listen: no session gets a server. */
  gateway: Notice | null
  packages: PackageView[]
  /** By project key. */
  projects: Record<string, ProjectPackages>
  keys: KeyView[]
  /** Plugins of Even Keel's own marketplace and of those Claude Code knows that are not in the catalog. */
  available: { plugin: string; marketplace: string }[]
  /**
   * Even Keel's own marketplace (the `.claude-plugin/marketplace.json` of its checkout): chain sessions get its plugins
   * without it, sessions started by hand only once Claude Code knows it (`known`); `null` when the checkout has none.
   */
  marketplace: { name: string; dir: string; known: boolean } | null
  /** By project key: the servers of the repository's committed `.mcp.json` that are not in the catalog. */
  imports: Record<string, string[]>
}

export interface PackageView {
  name: string
  kind: 'plugin' | 'mcp'
  /** A plugin of Even Keel's own marketplace that is off and not installed (BTN-2223): its first switch on adds and installs it. */
  offered?: true
  /** Has a current install; an MCP server outside npm has one without a version. */
  installed: boolean
  version: string | null
  /** A later version a plugin's marketplace holds than the install: what Update would bring. */
  latest: string | null
  /** When Claude Code last fetched the plugin's marketplace (ISO): `latest` is as of then. `null` for a folder marketplace and an MCP server. */
  fetched: string | null
  installing: boolean
  /** The last install or update failed. */
  error: Notice | null
  /** The outcome of the last update: `packages.upToDate` or `packages.updated`. */
  note: Notice | null
  default: boolean
  /** The values projects start from; `null` — a secret's (BTN-1116): set, its value never leaves the service. */
  settings: Record<string, string | null>
  servers: string[]
  /** Stdio servers whose command runs as it is (`uvx`, `docker run`, …): a new version may come at each start (BTN-1131). */
  unpinned: string[]
  /** npm runs install scripts of its pinned servers; `null` — the install has no npm server. */
  scripts: boolean | null
  /** Skills, hooks, commands or agents: only Claude Code gets them. */
  extras: boolean
  /** Removed, still held by a running task. */
  removed: boolean
  /** Even Keel's own `checkpoint` (BTN-986): every project has it, with no switches and no removal. */
  builtIn: boolean
}

export interface ProjectPackages {
  /** By package name. */
  cells: Record<string, PackageCell>
  /** Problems of the set as a whole (`noTrackerMcp`). */
  problems: PackageProblem[]
  /** A problem holds the chain: it waits until the problem is gone. */
  blocked: boolean
  /**
   * The tracker's MCP server and whether a package of the set brings it, whatever `brief` is; `through` — only another
   * server brings its tasks: Even Keel's tasks server (BTN-882). `also` — Even Keel's tasks server serves the tracker,
   * the page's default choice (BTN-874); `both` — packages of the set bring both servers, two tool sets of one tracker.
   * `null` — the tracker has none.
   */
  tracker: { server: string; brought: boolean; through?: string; also?: string; both?: boolean } | null
}

export interface PackageCell {
  /** The project's own choice; `null` — the package's default. */
  choice: 'on' | 'off' | null
  enabled: boolean
  /** The project's own values over the package's `settings`; `null` — an own secret, its value kept in the service. */
  own: Record<string, string | null>
  problems: PackageProblem[]
}

export type PackageProblem =
  | { kind: 'notInstalled' }
  | { kind: 'installing' }
  | { kind: 'installFailed'; notice: Notice }
  /**
   * The current install's files are gone on this host and nothing installs them (a state folder restored on another
   * host, BTN-1542): Install brings them; `marketplace` — Claude Code here lacks the plugin's marketplace, add it first.
   */
  | { kind: 'lost'; marketplace?: string }
  | { kind: 'noKey'; variables: string[] }
  | { kind: 'noResponse'; servers: string[] }
  /** A server's first probe has not answered yet. */
  | { kind: 'probing' }
  | { kind: 'noTrackerMcp'; server: string }
  /**
   * The project's agent does not read Claude Code plugins: their hooks stay out, and their skills too unless `skills`
   * (OpenCode takes the skills folders). Does not hold the chain.
   */
  | { kind: 'unsupported'; agent: string; skills?: boolean }
  /** The `browser` package's engine is not on the machine yet or cannot start (BTN-2207). Does not hold the chain. */
  | { kind: 'browser'; notice: Notice }

/** An enabled package of a set that holds the chain, with the problems that hold it (`heldPackages`). */
export interface WaitedPackage {
  name: string
  problems: PackageProblem[]
}

/**
 * What holds a project's launches on a machine (`MachinePort.packagesHeld`, BTN-1524): its gateway does not run, or
 * enabled packages do not answer. `machine` — the machine, where it is not the hub's own.
 */
export interface PackagesHeld {
  machine?: string
  gateway?: true
  packages: WaitedPackage[]
}

export interface SecretsView {
  variables: SecretView[]
  /** A removed key still reaches new sessions: the daemon of the global folder waits for its live sessions to end. */
  sessionsPending: boolean
}

/** A credential the page writes (`src/secrets/`); a secret's value never leaves the service. */
export interface SecretView {
  name: string
  secret: boolean
  places: SecretPlace[]
  readers: SecretReaders
  set: boolean
  /** The value of a variable that is not a secret; `null` for a secret or one not set. */
  value: string | null
  /** Set from outside `.env`: the page cannot change it. */
  outer: boolean
  /** What the global `settings.json` holds for a key that goes to the sessions too; `null` — it does not go there. */
  sessions: 'same' | 'other' | 'none' | null
  /** The page token while the service listens beyond loopback: it cannot be removed. */
  required: boolean
}

export interface ProfilesView {
  profiles: ProfileView[]
  /** Each tracker a profile can be made for, in the adapters' order, then each CI. */
  kinds: ProfileKindView[]
}

/** A tracker's or a CI's profile (`src/profiles/`); a secret's value never leaves the service. */
export interface ProfileView {
  /** `warning` — the grant is another person's than the tracker's credentials (`profiles.mcpOtherAccount`, BTN-590). */
  mcpOAuth?: { state: 'connected' | 'reconnect'; warning?: Notice }
  id: string
  kind: string
  name: string
  /** The kind's profile for the sessions started by hand, the GitHub Actions of other trackers' projects and new projects. */
  isDefault: boolean
  /** Turned off (BTN-830): the service reaches nothing of its host; its projects' chains do not start. */
  disabled: boolean
  /** As its kind's default, its values go into the `settings.json` of sessions started by hand (BTN-1498). */
  handSessions: boolean
  /** The kind's variables, each with what the profile holds. */
  fields: ProfileField[]
  login: string | null
  expiresAt: string | null
  check: ProfileCheck
  /** The keys of the projects that run on it: while there are any, its host fields stay and it cannot be removed. */
  projects: string[]
  /** The remotes whose CI takes its token and shows: what a CI's profile (Forgejo) is used by. */
  ci: CiRemote[]
  /** The remotes whose CI takes its token but is not shown: the token does not reach the repository or its runs. */
  hiddenCi: CiRemote[]
  /** The remotes whose forge refused to open a pull request with its token (`review.denied`, EKR-9). */
  deniedPulls: CiRemote[]
  /** A tracker's: the chain rules it sets for its projects (BTN-66), only the keys set. */
  rules: Partial<Pick<ChainRules, 'active' | 'terminal' | 'requiredLabels' | 'excludedLabels'>>
  /** A tracker's whose kind moves statuses: the statuses it moves its projects' tasks into (BTN-554), only the keys set. */
  moves: StatusMoves
  /** A tracker's: the ids of the projects that run on it or have a feed on it, for the rules' suggestions. */
  projectIds: string[]
}

export interface ProfileField {
  name: string
  secret: boolean
  set: boolean
  /** The value of a field that is not a secret; `null` for a secret or one not set. */
  value: string | null
}

export interface ProfileCheck {
  state: 'unchecked' | 'checking' | 'ok' | 'refused' | 'unreachable'
  /** Why it is not `ok`. */
  error: Notice | null
  at: string | null
}

/** What `profiles/check` answers: the values sign in. */
export interface CheckResult {
  login: string
  /** The name to offer. */
  name: string
  expiresAt: string | null
  /** The name of a profile already signed in as the same account on the same host. */
  duplicate: string | null
  /** The MCP grant is another person's than the tracker's credentials: a warning, saving goes on (BTN-590). */
  mcpWarning?: Notice
}

/** A project's remote with a CI. */
export interface CiRemote {
  project: string
  remote: string
}

export interface ProfileKindView {
  mcpOAuth?: boolean
  /** Sessions reach the kind's MCP server with the tracker's own token (`mcpKeys`), with no MCP setting of its own. */
  mcpShared?: boolean
  kind: string
  title: string
  /** A tracker's kind; else a CI's (Forgejo): no project runs on its profiles, a remote's CI takes one by its host. */
  tracker: boolean
  /** `optional` — a profile may leave it blank (GitLab's address: GitLab.com). */
  fields: { name: string; secret: boolean; optional?: true }[]
  /** Fixed while projects use a profile. */
  hostVariables: string[]
  /** Sets of fields of which a profile fills one (Huly: a token, or an e-mail and a password). */
  alternatives: string[][]
  help: string
  /** A tracker's that moves a task to a named status (BTN-554): its profiles and sources set the status moves. */
  moves?: boolean
}

/** A variable of the pool a package or a tracker reads; its value never leaves the service. */
export interface KeyView {
  name: string
  set: boolean
  /** The packages whose servers read it. */
  packages: string[]
}
