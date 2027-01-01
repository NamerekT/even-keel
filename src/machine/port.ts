import type { AfterGreenRun, Launched, LimitsWait, MainCheckRun, ModelWeekHold, PullCleanup } from '../chain/model.js'
import type { AccountNow, HandoffReason, HandoffSession, LimitedSession } from '../chain/relay.js'
import type { LandOutcome } from '../git/landing.js'
import type { ForwardOutcome } from '../git/sync.js'
import type { Changes, FinishOutcome } from '../git/types.js'
import type { OverageSession } from '../limits/overage-session.js'
import type { Notice } from '../notice/notice.js'
import type { PullPush, PullPushRequest } from '../review/model.js'
import type { PackagesHeld } from '../state.js'
import type { MovesPort } from './move-call.js'
import type { TaskBrief } from '../tracker/source.js'

/** Whose words a reply carries and how they may reach the session (`MachinePort.reply`). */
export type ReplyFrom = boolean | 'typed'

/** Prepared on the hub; applied and retained on the machine without a tracker read. */
export interface LaunchBrief {
  prompt: string
  task?: TaskBrief
  /**
   * The memory server's tools and the index of the project's records (`withMemory`, BTN-1029): the machine adds it
   * after `prompt` for an agent without file memory alone (`readsFileMemory`, BTN-1647). None — the set has no server.
   */
  memory?: string
  /**
   * The task was moved here by hand off a machine gone (BTN-1270): the worktree is prepared from `branch` fetched from
   * the remote, and `text` goes at the end of the start prompt.
   */
  restore?: { branch: string; text: string }
  /**
   * The hub vouches the task is not an outsider's (`Intake.outsider`, BTN-1419): the machine pushes its branch without
   * the `guardedFiles` check. None — an outsider's task, or a hub that does not tell.
   */
  own?: true
}

/**
 * Everything the hub's chain asks of the machine that runs the sessions (`docs/machines/seam.md`, "The seam"). Today the
 * hub calls the one in-process implementation (`wireMachine`) directly; the link (`src/link/`) later carries each
 * member as its comment says:
 *
 * - **command** — hub → machine, numbered; its result comes back as an event;
 * - **query** — a command that changes nothing on the machine; its answer comes back as an event;
 * - **snapshot** — machine → hub: a field of the state the machine posts, which the hub then reads from its mirror.
 */
export interface MachinePort {
  // Commands: sessions.

  /**
   * Command. Starts a new session of the task; `fallback` in the result — the task's run named a provider without an
   * account in the pool. `extra` goes at the end of the prompt: the feedback on the task's pull request, or its pull
   * request closed unmerged.
   */
  launch: (project: string, task: string, extra?: string, brief?: LaunchBrief) => Promise<Launched>
  /** Command. Starts the session that fixes a red main without a task, in a place of its own; `report` says what broke, `reran` — see `SessionFix`. */
  launchFix: (project: string, name: string, report: string, reran?: boolean) => Promise<string>
  /** Command. Starts the session that resolves a release project's carry (BTN-369) in a place of its own; `report` says what conflicted. */
  launchCarry: (project: string, name: string, report: string) => Promise<string>
  /** Command. Resumes the session a limit stopped; returns the session id it came up under. */
  resume: (task: string, session: LimitedSession) => Promise<string>
  /**
   * Command. Stops the waiting session and resumes it with the user's reply; returns the session id it came up under.
   * `user` — the prompt is the user's own answer or chat message: a live session not waiting on a question takes it
   * through its inbox socket instead, with no stop (BTN-1322). `typed` — Even Keel's own words on the user's behalf, the
   * continue after a sign-in (BTN-2024): typed in by the daemon, never the inbox, whose frame shows them as mail.
   * Neither reaches a session whose servers wait for a new process: it is stopped and resumed (BTN-2319).
   */
  reply: (task: string, session: HandoffSession, prompt: string, user?: ReplyFrom) => Promise<string>
  /** Command. Stops the session and starts a new one of the task in the same folder with the handoff prompt; returns its id. */
  relay: (task: string, session: HandoffSession, prompt: string, reason: HandoffReason, brief?: LaunchBrief) => Promise<string>
  /** Command. Stops a session, mid-turn too: a red main or detected subscription overage (invariant 1). */
  stop: (session: HandoffSession) => Promise<void>
  /** Query. The session with the folder it works in found on the machine's disk. */
  locate: (session: HandoffSession) => Promise<HandoffSession>

