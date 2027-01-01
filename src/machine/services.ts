import type { DownloadAct } from '../browser/download-list.js'
import type { ConsentAnswer } from '../browser/consents.js'
import type { IntoApp } from '../browser/road.js'
import type { SignOut, SiteRow } from '../browser/site-book.js'
import type { Cast } from '../browser/mirror-shape.js'
import type { TabTarget } from '../browser/live.js'
import type { LaunchEntry } from '../chain/model.js'
import type { HandoffSession } from '../chain/relay.js'
import type { ChatPast } from '../chats/prompt.js'
import type { Remote } from '../ci/remote.js'
import type { CloneProgress } from '../git/clone-progress.js'
import type { AccountControl } from '../server-control.js'
import type { RootsView } from '../link/roots.js'
import type { HubBuild, MachineFollow } from '../link/view.js'
import type { LogbookQuery } from '../logbook/feed.js'
import type { LeakFile, LeakFileAsk, LeakGrowth } from '../leaks/file-model.js'
import type { LeaksHere } from '../stats/leaks.js'
import type { Notice } from '../notice/notice.js'
import type { BranchShift } from '../projects/branch.js'
import type { ProjectCheck, ProjectDraft, RepoSource } from '../projects/state.js'
import type { CallIo, CallIoQuery } from '../sessions/callIo.js'
import type { FeedCut } from '../sessions/feed-cut.js'
import type { Mail, MailReason } from '../sessions/mail.js'
import type { TempFolder, TempTarget } from '../sessions/job-temp.js'
import type { CommandOutcome } from '../sessions/stop-command.js'
import type { WarmPing } from '../sessions/warm-pings.js'
import type { CarriedFile } from './carried-file.js'
import type { MachineFacts } from './facts.js'
import type { FolderProbe, FolderSpec, FolderStep } from './folder-check.js'
import type { AddressState } from '../link/view.js'
import type { FolderSource, SendSpec, SourceSpec } from './git-source.js'

export type { CarriedFile }

/** A file of a reply from the page, on its way to the session's folder. */
export interface CarriedInbox {
  name: string
  data: string
}

/** What the checkpoint hook reads of a session on the machine; the rest of its answer is the hub's. */
export interface SessionContext {
  /** The session's context as of the monitor's last poll; `null` — its transcript is not followed. */
  context: number | null
  /** Where the session compacts, as set by Even Keel or told by its agent for the model; `null` — the hub's rule for the agent. */
  compactAt: number | null
  /** The tokens the session has read in all its requests (`spentOf`); `null` — as `context`; absent — a machine before BTN-2436. */
  spent?: number | null
  /** Whether the session has changed a project file; `null` — as `context`; absent — a machine before BTN-2551. */
  edited?: boolean | null
}

/**
 * The page's and the hooks' reads of a session's transcript, made where the transcript is. Each has a deadline
 * (`read-limits.ts`); `signal` is the hub's alone: its reader is gone, so the answer is waited for no more.
 */
export interface TranscriptReads {
  /** The session's record for the page; `undefined` — no account folder has it. */
  record(sessionId: string, signal?: AbortSignal): Promise<unknown>
  /**
   * Lines of the whole transcript from index `after` on, and its last turn; with `cut`, the part of it the page asks for
   * (`cutFeed`, BTN-1920). A machine of an older build ignores the cut.
   */
  feed(sessionId: string, after: number, cut?: FeedCut, signal?: AbortSignal): Promise<unknown>
  /**
   * The logbook's answer to a query that reads calls' outputs or subagents (BTN-1879, `answerOf`): made here, since the
   * transcript may be far over the link's limit; `undefined` — no account folder has the session.
   */
  logbook(sessionId: string, query: LogbookQuery): Promise<string | undefined>
  /** Picture `index` of the result of call `tool`. */
  image(sessionId: string, tool: string, index: number, signal?: AbortSignal): Promise<CarriedFile | undefined>
  /** The arguments and output of call `tool`, for the chat's opened call (BTN-2079); `undefined` — no such call. */
  call(sessionId: string, tool: string, query: CallIoQuery, signal?: AbortSignal): Promise<CallIo | undefined>
  /** A file the user sent the session, by its name. */
  inboxFile(sessionId: string, name: string, signal?: AbortSignal): Promise<CarriedFile | undefined>
  /** File `index` the session sent the user by call `tool` (`SendUserFile`). */
  sharedFile(sessionId: string, tool: string, index: number, signal?: AbortSignal): Promise<CarriedFile | undefined>
  /** Part of a large file one of the reads above gave as a handle (`carried-file.ts`); `sessionId` routes it to its machine. */
  filePart(sessionId: string, ref: string, offset: number, length: number, signal?: AbortSignal): Promise<string | undefined>
  /** The handoff note the session's turn wrote near its end; `null` — none, or no transcript. */
  note(sessionId: string): Promise<string | null>
  context(sessionId: string): Promise<SessionContext>
}

