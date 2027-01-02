import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { answers } from '../account/network.js'
import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { archiveHas } from '../chain/archive-pages.js'
import { handoffsOf } from '../chain/launches.js'
import { mergeCheck } from '../chain/mainci.js'
import { isChatName } from '../chats/model.js'
import { pullReadiness } from '../review/open.js'
import { guardedFiles, outsiderHold } from '../review/outsider.js'
import { CONFIG_REPOSITORY } from '../memory/git/config-copy.js'
import { DEFAULT_BRANCH, type EvenKeelConfig, idPrefixOf, isPlain, projectLabel, projectsByAccount, readerIds, readerLabel, readersOf, RULE_KEYS, runSettings } from '../config.js'
import { movedByOldId } from '../builtin/export-store.js'
import { runGit } from '../git/run.js'
import { gitSetup } from '../git/setup.js'
import { withDismissed } from '../notice/kinds.js'
import { checkCopiesDir } from '../storage/backup.js'
import { saveBrowserHotkeys } from '../storage/browser-hotkeys.js'
import { englishOf, fail, NoticeError, noticeOf } from '../notice/notice.js'
import { isBadgeSlug, isHttp } from '../badge/settings.js'
import { guardHosts, hookHostOf } from '../guard.js'
import { readJson } from '../packages/plugins.js'
import { checkDraft, checkRepo, isTrusted, projectOfRepo, sourcedDraft } from '../projects/check.js'
import { addAway, addProject } from '../projects/add.js'
import { creationPlan, type CreationDeps } from '../projects/creation.js'
import { projectsDir } from '../projects/own-folder.js'
import { awayCheck, awayMain, awayPlan, type AwayDeps } from './away-project.js'
import { credentialedRemote } from '../git/credentials.js'
import { cloner, remoteReader, restorer, runRemoteGit } from '../git/remote-run.js'
import { projectGitCredentials } from './git-credentials.js'
import { stepJobs } from '../jobs/runner.js'
import { trustInJob } from '../claude/trust.js'
import { leaksFile, leaksGrowth, type LeaksFileDeps } from './leaks-file.js'
import { leaksInventory } from './leaks-inventory.js'
import { askedSecretsControl, secretUsed } from './secret-requests.js'
import { useSecret } from '../secret-requests/use.js'
import { siteOffersControl } from './site-offers.js'
import { applyProjectLeaks, projectLeakServers, returnProjectLeak } from './leak-choices.js'
import { gitSwitchBlock, turnGitOn, uncommittedChanges } from '../projects/git-mode.js'
import { removalBlock } from '../projects/removal.js'
import { remotesIn, repositoryRemotes, sameRepository } from '../projects/remotes.js'
import { ruleKey, ruleRows } from '../projects/ruleFiles.js'
import { hubPlace } from './hub-place.js'
import { onMachines, poolControl } from './machine-pool.js'
import { trackerServer } from './hub-brief.js'
import { machinePageControl } from './machine-page.js'
import { machineCards } from './machine-cards.js'
import { machineAccountCommands } from './machine-account-commands.js'
import { machineAbout } from '../machine/about.js'
import { sweptClis } from '../machine/cli-report.js'
import type { MachineAbout } from '../link/view.js'
import { installed } from '../updates/watcher.js'
import { createEvenKeelServer } from '../server.js'
import { answerComment, type AskAnswers } from '../sessions/ask.js'
import { carriedTaskFile, type CarriedFile } from '../machine/carried-file.js'
import { takeMailReceipt } from '../sessions/mailHandouts.js'
import { mailFor } from '../sessions/mailRelay.js'
import { pushNoteOf } from '../sessions/push.js'
import { shareNoteOf } from '../sessions/share.js'
import { taskNoteOf } from './task-note.js'
import { holdsTask } from '../sessions/view-index.js'
import type { TaskFile } from '../tracker/source.js'
import { commandGuards, guardsOwnAddress } from '../sessions/protection.js'
import { root, source, stateDirOf } from '../locations.js'
import { profileFor } from '../profiles/model.js'
import { cleanRules, projectRules, rulesWith } from '../profiles/rules.js'
import { checkMoves } from '../chain/moves.js'
import { profilesControl } from '../profiles/control.js'
import { disabledNotice } from '../profiles/service.js'
import { archiveOf, outsideArchiveOf, outsideOf, taskHistory } from './hosting-state.js'
import { LiveDictations } from '../dictation/live.js'
import { DictationSetup } from '../dictation/setup.js'
import { Dictation } from '../dictation/transcribe.js'
import { createMenuSource } from '../sessions/menuSource.js'
import { sessionThreshold } from '../stats/checkpoint.js'
import { taskCheckpoint } from '../stats/task-checkpoint.js'
import { setStateValue } from '../storage/service-state.js'
import { checkServer, serverValues } from '../stats/connect.js'
import { readToolsView } from '../tools/panel.js'
import { readFolderRules } from '../tools/ruleFiles.js'
import { ADAPTERS } from '../tracker/adapters.js'
import { hulyClient } from '../huly/client.js'
import { taskControl } from '../tracker/control.js'
import { knownTitles, type KnownDeps } from '../tracker/known.js'
import { runsAsService } from '../updates/control.js'
import type { ServiceContext } from '../service.js'
import { placesOf, projectOfSession, type PlacesDeps } from './places.js'
import { builtinControl, builtinPlaces } from '../builtin/control.js'
import { BuiltinExports } from '../builtin/export.js'
import { connectExportTarget } from '../tracker/export-target.js'
import { errorText } from '../tracker/link.js'
import { BuiltinImports } from '../builtin/import.js'
import { connectImportSource } from '../tracker/import-source.js'
import { attachmentsDirOf } from '../builtin/files.js'
import { BUILTIN } from '../builtin/model.js'
import { servedSession } from '../sessions/served.js'
import { commandChecks } from '../sessions/check-scripts.js'
import { machineTestRunGuard } from '../sessions/test-run-guard.js'
import { runOf } from './demo.js'
import { hubRunSettings, saveRunLevel } from './run-levels.js'
import { checkWidth } from './width-cap.js'
import { stateDbOf } from './state-db.js'
import { TabWatches } from './tab-watches.js'

