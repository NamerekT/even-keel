import type { CiVerdict, RedRun } from '../ci/verdict.js'
import type { EventDraft } from '../event-log/model.js'
import type { Changes, FinishOutcome } from '../git/types.js'
import type { Language } from '../language.js'
import type { MachineChoice, MachineSystems } from '../machine/choice.js'
import type { MachinePort } from '../machine/port.js'
import type { Notice } from '../notice/notice.js'
import type { ProjectFolder } from '../projects/folders.js'
import type { Opened, PullRequest, ReviewCheck } from '../review/model.js'
import type { ConflictFile, PackagesHeld } from '../state.js'
import type { Task, TaskMilestone } from '../tracker/model.js'
import type { NewTask } from '../tracker/source.js'
import type { SequencedMilestone } from './milestone-sequence.js'
import type { MoveWhen } from './moves.js'
import type { QuietWaits } from './quiet.js'
import type { FailedLaunch } from './relaunch.js'
import type { HandoffSession, LimitHold, RelayAction } from './relay.js'
import type { ChainRules } from './rules.js'
import type { ChainStop } from './stops.js'

export interface CurrentTask {
  task: string
  sessionId: string | null
  since: string
  resumedAt?: string
  limit?: LimitHold
  /** When the dispatcher began launching or handing the task over; gone once the new session id is known. */
  starting?: string
  /** The start is the user's answer going to the same session, not a new one. */
  answering?: true
  /** What the start of a running task's session is; a service restart cut short keeps it for the chain to see it through. */
  move?: Move
  /** The answer being delivered, and the question it answers. */
  reply?: string
  ask?: string
  /** The user's message a `message` move started the current session with, for the chat while it boots (BTN-1281); the next move drops it. */
  message?: string
  /** Whether the session's last turn left the task merged into main, as the landing last checked it (BTN-1834, `mergingTasks`). */
  merge?: MergeFact
  /**
   * The broken-off turn (`HandoffSession.cutOff`) the chain has dealt with (BTN-1970): continued it, or left it to the
   * user. A second restart in a row sends it nothing again.
   */
  cutOff?: string
  /** The task is on its way off its machine (BTN-2513); kept, so that a restart midway sees the move through. */
  leaving?: Leaving
  /** The session asked for another machine and stays where it is (BTN-2513). */
  stays?: MachineStays
}

/** Where a task goes from its machine on its session's `CHANGE MACHINE:` line. */
export interface Leaving {
  /** The task's own machines from now on. */
  to: string[]
  /** They are written into the task's run already: a person's later change of them stands. */
  chosen?: true
}

/** Why a `CHANGE MACHINE:` line moved nothing. */
export interface MachineStays {
  /** The `lastReplyAt` of the turn the line ended: a later turn asks anew. */
  at: string | null
  why: Notice
  /** The task's own machines then, `null` — it had none: another choice made since is looked at. */
  choice: string[] | null
}

/**
 * `at` — when the dispatcher checked, `lastReply` — the session's last reply it checked after. The page trusts it for a turn
 * that ended before `at`; a later turn waits for the next check.
 */
export interface MergeFact {
  session: string
  state: 'merged' | 'unmerged'
  at: string
  lastReply: string | null
}

export type ReturnReason = 'returned' | 'unblocked' | 'unskipped'
/**
 * A new session the chain starts by itself in place of one whose launch failed (BTN-2734): the task's launch changed
 * (`relaunch`), or the same account answers again (`recovered`).
 */
export type RelaunchCause = 'relaunch' | 'recovered'
/** `message` — "New session with this message" from the chat (BTN-757): a restart whose new session gets the user's message. */
export type Move = 'answer' | RelayAction | 'restart' | 'message' | 'checkpoint' | 'review' | ReturnReason | RelaunchCause

