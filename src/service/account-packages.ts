import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { sessionBase } from '../agent/env.js'
import { folderNameOf } from '../account/name.js'
import { sharedMemory } from '../account/share.js'
import { CLAUDE } from '../claude/name.js'
import { writeHandoffNote } from '../chain/handoff-notes.js'
import { unattendedSteps } from '../chain/relay.js'
import { CODEX } from '../codex/name.js'
import { idPrefixOf, ownerOf, readerIds } from '../config.js'
import { home as dataHome, root } from '../locations.js'
import { MemoryHub } from '../memory/git/hub.js'
import { MemoryMcp } from '../memory/mcp.js'
import { CiMcp } from '../ci/mcp.js'
import { chatOfSession, chatSessionsOf } from '../chats/store.js'
import { hubLogbook } from '../logbook/hub.js'
import { LogbookMcp, type LogbookSource } from '../logbook/server.js'
import { SecretsMcp } from '../secret-requests/mcp.js'
import { packageKeyOf } from '../secret-requests/package-key.js'
import { foldArchived } from '../logbook/archive.js'
import { callerOf, currentCaller, LogbookWatch, type CallerDeps } from '../logbook/watch.js'
import type { Feed } from '../sessions/transcript.js'
import type { SessionView } from '../state.js'
import { projectOfFolder } from './git-credentials.js'
import { databaseDirOf, memoryDirOf } from '../storage/owner.js'
import { Packages } from '../packages/service.js'
import { PackageHub } from '../packages/hub.js'
import { loadPackages } from '../packages/store.js'
import { emptyPackages } from '../packages/model.js'
import { keyPool, profileFor, serverProfile } from '../profiles/model.js'
import { TRACKER_GROUPS } from '../sessions/protection.js'
import { servesTasks, TASKS_SERVER, TasksMcp } from '../taskmcp/server.js'
import { ADAPTERS, trackerKeyRules } from '../tracker/adapters.js'
import { EditRefused } from '../tracker/editor.js'
import { runLabelText } from '../tracker/model.js'
import { installed } from '../updates/watcher.js'
import type { AccountsContext } from './accounts.js'
import { poolMachines } from './task-place.js'
import { missingModelOf } from './missing-models.js'
import { hubRunSettings } from './run-levels.js'
import { unattendedGitOf } from './unattended-git.js'

/** The hub's memory repositories and its folders as their working copies (BTN-1646): one folder a project for now. */
export function wireMemory(ctx: Pick<AccountsContext, 'db' | 'configStore' | 'homes' | 'stateDir' | 'hub' | 'getState' | 'machineLink'>): MemoryHub {
  return new MemoryHub({
    db: ctx.db,
    dir: memoryDirOf(databaseDirOf(ctx.stateDir)),
    folders: () => Object.fromEntries(Object.entries(ctx.configStore.current.projects).map(([project, repo]) => [project, [sharedMemory(ctx.homes.global.dir, repo)]])),
    author: hostname(),
    configAuthor: () => ctx.machineLink.own(),
    log: (line) => console.log(line),
    mirror: () => ctx.configStore.current.memoryMirror,
    globalDir: ctx.homes.global.dir,
    conflictsSaved: () => ctx.hub.broadcastSoon('state', ctx.getState),
    // Read only from the first sync on, which `start` begins after the link is wired and its store loaded.
    configApart: () => ctx.machineLink.ownConfigs.has(ctx.machineLink.own()),
  })
}

/**
 * The launch journal and the hub's active chats as the logbook's callers (BTN-1890). The chats are wired after the
 * gateway starts: a call before that knows no chat's caller.
 */
function callers(ctx: Pick<AccountsContext, 'launches' | 'projectChats'>): CallerDeps {
  const chats = (): AccountsContext['projectChats'] | undefined => {
    try {
      return ctx.projectChats
    } catch {
      return undefined
    }
  }
  return {
    launches: ctx.launches,
    chatSession: (project, chat) => chats()?.sessionOf(project, chat),
    chatHolds: (sessionId) => chats()?.holds(sessionId) === true,
  }
}

/**
 * The logbook's reads made without their machine (BTN-1782): a caller lives on while its process does and it is still
 * its task's newest session or its chat's current one — a stop, a handover, the task's end, the chat's archive or
 * renewal drops its reads (BTN-1890).
 */
export function wireLogbookWatch(ctx: Pick<AccountsContext, 'launches' | 'machineLink' | 'projectChats'>): LogbookWatch {
  return new LogbookWatch({
    online: (machine) => ctx.machineLink.network.connected(machine) && ctx.machineLink.network.remote(machine)?.services().transcript !== undefined,
    live: (caller) => {
      const view = ctx.machineLink.sessions.sessions().find((each) => each.sessionId === caller)
      return view !== undefined && view.lamp !== 'finished' && currentCaller(caller, callers(ctx))
    },
  })
}