/** What a reply from the page does to a session's mailbox and folder on the machine (`createChat`). */
export interface MachineChat {
  post(task: string, sessionId: string, text: string, files: string[]): Promise<void>
  /** An answer that never reached its waiting session shows in the chat window as returned (BTN-1331). */
  giveBack(task: string, sessionId: string, text: string, files: string[], reason: MailReason): Promise<void>
  /** The returned messages of the session leave the chat window. */
  dismiss(sessionId: string): Promise<void>
  /** Puts the message into the working session that steers; `false` — it is not live there after all. */
  steer(task: string, session: HandoffSession, prompt: string): Promise<boolean>
  /**
   * Puts the message into a session mid-turn whose turn waits on a background command: typed in by its daemon
   * (BTN-1824), or else through its inbox socket (BTN-1322), delivered at once. `false` — a turn at work (BTN-1923), no
   * way known on the machine, or it did not take the message: nothing is kept, and the reply goes to the hooks' mailbox.
   */
  tell(task: string, session: HandoffSession, prompt: string): Promise<boolean>
  /**
   * Stops the shell command of call `tool` the session runs, the session going on (BTN-2129, `stopCommand`). `ended` —
   * it was over already; `unclear` — its processes cannot be told from another command's, nothing was stopped.
   */
  stopCommand(sessionId: string, tool: string): Promise<CommandOutcome>
  /** The message still waiting in the session's mailbox with exactly this text leaves it undelivered (BTN-2129). */
  withdraw(sessionId: string, text: string): Promise<void>
  /** Saves the reply's files into the session's folder; their paths there. */
  saveInbox(project: string, workdir: string, files: CarriedInbox[]): Promise<string[]>
}

/** What a project chat's session runs with (BTN-1230): chosen at the chat's creation, sent whole with every call. */
export interface ChatStart {
  account: string
  /** As `SessionStart.model`. */
  model: string | null
  effort: string | null
  prompt: string
  /** The chat's own choice of packages over the project's set (BTN-1696); absent — none, or an older hub. */
  packages?: Record<string, boolean>
}

/**
 * A chat's next message. `hubMail` — the hub, not this machine, keeps the mailbox the session's hooks ask: they ask the
 * hub's page from a machine elsewhere (BTN-1633, BTN-1930). A machine of an older build ignores it. `signIn` — the
 * continue after a sign-in from the chat's card (BTN-2024): `typed` goes only as the user's message is typed in, never
 * to the inbox or the mailbox; `restart` stops the session and resumes it in a new process.
 */
export type ChatSend = Omit<ChatStart, 'account'> & { hubMail?: true; signIn?: 'typed' | 'restart' }

/** A message `send` left to the hub's mailbox: the session whose hooks take it at their next call (BTN-1930). */
export interface ChatMail {
  mailbox: string
}

/**
 * A project chat's session on the machine where the project's folder is (`src/service/machine-chats.ts`): found by
 * the chat's id, which is its name, through the session monitor.
 */