export interface ActiveChain {
  project: string
  /**
   * The machine this lane of the project runs its tasks on (BTN-993); absent — the own machine. A project runs as many
   * lanes at once as its width allows, each an active chain of its own; the first of them is its head.
   */
  machine?: string
  current: CurrentTask | null
  paused: boolean
  error: Notice | null
  /** The task whose launch block the pause is: the lane ends once the task has left its machine (BTN-2135). */
  refused?: string
  limitUntil?: string
  /**
   * The model's own week is used up on the account the next task would start on (BTN-816): the chain holds the task
   * until the week opens. `until` — when it opens, unknown without it: the poll is then the only thing that can tell.
   */
  modelWeek?: ModelWeekHold
  /**
   * The packages of the lane's machine hold the next launch, where that machine is not the hub's own (BTN-1524): the
   * page reads the own one's from the state's `packages`, but not another's.
   */
  packagesWait?: PackagesHeld & { machine: string }
  /** Unattended, a launch refused for want of a slot leaves the chain running; `at` is the last attempt. */
  slotWait?: { notice: Notice; at: string }
  /**
   * The next launch waits for the CI's verdict on this push of main; `local` — for the project's own check of it,
   * `after` — for the project's `commands.afterGreen` on it; `by` — for the fix of the red commit by another project
   * of the same remote (BTN-217), since that fix began.
   */
  ciWait?: { commit: string; since: string; local?: true; after?: true; by?: string }
  /** The next launch waits for its account's first limits poll since the start (BTN-595); the page shows it (BTN-619). */
  limitsWait?: LimitsWait
  closing?: string
  /** The task whose working session a red main stopped (BTN-115); it goes on once the fix is judged. */
  interrupted?: Interrupted
  /** The chain exists only for the fix session of a red main or a carry session (BTN-369) and ends with them. */
  fixOnly?: true
  /** Such a chain opened over a project that waits for new tasks (BTN-2666): it goes back to waiting once over. */
  awaits?: true
  /** "Stop after this task" (BTN-230): the chain sees its current task through Done and the cleanup, then stops instead of taking the next one. */
  stopAfter?: true
}

/** `account` — the folder key; `next` — when the next poll is due, `null` — one is running or waits for the accounts. */
export interface LimitsWait {
  account: string
  next: string | null
}

/** The model's own week used up on the account a session would start on (BTN-816). */
export interface ModelWeekHold {
  /** The model's name as the server gave it ("Fable"). */
  model: string
  /** When the week opens; `null` — the server named no reset, and only a poll can tell. */
  until: string | null
}

export interface Interrupted {
  task: string
  sessionId: string
  /** When the chain took the task. */
  since: string
  /** When the session was stopped. */
  at: string
  /** The red commit of main. */
  commit: string
  /** Main after the fix landed; unset — the fix was skipped. */
  fixed?: string
}

export interface Leftover {
  task: string
  at: string
  notice: Notice
}

/** A task branch still to be deleted on a remote that was out of reach at its task's cleanup (BTN-2585). */
export interface BranchCheck {
  task: string
  /** What the last try failed with, its `branch` and `remote` in the params; the task's warning once given up. */
  warning: Notice
  /** The machine whose cleanup deleted the local branch: it gets the tries. */
  machine?: string
  /** The tries after the cleanup's own one. */
  tries: number
  /** When the next try is due, ms. */
  due: number
}

export interface ChainState {
  /** Running and paused chains in start order; at most `parallel` of them take new chains from the queue. */
  active: ActiveChain[]
  queue: string[]
  orders: Record<string, string[]>
  skipped: Record<string, string[]>
  leftovers: Record<string, Leftover[]>
  released: Record<string, string[]>
  /** Released tasks whose resting session may be replaced when they return to the chain. */
  shelved: Record<string, Shelved[]>
  unattended: boolean
  /** Chain sessions start without claude.ai skills and plugins and with the hidden skills only for `/name`. */
  trimTools: boolean
  /** What the CI said of each project's main and what the chain waits on. */
  ci: Record<string, MainGate>
  /** The pull requests Even Keel opened for the project's tasks in PR mode (BTN-205), until each is closed and cleaned up after. */
  reviews: Record<string, PullRequest[]>
  /** The landings of the project's tasks into the main of its remotes that have not gone through yet (BTN-1581). */
  landings: Record<string, Landing[]>
  /** The stop blocks the person put into the project's chain (BTN-980), in the order they were put. */
  stops: Record<string, ChainStop[]>
  /** The deletions of task branches on a remote awaiting their next try. */
  branchChecks: Record<string, BranchCheck[]>
}

/** A task, a fix or a carry whose merge did not land at once: returned to its session, or waiting for the remote. */
export interface Landing {
  task: string
  /** How many times the landing returned the task to its session since its last landing or a person's answer; at most 3. */
  rounds: number
  /** The session resolves a conflict or a red check of its landing: the next start of the project waits on it (#2). */
  resolving?: true
  /** The message for the session the chain could not deliver yet: its account's limit, a launch block. */
  message?: string
  /** A remote is out of reach: the task is not done, its session is told nothing, the landing is tried again. */
  waitingRemote?: true
  /** The network failures in a row, for the waits between tries. */
  failures?: number
  /** When the next try is due after a network failure, ISO. */
  retryAt?: string
}

/** A push of main by the cleanup after Done that the CI has not judged yet. */
export interface MainPush {
  commit: string
  /** When Even Keel pushed it. */
  at: string
  /** The tasks it brought, with those of earlier pushes not judged before it came. */
  tasks: string[]
  /** Main's tree is the tree the project's check before the merge of the last task reported it passed on (EKR-103). */
  checked?: true
  /** The check before the merge of the last task sent no report: nothing shows it ran (EKR-103). */
  unreported?: true
}