  // Commands: working folders and the repository.

  /** Command. Cleans up after the task; `pull` — after a task whose pull request was closed. */
  finish: (project: string, task: string, pull?: PullCleanup) => Promise<FinishOutcome>
  /**
   * Command. Syncs the project's main the way the cleanup does (`syncMain`): the next try of a sync that could not reach
   * a remote. `machine` — the pool's only: the machine whose cleanup failed to sync (`FinishOutcome.machine`).
   */
  sync: (project: string, machine?: string) => Promise<Notice | null>
  /**
   * Command. The next try at deleting a task's branch on a remote that was out of reach at its cleanup
   * (`dropRemoteBranch`); `null` — nothing left to do. `machine` — as `sync`'s.
   */
  dropRemoteBranch: (project: string, branch: string, remote: string, machine?: string) => Promise<Notice | null>
  /** Command. Prepares the place of the next task while the chain waits; its launch then reuses it. */
  prepare: (project: string, task: string) => Promise<void>
  /** Command. Runs the project's check on main in the place of the task about to start, which keeps it for the launch. */
  checkMain: (project: string, task: string, commit: string) => Promise<MainCheckRun>
  /**
   * Command. Runs `commands.afterGreen` in the project's checkout, if it is on main at `commit`; `forward` — its main is
   * first brought up to `commit` by fast-forward (`fastForwardTo`): a machine elsewhere's clone (BTN-994) and the own
   * checkout, which another machine of the pool may have pushed past (BTN-1597).
   */
  runAfterGreen: (project: string, commit: string, forward?: boolean) => Promise<AfterGreenRun>
  /** Query. The commit main is at in the project's checkout; `null` — unknown. `machine` — the pool's only: whose checkout. */
  head: (project: string, machine?: string) => Promise<string | null>
  /** Query. The tree of a commit; `null` — unknown. `machine` — the pool's only: whose checkout. */
  tree: (project: string, commit: string, machine?: string) => Promise<string | null>
  /**
   * Query. The own commits of the task's branches, or the fix session's, that main has — of every remote, landed
   * (`landedCommits`, BTN-1581); with `local`, the checkout's own main (`mergedCommits`). None — not merged. Commits, not
   * a yes, for the merge closer's marks (BTN-1313). `commit` — with `local`, a carry's release commit, which stands for
   * the branches as in `land` (EKR-248).
   */
  merged: (project: string, task: string, local?: boolean, commit?: string) => Promise<string[]>
  /** Query. Whether the project's main branch has the commit — of every remote, as `merged` counts it: the carry's release commit is in. */
  carried: (project: string, commit: string) => Promise<boolean>
  /**
   * Command. Lands what the task's session merged into the project's main (`landTask`, BTN-1581): pushes it to every
   * remote, merging in and checking what they got meanwhile; a conflict or a red check rolls main back to before the
   * merge. `commit` — a carry's release commit, standing for the branches. Absent — a merge counts as landed.
   */
  land?: (project: string, task: string, commit?: string) => Promise<LandOutcome>
  /**
   * Command. Brings the project's main up to `commit`, which another machine pushed, by fast-forward only (`fastForwardTo`,
   * BTN-1583): a checkout off main, with changes, mid-merge, ahead or diverged is left. `machine` — the pool's only: whose
   * checkout. Absent — the machine is never told.
   */
  forward?: (project: string, commit: string, machine?: string) => Promise<ForwardOutcome>
  /** Query. What a session's working folder holds beyond main: commits ahead and uncommitted files. */
  changes: (project: string, workdir: string) => Promise<Changes>
  /**
   * Command. The git half of opening the task's pull request, in its session's folder (`pushPullBranch`, BTN-1965):
   * checks the folder, reads the description and pushes the branch; the hub then opens it on the forge. `null` — nothing
   * beyond main and a clean worktree. A refusal names the folder under the machine's checkout of the project.
   */
  pushPull: (project: string, task: string, request: PullPushRequest) => Promise<PullPush | null>
  /** Query. The commits a red main's report lists up to `commit`, and which of `candidates` are green commits behind it. */
  history: (project: string, commit: string, candidates: string[]) => Promise<{ commits: string[]; greens: string[] }>
  /**
   * Query. Why the account `task` would start on refuses its model (`chain.unknownModel`), asked again while the chain
   * is paused on one so that the pause lifts once the model is fixed (BTN-679). Absent — such a pause waits for Resume.
   */
  modelBlock?: (project: string, task: string) => Promise<Notice | undefined>