export interface MachineChats {
  /** Starts the chat's first session in `folder`; its session id. */
  launch(project: string, folder: string, chat: string, start: ChatStart): Promise<string>
  /**
   * The user's next message: into the live session, else a resume of it; a turn under way refuses it (`chats.busy`).
   * With `hubMail`, a message for the mailbox of a turn at work is left to the hub (`ChatMail`).
   */
  send(project: string, chat: string, start: ChatSend): Promise<string | ChatMail>
  /**
   * The chat's own choice of packages changed (BTN-2319): its live session gets the set at once where it can, else with
   * the next message, which carries the choice too. A machine of an older build has no such command.
   */
  choose(chat: string, packages: Record<string, boolean>): Promise<void>
  /** Stops the chat's session, mid-turn too; one the monitor never saw is left alone. */
  stop(chat: string): Promise<void>
  /**
   * The title the agent or the user gave the chat's session, never the chat id it was launched under; `null` — none, or
   * an agent that gives none.
   */
  title(account: string, sessionId: string, chat: string): Promise<string | null>
  /**
   * The chat's session as the monitor knows it: its id, transcript and recent lines (BTN-1232); one the monitor no
   * longer lists is found by `sessionId` in the machine's account folders (BTN-1796). `null` — none.
   */
  past(chat: string, sessionId?: string): Promise<ChatPast | null>
  /**
   * `length` bytes from `from` of the chat's session transcript, at most `TRANSCRIPT_PART_BYTES`, with its whole size:
   * the hub carries it to the machine the chat goes on at (BTN-1711). A session the monitor no longer lists is found by
   * `sessionId`, as in `past`; a machine of an older build ignores it. `null` — no transcript known or readable.
   */
  transcriptPart(chat: string, from: number, length: number, sessionId?: string): Promise<TranscriptPart | null>
}

/** A piece of a transcript: the file's name and whole size, and the bytes asked for in base64. */
export interface TranscriptPart {
  name: string
  size: number
  data: string
}

/** The most of a transcript one answer carries: in base64 it stays under the link's limit of a machine's post. */
export const TRANSCRIPT_PART_BYTES = 4 * 1024 * 1024

/**
 * The records the hub keeps for the machine, handed to its own machine's new process before its monitor, hooks and chat
 * start. A machine elsewhere gets its `mail`, `chats`, its own `launches` of recent tasks (`machineJournal`), its `warm`
 * pings and the `windows` at each connection (BTN-1699, BTN-1803, BTN-1886); absent `launches` and `windows` leave the
 * machine's as they are.
 */
export interface RetainedRecords {
  launches?: LaunchEntry[]
  windows?: [string, number][]
  mail: Mail[]
  /** The keep-warm pings of the last `MAX_KEEP_WARM_HOURS`, for the series a restart would lose (BTN-1507); absent — none handed. */
  warm?: WarmPing[]
  /** The machine's active project chats with a session, `[chat, sessionId]` (`ChatSessions`, BTN-1772); absent — none handed. */
  chats?: [string, string][]
}

/** The hub's records of the machine: its kept ones handed back, and a launch the hub's chain made there. */
export interface MachineRecordsService {
  restore(records: RetainedRecords): Promise<void>
  /** Into the machine's journal at once, so its facts and slots know the session before its next connection (BTN-1803). */
  launched(entry: LaunchEntry): Promise<void>
}

/**
 * A project's folder on the machine before the machine joins the project's pool (BTN-1271): each named with the
 * project and the folder, so the machine runs it only inside its folder of projects or a folder it agreed to.
 */
export interface MachineFolders {
  /** One check of the folder; `null` — it passed. */
  check(step: FolderStep, spec: FolderSpec): Promise<Notice | null>
  /**
   * Clones `source` into the folder, absent or empty, under its name and trusts it for Claude Code; the progress goes as
   * `CLONE_PROGRESS_EVENT`. `others`, the rest of the hub's remotes, are added by their names (BTN-1766): `git sync`
   * pushes to every remote of a checkout, so each machine's set is the hub's.
   */
  clone(spec: FolderSpec, source: Remote, others: Remote[]): Promise<void>
  /**
   * "Add remotes" of a clone already there (BTN-1806): the hub's remotes the folder lacks, added by their names, as a
   * fresh clone gets them. A folder that is not the project's clone is refused.
   */
  addRemotes(spec: Pick<FolderSpec, 'project' | 'folder' | 'remotes'>): Promise<void>
  /**
   * What the folder is to a project with these remotes before the machine is connected to it (BTN-1297). A project the
   * wizard has not made yet is named `DRAFT_PROJECT`: the machine runs it only inside its folder of projects.
   */
  probe(spec: Pick<FolderSpec, 'project' | 'folder' | 'remotes'>): Promise<FolderProbe>
  /**
   * The wizard's field of a project whose main machine this is (BTN-2091), read as the hub reads it for itself
   * (`checkRepo`): with the machine's folder of projects, home, platform and git. Only reads.
   */
  read(spec: FolderReadSpec): Promise<FolderRead>
  /**
   * Makes the new folder of a project whose main machine this is a repository on `branch`, with what it holds in the
   * first commit, and trusts it for Claude Code (BTN-2091). A repository with commits already there is left as it is.
   */
  init(spec: Pick<FolderSpec, 'project' | 'folder' | 'branch' | 'claude'>): Promise<void>
  /** The remotes of the folder the project lives in, and whether the main one has the main branch (BTN-2726). */
  source(spec: SourceSpec): Promise<FolderSource>
  /** What an address typed for a project without a remote holds, asked with this machine's git access (BTN-2726). */
  checkAddress(spec: SourceSpec, url: string): Promise<AddressState>
  /** Sends the folder's main branch to the git server, adding the address as `origin` first where there is one (BTN-2726). */
  send(spec: SendSpec): Promise<void>
}