/** A failed run no runner took that Even Keel reruns (BTN-2683), in the gate of one project that watches it. */
export interface RunnerRetry {
  commit: string
  /** `stoppedAt` of the latest ending without a runner. */
  ended: string
  /** When the next rerun is due. */
  next: string
  /** Reruns spent on the run, made by Even Keel or seen made by anyone. */
  attempts: number
  /** The rerun after `ended` is among `attempts`: asked for by Even Keel or seen under way. */
  counted?: true
  /** No more reruns: the token may not make one, or a newer commit came. */
  stopped?: 'refused' | 'superseded'
  /** The latest ending or rerun: the late watch of a push lasts `LATE_MS` past it. */
  at: string
}

export interface MainGate {
  /** The last commit of main the CI or the project's check passed. */
  green?: string
  check?: MainPush
  /**
   * The chain's push left unchecked because no runner took it (BTN-719) or the CI did not answer (`unanswered`,
   * EKR-136): the launch went on, but a verdict said later still judges it, a red one as any red main. The next push of
   * the chain ends the watch, or `LATE_MS` without a rerun for want of a runner to wait for.
   */
  late?: { push: MainPush; unanswered?: true }
  /** The runs rerun for want of a runner, by `retryKey`. */
  retries?: Record<string, RunnerRetry>
  /** A push the CI could not judge: the project's check runs on it in the next task's place before that task starts. */
  local?: MainPush
  /**
   * The task Even Keel created to fix a red main, from its creation until a push of it is judged. Without a task
   * (`ci.fixTask` off) `task` is the fix session's name and `report` its prompt, kept until its branch lands.
   */
  fix?: { task: string; at: string; commit: string; report?: string; reran?: true }
  /**
   * The rerun of a red commit's failed jobs (BTN-846), one per commit, kept until another commit is rerun: `runs` are
   * the failed runs as they ended then (`failedKey`) — while one is still so, the rerun has not ended.
   */
  rerun?: { commit: string; at: string; runs: string[] }
  /** The last green commit the project's `commands.afterGreen` were started on, written before they start. */
  afterGreen?: string
  /** When that run started and how it ended, for the page (BTN-829). */
  afterGreenRun?: AfterGreenRecord
  /** On a release project's gate: the carry of its branch a session resolves, from "Resolve with the agent" until it lands or is skipped. */
  carry?: CarrySession
  /**
   * The fix and carry sessions skipped in this project's chain, by name (BTN-692): alive and untouched, so a new fix or
   * carry of the same name starts a session of its own instead of taking one of these. Forgotten at the name's cleanup.
   */
  skippedSessions?: Record<string, string[]>
}

/**
 * A release project's carry git could not merge, resolved by a session without a task (BTN-369) in the project it
 * merges into (`into`). It is done once `into`'s branch has `commit`, the release branch when the user asked.
 */
export interface CarrySession {
  /** The session's name, `EKR-CARRY` (`carryNameOf`). */
  task: string
  into: string
  at: string
  commit: string
  /** The commits of the release branch `into`'s branch lacked when asked. */
  commits: number
  /** The session's prompt in `into`'s `promptLanguage`: what to merge and what conflicted. */
  report: string
  /** The conflicted files with their lines when asked (EKR-135): the page shows them after a restart, when the merger's memory has none. */
  conflict?: ConflictFile[]
}

/** The fix of a red main a session without a task does or is about to do. */
export interface SessionFix {
  task: string
  commit: string
  report: string
  /** Even Keel reran the failed jobs once and they failed again (BTN-846): the session is not to rerun them to test for a flake. */
  reran?: true
}

/** A resting session left behind by a released task; one someone talked to since is not replaced. */
export interface Shelved {
  task: string
  sessionId: string
  at: string
  /** Absent for a task that left for an inactive status, including older records. */
  reason?: ReleaseReason
  blockers?: string[]
  /** The user's answer to the session, kept until the chain is back at the task (BTN-2187). */
  answer?: HeldAnswer
}

/** The user's answer to a skipped task, given while its chain ran another one. */
export interface HeldAnswer {
  /** The session the user answered. */
  sessionId: string
  /** Its open question the answer is for; `null` — it asked in words. */
  ask: string | null
  /** What the session gets. */
  prompt: string
  /** The user's own words, and the files they sent along. */
  text: string
  files: string[]
  /** What the session asked in words, for a new session if this one is gone; `null` — `prompt` names the question. */
  question: string | null
  at: string
}