export type HostingContext = Pick<ServiceContext,
  | 'CONFIG_POLL_MS'
  | 'LAUNCH_CHART_DAYS'
  | 'TRACKER_CHECK_MS'
  | 'access'
  | 'account'
  | 'activeAccount'
  | 'agentOf'
  | 'agents'
  | 'answerSession'
  | 'badges'
  | 'logbookWatch'
  | 'applyTally'
  | 'approvals'
  | 'archive'
  | 'branchOf'
  | 'briefOn'
  | 'branches'
  | 'backups'
  | 'chainControl'
  | 'changelogs'
  | 'checkMergeTarget'
  | 'choiceFor'
  | 'checkReports'
  | 'ciWatches'
  | 'runnerRetries'
  | 'claudeAccount'
  | 'claudeConfigs'
  | 'cliCopies'
  | 'cliChecks'
  | 'cliVersions'
  | 'runtimes'
  | 'configStore'
  | 'configuredProject'
  | 'machineLink'
  | 'daemons'
  | 'db'
  | 'demo'
  | 'dismissedUpdate'
  | 'dismissedNotices'
  | 'projectFolders'
  | 'projectOrder'
  | 'browserHotkeys'
  | 'dispatcher'
  | 'eventLog'
  | 'failedLaunches'
  | 'projectOf'
  | 'emailAt'
  | 'forwards'
  | 'getState'
  | 'hasAccount'
  | 'homes'
  | 'hub'
  | 'inHomes'
  | 'inboxes'
  | 'intake'
  | 'keepWarm'
  | 'launches'
  | 'leakChoices'
  | 'siteOffers'
  | 'linkFor'
  | 'linkOf'
  | 'listen'
  | 'mcpPort'
  | 'listenError'
  | 'lockedReaders'
  | 'mailRelay'
  | 'mailbox'
  | 'memory'
  | 'mergeMarks'
  | 'notify'
  | 'reports'
  | 'models'
  | 'modelsDev'
  | 'modelNames'
  | 'monitor'
  | 'packages'
  | 'pinnedCheckpoint'
  | 'profiles'
  | 'projectChats'
  | 'projectsChanged'
  | 'promptLanguage'
  | 'protectionAudit'
  | 'intakeTemplateHits'
  | 'pullReadinessOf'
  | 'readerFor'
  | 'readerRules'
  | 'readerTasks'
  | 'readers'
  | 'refreshProject'
  | 'raised'
  | 'refreshers'
  | 'releasesView'
  | 'remotes'
  | 'removalFacts'
  | 'rulesOf'
  | 'sameRepositoryOf'
  | 'secrets'
  | 'secretRequests'
  | 'keptSecrets'
  | 'runKeySecret'
  | 'stateDb'
  | 'stateChanged'
  | 'server'
  | 'sessionAccount'
  | 'sessions'
  | 'signIns'
  | 'stopCommand'
  | 'startedAt'
  | 'stats'
  | 'steering'
  | 'tally'
  | 'tallyMode'
  | 'taskNote'
  | 'taskRuns'
  | 'formerNames'
  | 'tasksByProject'
  | 'runOfTask'
  | 'launchProfiles'
  | 'setTaskRun'
  | 'runsOfProject'
  | 'parentsByProject'
  | 'token'
  | 'trackers'
  | 'transcriptWatch'
  | 'updater'
  | 'updates'
  | 'vocabularies'
  | 'profileStatuses'
  | 'statusMover'
  | 'writes'
>

export { wireGetState } from './hosting-state.js'
export { applyGuard, rebind, wireConfigStore } from './hosting-live.js'