/** What `MachineFolders.read` reads the draft against on the machine. */
export interface FolderReadSpec {
  draft: ProjectDraft
  /** The machine's folder of projects, where a bare name or a clone goes. */
  root: string
  /** The machine's folders of the hub's projects: a folder one of them has is refused as taken. */
  taken: Array<{ project: string; folder: string }>
}

/** The wizard's field as the main machine read it (BTN-2091). */
export interface FolderRead {
  /** As the hub's check of its own folder answers it; `root` is the folder on the machine. */
  repo: ProjectCheck['repo']
  /** Where the repository comes from; `null` — refused, or blank. */
  source: RepoSource | null
  /** The project's remote: the address cloned, or the first remote of a repository there (`origin` first); `null` — none. */
  remote: string | null
  platform: NodeJS.Platform
  /** Claude Code on the machine trusts a folder there already; `null` — one Even Keel makes or fills, or not read. */
  trusted: boolean | null
}

/** The project a probe of the wizard names before the project is made: no machine agreed to it. */
export const DRAFT_PROJECT = 'draft'

/** The event of a clone's progress on the machine. */
export const CLONE_PROGRESS_EVENT = 'folders.progress'

export interface CloneTold {
  project: string
  folder: string
  progress: CloneProgress
}

/** How often a clone's progress goes to the hub within one stage: each event is a row of the machine's outbox. */
export const CLONE_TELL_MS = 500

/** The progress told at most once per `CLONE_TELL_MS`, and at once when the stage changes. */
export function cloneTold(tell: (payload: CloneTold) => void, now: () => number = Date.now): (project: string, folder: string, progress: CloneProgress) => void {
  let last: { stage: string; at: number } | undefined
  return (project, folder, progress) => {
    const at = now()
    if (last !== undefined && last.stage === progress.stage && at - last.at < CLONE_TELL_MS) return
    last = { stage: progress.stage, at }
    tell({ project, folder, progress })
  }
}

/** Git's `user.name` and `user.email` on the machine as git reads them; `null` — unset. */
export interface GitIdentity {
  name: string | null
  email: string | null
}

/** The machine's git as the hub's page sets it (BTN-1503). */
export interface MachineGit {
  /** `git config --global` of the user Even Keel runs as there; what git reads back, for the machine's report. */
  identity(name: string, email: string): Promise<GitIdentity>
}

/** The project's folder on the machine and the project's main branch (BTN-1567): moved with the hub's checkout. */
export interface MachineBranch {
  /** Fetches, then puts the project's folder on `branch` by the hub's rules (`branchMove`); what undoes it. */
  move(project: string, branch: string): Promise<BranchShift>
  /** Undoes a `move`: the folder goes back where it stood, and a branch the move made is dropped. */
  back(project: string, branch: string, shift: BranchShift): Promise<void>
}

/** The parts of the facts of a task's sessions that `factsScope` may leave out on a machine elsewhere (BTN-1561). */
export type TaskSessionsHere = Required<Pick<MachineFacts, 'sessions' | 'owners' | 'compactions'>>

/** What the hub's history window asks of a machine (BTN-1561): the facts no longer tell an old task's sessions. */
export interface MachineHistory {
  /** The views, account folders and compactions of the task's sessions and of `sessionIds`, the hub's runs of it. */
  task(task: string, sessionIds: string[]): Promise<TaskSessionsHere>
}