export type ReleaseReason = 'postpone' | 'skip'

/**
 * How the fix of a red main ended (BTN-153): its branch landed in main, the user gave it up and main stayed as it
 * was, or its session found nothing to fix and the red commit turned green, as after a rerun (EKR-88), or main went
 * green past it outside the chain (BTN-1328); how a carry
 * ended (BTN-369): the release commits are in the branch, or it was given up.
 */
export type FixOutcome = 'landed' | 'dropped' | 'unneeded' | 'carried'

/**
 * Why a new session with a handoff followed a cold cache; a launch without one in the journal is a `limit`. `credit` —
 * the API key ran out of money; `message` — of a `restart`: the user sent a chat message as a new session (BTN-757);
 * `transient` — the same session resumed after a temporary model error; `landing` — the task's merge did not land in the
 * remote's main and went back to its session, resumed or handed over (BTN-1581); `cutOff` — the same session told to go
 * on after a restart broke its turn off (BTN-1970); `packages` — only in entries of versions whose chat had
 * "Reconnect" (BTN-2041, gone with BTN-2319).
 */
export type RelayCause = 'limit' | 'credit' | 'mainFixed' | 'review' | 'landing' | 'message' | 'transient' | 'cutOff' | 'packages' | ReturnReason | RelaunchCause

export interface LaunchEntry {
  at: string
  project: string
  task: string
  sessionId: string
  /**
   * Of an entry that started a session (`startsSession`): what it was launched on (`launchSignature`), by which a failed
   * launch knows the task's launch has changed (BTN-2734). Set by the hub; absent in an entry from before.
   */
  run?: string
  /**
   * `review` — the pull request feedback delivered to the task's session, or a launch with it; `opened` — a pull request
   * opened on the session's mark, no launch (BTN-863; such an entry before it is a `review` without `previous`);
   * `limitStop` — Even Keel stopped the session on a spent allowance (`OverageStops`, EKR-246), no launch;
   * `changeMachine` — the session gave its task back for another machine (BTN-2513), no launch either.
   */
  reason?: RelayAction | ReleaseReason | FixOutcome | 'restart' | 'checkpoint' | 'answer' | 'review' | 'opened' | 'limitStop' | 'changeMachine'
  /** Of a `changeMachine`: the machines and systems the task went to (`MachineChoice`), and the session's reason. */
  to?: string[]
  why?: string
  /** What made the new session of a `relay` (or a `resume` that goes on, or a `review` handover): kept in `extra`, `reason` stays for Tally. */
  cause?: RelayCause
  /** Of an `answer`: it decided a tool call waiting to be approved, so the turn went on with no stop and no resume (BTN-2131). */
  approval?: true
  /** Of a `skip`: unattended mode made it, the session had been quiet for `quietMinutes` (BTN-2139); absent — a person pressed Skip. */
  unanswered?: true
  previous?: string
  blockers?: string[]
  /**
   * The commit of main the entry of a fix is about: red at its launch, the one main went out at when it landed; of a
   * carry's launch — the release commit it carries.
   */
  commit?: string
  /** The release commits a carry brought, on its `carried` entry. */
  commits?: number
  /** Only in entries from before BTN-2104: the provider the pool had no account for, so the session ran on the project's. */
  fallback?: string
  /**
   * Where the task was read from at the launch (BTN-66): the tracker profile, the task's link and its title — Tally and
   * the archive know a task of a feed or of a profile gone since by them. Set by the service, where it knows them.
   */
  profile?: string
  url?: string
  title?: string
  /**
   * The machine the task ran on (BTN-993): its `machine_tasks` row, the own machine for a task without one. Set by the
   * service — a machine's move as the machine that sent it (BTN-1800); absent in an entry from before machines, which ran
   * on the own one, and in a move's entry from before BTN-1800 (`sessionLaunchMachine`).
   */
  machine?: string
}

/** A session the chain started. */
export interface Launched {
  sessionId: string
}

/** What the page needs of a blocker to tell whether it still holds and to name it. */
export type BlockerRef = Pick<Task, 'id' | 'title' | 'status'>

