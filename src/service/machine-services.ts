import { homedir } from 'node:os'
import type { HandoffSession } from '../chain/relay.js'
import { trustInJob } from '../claude/trust.js'
import type { CloneProgress } from '../git/clone-progress.js'
import { credentialedRemote, withCredentials } from '../git/credentials.js'
import { cloner, runRemoteGit, type Clone } from '../git/remote-run.js'
import { runGit } from '../git/run.js'
import { readGitSetup, saveIdentity } from '../git/setup.js'
import type { Git } from '../git/types.js'
import { isPlain } from '../config.js'
import type { CarryTab } from '../link/tab-line.js'
import type { CarryTunnel } from '../link/tunnel.js'
import { branchHere } from '../machine/branch-here.js'
import { addRemotes, checkFolderStep, cloneTarget, completeRemotes, probeFolder } from '../machine/folder-check.js'
import { initFolder, readFolder } from '../machine/folder-read.js'
import { checkAddress, readSource, sendFolder } from '../machine/git-source.js'
import { REAL_FOLDERS } from '../projects/folder.js'
import { taskSessionsHere } from '../machine/scope.js'
import { readLeakGrowth } from '../leaks/growth.js'
import { readLeaksHere, startedFiles } from '../leaks/here.js'
import { readLeakFile, type LookPlaces } from '../leaks/look.js'
import { stopCommand } from '../claude/command-stop.js'
import { CLAUDE } from '../claude/name.js'
import { Steps } from '../diagnostics/steps.js'
import { answerOf, extrasOf } from '../logbook/feed.js'
import { fail } from '../notice/notice.js'
import { readJson } from '../packages/plugins.js'
import { fileShelf } from '../machine/carried-file.js'
import { fromCarried, type MachineServices } from '../machine/services.js'
import type { MachineContext } from './machine-context.js'
import { wireMachineTemp } from './machine-temp.js'
import { callIoOf } from '../sessions/callIo.js'
import { cutFeed } from '../sessions/feed-cut.js'
import { inboxFile, inboxFileIn, saveInbox } from '../sessions/inbox.js'
import type { InboxMail } from '../sessions/inboxes.js'
import { deliveredMail } from '../sessions/mail.js'
import { noteWritten } from '../sessions/note.js'
import { commandTarget } from '../sessions/stop-command.js'
import { agentOfSession } from '../sessions/view-index.js'
import { SHARE_LIMIT } from '../sessions/share.js'
import { sharedFile } from '../sessions/shareFile.js'
import { spentOf } from '../stats/checkpoint.js'

export type MachineServicesContext = Pick<MachineContext,
  | 'account'
  | 'agentOf'
  | 'agents'
  | 'agentsRead'
  | 'branchOf'
  | 'claudeConfigs'
  | 'configStore'
  | 'emailAt'
  | 'homes'
  | 'inHomes'
  | 'mailbox'
  | 'monitor'
  | 'owners'
  | 'packages'
  | 'promptLanguage'
  | 'sessionAccount'
  | 'sessions'
  | 'taskNote'
  | 'tell'
  | 'transcriptWatch'
>

export interface MachineServicesDeps {
  steer: (task: string, session: HandoffSession, prompt: string) => Promise<boolean>
  /** The chat's message to a session mid-turn (`toldWaiting`). */
  tell: MachineServices['chat']['tell']
  /** The stop of a command's processes; the real one by default (tests). */
  stopCommand?: typeof stopCommand
  restore: MachineServices['records']['restore']
  /** A launch of the hub's chain into the machine's journal; absent — no journal (tests). */
  launched?: MachineServices['records']['launched']
  /** A clone's progress, told to the hub (`CLONE_PROGRESS_EVENT`). */
  cloneProgress: (project: string, folder: string, progress: CloneProgress) => void
  /** The project chats' sessions (`wireMachineChats`); absent — none run here (tests). */
  chats?: MachineServices['chats']
  /** git and the clone; the real ones by default (tests). */
  git?: Git
  clone?: Clone
  /** The home folder git's global config is read in; the process's by default (tests). */
  home?: string
  /** A project's folder may stand on another branch now (`CheckoutWatch.check`). */
  checkouts?: () => void | Promise<void>
  /** The installation's update to the hub's build (BTN-1609); absent — the hub's own machine, which the hub never asks. */
  update?: MachineServices['update']
  /** The machine's folders of projects (BTN-2126); absent — the hub's own machine, whose projects lie anywhere. */
  roots?: MachineServices['roots']
  /** The way of a watched tab to the hub (BTN-2208); absent — the hub's own machine, whose tabs the hub reads itself. */
  tabs?: CarryTab
  /** The way of a tunnel to this machine's `localhost` to the hub (BTN-2365); absent — as for `tabs`. */
  tunnels?: CarryTunnel
}