/** What the hub's Leaks page asks of each machine (BTN-2031): its instruction files, hooks, newest start and big files. */
export interface MachineLeaks {
  /** `null` — the project has no folder on this machine. */
  here(project: string, fileLines: number): Promise<LeaksHere | null>
  /**
   * A file a finding named with what it is made of (BTN-2523), the text around `line` when it is too long to go whole;
   * `fileLines` — the norm a big file is over. `null` — no folder here, or no finding could name such a file.
   */
  file(project: string, ask: LeakFileAsk, line: number, fileLines: number): Promise<LeakFile | null>
  /** How that file grew and by which tasks, known by their `prefixes`. */
  growth(project: string, ask: LeakFileAsk, prefixes: string[]): Promise<LeakGrowth | null>
}

/** The machine's own installation (BTN-1609): it comes to the hub's build through its update process. */
export interface MachineUpdate {
  /**
   * Launches the update to the hub's build (`HubFollower.asked`); `force` — the person's "Update", which tries again a
   * target an update failed at. `null` — it moves, one runs already, or it runs that build; else what keeps it.
   */
  follow(build: HubBuild, force: boolean): Promise<MachineFollow | null>
}

/**
 * The folders of projects of a machine elsewhere (BTN-2126, `ProjectRoots`): the hub picks the main one and takes one
 * off; adding is the machine's own command line alone. Each answers the list after it. Only a machine whose report has
 * `roots` knows the commands.
 */
export interface MachineRoots {
  setMain(folder: string): Promise<RootsView>
  remove(folder: string): Promise<RootsView>
}

/** The browser of the machine's sessions (BTN-2207). */
export interface MachineBrowser {
  /** The sites of the project's browser here that keep something (BTN-2704); starts no browser. */
  sites(project: string): Promise<SiteRow[]>
  /** Signs that browser out of the sites; a machine of a build before BTN-2704 has no such command. */
  signOutSites(project: string, what: SignOut): Promise<void>
  /** Shows the session's tab to the hub over the `channel` it waits for (BTN-2208): done once the picture is on its way. */
  watch(tab: TabTarget, channel: string, cast?: Cast): Promise<void>
  /** The person's answer to a card of `MachineFacts.consents` (BTN-2209); throws when nobody waits for it any more. */
  consent(id: string, answer: ConsentAnswer): Promise<void>
  /** File `id` that a tab of the chat took (BTN-2479), whole or as a handle for `filePart`; throws when it is gone. */
  download(project: string, chat: string, id: string, signal?: AbortSignal): Promise<{ name: string; file: CarriedFile }>
  /** The person stops a file on its way, or takes one that did not come again. */
  actDownload(project: string, chat: string, id: string, act: DownloadAct): Promise<void>
  /** Opens a page file of the session's folder in a tab of the session (BTN-2211), whatever `tab.name` says; the tab's name. */
  show(tab: TabTarget, file: string): Promise<string>
  /** Opens a tab for the person (BTN-2221), an empty one without `url`; an empty `tab.name` — a new one; `into` — in their desktop app; `file` — a page file of the session's folder instead of `url` (BTN-2566). The tab's name. */
  openTab(tab: TabTarget, url: string | null, into?: IntoApp | null, file?: string): Promise<string>
  /** Closes a tab for the person (BTN-2390); one that is gone already is no failure. */
  closeTab(tab: TabTarget): Promise<void>
  /** Brings the browser itself to the machine, in the background: `openTab` says how it goes. */
  install(): Promise<void>
  /** Starts the project's browser in the background, or keeps it from closing for being idle; without the engine nothing happens (BTN-2476). */
  warm(project: string): Promise<void>
  /** The person takes the tab into their desktop app `app` (BTN-2365): done once it stands there; throws why it does not. */
  moveTab(tab: TabTarget, app: string): Promise<void>
  /** Brings a tunnel to this machine's `localhost` to the hub over the `channel` it waits for. */
  tunnel(channel: string): Promise<void>
}

/** The temporary folders of the machine's Claude sessions (BTN-2487): the hub says whose are due, the machine what is at rest. */
export interface MachineTemp {
  list(): Promise<TempFolder[]>
  /** Does nothing before the monitor has read the sessions. */
  clean(targets: TempTarget[]): Promise<void>
}