export interface ProjectOrder {
  order: string[]
  waiting: string[]
  /** The waiting blockers missing from the project task list (parents, other projects); set when there are any. */
  outside?: Task[]
  /**
   * Every blocker of the open tasks that the project task list lacks and the tracker gave, closed ones too: a lock counts
   * only the open ones (EKR-276). Set when there are any.
   */
  blockers?: BlockerRef[]
  /** Open tasks the chain does not take yet by their status or a missing required label, and that no chain task waits on. */
  backlog: string[]
  /**
   * For the backlog tasks and the project's own waiting blockers the chain would take once their status is active: the chain
   * task each would stand right before, `null` for the end. Set when there are any.
   */
  landing?: Record<string, string | null>
  /** The milestone a landing preview would get on entry; absent when it keeps its own. */
  landingMilestones?: Record<string, TaskMilestone>
  /** Those of them whose move would leave the chain without an order, with the reason. Set when there are any. */
  refused?: Record<string, Notice>
  /**
   * For the chain's, the backlog's and the waiting tasks whose rules require a label: `true` — the task has one, "To the
   * backlog" takes them off; `false` — it has none, "Into the chain" puts one on (BTN-509). A task an excluded label keeps out
   * is not listed. Set when there are any.
   */
  requiredLabel?: Record<string, boolean>
  /**
   * The backlog's tasks an outsider changed the text of after their entry label (`changedAfterEntry`, BTN-1124): "Into the
   * chain" puts the label on again once a person read it (BTN-1135). Set when there are any.
   */
  changed?: string[]
  /** The project's tasks with a pull request open or closed but not cleaned up after; set when there are any. */
  reviews?: ReviewView[]
  /**
   * The milestones of the chain's and the backlog's tasks in the order the chain goes by (BTN-792): the saved one with
   * `fresh` for a milestone it lacks, else the automatic one. Set when there are any.
   */
  milestones?: SequencedMilestone[]
  /**
   * The stop blocks of the chain (BTN-980), highest first, each with the task it stands right above in `order` now, `null`
   * — at the end of its milestone. Set when there are any.
   */
  stops?: ChainStop[]
  error: Notice | null
}

export interface ReviewView {
  task: string
  number: number
  url: string
  /** Feedback waits for the task's session. */
  feedback: boolean
  closed?: PullRequest['closed']
}

/** How the cleanup after a task with a pull request goes: its branch is deleted unmerged and on the pull request's remote. */
export interface PullCleanup {
  force: true
  remote: string
  /** Closed without a merge: the task is not done, so it is not archived. */
  unmerged?: true
}

/** PR mode (BTN-205): a task's session marks its turn's end, Even Keel pushes its branch and opens a pull request. */
export interface ReviewDeps {
  /** The project's `pullRequests` setting. */
  on: (project: string) => boolean
  /**
   * Pushes the branch of the session's folder and opens its pull request, or finds the open one. `null` — the branch
   * has nothing beyond main and its worktree is clean: there is nothing to open.
   */
  open: (project: string, task: string, session: HandoffSession) => Promise<(Opened & { remote: string }) | null>
  check: (project: string, pull: PullRequest) => Promise<ReviewCheck>
  /**
   * Moves the task of a merged pull request (`merged`), or of one with nothing to open, to its done status in the
   * tracker; one closed already is fine. A merged one's refusal is kept and retried with the merge closer's (BTN-1163).
   */
  complete: (project: string, task: string, merged: boolean) => Promise<void>
}

/** Out of PR mode, a task whose session marks it `NO CHANGES:` (EKR-10): nothing to merge, so no merge closes it. */
export interface UnchangedDeps {
  /** What the session's folder holds beyond the project's main branch. */
  changes: (project: string, workdir: string) => Promise<Changes>
  /** Moves the task to Done in the tracker and puts `comment` on it; one closed already is fine. */
  complete: (project: string, task: string, comment: string) => Promise<void>
  /**
   * "Accept as answer" (BTN-885): puts `comment` on the task, then moves it to Done. The comment is the answer, so
   * one that fails rejects and the task stays open.
   */
  accept: (project: string, task: string, comment: string) => Promise<void>
}

/** What the chain asks of a task's choice of machines to follow a `CHANGE MACHINE:` line (BTN-2513). */
export interface PlacingDeps {
  /** The entry of a choice a name stands for: a machine of the project or a system; `undefined` — neither. */
  entryOf: (project: string, name: string) => string | undefined
  /** The task's own machines (`TaskRun.machines`); `undefined` — it has none, its component decides. */
  choice: (project: string, task: string) => MachineChoice | undefined
  choose: (project: string, task: string, choice: string[]) => void
  systems: () => MachineSystems
  /** The task went to another machine by such a line before: a second time could go round for ever. */
  moved: (project: string, task: string) => boolean
  /** Tells the task's event log where the task went from and to, and why. */
  told: (project: string, task: string, from: string, to: MachineChoice, why: string) => void
}