/** The logbook's source in the hub (BTN-1781): the launch journal, the chats and the link's reads on each session's machine. */
function wireHubLogbook(ctx: Pick<AccountsContext, 'launches' | 'db' | 'machineLink' | 'configStore' | 'stats' | 'logbookWatch' | 'projectChats'>): LogbookSource {
  const nameOf = async (machine: string | undefined): Promise<string> => {
    const id = machine ?? ctx.machineLink.own()
    return (await ctx.machineLink.network.record(id))?.name ?? (id === '' ? 'the hub' : id)
  }
  return hubLogbook({
    archive: async (sessionId, results) => {
      const answer = await ctx.stats.archived(sessionId)
      return answer.state === 'ok' && answer.data.length > 0 ? foldArchived(answer.data, results) : undefined
    },
    missed: (scope, sessionId, machine, name) => {
      const caller = callerOf(scope, callers(ctx))
      if (caller === undefined) return false
      ctx.logbookWatch.watch(caller, sessionId, machine, name)
      return true
    },
    notices: (scope) => {
      const caller = callerOf(scope, callers(ctx))
      return caller === undefined ? [] : ctx.logbookWatch.take(caller)
    },
    launches: () => ctx.launches,
    chatOf: (sessionId) => chatOfSession(ctx.db, sessionId),
    chatSessions: async (project, chat) =>
      Promise.all((await chatSessionsOf(ctx.db, project, chat)).map(async (row, index) => ({
        sessionId: row.sessionId,
        machine: await nameOf(row.machine),
        account: row.account,
        start: row.start,
        end: row.end,
        reason: index === 0 ? `chat ${row.chat}` : `renewal, chat ${row.chat}`,
      }))),
    record: async (sessionId) => (await ctx.machineLink.transcripts.record(sessionId)) as { workdir?: string | null } | undefined,
    feed: async (sessionId) => (await ctx.machineLink.transcripts.feed(sessionId, 0)) as Feed | undefined,
    logbook: (sessionId, query) => ctx.machineLink.transcripts.logbook(sessionId, query),
    projectOfFolder: (folder) => projectOfFolder(ctx.configStore.current.projects, folder),
    machineOf: (sessionId) => ctx.machineLink.sessionMachine(sessionId),
    nameOf,
    accountOf: (sessionId, at) => ctx.machineLink.sessions.sessionAccount(sessionId, at) ?? undefined,
  })
}

/**
 * The run a task's edits are signed with in the change history (`Agent (OpenCode | …)`): its live session, else its
 * first, among the sessions of every machine of the hub (BTN-1928); `null` — the task has no session.
 */
export function taskRunLabel(sessions: SessionView[], task: string): string | null {
  const ofTask = sessions.filter((each) => each.task === task)
  const live = ofTask.find((each) => each.lamp !== 'finished') ?? ofTask[0]
  return live === undefined ? null : runLabelText({ provider: live.agent, model: live.model })
}