/**
 * What the hub's page, hooks and chat ask of a machine besides the chain's port (`docs/machines/seam.md`, "The seam"): each
 * member is the link's command `<group>.<member>` with `{args}`, its value in `command.done` as for `port.*`.
 */
export interface MachineServices {
  account: AccountControl
  transcript: TranscriptReads
  chat: MachineChat
  records: MachineRecordsService
  folders: MachineFolders
  chats: MachineChats
  git: MachineGit
  branch: MachineBranch
  update: MachineUpdate
  roots: MachineRoots
  history: MachineHistory
  leaks: MachineLeaks
  browser: MachineBrowser
  temp: MachineTemp
}

export const SERVICE_COMMANDS = {
  account: [
    'discoverGlobal', 'discoverGlobals', 'useGlobal', 'add', 'addApiKey', 'addCloud', 'addLongToken', 'issueToken', 'keepRefusedToken', 'readAws', 'readGcloud', 'readAzure', 'replaceApiKey', 'readApiKey',
    'setManagementKey', 'renew', 'switchTo', 'switchApp', 'remove', 'keep', 'rename', 'resolveSettingsEdit', 'dropOwnSetting', 'enableRemote', 'code', 'cancel',
    'installCli', 'moveOpenCode', 'checkClis', 'copyAgain',
  ],
  transcript: ['record', 'feed', 'logbook', 'image', 'call', 'inboxFile', 'sharedFile', 'filePart', 'note', 'context'],
  chat: ['post', 'giveBack', 'dismiss', 'steer', 'tell', 'stopCommand', 'withdraw', 'saveInbox'],
  records: ['restore', 'launched'],
  folders: ['check', 'clone', 'addRemotes', 'probe', 'read', 'init', 'source', 'checkAddress', 'send'],
  chats: ['launch', 'send', 'choose', 'stop', 'title', 'past', 'transcriptPart'],
  git: ['identity'],
  branch: ['move', 'back'],
  update: ['follow'],
  roots: ['setMain', 'remove'],
  history: ['task'],
  leaks: ['here', 'file', 'growth'],
  temp: ['list', 'clean'],
  browser: ['sites', 'signOutSites', 'watch', 'consent', 'download', 'actDownload', 'show', 'openTab', 'closeTab', 'install', 'warm', 'moveTab', 'tunnel'],
} as const satisfies { [G in keyof MachineServices]: ReadonlyArray<keyof MachineServices[G]> }

type Group = keyof MachineServices
type Unlisted = { [G in Group]: Exclude<keyof MachineServices[G], (typeof SERVICE_COMMANDS)[G][number]> }[Group]
/** Every member of every group has its command: a new one left out of `SERVICE_COMMANDS` fails the build. */
const complete: [Unlisted] extends [never] ? true : Unlisted = true
void complete

type Member = (...args: unknown[]) => unknown

const groups = Object.entries(SERVICE_COMMANDS) as Array<[Group, readonly string[]]>

/** The hub's ask to come to its build (BTN-1609): a machine's drain ahead of the restart does not wait for it (BTN-1925). */
export const UPDATE_FOLLOW = 'update.follow'

/** The type of every service command, `<group>.<name>`. */
export const SERVICE_TYPES: ReadonlySet<string> = new Set(groups.flatMap(([group, names]) => names.map((name) => `${group}.${name}`)))

/** The machine's side: the handler of each command, by its type. */
export function serviceHandlers(services: MachineServices): Map<string, Member> {
  const handlers = new Map<string, Member>()
  for (const [group, names] of groups) {
    const target = services[group] as unknown as Record<string, Member>
    for (const name of names) handlers.set(`${group}.${name}`, (...args) => target[name]!.apply(target, args))
  }
  return handlers
}

/** The hub's side: every member sends its command through `ask` and resolves with the machine's value. */
export function remoteServices(ask: (group: Group, name: string, args: unknown[]) => Promise<unknown>): MachineServices {
  const services: Record<string, Record<string, Member>> = {}
  for (const [group, names] of groups) {
    services[group] = Object.fromEntries(names.map((name) => [name, (...args: unknown[]) => ask(group, name, args)]))
  }
  return services as unknown as MachineServices
}

export const fromCarried = (file: { data: string }): Buffer => Buffer.from(file.data, 'base64')