export interface DispatcherDeps {
  /** The machine executes commands and supplies session, account and repository facts. */
  machine: MachinePort
  /** Hub: keep the task in the archive before its machine cleanup. */
  archiveClosed?: (project: string, task: string) => void
  /** Hub: a closed task for the project's reports (BTN-2430), again when its machine, off the link at first, has cleaned up. */
  recordClosed?: (project: string, task: string, outcome: FinishOutcome | 'away') => void
  /** Writes an entry of the event log: the chain that ran out of tasks (BTN-123); absent — none written. */
  event?: (draft: EventDraft) => void
  /** The projects of the config as it is now, in the person's order (`src/projects/order.ts`): the queue keeps to it. */
  projects: () => string[]
  /** Keeps a new order of the projects; `projects` answers in it at once. */
  saveProjectOrder?: (order: string[]) => void
  /** The person's folders of projects (`src/projects/folders.ts`): their projects stand together in the order. */
  projectFolders?: () => ProjectFolder[]
  saveProjectFolders?: (folders: ProjectFolder[]) => void
  /** How many chains run at once; the rest wait in the queue. With `machines` — the own machine's capacity. */
  parallel: () => number
  /** The machines tasks go to (BTN-993); absent — the own machine alone, `parallel` its capacity, every project one lane. */
  machines?: ChainMachines
  /** A project's priority for a free place (`priority`, BTN-2665); absent — every project has the default. */
  priority?: (project: string) => number
  /** The project's current "Wait for new tasks" setting (`waitForTasks`, BTN-2666); absent means off. */
  waitsForTasks?: (project: string) => boolean
  /** How long a step waits for a landing before it goes on in the background (`LANDING_WAIT_MS`); for tests. */
  landingWaitMs?: number
  /** The project's chain rules; with a task, the rules of the feed it comes from (BTN-66), whose tracker has statuses of its own. */
  rules: (project: string, task?: string) => ChainRules
  /** The project's current `fillMilestone` setting; absent means off. */
  fillsMilestone?: (project: string) => boolean
  /** The project's current `landingHold` setting (BTN-1582), read on every launch; absent means on. */
  landingHold?: (project: string) => boolean
  /** The project's current waits of unattended mode, in minutes (BTN-2462); absent — `DEFAULT_QUIET`. */
  quiet?: (project: string) => QuietWaits
  /** The project's saved milestone order by label (BTN-792); empty or absent — the automatic one. */
  milestoneOrder?: (project: string) => readonly string[]
  /**
   * Why no session of the project starts now; `task` — the one about to start, its label may pick another agent.
   * Without a task only the project's own requirements are checked, not an agent or account (BTN-521). `machine` — the
   * lane's, where a task bound to none yet would go (BTN-1986); absent — any machine it may go to.
   */
  blocked: (project: string, task?: string, machine?: string) => Notice | undefined
  save: (state: ChainState) => void
  journal: (entry: LaunchEntry) => void
  /**
   * Moves the task to the status its source chose for its start or its pull request (BTN-554), only forward; never
   * throws, a refusal is the page's to show. Absent — no moves.
   */
  moveStatus?: (project: string, task: string, when: MoveWhen) => Promise<void>
  now: () => Date
  /**
   * `brief` is off and no package of the project brings its tracker's MCP server (`chain.noTrackerMcp`, BTN-656): a
   * session would not see its task. The chain pauses on it and goes on by itself once it is gone.
   */
  trackerBlock: (project: string) => Notice | undefined
  /**
   * Why a user's Start does not go by the project's last task list (BTN-830): its profile is turned off, or the list was
   * read before its tracker last answered again. Start reads the tracker anew first and refuses if the reason stays.
   */
  listBlock?: (project: string) => Notice | undefined
  /** The language of the prompts of the task's project. */
  promptLanguage: (task: string) => Language
  /** The main branch of the task's project, which the prompts name. */
  mainBranch: (task: string) => string
  /** Whether the task's project is in PR mode, which the prompts name; absent — it is not. */
  pullRequests?: (task: string) => boolean
  /**
   * The machine of the task's session `sessionId` as the page names it, when the task's project brings the logbook package
   * (BTN-1781): a handover then names the session for its tools instead of its transcript. Absent or `undefined` — no package.
   */
  logbook?: (task: string, sessionId: string) => string | undefined
  /**
   * Whether the task's project has no git (BTN-883): its folder is shared by its tasks, the prompts name no branch or
   * merge, and the mark at a turn's end closes the task with the session's last message as the comment. Absent — it has.
   */
  plain?: (task: string) => boolean
  /**
   * Whether the task's project continues a turn a restart broke off by itself (`continueCutOff`, BTN-1970, invariant 1,
   * exception 15). Absent — it does not.
   */
  continueCutOff?: (task: string) => boolean
  /** Reads the project's tasks from its tracker anew and hands them over (`setTasks`); resolves once done or failed. */
  refresh: (project: string) => Promise<void>
  /** Puts an answer the chain kept and could not deliver back into the chat of its session (BTN-2187); absent — only the log has it. */
  giveBack?: (project: string, task: string, sessionId: string, words: Pick<HeldAnswer, 'text' | 'files'>) => void
  log: (message: string) => void
  /** The failed launch a task's session stands on (`failedLaunches`); `undefined` — none. Absent — none is told. */
  failedLaunch?: (project: string, task: string, sessionId: string) => FailedLaunch | undefined
  /** Without it the chain neither waits for the CI after a push of main nor reacts to a red one. */
  main?: MainCheckDeps
  /** Without it no project is in PR mode. */
  reviews?: ReviewDeps
  /** Without it a `NO CHANGES:` mark closes nothing. */
  unchanged?: Pick<UnchangedDeps, 'complete' | 'accept'>
  /** Without it, or without `machines`, a `CHANGE MACHINE:` mark moves nothing. */
  placing?: PlacingDeps
}