export function wirePackageHub(ctx: AccountsContext): PackageHub {
  const catalog = () => loadPackages(join(ctx.stateDir, 'packages.json')) ?? emptyPackages()
  const rules = trackerKeyRules()
  return new PackageHub({
    memory: new MemoryMcp({ hub: ctx.memory }, installed(root).version),
    ci: new CiMcp({ shown: (project) => ctx.ciWatches.shown(project), branchOf: (project) => ctx.branchOf(project) }, installed(root).version),
    logbook: new LogbookMcp(wireHubLogbook(ctx), installed(root).version),
    secrets: new SecretsMcp(
      {
        ask: (caller, ask) => ctx.secretRequests.ask(caller, ask),
        kept: (caller) => ctx.keptSecrets.available(caller),
        packageKey: (project, pkg, key) => packageKeyOf(catalog(), rules, project, pkg, key),
      },
      installed(root).version,
    ),
    catalog,
    get repos() { return ctx.configStore.current.projects },
    rules,
    baseEnv: (): NodeJS.ProcessEnv => sessionBase(process.env, ctx.packages.keyNames(), ctx.envFile.own()),
    // The package keys sessions asked for lie over the profiles (BTN-2076); never in `process.env`, so never a session's.
    poolOf: (project) => ({
      ...keyPool(ctx.profiles.current(), ctx.profileKindsOf, process.env, project, ctx.configStore.current.trackers[project]!, ctx.configStore.current.feeds[project]),
      ...ctx.keptSecrets.poolKeys(project),
    }),
    // The config and the profiles are replaced whole on a change; the asked keys and the environment change in place.
    inputs: (projects) => [ctx.configStore.current, ctx.profiles.current(), projects.map((project) => ctx.keptSecrets.poolKeys(project)), { ...process.env }],
    oauth: (project, server, url) => ctx.profiles.gateway(serverProfile(ctx.profiles.current(), project, ctx.configStore.current.trackers[project]!, ctx.configStore.current.feeds[project] ?? [], server)?.id, server, url),
    refuseDeletes: (project, server) => {
      const [tracker, adapter] = Object.entries(ADAPTERS).find(([, each]) => each.mcpServer === server) ?? []
      const { disabled } = ctx.configStore.current.settings[project]?.protection ?? ctx.configStore.current.protection
      const group = tracker === undefined ? undefined : TRACKER_GROUPS[tracker]
      return group === undefined || disabled.includes(group) ? undefined : adapter!.title
    },
    tasks: new TasksMcp(
      {
        db: ctx.db,
        run: async (reader, call, write) => {
          const link = ctx.linkOf(reader)
          if (link === undefined) throw new EditRefused("the project's tracker is off in Even Keel; turn it on on the page")
          return write === undefined ? link.run(call) : link.write(call, write)
        },
        // By the prefix of the task keys: a Huly project may read another identifier than its own key (BTN-892).
        readers: (project) => {
          const readers = ctx.readers()
          return readerIds(ctx.configStore.current, project).map((id) => ({ id, project, prefix: idPrefixOf(readers, id).toUpperCase() }))
        },
        readerOfPrefix: (prefix) => {
          const readers = ctx.readers()
          const id = Object.keys(readers.projects).find((each) => idPrefixOf(readers, each).toUpperCase() === prefix && servesTasks(ADAPTERS[readers.trackers[each]!]))
          return id === undefined ? null : { id, project: ownerOf(readers, id), prefix }
        },
        nowOf: (key) => ctx.formerNames.nowOf(key),
        rulesOf: (reader) => ctx.readerRules(reader),
        sessionLabels: (reader) => {
          const { settings, projects } = ctx.configStore.current
          return (reader === null ? Object.keys(projects) : [ownerOf(ctx.readers(), reader)]).some((project) => settings[project]?.sessionLabels !== false)
        },
        sessionComponents: (reader) => {
          const { settings, projects } = ctx.configStore.current
          return (reader === null ? Object.keys(projects) : [ownerOf(ctx.readers(), reader)]).some((project) => settings[project]?.sessionComponents !== false)
        },
        componentRequiredIn: (project) => {
          const { settings, projects } = ctx.configStore.current
          return (project === null ? Object.keys(projects) : [project]).filter((each) => settings[each]?.componentRequired === true)
        },
        modelOf: (_project, task) => taskRunLabel(ctx.machineLink.sessions.sessions(), task),
        runOf: (project, task) => ctx.runOfTask(project, task),
        setRun: (project, task, run) => ctx.setTaskRun(project, task, run),
        runSettings: (project) => hubRunSettings(ctx, project),
        modelNames: ctx.modelNames,
        // Read per call: wired after the packages.
        launchProfiles: {
          check: (draft) => ctx.launchProfiles.check(draft),
          save: (draft) => ctx.launchProfiles.save(draft),
          warningOf: (fields, before) => ctx.launchProfiles.warningOf(fields, before),
        },
        accounts: () => {
          const { accounts } = ctx.account.view
          return ctx.homes.list().map(({ agent, key }) => ({ provider: agent, key, name: folderNameOf(accounts, key) }))
        },
        missingModel: (project, task, run) => missingModelOf(ctx, project, task, run),
        poolMachines: (project) => poolMachines(ctx, project),
        machineNames: () => ctx.machineLink.network.names(),
        refresh: (project) => ctx.refreshProject(project),
        attachmentLimit: () => ctx.configStore.current.attachmentLimit * 1024 * 1024,
        editedOf: (reader, task) => ctx.readerTasks.get(reader)?.find((each) => each.id === task)?.edited,
        writeNote: (note) => writeHandoffNote(ctx.db, note),
        unattended: (project, task) => {
          const config = ctx.configStore.current
          if (!config.unattended) return null
          const language = ctx.promptLanguage(project ?? undefined)
          return { steps: unattendedSteps(language, unattendedGitOf(config, project ?? undefined, task)), language }
        },
        log: (line) => console.log(line),
        // The machine link is wired after the packages; a machine's call comes only over it.
        inPool: (machine, project) => ctx.machineLink.inPool(machine, project),
      },
      // `ctx.release` is set after the packages are wired.
      installed(root).version,
    ),
    log: (line) => console.log(line),
  })
}

export function briefOn(ctx: AccountsContext, project: string, reader = project): boolean {
  const own = ctx.configStore.current.briefs[project]
  if (own === true || (own === false && reader === project)) return own
  const tracker = ctx.readers().trackers[reader]!
  const adapter = ADAPTERS[tracker]!
  const server = adapter.mcpServer
  if (server === undefined) return true
  // The tasks server stands in for the tracker's own (BTN-882), for a feed too: it reads the feed on the feed's profile (BTN-892).
  const tasks = servesTasks(adapter) && ctx.packages.bringsServer(project, TASKS_SERVER)
  if (!ctx.packages.bringsServer(project, server)) return !tasks
  if (reader === project || tasks) return false
  const { trackers, feeds } = ctx.configStore.current
  const set = ctx.profiles.current()
  return serverProfile(set, project, trackers[project]!, feeds[project] ?? [], tracker)?.id !== profileFor(set, reader, tracker)?.id
}