export function wireServer(ctx: HostingContext): import("http").Server<typeof import("http").IncomingMessage, typeof import("http").ServerResponse> {
  const transcripts = ctx.machineLink.transcripts
  const placesDeps: PlacesDeps = {
    readers: () => ctx.readers(),
    configuredProject: ctx.configuredProject,
    nowOf: (task) => ctx.formerNames.nowOf(task),
    launches: () => ctx.launches,
    nameOf: (sessionId) => ctx.machineLink.sessions.sessions().find((each) => each.sessionId === sessionId)?.task,
    chats: ctx.projectChats,
    secrets: () => ctx.secretRequests.cards(),
    consents: () => ctx.machineLink.consents.cards(),
  }
  // A file the machine read, as the page's answer streams it: a large one by its parts, from the session's machine.
  const taskFileOf = (sessionId: string, file: CarriedFile | undefined, signal: AbortSignal | undefined): TaskFile | undefined =>
    file === undefined ? undefined : carriedTaskFile(file, (ref, offset, length) => transcripts.filePart(sessionId, ref, offset, length, signal))
  // The wizard reads and clones a new project's remote with the token of the host's default profile (BTN-1541).
  const wizardGit = credentialedRemote(runRemoteGit, async (urls) => projectGitCredentials(ctx, undefined, urls))
  const wizardRemote = { git: wizardGit, read: remoteReader(wizardGit) }
  const builtin = builtinControl({
    db: ctx.db,
    places: () => builtinPlaces(ctx.configStore.current),
    refresh: (project) => ctx.refreshProject(project),
    filesDir: attachmentsDirOf(stateDirOf()),
    limit: () => ctx.configStore.current.attachmentLimit * 1024 * 1024,
    busy: (task) =>
      ctx.dispatcher.state.active.some((chain) => chain.current?.task === task)
        ? 'current'
        : holdsTask(ctx.machineLink.sessions.liveView(task)) ? 'live' : null,
    renamed: (project, from, to) => ctx.configStore.renameMilestone(project, from, to),
    relabelled: (project, from, to) => ctx.configStore.renameLabel(project, from, to),
  })
  const builtinExports = new BuiltinExports({
    db: ctx.db,
    places: () => builtinPlaces(ctx.configStore.current),
    filesDir: attachmentsDirOf(stateDirOf()),
    connect: (project, target) => connectExportTarget(ADAPTERS, ctx.profiles.current(), BUILTIN, project, target, ctx.TRACKER_CHECK_MS),
    refresh: async (project) => {
      await ctx.formerNames.load()
      return ctx.refreshProject(project)
    },
    event: (draft) => ctx.eventLog.add(draft),
    trackerTitle: (kind) => ADAPTERS[kind]?.title ?? kind,
    switching: {
      config: () => ctx.configStore.current,
      raw: () => ctx.configStore.raw(),
      profiles: () => ctx.profiles.current(),
      chain: () => ctx.dispatcher.state,
      rename: (project, names) => {
        ctx.dispatcher.rename(project, names)
        ctx.taskRuns.rename(project, names)
      },
      move: (project, move, profile) => {
        ctx.configStore.moveTracker(project, move, ctx.profiles.current().profiles.find((each) => each.id === profile)?.rules)
        ctx.profiles.link(project, profile)
      },
    },
  })
  void builtinExports.resume().catch((error: unknown) => console.log(`export: the copies broken off by the restart do not go on: ${errorText(error)}`))
  const builtinImports = new BuiltinImports({
    db: ctx.db,
    filesDir: attachmentsDirOf(stateDirOf()),
    open: (project) => connectImportSource(ADAPTERS, ctx.profiles.current(), ctx.configStore.current, BUILTIN, project, ctx.TRACKER_CHECK_MS),
    refresh: async (project) => {
      await ctx.formerNames.load()
      return ctx.refreshProject(project)
    },
    event: (draft) => ctx.eventLog.add(draft),
    switching: {
      config: () => ctx.configStore.current,
      chain: () => ctx.dispatcher.state,
      rename: (project, names) => {
        ctx.dispatcher.rename(project, names)
        ctx.taskRuns.rename(project, names)
      },
      move: (project, move) => {
        ctx.configStore.moveTracker(project, move)
        ctx.profiles.link(project, null)
      },
    },
  })
  // The answer to a question goes into a built-in task's journal too, where the question was recorded (BTN-774).
  const journalAnswer = (project: string, task: string, answers: AskAnswers, text: string) => {
    const body = answerComment(answers, text, ctx.configStore.current.language ?? ctx.promptLanguage())
    if (body === null) return
    builtin.answered(project, task, body).catch((error: unknown) => {
      console.log(`tracker: ${task}: the answer was not written into the task's journal: ${englishOf(noticeOf(error))}`)
    })
  }
  const pool = poolControl({
    network: ctx.machineLink.network,
    own: () => ctx.machineLink.machines.own(),
    start: (plan) => void stepJobs.start(plan),
    run: (machine, project, level) => saveRunLevel(ctx, machine, project, level),
    factsOf: async (project) => {
      const repo = ctx.configStore.current.projects[project]
      if (repo === undefined) throw fail('machines.unknownProject', {})
      const claude = runSettings(ctx.configStore.current, project).provider === CLAUDE
      const away = (await ctx.machineLink.network.pool(project)).machines.filter((each) => !each.own).map(({ id, name }) => ({ id, name }))
      const home = ctx.machineLink.network.homeOf(project)
      return { repo, remotes: await repositoryRemotes(runGit, repo), branch: ctx.branchOf(project), claude, away, ...(home !== undefined && { home }) }
    },
    hub: hubPlace(ctx),
  })
  // A project whose main machine is a machine elsewhere (BTN-2091): its field read and its folder made there.
  const awayDeps: AwayDeps = {
    connect: pool.deps,
    taken: async (machine) => (await ctx.machineLink.network.foldersOf(machine)).map(({ project, folder }) => ({ project, folder })),
    ownDir: projectsDir(),
    platform: process.platform,
    projectOf: (folder) => projectOfRepo(ctx.configStore.raw(), folder, process.platform),
  }
  const network = ctx.machineLink.network
  let ownAbout: Promise<MachineAbout> | undefined
  const machinePage = machinePageControl({
    own: () => ctx.machineLink.machines.own(),
    record: (machine) => network.record(machine),
    online: (machine) => network.connected(machine),
    mirror: (machine) => ctx.machineLink.mirror(machine),
    ownAbout: () => {
      ownAbout ??= machineAbout({ evenKeel: installed(root).version, root: null, git: runGit, home: homedir(), clis: () => sweptClis(ctx.runtimes, ctx.cliVersions) }).catch((error: unknown) => {
        ownAbout = undefined
        throw error
      })
      return ownAbout
    },
    parallel: () => ctx.configStore.current.parallel,
    setParallel: (count) => ctx.configStore.saveParallel(count),
    folders: (machine) => network.foldersOf(machine),
    colors: () => network.colors(),
    paletteColors: () => network.paletteColors(),
    taken: (machine) => network.takenOn(machine),
    tooLarge: (machine) => network.stateTooLarge(machine),
    held: (machine) => network.streamHeld(machine),
    setCapacity: (machine, capacity) => network.setCapacity(machine, capacity),
    setColor: (machine, color) => network.setColor(machine, color),
    ownIdentity: async (name, email) => {
      await gitSetup.identity(name, email)
      ownAbout = undefined
      ctx.hub.broadcast('machines', { changedAt: Date.now() })
    },
    setGitIdentity: (machine, name, email) => network.gitIdentity(machine, name, email),
    setMainFolder: (machine, folder) => network.setMainFolder(machine, folder),
    removeFolder: (machine, folder) => network.removeFolder(machine, folder),
    version: installed(root).version,
    hubBuild: ctx.machineLink.hubBuild,
    updates: ctx.machineLink.updates,
    memory: {
      of: (machine) => ctx.machineLink.memoryFolders.of(machine),
      projects: () => Object.keys(ctx.configStore.current.projects),
      set: async (machine, folders) => {
        await ctx.machineLink.memoryFolders.set(machine, folders)
        console.log(`memory: machine ${machine} has ${folders.length} folder(s) bound to projects' memory beyond its pool`)
        void network.catchUp()
        ctx.hub.broadcast('machines', { changedAt: Date.now() })
      },
    },
    ownConfig: {
      has: (machine) => ctx.machineLink.ownConfigs.has(machine),
      set: async (machine, on) => {
        await ctx.machineLink.ownConfigs.set(machine, on)
        console.log(`config: machine ${machine} ${on ? 'keeps its own' : 'syncs its'} settings.json and CLAUDE.md`)
        // The own machine's copy is the hub's; one elsewhere reads the switch in its next brief, sent now.
        if (machine === ctx.machineLink.machines.own()) void ctx.memory.syncAll(CONFIG_REPOSITORY)
        else void network.catchUp()
        ctx.hub.broadcast('machines', { changedAt: Date.now() })
      },
    },
    log: (line) => console.log(line),
  })
  const cards = () => machineCards({
    own: () => ctx.machineLink.machines.own(),
    records: () => network.records(),
    online: (machine) => network.connected(machine),
    offlineSince: (machine) => network.offlineSince(machine),
    colors: () => network.colors(),
    tooLarge: (machine) => network.stateTooLarge(machine),
    held: (machine) => network.streamHeld(machine),
    folders: (machine) => network.foldersOf(machine),
    mirror: (machine) => ctx.machineLink.mirror(machine),
    ownAccounts: () => ctx.getState().account,
    ownGit: () => {
      const git = ctx.getState().git
      return git === undefined ? null : { name: git.name, email: git.email }
    },
    linked: (machine, folder) => ctx.machineLink.accountLinks.hubOf(machine, folder),
    outgrown: (machine, folder) => ctx.machineLink.accountLinks.outgrownOf(machine, folder),
    version: installed(root).version,
    now: () => Date.now(),
  })
  const dictationOptions = { text: () => ctx.configStore.current.dictation }
  const dictation = new Dictation(() => ctx.db, dictationOptions)
  const knownDeps: KnownDeps = {
    nowOf: (task) => ctx.formerNames.nowOf(task),
    configuredProject: ctx.configuredProject, linkFor: ctx.linkFor, disabled: (reader) => disabledNotice(ctx.profiles.disabledFor(reader)), readerFor: ctx.readerFor, readerTasks: ctx.readerTasks,
  }
  const leakFiles: LeaksFileDeps = {
    machines: (project) => ctx.machineLink.leaksMachines(project),
    norms: (id) => {
      const config = ctx.configStore.current
      return config.keys[id] === undefined ? null : config.settings[id]?.leaks ?? config.stats.leaks
    },
    machineName: async (machine) => network.names()[machine] ?? machine,
    prefixes: () => {
      const readers = readersOf(ctx.configStore.current)
      return [...new Set([...Object.keys(readers.projects).map((reader) => idPrefixOf(readers, reader)), ...ctx.formerNames.prefixes()])]
    },
    titles: (tasks) => knownTitles(knownDeps, tasks),
    log: (line) => console.log(line),
  }
  return createEvenKeelServer({
    cli: ctx.cliCopies,
    hulyClient,
    git: gitSetup,
    jobs: stepJobs,
    demo: ctx.demo,
    catchUp: async (whole) => ctx.machineLink.port.catchUp?.(whole),
    hub: ctx.hub,
    publicDir: join(root, 'dist', 'web'),
    getState: ctx.getState,
    getTray: () => ({
      language: ctx.configStore.current.language,
      asking: ctx.machineLink.sessions.sessions().filter((session) => session.asking).length,
      paused: ctx.dispatcher.state.active.filter((chain) => chain.paused).length,
    }),
    control: ctx.chainControl,
    account: ctx.machineLink.services.account,
    sessions: {
      answer: async ({ project, task, sessionId, ask, answers, text, files, renew }) => {
        await ctx.answerSession(project, task, sessionId, ask, { from: 'page', answers, text, files }, renew)
        if (ask !== null) journalAnswer(project, task, answers, text)
      },
      dismissMail: async (sessionId) => {
        await ctx.machineLink.services.chat.dismiss(sessionId)
        ctx.hub.broadcastSoon('state', ctx.getState)
      },
      stopCommand: (sessionId, tool, title) => ctx.stopCommand(sessionId, tool, title),
      signIn: (sessionId) => ctx.signIns.arm(sessionId),
      cancelSignIn: (sessionId) => ctx.signIns.cancel(sessionId),
      secretReplaced: (account) => ctx.signIns.replaced(undefined, account),
    },
    settings: {
      save: async (project, form, base) => {
        if (ctx.configStore.current.projects[project] === undefined) throw fail('config.unknownProject', { key: project })
        const moved = form.tracker !== base.tracker || form.trackerProject !== base.trackerProject
        if (moved && ctx.lockedReaders().includes(project)) throw fail('config.trackerLocked', { key: projectLabel(ctx.configStore.current, project) })
        // Tasks of the built-in tracker do not move to another one yet: that is an export (BTN-769).
        const leaves = ctx.configStore.current.trackers[project] === BUILTIN && form.tracker !== BUILTIN
        if (leaves && (await builtin.holds(project))) throw fail('config.builtinLocked', { key: projectLabel(ctx.configStore.current, project) })
        if (form.pullRequests && !base.pullRequests) {
          const ready = ctx.pullReadinessOf(project, await remotesIn(runGit, form.repo))
          if ('notice' in ready) throw fail('review.cannotEnable', { project }, { cause: ready.notice })
        }
        if (form.mergeInto !== base.mergeInto || form.repo !== base.repo) await ctx.checkMergeTarget(project, form)
        checkWidth(form.width ?? 1, base.width ?? 1, ctx.machineLink.network.machinesIn(project))
        const write = () => ctx.configStore.saveProject(project, form, base, profileFor(ctx.profiles.current(), project, ctx.configStore.current.trackers[project]!)?.rules)
        // Another main branch moves the main checkout first; git's refusal leaves the config as it was (BTN-754).
        const branch = form.branch.trim() || DEFAULT_BRANCH
        if (branch !== (base.branch.trim() || DEFAULT_BRANCH)) await ctx.branches.change(project, form.repo, branch, write)
        else write()
        console.log(`page: the settings of ${project} are written to the config`)
      },
      saveShared: (form, base) => {
        if (form.backup.dir !== base.backup.dir) checkCopiesDir(form.backup.dir)
        ctx.configStore.saveShared(form, base)
        console.log('page: the shared settings are written to the config')
      },
      check: async (draft, options) =>
        checkDraft(
          {
            git: runGit,
            raw: () => ctx.configStore.raw(),
            adapters: ADAPTERS,
            env: ctx.profiles.draftProfile(draft.profile, draft.tracker)?.values ?? {},
            profileRules: ctx.profiles.draftProfile(draft.profile, draft.tracker)?.rules,
            // A new project has no accounts of its own: its chain runs on the shared Claude account.
            claudeConfigs: () => ctx.claudeConfigs().map(readJson),
            timeoutMs: ctx.TRACKER_CHECK_MS,
            readRemote: wizardRemote.read,
            user: userInfo().username,
            service: await runsAsService(),
            away: (each) => awayCheck(awayDeps, each),
          },
          draft,
          options,
        ),
      trust: async (project, account) => {
        const folder = ctx.configStore.current.projects[project]
        if (folder === undefined) throw fail('config.unknownProject', { key: project })
        const configs = ctx.claudeConfigs(account ?? runSettings(ctx.configStore.current, project).accounts[CLAUDE] ?? ctx.claudeAccount()).map(readJson)
        const trusted = configs.some((config) => isTrusted(config, folder))
        return { folder, trusted, platform: process.platform, user: userInfo().username, service: await runsAsService() }
      },
      branches: (project) => ctx.branches.branches(project),
      adoptBranch: (project, machine) => ctx.branches.adopt(project, machine),
      restoreBranch: (project, machine) => ctx.branches.restore(project, machine),
      add: async (whole) => {
        const { machines, here, main: _main, send, address, ...draft } = whole
        const creation: CreationDeps = {
          git: runGit,
          clone: cloner(wizardRemote.git),
          restore: restorer(),
          readRemote: wizardRemote.read,
          check: (each) => checkRepo(runGit, each, ctx.configStore.raw(), process.platform),
          add: (each) => addProject({ configStore: ctx.configStore, profiles: ctx.profiles, git: runGit }, each),
          folderOf: (project) => ctx.configStore.current.projects[project]!,
          trustFiles: (each) => {
            const run = runSettings(ctx.configStore.current, undefined)
            return (each.provider ?? run.provider) === CLAUDE ? ctx.claudeConfigs() : []
          },
          trust: (file, folder) => trustInJob([file], folder),
          packages: {
            // The own machine's brief names the new project only after the next send: the hub's config does now (EKR-195).
            turnOnTasks: (project) => ctx.packages.turnOnTasks(project, trackerServer(ctx.configStore.current, ctx.briefOn, project)),
            installingOf: (project) => ctx.packages.installingOf(project),
            briefed: async () => ctx.machineLink.port.catchUp?.(),
            unready: (project) => ctx.packages.unready(project),
          },
        }
        if (awayMain(awayDeps, whole) !== undefined) {
          const written = { configStore: ctx.configStore, profiles: ctx.profiles }
          stepJobs.start(await awayPlan({ ...awayDeps, creation, addAway: (each) => addAway(written, each) }, whole))
          return
        }
        // The wizard's one field read into the source the steps take (BTN-1093).
        const plan = await creationPlan(creation, await sourcedDraft(runGit, draft, ctx.configStore.raw()))
        const sendTo = send === true ? { ...(address !== undefined && { url: address }) } : undefined
        stepJobs.start(machines === undefined || machines.length === 0 ? plan : await onMachines(pool.deps, plan, machines, here !== false, 'auto', sendTo))
      },
      remove: (project) => {
        const repo = ctx.configStore.current.projects[project]
        if (repo === undefined) throw fail('config.unknownProject', { key: project })
        const blocked = removalBlock(ctx.removalFacts(project, repo))
        if (blocked !== null) throw new NoticeError(blocked)
        ctx.configStore.removeProject(project)
        console.log(`page: the project ${project} is removed from the config; its repository, worktrees and branches are left as they are`)
      },
      gitChanges: async (project) => {
        const repo = ctx.configStore.current.projects[project]
        if (repo === undefined) throw fail('config.unknownProject', { key: project })
        if (ctx.configStore.view().projects[project]!.git) return { files: [] }
        return { files: await uncommittedChanges(runGit, repo) }
      },
      turnGitOn: async (project, { slot, commit, branch: taken }) => {
        const config = ctx.configStore.current
        const repo = config.projects[project]
        if (repo === undefined) throw fail('config.unknownProject', { key: project })
        if (!Number.isInteger(slot) || slot < 0) throw fail('request.required', { field: 'slot' })
        const label = projectLabel(config, project)
        const inHand = ctx.dispatcher.state.active.find((chain) => chain.project === project)?.current?.task ?? null
        const blocked = gitSwitchBlock({ ...ctx.removalFacts(project, repo), project: label }, inHand)
        if (blocked !== null) throw new NoticeError(blocked)
        const base = ctx.configStore.view().projects[project]!
        if (base.git) return
        const branch = taken?.trim() || base.branch.trim() || DEFAULT_BRANCH
        const { made, committed } = await turnGitOn(runGit, repo, label, branch, { commit })
        // The entry may still carry a slot count the mode without git ignored: the chosen one is written over it.
        const rules = profileFor(ctx.profiles.current(), project, ctx.configStore.current.trackers[project]!)?.rules
        const saved = taken?.trim() ? { ...base, branch } : base
        ctx.configStore.saveProject(project, { ...saved, git: true, slot }, { ...base, slot: -1 }, rules)
        const how = made ? ', its folder made a repository with a first commit' : committed ? ', the work done without git committed' : ''
        console.log(`page: git is on for ${label}${how}`)
      },
      addFeed: (project, { profile, ...draft }) => {
        const chosen = profile === null ? undefined : ctx.profiles.current().profiles.find((each) => each.id === profile)
        if (profile !== null && chosen === undefined) throw fail('profiles.unknown', {})
        if (chosen !== undefined && chosen.kind !== draft.tracker) throw fail('profiles.otherTracker', { profile: chosen.name, project: draft.key.trim() })
        const id = ctx.configStore.addFeed(project, draft)
        if (chosen !== undefined) ctx.profiles.link(id, chosen.id, true)
        console.log(`page: the task feed ${draft.key.trim()} is added to ${projectLabel(ctx.configStore.current, project)}`)
      },
      removeFeed: (project, feed) => {
        const key = ctx.configStore.current.feeds[project]?.find((each) => each.id === feed)?.key
        ctx.configStore.removeFeed(project, feed)
        ctx.profiles.link(feed, null, true)
        console.log(`page: the task feed ${key} is removed from ${projectLabel(ctx.configStore.current, project)}`)
      },
      linkFeed: (project, feed, profile) => {
        const found = ctx.configStore.current.feeds[project]?.find((each) => each.id === feed)
        if (found === undefined) throw fail('config.unknownFeed', {})
        if (ctx.lockedReaders().includes(feed)) throw fail('config.feedLocked', { project: projectLabel(ctx.configStore.current, project), key: found.key })
        ctx.profiles.link(feed, profile, true)
      },
      feedRules: (project, feed, rules) => {
        const found = ctx.configStore.current.feeds[project]?.find((each) => each.id === feed)
        if (found === undefined) throw fail('config.unknownFeed', {})
        projectRules(ctx.configStore.current, ctx.profiles.current(), project, { ...found, chain: cleanRules(rules, RULE_KEYS) })
        ctx.configStore.saveFeedRules(project, feed, rules)
        console.log(`page: the chain rules of the task feed ${found.key} of ${projectLabel(ctx.configStore.current, project)} are written to the config`)
      },
      profileMoves: async (id, moves) => {
        const profile = ctx.profiles.current().profiles.find((each) => each.id === id)
        if (profile === undefined) throw fail('profiles.unknown', {})
        const statuses = (await ctx.profileStatuses.get(id).catch(() => undefined)) ?? []
        checkMoves(rulesWith(ctx.configStore.current.chain, {}, profile.rules), moves, statuses)
        ctx.profiles.setMoves(id, moves)
        console.log(`page: the status moves of the profile ${profile.name} are saved`)
      },
      sourceMoves: async (project, feed, moves) => {
        const config = ctx.configStore.current
        const found = feed === null ? undefined : config.feeds[project]?.find((each) => each.id === feed)
        if (feed !== null && found === undefined) throw fail('config.unknownFeed', {})
        const set = ctx.profiles.current()
        const profile = profileFor(set, found?.id ?? project, found?.tracker ?? config.trackers[project] ?? '')
        const statuses = profile === undefined ? [] : ((await ctx.profileStatuses.get(profile.id).catch(() => undefined)) ?? [])
        checkMoves(projectRules(config, set, project, found), moves, statuses)
        ctx.configStore.saveMoves(project, feed, moves)
        console.log(`page: the status moves of ${found === undefined ? 'the main tracker' : `the task feed ${found.key}`} of ${projectLabel(config, project)} are written to the config`)
      },
      milestoneOrder: (project, labels) => {
        ctx.configStore.saveMilestoneOrder(project, labels)
        const label = projectLabel(ctx.configStore.current, project)
        console.log(labels.length === 0 ? `page: the milestone order of ${label} is back to automatic` : `page: the milestone order of ${label} is written to the config`)
      },
      badge: (project, badge) => {
        if (badge !== null && typeof badge.url === 'string' && badge.url.trim() !== '' && !isHttp(badge.url.trim())) throw fail('badge.url', {})
        if (badge !== null && typeof badge.slug === 'string' && badge.slug.trim() !== '' && !isBadgeSlug(badge.slug.trim().toLowerCase())) throw fail('badge.slug', {})
        ctx.configStore.saveBadge(project, badge)
        console.log(`page: the README badge of ${projectLabel(ctx.configStore.current, project)} is written to the config`)
        void ctx.badges.tick()
      },
      leakNorms: (project, values) => {
        ctx.configStore.saveLeakNorms(project, values)
        console.log(`page: the Leaks norms of ${projectLabel(ctx.configStore.current, project)} are written to the config`)
      },
      applyLeaks: (project, items) => applyProjectLeaks(ctx, project, items),
      returnLeak: (project, kind, name) => returnProjectLeak(ctx, project, kind, name),
      checkBadge: (project, url, slug) => ctx.badges.check(project, url, slug),
      dismissUpdate: (version) => {
        ctx.dismissedUpdate = version
        ctx.writes.add('the dismissed update', setStateValue(ctx.db, 'updates.dismissed', version))
        ctx.hub.broadcastSoon('state', ctx.getState)
      },
      dismissNotices: (entries) => {
        ctx.dismissedNotices = withDismissed(ctx.dismissedNotices, entries)
        ctx.writes.add('the dismissed notices', setStateValue(ctx.db, 'notices.dismissed', ctx.dismissedNotices))
        ctx.hub.broadcastSoon('state', ctx.getState)
      },
      saveHotkeys: (browser, bindings) => {
        const { [browser]: _, ...rest } = ctx.browserHotkeys
        ctx.browserHotkeys = Object.keys(bindings).length === 0 ? rest : { ...rest, [browser]: bindings }
        ctx.writes.add('the hotkeys', saveBrowserHotkeys(ctx.db, browser, bindings, new Date()))
        ctx.hub.broadcastSoon('state', ctx.getState)
      },
      muteNotice: (project, kind, shown) => {
        ctx.configStore.saveNotice(project, kind, shown)
        console.log(`page: the notice ${kind} is ${shown === null ? 'back to the shared value' : shown ? 'shown' : 'turned off'} for ${project === null ? 'Even Keel' : projectLabel(ctx.configStore.current, project)}`)
      },
      setRuleFile: (project, rule, patch) => {
        ctx.configStore.saveRuleFile(project, rule, patch)
        console.log(`page: the rules file ${ruleKey(rule)} set to ${JSON.stringify(patch)} for ${project === null ? 'Even Keel' : projectLabel(ctx.configStore.current, project)}`)
      },
      showTests: (page, on) => ctx.configStore.saveSwitches(page === 'home' ? { homeShowTests: on } : { statsShowTests: on }),
      muteUpdates: () => ctx.configStore.saveUpdates({ notify: false }),
      installUpdate: () => ctx.updater.update(ctx.releasesView().available),
      revertUpdate: () => ctx.updater.revert(),
      restartService: () => ctx.updater.restart(),
      closeUpdateResult: () => ctx.updater.seen(),
      warmAhead: async (ms) => {
        const pinged = await ctx.keepWarm.ahead(ms)
        console.log(`updates: ahead of the stop keep-warm pinged ${pinged} session(s) whose cache would go cold within ${Math.round(ms / 1000)} s`)
      },
    },
    packages: ctx.packages,
    askedSecrets: askedSecretsControl(ctx),
    consents: ctx.machineLink.consents,
    siteOffers: siteOffersControl(ctx),
    secrets: {
      set: (name, value) => {
        ctx.secrets.set(name, value)
        console.log(`page: ${name} is written`)
      },
      remove: (name) => {
        ctx.secrets.remove(name)
        console.log(`page: ${name} is removed`)
      },
      update: (values) => {
        ctx.secrets.update(values)
        console.log(`page: ${Object.keys(values).join(', ')} are written`)
      },
    },
    tally: {
      set: async (mode, draft) => {
        if (mode === 'server') {
          const values = serverValues(draft, process.env)
          await checkServer(values, process.env)
          const changed = Object.fromEntries(Object.entries(values).filter(([name, value]) => process.env[name] !== value))
          if (Object.keys(changed).length > 0) ctx.secrets.update(changed)
        }
        ctx.configStore.saveTally(mode)
        console.log(`page: stats are ${mode === 'off' ? 'off' : `on, ${mode}`}`)
        await ctx.applyTally()
      },
    },
    stateDb: stateDbOf(ctx),
    launchProfiles: ctx.launchProfiles,
    profiles: profilesControl(ctx.profiles, (project) => {
      if (!Object.hasOwn(ctx.configStore.current.projects, project)) throw fail('config.unknownProject', { key: project })
      if (ctx.lockedReaders().includes(project)) throw fail('config.trackerLocked', { key: projectLabel(ctx.configStore.current, project) })
    }),
    launches: () => ctx.launches,
    history: {
      events: () => ctx.eventLog.entries,
      task: (task) => taskHistory(ctx, task),
      archive: (project, after, focus) => archiveOf(ctx, project, after, focus),
      archiveHas: (project, ids) =>
        archiveHas({ readers: (id) => readerIds(ctx.configStore.current, id), linkOf: ctx.linkOf, rulesOf: ctx.readerRules, readerFor: ctx.readerFor }, project, ids),
      outside: (project) => outsideOf(ctx, project),
      outsideArchive: (project, after) => outsideArchiveOf(ctx, project, after),
    },
    sessionRecord: (sessionId, signal) => transcripts.record(sessionId, signal),
    transcript: (sessionId, after, cut, signal) => transcripts.feed(sessionId, after, cut, signal),
    transcriptImage: async (sessionId, tool, index, signal) => taskFileOf(sessionId, await transcripts.image(sessionId, tool, index, signal), signal),
    callIo: (sessionId, tool, query, signal) => transcripts.call(sessionId, tool, query, signal),
    apps: ctx.machineLink.apps,
    tabs: {
      place: (sessionId, name, device) => ctx.machineLink.tab(sessionId, name, device),
      watches: new TabWatches(),
      downloads: (sessionId, device, ask) => ctx.machineLink.downloadsOf(sessionId, device, ask),
      download: (sessionId, device, id, signal) => ctx.machineLink.tabDownload(sessionId, device, id, signal),
      actDownload: (sessionId, device, id, act) => ctx.machineLink.actDownload(sessionId, device, id, act),
      show: (sessionId, file) => ctx.machineLink.showFile(sessionId, file),
      open: (sessionId, name, url, into, file) => ctx.machineLink.openTab(sessionId, name, url, into, file),
      close: (sessionId, name) => ctx.machineLink.closeTab(sessionId, name),
      install: (sessionId) => ctx.machineLink.installBrowser(sessionId),
      warm: (sessionId) => ctx.machineLink.warmBrowser(sessionId),
      sites: (sessionId) => ctx.machineLink.sites.sites(sessionId),
      signOut: (sessionId, sites) => ctx.machineLink.sites.signOut(sessionId, sites),
      kept: (sessionId) => ctx.machineLink.sites.kept(sessionId),
      keep: (sessionId, site, keep) => ctx.machineLink.sites.keep(sessionId, site, keep),
    },
    inboxFile: async (sessionId, name, signal) => taskFileOf(sessionId, await transcripts.inboxFile(sessionId, name, signal), signal),
    sharedFile: async (sessionId, tool, index, signal) => taskFileOf(sessionId, await transcripts.sharedFile(sessionId, tool, index, signal), signal),
    checkpoint: async (sessionId) => {
      const run = handoffsOf(ctx.launches, sessionId)
      if (run === undefined) return undefined
      const view = ctx.machineLink.sessions.sessions().find((each) => each.sessionId === sessionId)
      const { context, compactAt, spent = null, edited = null } = await transcripts.context(sessionId)
      const window = view?.contextWindow ?? null
      const task = ctx.tasksByProject.get(run.project)?.find((each) => each.id === run.task)
      const pinned = taskCheckpoint(ctx.pinnedCheckpoint(run.project), task?.labels)
      const settings = ctx.configStore.current.settings[run.project]
      const shares = settings?.checkpointShares ?? ctx.configStore.current.stats.checkpointShares
      const threshold = sessionThreshold({ pinned, spent, window, shares, agent: view?.agent ?? null, compactAt, edited })
      const off = !(settings?.contextHandoffs ?? ctx.configStore.current.contextHandoffs)
      const note = taskNoteOf(ctx.configStore.current, ctx.packages, run.project, run.task)
      return { ...run, ...threshold, ...(off ? { source: 'off' as const } : {}), context, note }
    },
    handoffNote: async (sessionId) => (handoffsOf(ctx.launches, sessionId) === undefined ? undefined : transcripts.note(sessionId)),
    mail: (sessionId, event, ask) => (servedSession(ctx.launches, ctx.machineLink.sessions.sessions(), sessionId) ? mailFor(ctx.mailRelay, sessionId, event, ask) : undefined),
    mailReceipt: (sessionId, receipt) => {
      if (!servedSession(ctx.launches, ctx.machineLink.sessions.sessions(), sessionId)) return false
      takeMailReceipt(ctx.mailRelay, sessionId, receipt)
      return true
    },
    // Only on a tool call, mid-turn by its nature: a machine a logbook read missed is told there too (BTN-1782).
    mailContext: (sessionId, event, tool, failed) => {
      if (event !== 'PreToolUse' && event !== 'PostToolUse') return null
      const parts = [pushNoteOf(event, tool), shareNoteOf(event, tool, failed), ctx.badges.statusAsk(sessionId), ...ctx.logbookWatch.take(sessionId)].filter((each) => each !== null)
      return parts.length === 0 ? null : parts.join('\n\n')
    },
    // The hub's own machine's inboxes: a machine elsewhere answers for its own on the way back (`HookReceiver`).
    inboxWanted: (sessionId) => !ctx.inboxes.knows(sessionId),
    inbox: (sessionId, socket, token) => ctx.inboxes.remember(sessionId, socket, token),
    // The hub's own machine's sessions: a machine elsewhere answers for its own (`HookReceiver`, BTN-1769).
    permission: (sessionId, tool, input, since) => (servedSession(ctx.launches, ctx.machineLink.sessions.sessions(), sessionId) ? ctx.approvals.poll(sessionId, tool, input, since) : undefined),
    // The hub's own machine's sessions, as `permission`: a machine elsewhere lists its own processes (BTN-2423).
    testRun: machineTestRunGuard(() => ctx),
    // As `testRun`: the folder and the tabs of a session are on its own machine (BTN-2574).
    unshownPages: (sessionId, files) => ctx.packages.unshownPages(sessionId, files),
    mergeCheck: (sessionId) => {
      const run = handoffsOf(ctx.launches, sessionId)
      if (run === undefined) return undefined
      const settings = ctx.configStore.current.settings[run.project]
      const views = ctx.ciWatches.shown(run.project).map((watch) => watch.view)
      const commands = settings === undefined ? [] : mergeCheck(settings.check, settings.ci, views)
      return {
        commands,
        branch: ctx.branchOf(run.project),
        ...projectGates(ctx.configStore.current, run.project),
        ...(ctx.intake.outsider(run.project, run.task) ? { outsider: true as const } : {}),
      }
    },
    gates: (sessionId) => {
      const project = projectOfSession(placesDeps, sessionId)
      return project === undefined ? undefined : projectGates(ctx.configStore.current, project)
    },
    outsiderFiles: (sessionId, files) => {
      const run = handoffsOf(ctx.launches, sessionId)
      if (run === undefined) return undefined
      if (!ctx.intake.outsider(run.project, run.task)) return []
      const held = guardedFiles(files)
      if (held.length === 0) return held
      console.log(`review: ${run.task} comes from an outsider's issue, its merge is refused for: ${held.join(', ')}`)
      ctx.dispatcher.holdTask(run.project, run.task, outsiderHold(run.task, held, false))
      return held
    },
    secretUse: (body) => useSecret({ secret: ctx.runKeySecret, kept: ctx.keptSecrets, used: secretUsed(ctx, (line) => console.log(line)) }, body),
    checkReport: (sessionId, report) => {
      const run = handoffsOf(ctx.launches, sessionId)
      if (run === undefined) return false
      ctx.checkReports.report(run.project, run.task, report)
      return true
    },
    tools: async (project) => {
      const repo = ctx.configStore.current.projects[project]
      if (repo === undefined) return undefined
      const list = ctx.homes.list()
      const used = projectsByAccount(ctx.configStore.current, Object.keys(ctx.configStore.current.projects))
      const codexKey = runSettings(ctx.configStore.current, project).accounts[CODEX]
      const view = await readToolsView(project, {
        repo,
        branch: ctx.branchOf(project),
        git: runGit,
        globalDir: ctx.homes.global.dir,
        configs: ctx.claudeConfigs(),
        accounts: list.filter((home) => !home.global).map(({ key, dir, agent }) => ({ key, dir, agent, used: used[key] !== undefined })),
        homes: list.map((home) => home.dir),
        trim: ctx.dispatcher.state.trimTools,
        hidden: ctx.configStore.current.hiddenSkills,
        mode: ctx.agentOf(ctx.homes.find(ctx.claudeAccount()) ?? ctx.homes.global).mode,
        reach: ctx.packages.reach(project),
        codexHome: list.find((home) => home.agent === CODEX && home.key === codexKey)?.dir,
        plain: isPlain(ctx.configStore.current, project),
      })
      const received = view.received
      return received === null ? view : { ...view, received: { ...received, account: ctx.sessionAccount(received.sessionId, received.at) } }
    },
    sharedRules: () => readFolderRules(join(ctx.homes.global.dir, 'rules')),
    vocabulary: (id) => {
      if (!Object.hasOwn(ctx.readers().projects, id)) return Promise.resolve(undefined)
      const off = disabledNotice(ctx.profiles.disabledFor(id))
      return off === undefined ? ctx.vocabularies.get(id) : Promise.reject(new NoticeError(off))
    },
    profileStatuses: (id) => {
      const off = disabledNotice(ctx.profiles.current().profiles.find((profile) => profile.id === id && profile.disabled))
      return off === undefined ? ctx.profileStatuses.get(id) : Promise.reject(new NoticeError(off))
    },
    builtin,
    builtinExports,
    builtinImports,
    chats: ctx.projectChats,
    places: placesOf(placesDeps),
    chatMenu: createMenuSource({ config: () => ctx.configStore.current, packages: ctx.packages, globalDir: ctx.homes.global.dir, trim: () => ctx.dispatcher.state.trimTools, git: runGit, branchOf: ctx.branchOf, chatPackages: (chat) => ctx.projectChats.packagesOf(chat) }),
    dictation,
    dictationLive: new LiveDictations(() => ctx.db, dictation, dictationOptions),
    dictationSetup: new DictationSetup({
      update: (values) => {
        ctx.secrets.update(values)
        console.log(`page: ${Object.keys(values).join(', ')} are written`)
      },
    }),
    backup: ctx.backups,
    configConflicts: ctx.memory,
    machines: ctx.machineLink.network,
    machineAccounts: machineAccountCommands({
      online: (machine) => network.connected(machine),
      control: (machine) => network.accountsOf(machine),
      panel: (machine) => network.remote(machine)?.page.panel(),
      machines: () => network.mirrors().map(([machine]) => machine),
      name: (machine) => network.names()[machine] ?? machine,
      hubView: () => ctx.getState().account,
      hub: ctx.machineLink.services.account,
      hubKey: (account) => {
        const home = ctx.homes.find(account)
        return home === undefined || home.global ? undefined : (ctx.homes.apiKeyOf(home) ?? undefined)
      },
      links: ctx.machineLink.accountLinks,
      hubAccounts: ctx.machineLink.hubAccounts,
      identity: (machine, folder) => network.remote(machine)?.facts()?.identities?.[folder]?.account,
      linked: () => {
        ctx.machineLink.steerLimits()
        void network.catchUp()
        ctx.hub.broadcast('machines', { changedAt: Date.now() })
        // A sign-in's account names the link too (`MachineAccount.linked`).
        ctx.hub.broadcastSoon('state', ctx.getState)
      },
      replaced: (machine, account) => ctx.signIns.replaced(machine, account),
      log: (line) => console.log(line),
    }),
    machineRequests: ctx.machineLink.requests,
    pool,
    machinePage,
    machineCards: cards,
    models: async (key) => {
      const home = ctx.homes.find(key)
      return home === undefined ? null : ctx.models.of(home)
    },
    tasks: taskControl({
      ...knownDeps,
      rulesOf: ctx.rulesOf, refreshers: ctx.refreshers, refreshProject: ctx.refreshProject,
      live: (task) => holdsTask(ctx.machineLink.sessions.liveView(task)),
      pollReviews: (project) => ctx.dispatcher.pollReviews(project),
      setRun: (project, task, run) => ctx.setTaskRun(project, task, run),
      runSettings: (project) => hubRunSettings(ctx, project),
      modelNames: ctx.modelNames,
      checkRun: (fields, before) => ctx.launchProfiles.warningOf(fields, before),
      runOf: (project, task) => ctx.runOfTask(project, task),
      broadcast: () => ctx.hub.broadcastSoon('state', ctx.getState),
      search: {
        projects: () => Object.keys(ctx.configStore.current.projects),
        readers: (project) => readerIds(ctx.configStore.current, project),
        linkOf: ctx.linkOf,
        prefixOf: (reader) => idPrefixOf(readersOf(ctx.configStore.current), reader),
        feedOf: (reader) => (readersOf(ctx.configStore.current).owners[reader] === undefined ? undefined : readerLabel(ctx.configStore.current, reader)),
        moved: async (text, projects) => {
          const former = await ctx.formerNames.find(text)
          const copied = await movedByOldId(ctx.db, text, Object.fromEntries(projects.map((project) => [project, ctx.configStore.current.keys[project] ?? project])))
          return former === null || !projects.includes(former.project) ? copied : [...copied, former]
        },
      },
    }),
    changelog: async (project, milestone, op) => {
      if (!Object.hasOwn(ctx.configStore.current.projects, project)) throw fail('chain.unknownProject', { project })
      const view = await ctx.changelogs.run(project, milestone, op)
      if (op.op === 'write') ctx.hub.broadcastSoon('state', ctx.getState)
      return view
    },
    carry: (project) => ctx.forwards.carry(project),
    resolveCarry: (project) => ctx.forwards.resolve(project),
    stats: ctx.stats,
    usual: async (project, session, commands) => {
      const key = ctx.configStore.current.keys[project]
      if (key === undefined || commands.length === 0) return {}
      const answer = await ctx.stats.usual(key, session, commands)
      return answer.state === 'ok' ? answer.data : {}
    },
    checks: async (project, commands) => {
      const settings = ctx.configStore.view().projects[project]
      if (settings === undefined || commands.length === 0) return {}
      return commandChecks(ctx.configStore.current.projects[project], settings.check, commands)
    },
    notify: ctx.notify.control,
    reports: ctx.reports.control,
    leaks: {
      file: (query, line) => leaksFile(leakFiles, query, line),
      growth: (query) => leaksGrowth(leakFiles, query),
      inventory: (query) =>
        leaksInventory(
          {
            machines: leakFiles.machines,
            norms: leakFiles.norms,
            reads: async (query, paths) => {
              const answer = await ctx.stats.fileReads(query, paths)
              return answer.state === 'ok' ? answer.data : null
            },
            log: (line) => console.log(line),
            servers: (project) => projectLeakServers(ctx, project),
          },
          query,
        ),
    },
    badge: (project, theme, still) => ctx.badges.svg(project, theme, still),
    access: ctx.access,
    guard: () => ({ hosts: guardHosts(ctx.listen.host, ctx.configStore.current.allowedHosts), token: ctx.token, language: ctx.configStore.current.language ?? ctx.promptLanguage(), book: ctx.access.book, origins: ctx.access.origins, keyTries: ctx.access.keyTries, hookHost: hookHostOf(ctx.listen.host) }),
  })
}

/** What the `agent-bridge` hooks hold a session of `project` to: a chain session's and a project chat's alike (BTN-2202). */
function projectGates(config: EvenKeelConfig, project: string) {
  const settings = config.settings[project]
  const protection = settings?.protection ?? config.protection
  const refuse = commandGuards(protection)
  return {
    standards: settings?.standards ?? [],
    rules: ruleRows(settings?.ruleFiles ?? {}),
    ...(isPlain(config, project) ? { git: false as const } : {}),
    ...(guardsOwnAddress(protection) ? { ownAddress: true as const } : {}),
    ...(refuse.length > 0 ? { refuse } : {}),
  }
}