/**
 * The machines of the chain's pull (BTN-993): a machine with a free place takes the first project, in the chain's
 * order, whose pool it is in, whose lanes are fewer than its width and that has a task ready for it.
 */
export interface ChainMachines {
  /** The installation's own machine, the one of a lane without `machine`. */
  own: () => string
  /** The machines that take tasks now, in the order they pull, the own one first; one off the link is not listed. */
  list: () => Array<{ id: string; capacity: number }>
  /** The project's pool has the machine, turned on. */
  serves: (project: string, machine: string) => boolean
  /**
   * How the project's list has the machine (BTN-2424): turned on, whether or not it serves now, or turned off;
   * `undefined` — not there or revoked. Absent — on where it serves.
   */
  listed?: (project: string, machine: string) => 'on' | 'off' | undefined
  /** How many of the project's tasks run at once (`width`, 1 by default). */
  width: (project: string) => number
  /**
   * "Lanes by component" (`componentLanes`, BTN-1273), off by default: a lane takes no task of the tracker component a
   * sibling lane of the project holds; a task without one goes as ever. Absent — off.
   */
  componentLanes?: (project: string) => boolean
  /**
   * The machine the task stays with, bound there and not cleaned up yet. Once launched, one gone keeps it too (BTN-1270):
   * only a person moves it elsewhere ("Reassign"); never launched, it can go by `unbind`.
   */
  holder: (project: string, task: string) => string | undefined
  /** The task launched on the machine, which then keeps it whatever its pin says later. Absent — every held one did. */
  launched?: (project: string, task: string, machine: string) => boolean
  /**
   * The machine has an account of the task's agent, or no machine of the project's pool has one; never the machine the
   * task was moved off, nor one off the task's pin unless the task launched there (BTN-2120).
   */
  runs: (project: string, task: string, machine: string) => boolean
  /** The machine was revoked: its lanes end, their tasks staying with it. Absent — none is. */
  gone?: (machine: string) => boolean
  /** The machine is on the link now, the own one always: a landing there holds the project's turn (BTN-1583). Absent — every one is. */
  online?: (machine: string) => boolean
  /**
   * The machine moves to the hub's build, which the hub asked for (BTN-1925): its lanes are not stepped until it is back,
   * so the restart cuts no move of theirs. Absent — none is.
   */
  updating?: (machine: string) => boolean
  /** The task goes to the machine: its facts and its launch are asked there from now on. */
  bind: (project: string, task: string, machine: string) => void
  /**
   * Lets the task go off the machine when it never launched there (BTN-1974): no launch of it there, no session of it in
   * the machine's facts. `false` — the row names another machine, or the task did launch there and stays. Absent — none goes.
   */
  unbind?: (project: string, task: string, machine: string) => boolean
  /**
   * The switch "Go on where a limit is left" (`switchOnLimit`, BTN-996), off by default: on, a task not started yet
   * leaves a machine whose limit is spent for one with limit left. Until machines have owners (BTN-502) every machine
   * counts as one person's, so the switch decides for each of them. Absent — off.
   */
  switchOnLimit?: () => boolean
  /** A new session of the task on the machine would wait for no limit: its account's limits are read and none it needs is spent. */
  hasLimit?: (project: string, task: string, machine: string) => boolean
  /** The task went to another machine past a limit: a line of the event log tells the page. */
  limitMoved?: (project: string, task: string, from: string, to: string) => void
}

