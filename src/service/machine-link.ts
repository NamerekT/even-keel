import { join as joinPath } from 'node:path'
import { stateDirOf } from '../locations.js'
import type { TabDownload } from '../browser/download-list.js'
import { DownloadBook } from './download-book.js'
import { carriedTaskFile } from '../machine/carried-file.js'
import { hostname } from 'node:os'
import { pageOriginOf } from '../access/page-origin.js'
import { heldLongToken } from '../account/longToken.js'
import type { ConsentCard } from '../browser/consents.js'
import { CLAUDE } from '../claude/name.js'
import { chainOrder } from '../chain/order.js'
import { isOpen } from '../tracker/model.js'
import type { CliSourceName } from '../agent/cli-state.js'
import type { LaunchEntry } from '../chain/dispatcher.js'
import { launchLine } from '../chain/log.js'
import { sessionLaunchMachine, withLaunchMachine } from '../chain/launches.js'
import { fileNote, keepHandoffNote, keepMessageNote, lastHandoffNote, messageNote } from '../chain/handoff-notes.js'
import type { HandoffSession } from '../chain/relay.js'
import { saveSnapshot } from '../chain/snapshots.js'
import { AccountPolls, linkedTies, type MachineAccounts } from '../limits/polls.js'
import { AccountIdentities } from '../limits/identity.js'
import { briefAccounts, type BriefAccount } from '../machine/account-here.js'
import { AccountLinks, outgrown } from '../link/account-links.js'
import { RunLevelStore } from '../link/run-levels.js'
import { foldersHere } from './folders-here.js'
import { folderSides } from './limit-accounts.js'
import { listenOf, localUrlOf, projectLabel, readerIds, runSettings } from '../config.js'
import { fitWidths } from './width-cap.js'
import { inContainer, root, source } from '../locations.js'
import { readBuild, runningCommit, unfinishedBuild } from '../updates/build.js'
import { headOf } from '../updates/checkout.js'
import { busyChains } from '../updates/settle.js'
import { installed } from '../updates/watcher.js'
import { machinesPortOf } from '../link/address.js'
import { DatabaseHubStore } from '../link/hub-store.js'
import { hubIdentity, hubKeySalt } from '../link/identity.js'
import { JoinRequests } from '../link/join-requests.js'
import { MachineNetwork } from './machine-network.js'
import { sessionTranscripts } from './session-transcripts.js'
import { BrowserConsents } from './consents.js'
import { browserSites } from './browser-sites.js'
import { bindSecret, secretUsed } from './secret-requests.js'
import { asksOf } from '../browser/asks.js'
import { join } from '../browser/local-door.js'
import type { AppRoutes } from '../server-app.js'
import { answerApp, appCards, wireApps } from './app-road.js'
import { sessionPlace, tabOfSession, targetOf, tabPlace, type TabPlaceDeps } from './tab-place.js'
import type { TabRoutes } from '../server-tab.js'
import type { WatchedTab } from './tab-watches.js'
import { historyReads } from './task-history.js'
import type { InventoryMachine } from './leaks-inventory.js'
import { folderGitCredentials, hubGitCredentials } from './git-credentials.js'
import { MemoryFolders } from '../memory/git/folders.js'
import { OwnConfigs } from '../memory/git/own-config.js'
import { hubMemoryGit } from '../memory/git/hub-git.js'
import { placedIn } from '../machine/assignments.js'
import { withCredentials } from '../git/credentials.js'
import { runGit } from '../git/run.js'
import { MachineTally } from '../stats/machine-tally.js'
import { HubEnd } from '../link/hub.js'
import { LOCAL_HEARTBEAT_MS, LocalTransport } from '../link/local.js'
import { DatabaseMachineStore, MACHINE_DIR } from '../link/machine-store.js'
import { bearerOf, type MachineEvent } from '../link/protocol.js'
import type { HandoffSnapshot } from '../chain/snapshots.js'
import { guardHosts } from '../guard.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { Assignments, fillPool } from '../machine/assignments.js'
import { cannotRun } from '../machine/block-names.js'
import { ownMachine } from '../machine/own.js'
import { folderMarks } from '../machine/marks.js'
import type { FolderOwner, MachineEnd } from '../link/machine.js'
import type { HubBuild, MachineProjectSettings } from '../link/view.js'
import { allSessions, withHubMail, type PageReads, type SessionReads } from '../machine/page.js'
import type { MachinePort } from '../machine/port.js'
import { RemoteMachine } from '../machine/remote.js'
import { machinePool } from '../machine/pool.js'
import { chainMachines } from '../machine/chain-machines.js'
import { movedText } from '../machine/reassign.js'
import { TaskMoves } from '../machine/task-moves.js'
import { hubSystems, taskPlace } from './task-place.js'
import { PROMPTS } from '../chain/prompts.js'
import { Reassigner } from './reassign.js'
import type { ChainMachines } from '../chain/model.js'
import type { AssignedTask } from '../tracker/source.js'
import { LAUNCH_EVENT, MACHINE_JOURNAL_DAYS, machineJournal, type MachineRecords, saveMachineRecord } from '../machine/records.js'
import { SELECTION_EVENT, type MachineSelection } from '../machine/config.js'
import { settleMail } from '../sessions/mailRelay.js'
import { samePath } from '../paths.js'
import { chatMachineOf, chatOfSession, loadChatSessions } from '../chats/store.js'
import { loadMail } from '../sessions/mailbox.js'
import { restoredPingsSince } from '../sessions/keepwarm.js'
import { readWarmPings } from '../sessions/warm-pings.js'
import { adoptMail } from '../sessions/mailbox-store.js'
import { CLONE_PROGRESS_EVENT, type CarriedFile, type CloneTold, type MachineBrowser, type MachineChat, type MachineFolders, type MachineServices, type TranscriptReads } from '../machine/services.js'
import { elsewhereChat } from '../sessions/chat.js'
import { BriefSender, hubBrief, trackerServer } from './hub-brief.js'
import type { MachineContext } from './machine-context.js'
import { loadSessionWindows } from '../storage/context-windows.js'
import type { ChainContext } from './chain.js'
import type { ServiceContext } from '../service.js'
import { KEPT_WRITE_EVENT, type KeptWrite } from '../taskmcp/machine.js'
import { HubHooks } from './hub-hooks.js'
import { HubMcp } from './hub-mcp.js'
import { wireMachineSide } from './machine-side.js'
import { PoolAfterGreen } from './pool-after-green.js'
import { MachineUpdates } from './machine-updates.js'
import { DEFAULT_CI } from '../settings/defaults.js'

export { MACHINE_DIR }
/** How long the start waits for the machine's first snapshot; past it the chain simply does not step until it comes. */
const FIRST_SNAPSHOT_MS = 30_000
/** How often the machine posts what changed when no step of the chain asked for it: the page's actions read the mirror too. */
const PUBLISH_EVERY_MS = 5_000