/** What a chat message into a session's inbox needs on the machine (`tellMail`, BTN-1322). */
export function inboxMailOf(ctx: Pick<MachineContext, 'mailbox' | 'inboxes' | 'configStore' | 'promptLanguage' | 'taskNote'>): InboxMail {
  return {
    mailbox: ctx.mailbox,
    inboxes: ctx.inboxes,
    language: () => ctx.configStore.current.language ?? ctx.promptLanguage(),
    note: ctx.taskNote,
    log: (line) => console.log(line),
  }
}

/**
 * The machine's own side of `MachineServices` (`docs/machines/seam.md`, "The seam"): its accounts, the transcripts in its
 * account folders, and the mailbox and folders of its sessions.
 */
export function wireMachineServices(ctx: MachineServicesContext, deps: MachineServicesDeps): MachineServices {
  const mailOf = (sessionId: string) => deliveredMail(ctx.mailbox.delivered(sessionId), ctx.configStore.current.language ?? ctx.promptLanguage(), ctx.taskNote)
  // A file over the link's limit goes as a handle the hub reads a part at a time (EKR-230).
  const shelf = fileShelf()
  const trust = (folder: string) => trustInJob(ctx.claudeConfigs(), folder)
  // A project's git server is reached with this machine's access, the project's tokens where it has them (BTN-1541).
  const gitFor = (project: string) => withCredentials(deps.git ?? runGit, (_folder, urls) => ctx.tell.credentials(project, urls))
  const askFor = (project: string) => credentialedRemote(runRemoteGit, (urls) => ctx.tell.credentials(project, urls))
  const fileOf = (type: string, path: string, limit?: number) => shelf.file(type, path, limit)
  /** The session's own file alone, whatever it is a copy of. */
  const feedOf = (sessionId: string) => ctx.inHomes((home) => ctx.agentOf(home).feed(home, sessionId, 0))
  /** The feed the page shows, whose files it asks for by their lines: the sessions this one is a copy of come first (EKR-243). */
  const shownFeed = (sessionId: string) =>
    ctx.inHomes((home) => ctx.agentOf(home).feed(home, sessionId, 0, mailOf(sessionId), { earlier: true }))
  /** Where the Leaks page's files of a project are here; `null` — no folder of it. */
  const leakPlaces = (project: string): LookPlaces | null => {
    const config = ctx.configStore.current
    const repo = config.projects[project]
    if (repo === undefined) return null
    return {
      repo,
      branch: ctx.branchOf(project),
      git: deps.git ?? runGit,
      globalDir: ctx.homes.global.dir,
      homes: ctx.homes.list().filter((home) => home.agent === CLAUDE).map((home) => home.dir),
      plain: isPlain(config, project),
    }
  }
  return {
    account: ctx.account,
    transcript: {
      record: async (sessionId) => {
        for (const home of ctx.homes.list()) {
          const found = await ctx.agentOf(home).record(home, sessionId)
          if (found !== undefined) return {
            ...found,
            agent: home.agent,
            contextWindow: found.contextWindow ?? ctx.monitor.contextWindowOf(sessionId),
            account: ctx.sessionAccount(sessionId, found.startedAt) ?? ctx.emailAt(home.key, found.startedAt),
          }
        }
        return undefined
      },
      feed: (sessionId, after, cut) =>
        ctx.inHomes(async (home) => {
          const agent = ctx.agentOf(home)
          const feed = await agent.feed(home, sessionId, cut === undefined ? after : 0, mailOf(sessionId), { earlier: true })
          if (feed !== undefined && agent.feedFile !== undefined) void ctx.transcriptWatch.keep(sessionId, () => agent.feedFile!(home, sessionId))
          return feed === undefined || cut === undefined ? feed : { ...feed, ...cutFeed(feed.lines, cut) }
        }),
      logbook: async (sessionId, query) => {
        const feed = await ctx.inHomes((home) => ctx.agentOf(home).feed(home, sessionId, 0, mailOf(sessionId), extrasOf(query)))
        return feed === undefined ? undefined : answerOf(feed, query)
      },
      image: async (sessionId, tool, index) => {
        const image = await ctx.inHomes(async (home) => ctx.agentOf(home).image?.(home, sessionId, tool, index))
        return image === undefined ? undefined : shelf.data(image.type, image.data)
      },
      call: async (sessionId, tool, query) => {
        const feed = await ctx.inHomes((home) => ctx.agentOf(home).feed(home, sessionId, 0, undefined, { results: true, earlier: true }))
        return feed === undefined ? undefined : callIoOf(feed.lines, tool, query)
      },
      inboxFile: async (sessionId, name) => {
        const feed = await shownFeed(sessionId)
        const named = inboxFile(feed?.lines.flatMap((line) => line.files ?? []) ?? [], name)
        if (named !== undefined) return fileOf(named.type, named.path)
        const workdir = await ctx.inHomes(async (home) => (await ctx.agentOf(home).record(home, sessionId))?.workdir ?? undefined)
        const saved = inboxFileIn(workdir ?? null, name)
        return saved === undefined ? undefined : fileOf(saved.type, saved.path)
      },
      sharedFile: async (sessionId, tool, index) => {
        const feed = await shownFeed(sessionId)
        const share = feed?.lines.find((line) => line.tool === tool && line.share !== undefined)?.share
        const found = share === undefined ? undefined : sharedFile(share, index)
        return found === undefined ? undefined : fileOf(found.type, found.path, SHARE_LIMIT)
      },
      filePart: (_sessionId, ref, offset, length) => shelf.part(ref, offset, length),
      note: async (sessionId) => {
        const feed = await feedOf(sessionId)
        return feed === undefined ? null : noteWritten(feed.lines)
      },
      context: async (sessionId) => {
        const context = (await ctx.monitor.contextOf(sessionId)) ?? null
        const tokens = ctx.monitor.tokensOf(sessionId)
        return { context, compactAt: await ctx.monitor.compactAtOf(sessionId), spent: tokens === undefined ? null : spentOf(tokens), edited: ctx.monitor.editedOf(sessionId) ?? null }
      },
    },
    chat: {
      post: async (task, sessionId, text, files) => void ctx.mailbox.post(task, sessionId, text, files),
      giveBack: async (task, sessionId, text, files, reason) => void ctx.mailbox.giveBack(task, sessionId, text, files, reason),
      dismiss: async (sessionId) => ctx.mailbox.dismiss(sessionId),
      steer: deps.steer,
      tell: deps.tell,
      stopCommand: async (sessionId, tool) => {
        const pid = agentOfSession(ctx.agents, sessionId)?.pid
        if (pid === undefined) return 'ended'
        const steps = new Steps()
        let outcome = 'failed'
        try {
          const feed = await steps.time('the transcript', () => feedOf(sessionId))
          if (feed?.commands === undefined) throw fail('command.notSupported', {})
          const target = commandTarget(feed, tool)
          const stop = target === undefined ? ({ outcome: 'ended' } as const) : await (deps.stopCommand ?? stopCommand)({ sessionId, pid }, target, (line) => console.log(line), steps)
          return (outcome = stop.outcome)
        } finally {
          console.log(`sessions: ${sessionId}: the stop of the command ${tool} here: ${outcome} (${steps})`)
        }
      },
      withdraw: async (sessionId, text) => ctx.mailbox.withdraw(sessionId, text),
      saveInbox: (_project, workdir, files) => saveInbox(workdir, files.map((file) => ({ name: file.name, data: fromCarried(file) }))),
    },
    records: { restore: deps.restore, launched: deps.launched ?? (async () => {}) },
    folders: {
      // The right to push is checked with the token the chain's pushes get (BTN-1541).
      check: (step, spec) => checkFolderStep({ git: gitFor(spec.project), trust, packages: ctx.packages }, step, spec),
      clone: async (spec, source, others) => {
        cloneTarget(spec.folder)
        await (deps.clone ?? cloner(credentialedRemote(runRemoteGit, (urls) => ctx.tell.credentials(spec.project, urls))))({
          remote: source.url,
          name: source.name,
          path: spec.folder,
          // The project's main branch, not the remote's default one: sessions merge into the checkout's branch (BTN-1566).
          branch: spec.branch,
          signal: new AbortController().signal,
          onProgress: (progress) => deps.cloneProgress(spec.project, spec.folder, progress),
        })
        await addRemotes(deps.git ?? runGit, spec.folder, others)
        // A folder Even Keel made is trusted by it, as a project the wizard clones.
        if (spec.claude) trust(spec.folder)
      },
      addRemotes: (spec) => completeRemotes(deps.git ?? runGit, spec.folder, spec.remotes),
      probe: (spec) => probeFolder(deps.git ?? runGit, spec.folder, spec.remotes),
      read: (spec) =>
        readFolder({ git: deps.git ?? runGit, platform: process.platform, folders: REAL_FOLDERS, claudeConfigs: () => ctx.claudeConfigs().map(readJson) }, spec),
      init: async (spec) => {
        await initFolder(deps.git ?? runGit, spec.folder, spec.branch)
        // A folder Even Keel made a repository is trusted by it, as a clone it makes; again on a retry.
        if (spec.claude) trust(spec.folder)
      },
      source: (spec) => readSource(gitFor(spec.project), spec),
      checkAddress: (spec, url) => checkAddress(gitFor(spec.project), askFor(spec.project), spec, url),
      send: (spec) => sendFolder(gitFor(spec.project), askFor(spec.project), spec),
    },
    chats: deps.chats ?? noChats,
    git: {
      identity: async (name, email) => {
        const git = deps.git ?? runGit
        const home = deps.home ?? homedir()
        await saveIdentity(git, home, name, email)
        const read = await readGitSetup(git, home, () => null, async () => null)
        return { name: read.name, email: read.email }
      },
    },
    branch: branchHere({
      git: deps.git ?? runGit,
      folderOf: (project) => {
        const config = ctx.configStore.current
        const folder = config.projects[project]
        return folder === undefined ? undefined : isPlain(config, project) ? null : folder
      },
      fetchGit: (project) => withCredentials(deps.git ?? runGit, (_folder, urls) => ctx.tell.credentials(project, urls)),
      moved: () => deps.checkouts?.(),
    }),
    update: deps.update ?? noUpdate,
    roots: deps.roots ?? noRoots,
    history: {
      task: async (task, sessionIds) =>
        taskSessionsHere({ views: ctx.sessions, owners: (sessionId) => ctx.owners.of(sessionId), compactions: ctx.monitor.compactionCounts() }, task, sessionIds),
    },
    leaks: {
      here: async (project, fileLines) => {
        const places = leakPlaces(project)
        return places === null ? null : readLeaksHere({ ...places, fileLines })
      },
      file: async (project, ask, line, fileLines) => {
        const places = leakPlaces(project)
        return places === null ? null : readLeakFile(places, ask, line, fileLines, () => startedFiles(places))
      },
      growth: async (project, ask, prefixes) => {
        const places = leakPlaces(project)
        return places === null ? null : readLeakGrowth(places, ask, prefixes, () => startedFiles(places))
      },
    },
    browser: {
      sites: (project) => ctx.packages.browserSites(project),
      signOutSites: (project, what) => ctx.packages.signOutBrowser(project, what),
      watch: async (tab, channel, cast) => {
        if (deps.tabs === undefined) throw new Error("the tabs of the hub's own machine need no channel")
        await deps.tabs(channel, (sink) => ctx.packages.watchTab(tab, sink, cast))
      },
      consent: async (id, answer) => ctx.packages.answerConsent(id, answer),
      actDownload: (project, chat, id, act) => ctx.packages.actDownload(project, chat, id, act),
      download: async (project, chat, id) => {
        const { path, name } = await ctx.packages.tabDownload(project, chat, id)
        // Never a type of its own: what a foreign page gave is only saved, not shown on Even Keel's address.
        const file = await fileOf('application/octet-stream', path, SHARE_LIMIT)
        if (file === undefined) throw fail('browser.fileGone', {})
        return { name, file }
      },
      show: (tab, file) => ctx.packages.showFile(tab, file),
      openTab: (tab, url, into, file) => ctx.packages.openTab(tab, url, into ?? undefined, file),
      closeTab: (tab) => ctx.packages.closeTab(tab),
      install: async () => ctx.packages.installBrowser(),
      warm: async (project) => ctx.packages.warmBrowser(project),
      moveTab: (tab, app) => ctx.packages.moveTab(tab, app),
      tunnel: async (channel) => {
        if (deps.tunnels === undefined) throw new Error("the hub's own machine needs no channel to its localhost")
        ctx.packages.serveLocal(await deps.tunnels(channel))
      },
    },
    temp: wireMachineTemp(ctx),
  }
}

/** The hub's own machine runs the hub's build by definition: an ask is answered as an installation that cannot move. */
const noUpdate: MachineServices['update'] = {
  follow: async (build) => ({ to: build.commit ?? build.evenKeel ?? '', stuck: 'manual' }),
}

const noRoots: MachineServices['roots'] = {
  setMain: () => Promise.reject(new Error("the hub's own machine has no folders of projects")),
  remove: () => Promise.reject(new Error("the hub's own machine has no folders of projects")),
}

const noChats: MachineServices['chats'] = {
  launch: async () => { throw fail('chats.noMachine', {}) },
  send: async () => { throw fail('chats.noMachine', {}) },
  choose: async () => {},
  stop: async () => {},
  title: async () => null,
  past: async () => null,
  transcriptPart: async () => null,
}