export interface MainCheckDeps {
  /** The other projects guarding the same main of the same remote (BTN-217): a red main of one is red for all. */
  peers: (project: string) => string[]
  /** What the project's counted CIs say of a commit pushed at `since`. */
  verdict: (project: string, commit: string, since: string) => CiVerdict
  /** The project's counted CIs are asked again for a while, though no run is under way: a rerun may change a verdict (EKR-88). */
  lookAgain: (project: string) => void
  /** `ci.rerunFailed` (BTN-846): the first red verdict on a commit reruns its failed jobs before anything is fixed. */
  rerunFailed: (project: string) => boolean
  /** Reruns the failed jobs of each run; throws why one was not rerun (`ci.rerunUnsupported`, `ci.rerunDenied`, …). */
  rerun: (project: string, failed: RedRun[]) => Promise<void>
  /** Writes an entry of the event log. */
  event: (draft: EventDraft) => void
  /** The remote's main by project, where the project's counted CIs have read it and agree on it (BTN-707). */
  remoteHeads: () => Record<string, string>
  /** How long the next launch waits for the verdict: `null` — as long as it takes, `0` — not at all. */
  waitMs: (project: string) => number | null
  /** `greens` — the last green commits of the project and of its peers (BTN-702): a commit behind any of them is no suspect. */
  report: (project: string, push: MainPush, failure: MainFailure, greens: string[]) => Promise<RedReport>
  /** Creates a task in the project's tracker ready for the chain; `null` — the tracker cannot create tasks. */
  create: (project: string, task: Omit<NewTask, 'project'>) => Promise<string | null>
  comment: (task: string, body: string) => Promise<void>
  /** The project's check (BTN-104): no commands — none; `recheck` — run it on main when main is not what it ran on. */
  checking: (project: string) => { commands: string[]; recheck: boolean }
  /** `ci.fixTask`: a red main becomes a task in the tracker rather than a session without one. */
  fixTask: (project: string) => boolean
  /** The name the project's fix session runs under: `ABC-FIX`. */
  fixName: (project: string) => string
  /** Whether the project has `commands.afterGreen` (BTN-156). */
  afterGreen: (project: string) => boolean
  /** Main of the project went green at `commit`: the machines elsewhere of its pool run their commands after it (BTN-994). */
  green?: (project: string, commit: string) => void
}

/** `skipped` — the guard kept the checkout untouched, or the run could not start. */
export type AfterGreenRun = { state: 'done' } | { state: 'failed'; failure: CheckFailure } | { state: 'skipped'; reason: Notice }

/** How a run of `commands.afterGreen` ended (BTN-829): the failed command's output stays in the log. */
export type AfterGreenEnd = { at: string } & ({ state: 'done' } | { state: 'failed'; command: string; code: number } | { state: 'skipped'; reason: Notice })

/** The last run of the project's `commands.afterGreen` (BTN-829); no `end` — still going, or the service stopped before it ended. */
export interface AfterGreenRecord {
  commit: string
  since: string
  end?: AfterGreenEnd
}

/** Who pushed a commit of main, as the service saw it (BTN-829): the chain after a task, or a person by hand (BTN-707). */
export type PushBy = 'chain' | 'hand'

/**
 * What the chain knows of the project's main for the CI panel (BTN-829). The late watch and who pushed are kept in
 * memory only, so a restart forgets them as it ends their effect.
 */
export interface MainCiView {
  /** The chain is still judging this push, including the request and wait for a rerun; its raw CI red is not final. */
  judging?: string
  /**
   * A push no runner took in time that a run taken later still judges (BTN-719), and until when; `unanswered` — the CI
   * did not answer instead, and what it says later judges the push (EKR-136).
   */
  late?: { commit: string; until: string; unanswered?: true }
  /** Only for a project with `commands.afterGreen`; `running` — the run is going on now. */
  afterGreen?: AfterGreenRecord & { running: boolean }
  /** The latest pushes of main the service saw, by commit. */
  pushes: Record<string, PushBy>
}

/** The first command of the project's check that failed, with its output. */
export interface CheckFailure {
  command: string
  code: number
  output: string
}

export type MainCheckRun = { state: 'green' } | { state: 'red'; failure: CheckFailure } | { state: 'skipped'; reason: string }

/** What found main red: the CI's failed runs or the project's own check. */
/** `reran` — Even Keel reran the failed jobs once and they failed again (BTN-846). */
export type MainFailure = { ci: RedRun[]; reran?: true } | { check: CheckFailure }

/** The fix task's title and description, the comment for a fix task already open, and the prompt of a fix session without a task. */
export interface RedReport {
  title: string
  description: string
  comment: string
  prompt: string
}

export function emptyChainState(): ChainState {
  return { active: [], queue: [], orders: {}, skipped: {}, leftovers: {}, released: {}, shelved: {}, unattended: false, trimTools: true, ci: {}, reviews: {}, landings: {}, stops: {}, branchChecks: {} }
}

export function newChain(project: string): ActiveChain {
  return { project, current: null, paused: false, error: null }
}