export interface LinkedMachine {
  /** The checkout at this hub's start, also sent in a machine's version refusal. */
  hubCommit: string | null
  /** The hub's version and commit, the build the machines elsewhere come to (BTN-1609). */
  hubBuild: HubBuild
  /** The machines elsewhere's updates to the hub's build: "Update" on a machine's page. */
  updates: MachineUpdates
  /** The hub's side of the port: what the chain is given, each call routed to the machine of its task (`machinePool`). */
  port: MachinePort
  /** The commands after a green main on the machines elsewhere of each pool (BTN-994). */
  afterGreen: PoolAfterGreen
  /** The machines the chain's lanes run on (BTN-993). */
  machines: ChainMachines
  assignments: Assignments
  /** The tasks of machines gone and their move elsewhere by hand (BTN-1270). */
  reassigner: Reassigner
  records: MachineRecords
  /** What the page and the chat read of the machine's sessions and accounts: its mirror, never the machine's objects. */
  page: PageReads
  /**
   * The sessions of every machine's mirror, the own one's first: the page's state of the tasks' sessions (BTN-1314)
   * and the chat's, the mailbox of a session elsewhere with the hub's own laid over (`withHubMail`, BTN-1633).
   */
  sessions: SessionReads
  /**
   * `sessions` for a task's history window (BTN-1561): each machine elsewhere on the link gives the sessions of the task
   * and of `sessionIds` (its runs) that its facts no longer tell (`historyReads`).
   */
  history(task: string, sessionIds: string[]): Promise<SessionReads>
  /** The project's pool for the Leaks page's own findings (BTN-2031), the own machine first: each tells its files. */
  leaksMachines(project: string): InventoryMachine[]
  /**
   * The chat's commands for a session (BTN-1633): one elsewhere on the link steers, takes the inbox and the files on its
   * machine, its mailbox is the hub's (`elsewhereChat`); any other the own machine's.
   */
  chatOf(sessionId: string): MachineChat
  /** The hub's mirror of a machine, the own one too; `undefined` — one elsewhere that has not posted a snapshot since the hub started. */
  mirror(machine: string): RemoteMachine | undefined
  /** The own machine's id; empty until `wireLinkedMachine` read its token. */
  own(): string
  /** May the machine's call on `/tasks` without a project reach the project's tasks (`HubMcp.inPool`, BTN-1573)? */
  inPool(machine: string, project: string): Promise<boolean>
  /**
   * The merge closer's question about a task a machine elsewhere runs (BTN-1313): the own commits of its branches that
   * machine's main has; none while it is off the link, so a tracker's read never waits for it, nor when it goes off the
   * link with the question asked (BTN-1884: the project's writes wait for that read). `undefined` — the task
   * is the own machine's, or its machine has no port: the hub's checkout tells, as the pool falls back.
   */
  mergedElsewhere(project: string, task: string): Promise<string[]> | undefined
  /** The task is on a machine elsewhere that is off the link now: what is asked of it waits until it is back. */
  offLink(project: string, task: string): boolean
  /** What the page, the hooks and the chat ask of the machine besides the chain: commands over the link. */
  services: MachineServices
  /** The hub's own machine's folders in the hub's process, past the link's consents: a folder just named (BTN-2726). */
  ownFolders: MachineFolders
  /** The page's and the hooks' reads of a session's transcript, on the machine of the session (BTN-1574). */
  transcripts: TranscriptReads
  /** A tab of a session's browser, for the page on the device `viewer` to watch (BTN-2208); throws why it cannot be shown. */
  tab(sessionId: string, name: string, viewer: string | undefined): Promise<WatchedTab>
  /** The files the tabs of the session's chat have taken (BTN-2479), as the person at `viewer` may see them. */
  downloads: DownloadBook
  downloadsOf: TabRoutes['downloads']
  /** One of them, from whoever has it: `signal` — its reader is gone. */
  tabDownload: TabRoutes['download']
  actDownload: TabRoutes['actDownload']
  /** Opens a page file of the session's folder in a tab on the session's machine (BTN-2211); the tab's name. */
  showFile(sessionId: string, file: string): Promise<string>
  /** Opens a tab of the session for the person (BTN-2221): an empty `name` — a new one, no `url` — an empty one. */
  openTab: TabRoutes['open']
  /** Closes a tab of the session for the person (BTN-2390). */
  closeTab(sessionId: string, name: string): Promise<void>
  /** Brings the browser to the session's machine. */
  installBrowser(sessionId: string): Promise<void>
  /** Starts the browser of the session's project on its machine ahead of a file (BTN-2476). */
  warmBrowser(sessionId: string): Promise<void>
  /** The sign-ins of the session's browser and the sites its project keeps (BTN-2704). */
  sites: ReturnType<typeof browserSites>
  /** The desktop apps and the sessions' tabs in them (BTN-2365, `docs/browser/app.md`). */
  apps: AppRoutes
  /** What the sessions' browsers of every machine wait for a person's yes to (BTN-2209). */
  consents: BrowserConsents
  /** The settings changed: the apps have them at once, and the cards they no longer ask about go. */
  browserRules(): void
  /** The machine that holds or ran the session: its mirror, else the launch journal; `undefined` — none known. */
  sessionMachine(sessionId: string): string | undefined
  /** The door for machines elsewhere (BTN-1242): open while "Hub address for machines" is set. */
  network: MachineNetwork
  /** The folders of machines elsewhere bound to a project's memory beyond their pools (BTN-1648); read at `start`. */
  memoryFolders: MemoryFolders
  /** The machines, this one too, with "Own configuration" on (BTN-1745); read at `start`. */
  ownConfigs: OwnConfigs
  /** The links of machines' account folders to the hub's made by hand (EKR-170); read at `start`. */
  accountLinks: AccountLinks
  /** Hands each machine its limits plan anew: a link by hand counts as the account at once (BTN-2584). */
  steerLimits: () => void
  /** What each machine elsewhere says of its sessions between the task and the hub (BTN-2106). */
  runLevels: RunLevelStore
  /** Whose account each of the hub's folders is, as the brief tells it (`briefAccounts`). */
  hubAccounts: () => Record<string, BriefAccount>
  /** The machines asking at that door to join by the address (BTN-1620), waiting for the page. */
  requests: JoinRequests
  /**
   * Connects the machine to its hub and waits for its first snapshot. Called once the dispatcher exists: the machine's
   * facts read the chain's state. Until then the mirror is empty and the chains do not step.
   */
  start(): Promise<void>
  /** Stops both ends and closes the machine's database. */
  close(): Promise<void>
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * A hub and its own machine in one process (`docs/machines/seam.md`, "One process"): the chain's port is `RemoteMachine`,
 * the local port runs behind `MachineRunner`, and the two talk through `HubEnd` and `MachineEnd` over a carrier that
 * is a call. Nothing is connected until `start`.
 */
export async function wireLinkedMachine(ctx: ChainContext & Pick<ServiceContext, 'failedLaunches' | 'runsOfProject' |'runOfTask' | 'demo' | 'machineDb' | 'packageHub' | 'protectionAudit' | 'mailRelay' | 'tally' | 'stats' | 'memory' | 'projectChats' | 'readerTasks' | 'runKeySecret' | 'keptSecrets' | 'stateChanged' | 'access' | 'listen'>, machine: MachineContext): Promise<LinkedMachine> {
  const log = (line: string): void => console.log(line)
  const { machineDb } = ctx
  const memoryFolders = new MemoryFolders(ctx.db)
  const ownConfigs = new OwnConfigs(ctx.db)
  const accountLinks = new AccountLinks(ctx.db)
  const runLevels = new RunLevelStore(ctx.db)
  await runLevels.load()
  const hubStore = new DatabaseHubStore(ctx.db)
  const machineStore = new DatabaseMachineStore(machineDb)
  let own = ''
  const keySalt = await hubKeySalt(ctx.db)

  const moves = await TaskMoves.open({ db: ctx.db, writes: ctx.writes })
  const assignments = await Assignments.open({
    db: ctx.db,
    writes: ctx.writes,
    movedFrom: (project, task) => moves.from(project, task),
    // A launch the hub ran on the own machine in a gone machine's place (BTN-1625) stays the own one's.
    liveElsewhere: (_project, task, machine) => {
      const facts = remote.facts()
      return machine !== own && facts?.sessionsRead === true && facts.tasks[task]?.live !== undefined ? own : network.liveHolderOf(task, machine)
    },
    order: (project) => {
      try {
        return chainOrder(ctx.tasksByProject.get(project) ?? [], ctx.dispatcher.state.orders[project])
      } catch {
        return []
      }
    },
  })

  let agreedFor = ''
  const marks = folderMarks(() => ({ machine: own, name: hostname() }), process.env)
  /** By project, the machine whose mark the person chose to take the folder over from: used at the next `agree`. */
  const takeOvers = new Map<string, string>()
  /** By project, the machine whose mark holds its folder; the machine's end refuses the project's commands by it. */
  const heldBy = new Map<string, FolderOwner>()
  let linked: MachineEnd | undefined
  /**
   * The machine serves the projects of its own installation, each in its folder; a project gone is served no longer,
   * and neither is one whose folder another machine's mark holds (`docs/machines/machine-side.md`, "The folder's mark").
   */
  const agree = async (again = false): Promise<void> => {
    const { projects } = ctx.configStore.current
    const signature = JSON.stringify(projects)
    if (signature === agreedFor && !again) return
    for (const { project, folder } of await machineStore.consents()) {
      const repo = projects[project]
      if (repo === undefined || !samePath(repo, folder)) await machineStore.withdraw(project, folder)
    }
    for (const [project, repo] of Object.entries(projects)) {
      let owner = await marks.claim(repo, takeOvers.get(project))
      takeOvers.delete(project)
      // The mark of a machine this hub revoked is free: the own machine made anew takes the old one's folders this way.
      if (owner !== undefined && await network.holds(own, project, owner)) owner = await marks.claim(repo, owner.machine)
      if (owner === undefined) await network.holds(own, project, undefined)
      if (owner === undefined) heldBy.delete(project)
      else heldBy.set(project, owner)
      linked?.hold(project, owner)
      if (owner === undefined) await machineStore.agree(project, repo)
      else await machineStore.withdraw(project)
    }
    await fillPool(ctx.db, own, Object.keys(projects))
    await network.refresh()
    agreedFor = signature
  }

  const catchUp = async (whole = false): Promise<void> => {
    try {
      await agree()
      if (end.status().state !== 'online') return
      await briefs.send()
      await (whole ? runner.publish() : runner.refresh())
      await end.flushed()
    } catch (error) {
      log(`machine: the hub could not catch up with its own machine: ${messageOf(error)}`)
    }
  }

  /**
   * The hub's brief for a machine serving these projects, each in its folder there with its own values; a machine
   * elsewhere gets the hub's catalog of their packages too, the own one shares the hub's (BTN-1299).
   */
  const hubIdentities = new AccountIdentities()
  const hubAccounts = () => briefAccounts(foldersHere(ctx, hubIdentities, keySalt))
  // A folder gone from the machine's accounts takes its link along (EKR-170), one signed in to another account than the
  // hub folder's drops it too (EKR-202); until the machine has read them, none goes.
  const linksOf = (machine: string): Record<string, string> => {
    const facts = network.remote(machine)?.facts()
    const links = accountLinks.of(machine)
    if (facts?.accountsRead !== true || facts.panel === undefined) return links
    const there = folderSides(facts)
    const stale = Object.entries(outgrown(links, hubAccounts(), there))
    const write = async () => {
      for (const folder of await accountLinks.keep(machine, Object.keys(there))) {
        log(`machines: the account folder ${folder} on machine ${machine} is gone, and its link to the hub's folder with it`)
      }
      for (const [hub, folder] of stale) {
        await accountLinks.outgrow(machine, folder)
        log(`machines: the account folder ${folder} on machine ${machine} is signed in to another account than the hub's folder ${hub} now, and its link to it is dropped`)
      }
    }
    void write().catch((error: unknown) => log(`machines: the links of machine ${machine} were not written: ${messageOf(error)}`))
    for (const [hub] of stale) delete links[hub]
    return links
  }
  /** The active project chats (EKR-215); `undefined` — not wired yet: they come after the link has started. */
  const activeChats = (): ReturnType<ServiceContext['projectChats']['placed']> | undefined => {
    try {
      return ctx.projectChats.placed()
    } catch {
      return undefined
    }
  }
  const pageHere = () => pageOriginOf(ctx.access.origins.list(), guardHosts(ctx.listen.host, ctx.configStore.current.allowedHosts), ctx.listen)
  const briefOf = (folders: Record<string, string>, settings: Record<string, MachineProjectSettings> = {}, elsewhere?: string) => {
    const { routes, missing } = ctx.packageHub.owned()
    return hubBrief({
      config: () => ctx.configStore.current,
      folders: () => folders,
      machineSettings: () => settings,
      runsOf: ctx.runsOfProject,
      tasksOf: (project) => (ctx.tasksByProject.get(project) ?? []).map((task) => task.id),
      closedOf: (project) => (ctx.tasksByProject.get(project) ?? []).filter((task) => !isOpen(task.status)).map((task) => task.id),
      readOf: (project) => readerIds(ctx.configStore.current, project).every((reader) => ctx.readerTasks.has(reader)),
      // The own machine's package file is the hub's, with the copies of the pins of chats elsewhere in it.
      chats: () => activeChats()?.filter((chat) => elsewhere === undefined || chat.machine === null || chat.machine === elsewhere).map((chat) => chat.id),
      state: () => ctx.dispatcher.state,
      demoOwns: (project) => ctx.demo.owns(project),
      reports: ctx.checkReports,
      hubServers: () => routes,
      hubMissing: () => missing,
      cliConsent: () => ctx.cliCopies.consented(),
      tracker: (project) => trackerServer(ctx.configStore.current, ctx.briefOn, project),
      ...(elsewhere !== undefined ? { catalog: (projects: string[]) => ctx.packages.catalogFor(projects, routes), memory: () => memoryFolders.of(elsewhere), ownConfig: () => ownConfigs.has(elsewhere) } : {}),
      accounts: hubAccounts,
      ...(elsewhere !== undefined && { links: () => linksOf(elsewhere), levels: () => runLevels.of(elsewhere), page: pageHere }),
      keySalt,
      runKey: ctx.runKeySecret,
    })
  }

  /** What the hub's port of any machine of its chain needs of the hub, the machine named. */
  const remoteOf = (machine: () => string) => ({
    projectOf: ctx.projectOf,
    runsOf: ctx.runsOfProject,
    projectOfSession: (sessionId: string) => ctx.launches.findLast((entry) => entry.sessionId === sessionId)?.project,
    lastSession: (project: string, task: string) => ctx.launches.findLast((entry) => entry.project === project && entry.task === task)?.sessionId,
    brief: async (project: string, task: string, retained?: boolean) => {
      const brief = await ctx.briefed.prepare(task, project, retained)
      const move = moves.of(project, task)
      if (move === undefined || move.launched) return brief
      const note = (await lastHandoffNote(ctx.db, project, task))?.note ?? null
      const text = movedText(PROMPTS[ctx.promptLanguage(project)], network.names()[move.from] ?? move.from, move.branch, note)
      return { ...brief, restore: { branch: move.branch, text } }
    },
    audit: (project: string) => ctx.protectionAudit.check(project),
    note: (project: string, task: string) => lastHandoffNote(ctx.db, project, task),
    keepNote: async (task: string, session: HandoffSession) => {
      const project = ctx.launches.findLast((entry) => entry.sessionId === session.sessionId)?.project ?? ctx.projectOf(task)
      const note = project === undefined ? undefined : messageNote(session, project, task, machine())
      const refused = note === undefined ? null : await keepMessageNote(ctx.db, note)
      if (refused !== null) log(`machine: the handoff note of ${task} from session ${session.sessionId} is not kept: ${refused}`)
    },
    saveSnapshot: async (snapshot: HandoffSnapshot) => {
      await saveSnapshot(ctx.db, snapshot)
      const note = fileNote(snapshot, ctx.projectOf(snapshot.task), machine())
      if (note !== undefined) await keepHandoffNote(ctx.db, note)
    },
    record: async (sent: MachineEvent) => {
      // Where the task is read from is the hub's to know (BTN-66): the machine's journal entry has no source. A move's
      // entry names no machine either: it is the one that sent it (BTN-1800).
      // What the session was launched on is the hub's to know too (BTN-2734).
      const event = sent.type === LAUNCH_EVENT ? { ...sent, payload: ctx.failedLaunches.stamped(ctx.withSource(withLaunchMachine(sent.payload as LaunchEntry, machine()))) } : sent
      if (!await saveMachineRecord(ctx.db, machine(), event)) return
      if (event.type === LAUNCH_EVENT) {
        const entry = event.payload as LaunchEntry
        ctx.launches.push(entry)
        ctx.eventLog.launched(entry, ctx.machineLink.sessions.sessions().find((view) => view.sessionId === entry.sessionId))
        log(launchLine(entry))
      }
      ctx.hub.broadcastSoon('state', () => ctx.getState())
    },
    leftover: (project: string, task: string, notice: Notice) => ctx.dispatcher.leftover(project, task, notice),
    transcript: (sessionId: string) => ctx.hub.signal('transcript', { sessionId }),
    mail: (task: string, sessionId: string, text: string, files: string[]) => {
      ctx.mailRelay.mailbox.post(task, sessionId, text, files)
      log(`chats: ${task}: the words for the session ${sessionId} on ${machine()} wait in the hub's mailbox, where its hooks ask`)
    },
    assigned: (project: string, task: string) => {
      assignments.assign(project, task, machine())
      moves.launched(project, task)
    },
    released: (project: string, task: string) => {
      const holder = assignments.machineOf(project, task)
      assignments.release(project, task)
      moves.drop(project, task)
      // The pins the hub took from a machine elsewhere go with its place there (BTN-1992); the own machine releases its own.
      if (machine() !== own && (holder === undefined || holder === machine())) ctx.packages.release(project, task)
    },
    held: (named: ReadonlySet<string>, live: AssignedTask[]) => assignments.reconcile(machine(), named, live),
    // A machine elsewhere's pins hold the hub's installs its tasks and chats run on, and their routes (BTN-1992, EKR-215).
    pins: (pins: Record<string, Record<string, Record<string, string>>>) => {
      if (machine() === own) return
      try {
        const chats = (activeChats() ?? []).filter((chat) => chat.machine === machine()).map((chat) => ({ project: chat.project, task: chat.id }))
        ctx.packages.holdElsewhere(pins, [...assignments.of(machine()), ...chats])
      } catch (error) {
        log(`packages: the pins of machine ${machine()} were not taken: ${messageOf(error)}`)
      }
    },
    log,
  })

  const remote: RemoteMachine = new RemoteMachine({
    ...remoteOf(() => own),
    send: (machine, command) => hub.send(machine, command),
    machine: () => own,
    catchUp,
    briefNow: async () => {
      if (end.status().state !== 'online') return
      await briefs.send().catch((error: unknown) => log(`machine: the brief before a launch was not taken: ${messageOf(error)}`))
    },
    stopped: (session) => {
      const launch = ctx.launches.findLast((entry) => entry.sessionId === session.sessionId)
      if (launch !== undefined) ctx.eventLog.stopped(launch.project, launch.task)
    },
    changed: () => {
      steerLimits()
      ctx.dispatcher.check()
      ctx.hub.broadcastSoon('state', () => ctx.getState())
    },
  })
  const polls = new AccountPolls({ hub: () => own, log })
  /** The own machine's folders and each machine elsewhere's, a link by hand counting as the account (BTN-2584). */
  const tied = (): MachineAccounts[] => {
    const facts = remote.facts()
    const mine = facts === undefined ? [] : [{ machine: own, online: hub.connected(own), identities: facts.identities ?? {}, limits: facts.limits }]
    return linkedTies([...mine, ...network.accounts()], own, (machine) => accountLinks.of(machine))
  }
  /** One poller per account and the newest limits for the others (`docs/machines/limits.md`, "The account and its poller"). */
  const steerLimits = (): void => {
    if (remote.facts() === undefined) return
    for (const [machine, plan] of polls.plan(tied())) {
      (machine === own ? remote.tellLimits(plan) : network.tellLimits(machine, plan)).catch((error: unknown) => {
        polls.connected(machine)
        log(`limits: the plan for machine ${machine} was not taken: ${messageOf(error)}`)
      })
    }
  }
  // The apps and the book of the downloads ask each other.
  let downloadBook: DownloadBook | undefined
  const apps = wireApps(ctx, secretUsed(ctx, log), (machine, project) => hubMcp.inPool(machine, project), log, (device, files) => downloadBook?.appTold(device, files))
  const hubMcp = new HubMcp({ db: ctx.db, origin: () => ctx.packageHub.hubOrigin, own: () => own, projects: () => Object.keys(ctx.configStore.current.projects), apps, log })
  const machineTally = new MachineTally({ writer: () => ctx.tally.writer(), log, written: () => {
    ctx.stats.attributeSoon()
    ctx.stats.sharesSoon()
  } })
  const hubHooks = new HubHooks({
    origin: () => localUrlOf(machine.listen),
    holder: (session): string | undefined => (remote.page.sessions().some((view) => view.sessionId === session) ? own : network.holderOf(session)),
    log,
  })
  const handlers = remote.handlers()
  const gitCredentialsOf = hubGitCredentials(ctx, log)
  const hub: HubEnd = new HubEnd({
    store: hubStore,
    handlers: {
      ...handlers,
      snapshot: (machine, snapshot) => {
        polls.connected(machine)
        // A new connection may be a new process of the machine, which holds no brief yet.
        briefs.forget()
        return handlers.snapshot(machine, snapshot)
      },
      offline: () => steerLimits(),
      event: async (machine, event) => {
        if (event.type === 'sessions.read') {
          void catchUp().then(() => settleMail(ctx.mailRelay)).catch((error: unknown) => log(`mail: ${messageOf(error)}`))
        } else if (event.type === CLONE_PROGRESS_EVENT) {
          network.cloneTold(machine, event.payload as CloneTold)
        } else if (event.type === SELECTION_EVENT) {
          const selection = event.payload as MachineSelection
          if (selection.kind === 'cli') ctx.configStore.saveCli(selection.provider, selection.value as CliSourceName)
          else if (selection.kind === 'succeeded') {
            // The hub's own folder: its pool entries and the machines' links name the one that replaced it (BTN-2587).
            ctx.configStore.replaceAccount(selection.provider, selection.from, selection.value)
            await accountLinks.moveHub(selection.from, selection.value)
          } else if (selection.kind === 'active') ctx.configStore.saveActive(selection.provider, selection.value)
          else ctx.configStore.saveSharedAccount(selection.provider, selection.value)
          await ctx.writes.settled()
        } else if (event.type === KEPT_WRITE_EVENT) await hubMcp.write(machine, event.payload as KeptWrite)
        else await handlers.event(machine, event)
      },
      mcp: (machine, request) => hubMcp.relay(machine, request),
      credentials: gitCredentialsOf,
    },
    // As a machine elsewhere's (`MachineNetwork`, BTN-1912).
    aside: new Set([KEPT_WRITE_EVENT]),
    log,
    heartbeatMs: LOCAL_HEARTBEAT_MS,
  })
  const token = await ownMachine({ hub, hubStore, db: ctx.db, machineDb, name: hostname() })
  own = token.machine
  // Read once: a push moves the checkout before the rebuild restarts this process on it.
  const head = source === 'git' ? await headOf(root) : null
  const build = readBuild(root)
  const hubCommit = runningCommit(head, build, !import.meta.url.endsWith('.ts'))
  if (unfinishedBuild(build, head)) log(`updates: what is built in dist, the page and the sessions' hooks among it, is not of the checkout's commit ${head}: its build was cut off or never began, run npm run build and restart Even Keel`)
  const hubVersion = installed(root).version
  // The machines elsewhere come to the hub's build once their lanes settle (BTN-1609).
  const hubBuild: HubBuild = { evenKeel: hubVersion, ...(hubCommit !== null && { commit: hubCommit }) }
  const updates = new MachineUpdates({
    hub: hubBuild,
    busy: (machine) => busyChains(ctx.dispatcher.state.active.filter((lane) => lane.machine === machine), new Date()),
    ask: (machine, build, force) => network.follow(machine, build, force),
    name: (machine) => network.names()[machine] ?? machine,
    notify: (told, machine) => ctx.eventLog.add({ level: 'warning', notice: told, place: { view: 'machine', machine } }),
    // A move cut by the restart the hub asked for would pause the chain (BTN-1925): its commands wait until the machine is back.
    hold: (machine, held) => {
      network.remote(machine)?.hold(held)
      if (!held) ctx.dispatcher.check()
    },
    idle: (machine, ms) => network.remote(machine)?.idle(ms) ?? Promise.resolve(true),
    log,
  })
  const requests: JoinRequests = new JoinRequests({
    fingerprint: async () => (await hubIdentity(ctx.db)).fingerprint,
    admit: () => network.hub.admit(),
    versionRefusal: (api) => network.hub.versionRefusal(api),
    // Every tab of the page shows the window of a waiting request.
    changed: () => ctx.hub.broadcastSoon('state', () => ctx.getState()),
    log,
  })
  const network = new MachineNetwork({
    ...(hubCommit !== null && { commit: hubCommit }),
    requests,
    seen: (machine, about) => void updates.seen(machine, about).catch((error: unknown) => log(`machines: the build of machine ${machine} was not compared: ${String(error)}`)),
    db: ctx.db,
    store: hubStore,
    levels: runLevels,
    certificate: () => hubIdentity(ctx.db),
    own: () => own,
    address: () => ctx.configStore.current.machinesAddress,
    saveAddress: (address) => ctx.configStore.saveMachinesAddress(address),
    port: machinesPortOf(process.env),
    repoOf: (project) => ctx.configStore.current.projects[project],
    allowedHosts: () => ctx.configStore.current.allowedHosts,
    serviceHost: listenOf(process.env).host,
    inContainer,
    version: hubVersion,
    changed: () => ctx.hub.broadcast('machines', { changedAt: Date.now() }),
    // A machine gone from a project's list cuts its width to the machines left; one connected raises none (BTN-1571).
    poolCounted: () =>
      fitWidths(Object.keys(ctx.configStore.current.projects), {
        widthOf: (project) => ctx.configStore.current.settings[project]?.width ?? 1,
        capOf: (project) => network.machinesIn(project),
        save: (project, width) => ctx.configStore.saveWidth(project, width),
        label: (project) => projectLabel(ctx.configStore.current, project),
        log,
      }),
    projectSettings: (project) => ctx.configStore.current.settings[project],
    servers: (project) => ctx.packages.localStdio(project),
    briefed: (machine) => afterGreen.back(machine),
    succeeded: (machine, from, to) => accountLinks.moveFolder(machine, from, to),
    peers: {
      remote: (machine) => remoteOf(() => machine),
      brief: (folders, settings, machine) => briefOf(folders, settings, machine),
      changed: () => {
        steerLimits()
        // The page shows each machine's accounts and its sign-in under way (`MachineNetwork.signIns`).
        ctx.hub.broadcastSoon('state', () => ctx.getState())
      },
      connected: (machine) => polls.connected(machine),
      mcp: (machine, request) => hubMcp.relay(machine, request),
      hook: (machine, request) => hubHooks.relay(machine, request),
      tally: (machine, rows) => machineTally.take(machine, rows),
      credentials: gitCredentialsOf,
      git: hubMemoryGit({
        placed: (project, machine) => placedIn(ctx.db, project, machine),
        bound: (machine, project) => memoryFolders.allows(machine, project),
        repository: (project) => ctx.memory.existingRepository(project),
        pushed: (project) => {
          ctx.memory.pushed(project)
          void ctx.memory.syncAll(project)
        },
        log,
      }),
      write: (machine, write) => hubMcp.write(machine, write),
      launches: (machine) =>
        machineJournal(ctx.launches, machine, new Date(Date.now() - MACHINE_JOURNAL_DAYS * 24 * 60 * 60_000), (project, task) => assignments.machineOf(project, task) === machine),
    },
    takeOverOwn: async (project, owner) => {
      takeOvers.set(project, owner)
      await agree(true)
    },
    linked: (machine, folder) => accountLinks.hubOf(machine, folder),
    identities: (machine) => tied().find((each) => each.machine === machine)?.identities,
    polled: (account) => polls.poller(account) !== undefined,
    differs: (account) => polls.differs(account),
    hubAccount: (key) => {
      const tie = remote.facts()?.identities?.[key]
      if (tie === undefined) return undefined
      const home = machine.homes.find(key)
      const org = home === undefined ? undefined : machine.homes.accountMark(home).org
      return { account: tie.account, email: tie.email, ...(org !== undefined && { org }) }
    },
    hubLongToken: (key) => {
      const home = machine.homes.find(key)
      return home?.agent === CLAUDE ? (heldLongToken(home.dir) ?? undefined) : undefined
    },
    log,
  })

  const afterGreen = new PoolAfterGreen({
    own: () => own,
    pool: (project, machine) => network.afterGreenPool(project, machine),
    projectsOf: (machine) => network.projectsOf(machine),
    mark: (project, machine, commit) => network.markAfterGreen(project, machine, commit),
    // A machine on the link speaks the hub's protocol: another build runs its commands too (BTN-1609).
    ready: (machine) => network.connected(machine),
    port: (machine) => network.port(machine),
    green: (project) => ((ctx.configStore.current.settings[project]?.ci ?? DEFAULT_CI).guard ? ctx.dispatcher.state.ci[project]?.green : undefined),
    name: (machine) => network.names()[machine] ?? machine,
    log,
  })

  // The process before this one may have kept a command its machine never took: nothing waits for its result now, and a
  // launch among them would start a session the chain did not ask for again.
  const stale = await hubStore.commandsAfter(own, 0)
  if (stale.length > 0) {
    await hubStore.dropCommands(own, stale.at(-1)!.seq)
    log(`machine: ${stale.length} command(s) the service kept before its restart are dropped: ${stale.map((command) => command.type).join(', ')}`)
  }
  await agree()
  // The own machine serves every project of its installation, in its folder (`agree`).
  const briefs = new BriefSender(() => briefOf(ctx.configStore.current.projects), (brief) => remote.tellBrief(brief))

  const { end, runner, records, online: first, throughHub, services: here } = wireMachineSide(machine, {
    transport: new LocalTransport(hub, bearerOf(token)),
    store: machineStore,
    // The hub's file holds the pins it took for a machine elsewhere: they go with that machine's own (BTN-1992).
    pinHeld: (project, task) => {
      const holder = assignments.machineOf(project, task)
      return holder !== undefined && holder !== own
    },
    log,
  })
  linked = end
  for (const [project, owner] of heldBy) end.hold(project, owner)
  let publishing: ReturnType<typeof setInterval> | undefined
  const services = remote.services()
  const ownPort = remote.port()
  const pageOf = (machine: string): PageReads | undefined => (machine === own ? remote.page : network.remote(machine)?.page)
  const sessionMachine = (sessionId: string): string | undefined => {
    if (remote.page.sessions().some((view) => view.sessionId === sessionId)) return own
    const holder = network.holderOf(sessionId)
    if (holder !== undefined) return holder
    // The journal names the machine a session ran on; the task's row is gone once Done released it (BTN-1800).
    const launch = ctx.launches.findLast((entry) => entry.sessionId === sessionId)
    return launch === undefined ? undefined : (sessionLaunchMachine(ctx.launches, sessionId) ?? assignments.machineOf(launch.project, launch.task))
  }
  const sessions = allSessions(() => [remote.page, ...network.pages()])
  const elsewhereSessions = (): string[] => {
    const here = new Set(remote.page.sessions().map((view) => view.sessionId))
    return network.pages().flatMap((page) => page.sessions().map((view) => view.sessionId)).filter((sessionId) => !here.has(sessionId))
  }
  const transcripts = sessionTranscripts({
    own: () => own,
    sessionMachine,
    chatMachine: (sessionId) => chatMachineOf(ctx.db, sessionId),
    ownReads: services.transcript,
    elsewhere: (machine) => (network.connected(machine) ? network.remote(machine)?.services().transcript : undefined),
    nameOf: async (machine) => (await network.record(machine))?.name ?? machine,
  })
  const browserOf = async (machine: string): Promise<MachineBrowser> => (machine === own ? services.browser : network.browserOf(machine))
  /** The task's machine elsewhere and its port; `undefined` — the task is the own machine's, or its machine has no port. */
  const elsewhereOf = (project: string, task: string) => {
    const machine = assignments.machineOf(project, task)
    const port = machine === undefined || machine === own ? undefined : network.port(machine)
    return port === undefined ? undefined : { machine: machine!, port }
  }
  const offLink = (project: string, task: string): boolean => {
    const there = elsewhereOf(project, task)
    return there !== undefined && !network.connected(there.machine)
  }
  const mergedElsewhere = (project: string, task: string): Promise<string[]> | undefined => {
    const there = elsewhereOf(project, task)
    if (there === undefined) return undefined
    if (!network.connected(there.machine)) return Promise.resolve([])
    const remote = network.remote(there.machine)
    return remote === undefined ? there.port.merged(project, task) : remote.orLost(there.port.merged(project, task), [])
  }
  /** `Dispatcher.closed` for a request of the page: a machine off the link is not waited for (BTN-2624). */
  const closedNow = async (project: string, task: string): Promise<boolean> => {
    const merged = mergedElsewhere(project, task)
    if (merged === undefined) return ctx.dispatcher.closed(project, task)
    return ctx.dispatcher.knownClosed(project, task) || (await merged.catch(() => [])).length > 0
  }
  const tabs: TabPlaceDeps = {
    launches: ctx.launches,
    sessions: () => sessions.sessions(),
    chatProject: async (session) => (await chatOfSession(ctx.db, session))?.project,
    closed: closedNow,
    own: () => own,
    machineOf: async (session) => sessionMachine(session) ?? (await chatMachineOf(ctx.db, session)),
    watchOwn: (tab, sink, cast) => ctx.packages.watchTab(tab, sink, cast),
    inApp: (machine, { name, ...caller }) => apps.holds(machine, caller, name),
    fromApp: (machine, tab, viewer) => apps.tabFor(machine, tab, viewer),
    elsewhere: network,
  }
  const downloads = (downloadBook = new DownloadBook(joinPath(stateDirOf(), 'browser', 'downloads-hub.json'), {
    machines: () => [[own, remote.page.downloads()], ...network.mirrors().map(([machine, mirror]): [string, TabDownload[] | undefined] => [machine, mirror.page.downloads()])],
    connected: (machine) => machine === own || network.connected(machine),
    appConnected: (device) => apps.online(device),
    same: (device, viewer) => {
      const person = ctx.access.book.personOf(device)
      return person !== undefined && person === ctx.access.book.personOf(viewer)
    },
  }))
  const downloadOf = async (sessionId: string, viewer: string | undefined, id: string) => {
    const tab = await targetOf(tabs, sessionId, '')
    const chat = tab.task ?? tab.chat ?? ''
    return { project: tab.project, chat, ...downloads.find(tab.project, chat, viewer, id) }
  }
  const port = machinePool({
    own: () => own,
    port: (machine) => (machine === own ? ownPort : network.port(machine)),
    machineOf: (project, task) => assignments.machineOf(project, task),
    gone: (machine) => network.revoked(machine),
    release: (project, task) => {
      assignments.release(project, task)
      moves.drop(project, task)
    },
    projectOf: ctx.projectOf,
    sessionMachine,
    folderMachine: (folder) => (remote.page.sessions().some((view) => samePath(view.cwd, folder)) ? own : network.folderHolder(folder)),
  })
  // A journal entry that names no machine counts for any: an older one, or the own machine's before it knew its id.
  const launchedOn = (project: string, task: string, machine: string): boolean =>
    ctx.launches.some((entry) => entry.project === project && entry.task === task && (entry.machine === undefined || entry.machine === machine))
    || (machine === own ? ownPort : network.port(machine))?.liveSession(task) !== undefined
  const unbind = (project: string, task: string, machine: string): boolean => {
    if (assignments.machineOf(project, task) !== machine || launchedOn(project, task, machine)) return false
    assignments.release(project, task)
    return true
  }
  const chain = chainMachines({
    own: () => own,
    parallel: () => ctx.configStore.current.parallel,
    peers: () => network.takers(),
    pool: (project) => network.poolOf(project),
    listed: (project) => network.listedOf(project),
    width: (project) => ctx.configStore.current.settings[project]?.width ?? 1,
    componentLanes: (project) => ctx.configStore.current.settings[project]?.componentLanes === true,
    machineOf: (project, task) => assignments.machineOf(project, task),
    launched: launchedOn,
    revoked: (machine) => network.revoked(machine),
    connected: (machine) => network.connected(machine),
    updating: (machine) => updates.updating(machine),
    // As `BranchControl.held`: the machine reads only its projects with git, so a project without one is never there.
    held: (project, machine) => {
      const current = machine === own ? undefined : network.remote(machine)?.facts()?.checkouts?.[project]?.branch
      return current !== undefined && current !== ctx.branchOf(project)
    },
    agentOf: (project, task, machine) => ctx.runsOfProject(project)[task]?.account?.provider ?? runSettings(ctx.configStore.current, project, runLevels.on(machine, project)).provider,
    agents: (machine) => pageOf(machine)?.panel()?.accounts.map((entry) => entry.agent),
    lacks: (project, task, machine) =>
      cannotRun((machine === own ? ownPort : network.port(machine))?.launchBlock(project, task), () =>
        assignments.machineOf(project, task) === machine && launchedOn(project, task, machine)),
    pinned: (project, task) => taskPlace(ctx, project, task).choice,
    systems: () => hubSystems(network, own),
    movedFrom: (project, task) => moves.from(project, task),
    bind: (project, task, machine) => assignments.assign(project, task, machine),
    unbind,
    switchOnLimit: () => ctx.configStore.current.switchOnLimit,
    hasLimit: (project, task, machine) => {
      const at = machine === own ? ownPort : network.port(machine)
      return at !== undefined && at.accountsRead() && at.limitsUnread(project, task) === undefined && at.limitReset(project, task) === null
        && (at.modelWeek?.(project, task) ?? null) === null
    },
    limitMoved: (project, task, from, to) => {
      const names = network.names()
      ctx.eventLog.add({ level: 'info', notice: notice('eventLog.limitMoved', { task, from: names[from] ?? from, to: names[to] ?? to }), place: { view: 'task', project, task } })
    },
  })
  const reassigner = new Reassigner({
    own: () => own,
    assignments,
    moves,
    connected: (machine) => network.connected(machine),
    launched: launchedOn,
    names: () => network.names(),
    repoOf: (project) => ctx.configStore.current.projects[project],
    git: withCredentials(runGit, folderGitCredentials(ctx)),
    moved: (project, task) => ctx.dispatcher.moved(project, task),
    changed: () => ctx.hub.broadcastSoon('state', () => ctx.getState()),
    log,
  })
  const consents = new BrowserConsents({
    machines: () => [[own, remote.page.consents()], ...network.mirrors().map(([machine, mirror]): [string, ConsentCard[]] => [machine, mirror.page.consents()]), ...appCards(apps)],
    answer: async (machine, id, answer) => {
      if (!answerApp(apps, machine, id, answer)) await (await browserOf(machine)).consent(id, answer)
    },
    allowSite: (project, site) => {
      ctx.configStore.saveAllowedSite(project, site)
      log(`page: ${site} opens without a question for ${projectLabel(ctx.configStore.current, project)}`)
    },
    ownSite: (project, site, on) => {
      const changed = ctx.configStore.saveOwnSite(project, site, on)
      if (changed) log(`page: ${site} is ${on ? 'an own site' : 'no own site any more'} of ${projectLabel(ctx.configStore.current, project)}`)
      return changed
    },
    rulesOf: (project) => ({ rules: ctx.configStore.current.settings[project]?.browser ?? { own: [], allowed: [] }, asks: asksOf(ctx.configStore.current) }),
    bindSecret: (project, name, origin) => bindSecret(ctx, project, name, origin),
    chatName: (chat) => ctx.projectChats.refs().find((each) => each.id === chat)?.name ?? null,
    event: (draft) => ctx.eventLog.add(draft),
  })

  return {
    hubCommit,
    hubBuild,
    updates,
    port,
    afterGreen,
    machines: chain,
    assignments,
    reassigner,
    records,
    page: remote.page,
    sessions: { ...sessions, mailbox: () => withHubMail(sessions.mailbox(), elsewhereSessions(), ctx.mailRelay.mailbox) },
    history: (task, sessionIds) =>
      historyReads(
        {
          own: remote.page,
          elsewhere: () =>
            network.mirrors().map(([machine, mirror]) => ({
              machine,
              facts: () => mirror.facts(),
              page: mirror.page,
              history: network.connected(machine) ? mirror.services().history : undefined,
            })),
          log,
        },
        task,
        sessionIds,
      ),
    leaksMachines: (project) => [
      { machine: own, leaks: services.leaks },
      ...network.poolOf(project)
        .filter((machine) => machine !== own)
        .map((machine) => ({ machine, leaks: network.connected(machine) ? network.remote(machine)?.services().leaks : undefined })),
    ],
    chatOf: (sessionId) => {
      const machine = sessionMachine(sessionId)
      const there = machine === undefined || machine === own || !network.connected(machine) ? undefined : network.remote(machine)?.services().chat
      return there === undefined ? services.chat : elsewhereChat(services.chat, there)
    },
    mirror: (machine) => (machine === own ? remote : network.remote(machine)),
    own: () => own,
    inPool: (machine, project) => hubMcp.inPool(machine, project),
    mergedElsewhere,
    offLink,
    services,
    ownFolders: here.folders,
    transcripts,
    tab: (sessionId, name, viewer) => tabPlace(tabs, sessionId, name, viewer),
    downloads,
    downloadsOf: async (sessionId, viewer, ask) => {
      const tab = await targetOf(tabs, sessionId, '')
      return downloads.view(tab.project, tab.task ?? tab.chat ?? '', viewer, ask)
    },
    tabDownload: async (sessionId, viewer, id, signal) => {
      const { project, chat, file, at } = await downloadOf(sessionId, viewer, id)
      const type = 'application/octet-stream'
      if ('app' in at) {
        // One part ahead tells the size; the rest is asked for as the page reads.
        const part = (offset: number, length: number) => apps.readDownload(at.app, { machine: '', project, chat, file: id }, offset, length)
        const { size } = await part(0, 0)
        return { name: file.name, ...carriedTaskFile({ type, size, ref: id }, async (_ref, offset, length) => (await part(offset, length)).data) }
      }
      const reader = at.machine === own ? services.transcript : network.remote(at.machine)?.services().transcript
      if (reader === undefined) throw fail('browser.fileMachineOffline', {})
      const carried = await (await browserOf(at.machine)).download(project, chat, id, signal)
      return { name: carried.name, ...carriedTaskFile(carried.file, (ref, offset, length) => reader.filePart(sessionId, ref, offset, length, signal)) }
    },
    actDownload: async (sessionId, viewer, id, act) => {
      const { project, chat, at } = await downloadOf(sessionId, viewer, id)
      if ('app' in at) return apps.actDownload(at.app, { machine: '', project, chat, file: id, act })
      await (await browserOf(at.machine)).actDownload(project, chat, id, act)
    },
    showFile: async (sessionId, file) => {
      const { machine, tab } = await sessionPlace(tabs, sessionId, '')
      return (await browserOf(machine)).show(tab, file)
    },
    openTab: async (sessionId, name, url, into, file) => {
      const { machine, tab } = await sessionPlace(tabs, sessionId, name)
      if (into !== undefined && apps.has(into.app, into.device)) {
        if (apps.holdsBeside(into.app, machine, tab)) throw fail('browser.inApp', { name })
        const [browser, there] = [await browserOf(machine), { app: into.app, taken: apps.names(machine, tab) }]
        return file === undefined ? browser.openTab(tab, url, there) : browser.openTab(tab, url, there, file)
      }
      if (tabs.inApp(machine, tab)) throw fail('browser.inApp', { name })
      apps.reopened(machine, tab)
      const browser = await browserOf(machine)
      // A `null` in place of the app: the arguments cross the link as JSON.
      return file === undefined ? browser.openTab(tab, url) : browser.openTab(tab, url, null, file)
    },
    closeTab: async (sessionId, name) => {
      const { machine, tab } = await tabOfSession(tabs, sessionId, name)
      if (apps.closeFor(machine, tab)) return
      if (machine === own) await services.browser.closeTab(tab)
      else await network.closeTab(machine, tab)
    },
    apps: {
      join: (id, device, line, live) => apps.join(id, device, line, live),
      wrote: (project, chat, app, device) => apps.wrote(project, chat, app, device),
      take: (id, device, up) => apps.take(id, device, up),
      live: (id, device) => apps.live(id, device),
      move: async (sessionId, name, app, device) => {
        const { machine, tab } = await sessionPlace(tabs, sessionId, name)
        if (!apps.has(app, device)) throw fail('browser.notMoved', {})
        await (await browserOf(machine)).moveTab(tab, app)
        return { machine, project: tab.project, chat: tab.task ?? tab.chat ?? '' }
      },
      tunnel: async (app, device, machine, project) => {
        if (!apps.serves(app, device, machine, project)) return undefined
        if (machine === own) return (tunnel) => ctx.packages.serveLocal(tunnel)
        const there = await network.tunnelTo(machine)
        return (tunnel) => join(tunnel, there)
      },
    },
    installBrowser: async (sessionId) => (await browserOf((await sessionPlace(tabs, sessionId, '')).machine)).install(),
    warmBrowser: async (sessionId) => {
      const { machine, tab } = await sessionPlace(tabs, sessionId, '')
      await (await browserOf(machine)).warm(tab.project)
    },
    sites: browserSites({ db: ctx.db, tabs, browserOf, nameOf: async (machine) => (await network.record(machine))?.name ?? machine }),
    consents,
    sessionMachine,
    browserRules: () => {
      apps.rulesChanged()
      consents.settle()
    },
    network,
    memoryFolders,
    ownConfigs,
    accountLinks,
    steerLimits,
    runLevels,
    hubAccounts,
    requests,
    start: async () => {
      // Before the own machine's replayed records: the messages kept before rows knew their machine are its own.
      await adoptMail(ctx.db, own)
      // Before the first brief of a machine elsewhere: one without its bound folders would stop their copies there.
      await memoryFolders.load()
      // Before the first brief and the hub's own configuration sync: either without it would carry the machine's files.
      await ownConfigs.load()
      // Before the first brief of a machine elsewhere: one without its links would run a linked account on another folder.
      await accountLinks.load()
      await network.apply()
      await end.start()
      let waited: ReturnType<typeof setTimeout> | undefined
      await Promise.race([first, new Promise<void>((resolve) => (waited = setTimeout(resolve, FIRST_SNAPSHOT_MS)))])
      clearTimeout(waited)
      if (end.status().state !== 'online') log('machine: the own machine has not posted its first snapshot yet; the chains wait for it')
      else await briefs.send().catch((error: unknown) => log(`machine: the first brief was not taken: ${messageOf(error)}`))
      // From here the servers holding keys are reached over the link, as from a machine of its own (BTN-990).
      throughHub()
      await end.flushed()
      // The machine's journal, mailbox, windows and chats' sessions are the hub's records, replayed ones included: handed
      // over the link, never read from the hub's database by the machine. Its mailbox, chats and pings are only its own.
      const warm = await readWarmPings(ctx.db, restoredPingsSince(), own)
      const chats = await loadChatSessions(ctx.db, own)
      await services.records.restore({ launches: ctx.launches, windows: await loadSessionWindows(ctx.db), mail: await loadMail(ctx.db, own), warm, chats })
      // The machines elsewhere are caught up beside the own one, never inside a step of the chain.
      publishing = setInterval(() => {
        void catchUp()
        void network.catchUp()
      }, PUBLISH_EVERY_MS)
      publishing.unref()
    },
    close: async () => {
      clearInterval(publishing)
      apps.close()
      await machine.writes.settled()
      await ctx.writes.settled()
      await end.flushed()
      end.stop()
      hub.stop()
      requests.stop()
      await network.close()
      await machineDb.close()
    },
  }
}