  // Snapshot: sessions.

  /** Snapshot. The id of the task's session that has not finished. */
  liveSession: (task: string) => string | undefined
  /** Snapshot. The session of the task's newest entry in the launch journal; absent — the journal is not read. */
  lastSession?: (project: string, task: string) => string | undefined
  /** Snapshot. The task's session is mid-turn or waits on a question. */
  busy: (task: string) => boolean
  /** Snapshot. The task's session is mid-turn. */
  midTurn: (task: string) => boolean
  /**
   * Snapshot. The session's turn has ended and only its own background command runs (`shell`); `busy` and `midTurn`
   * count it until the command looks hung. A merged fix or a done task does not wait for it.
   */
  shell: (task: string) => boolean
  /** Snapshot. The id of the question with options (`Ask`) the task's session waits on, `null` for none. */
  asked: (task: string) => string | null
  /** Snapshot. That question is a tool call waiting to be approved. Read by the moves on the session's machine only, so a mirror has none. */
  approving?: (task: string) => boolean
  /**
   * Snapshot. The task's session waits on a permission dialog with no question on the page (`unaskedDialog`). Only the
   * user's "New session" and "Skip" read it: everything the chain does by itself still takes the session for busy.
   */
  unaskedDialog: (task: string) => boolean
  /** Snapshot. Since when the task's working session has written nothing; `null` — it is not silent. */
  silentSince?: (task: string) => string | null
  /** Snapshot. The task's session as a limit stopped it. */
  limited: (task: string) => LimitedSession | undefined
  /** Snapshot. Fresh paid-usage or exhausted-allowance evidence for this working session. */
  overage?: (task: string) => OverageSession | undefined
  /** Snapshot. The task's session as a handover needs it: its folder, context, last reply. */
  handoff: (task: string) => HandoffSession | undefined
  /** Snapshot. A completed turn refused its model. Reporting it pauses the chain without touching the session. */
  modelRefusal?: (task: string, sessionId: string) => Notice | undefined
  /**
   * Snapshot. The monitor has read the sessions once since the service's start. Until then `busy`, `liveSession` and
   * the sessions a cleanup stops know nothing, so the chains do nothing rather than take a working session for a free
   * one (BTN-646). With `task` — the machine that runs it: the pool's machine elsewhere that has posted no snapshot
   * since the hub started reads as not yet (BTN-1610), and the task's lane waits for it.
   */
  sessionsRead: (task?: string) => boolean
  /** Snapshot. The tree the check before the task's merge reported it passed on, with the project's commands now; `null` — no such report. */
  reportedTree: (project: string, task: string) => string | null

  // Snapshot: accounts, limits and packages.

  /** Snapshot. The account a new session of the project (or of `task`) would start on. */
  account: (project: string, task?: string) => AccountNow
  /** Snapshot. The account that was signed in to the folder `account` at `at`. */
  accountAt: (account: string, at: string) => string | null
  /** Snapshot. Why the account or the CLI `task` would start on holds a launch. */
  launchBlock: (project: string, task: string) => Notice | undefined
  /**
   * Snapshot. The machine that runs `task` has not yet posted facts read on the project's task runs the hub holds now
   * (BTN-1914): its account, `launchBlock` and limits may still be those of an older run, so the launch waits without a
   * pause. Absent or `false` — the members read the machine's runs as the hub's.
   */
  runsUnread?: (project: string, task: string) => boolean
  /**
   * Snapshot. Why the account the task's current session runs on cannot take an answer (BTN-1396): its limit is spent
   * (`chain.limitSpent` naming it) or its folder holds a launch. `undefined` — it can, or the task has no session.
   */
  sessionBlock: (task: string) => Notice | undefined
  /** Snapshot. When the spent limit of the account the project's session (or `task`'s) would start on resets; `null` — not spent. */
  limitReset: (project: string, task?: string) => string | null
  /**
   * Snapshot. The model's own week used up on the account the project's session (or `task`'s) would start on
   * (BTN-816): the chain holds the task until the week opens. `null` — no such week.
   */
  modelWeek?: (project: string, task?: string) => ModelWeekHold | null
  /** Snapshot. When the limit hit at `at` resets; a key's recovery may precede the spending reset in `text`. */
  limitResetAfter: (account: string, at: string, text?: string) => string | null
  /**
   * Snapshot. When a poll after the limit hit at `at` showed the account open before `resetsAt` for the model `task`
   * runs on now (BTN-530); `null` — it did not.
   */
  limitReopenedAt: (account: string, at: string, resetsAt: string, project: string, task: string) => string | null
  /**
   * Snapshot. The account the project's session (or `task`'s) would start on has not answered its first limits poll
   * since the service started: until then a spent limit looks like no limit at all (BTN-595). `undefined` — it has.
   */
  limitsUnread: (project: string, task?: string) => LimitsWait | undefined
  /**
   * Snapshot. The service has read its account folders once since its start. Until then every folder looks gone, so
   * the chains do nothing rather than pause on it; the first read checks them again.
   */
  accountsRead: () => boolean
  /**
   * Snapshot. The project's set of packages has a problem that holds its sessions (BTN-174): installing, no answer
   * yet, or the gateway down. The chain waits and the page says so (BTN-657). With `task` — on the machine that runs it.
   */
  packagesBlocked: (project: string, task?: string) => boolean
  /**
   * Snapshot. What of the set holds it while `packagesBlocked` (BTN-1524); `undefined` — nothing does, or the machine
   * does not tell. With `task` — on the machine that runs it, which `machine` names where it is not the own one.
   */
  packagesHeld?: (project: string, task?: string) => PackagesHeld | undefined
  /**
   * Snapshot. A package of the set needs the user: not installed, failed to install or lacks a key
   * (`chain.packagesNotReady`, BTN-657). The chain pauses on it, except for a fix session of a red main, and goes on by
   * itself once it is fixed. With `task` — on the machine that runs it.
   */
  packagesPause: (project: string, task?: string) => Notice | undefined
  /** Snapshot. The server of the project's tracker that no installed package brings; `undefined` — one does. */
  trackerMissing: (project: string) => string | undefined

  /**
   * Brings the snapshot members up to the machine's state now, before a step of the chain reads them: the port over the
   * link has the machine in this process post what changed (`docs/machines/pool.md`, "The mirror"). Absent — the members
   * read the machine itself, or a machine elsewhere whose mirror is as fresh as its last event. Facts read under
   * `FRESH_MS` ago with no change told since are taken as they are, unless `whole` (a person's command, BTN-1475).
   */
  catchUp?: (whole?: boolean) => Promise<void>

  /**
   * Command. The moves of a task's session (limit, checkpoint, answer, handoff, paid usage) made by the machine
   * (`docs/machines/seam.md`, "Moves"). Absent — the hub's process makes them over the other members.
   */
  moves?: MovesPort
}

/** The part of the port the check of main works through. */
export type MachineMainPort = Pick<MachinePort, 'head' | 'prepare' | 'reportedTree' | 'tree' | 'checkMain' | 'merged' | 'runAfterGreen' | 'history'>
