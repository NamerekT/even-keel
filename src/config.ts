import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { needsCheckedCli } from './agent/providers.js'
import type { BadgeSettings } from './badge/model.js'
import { fixStem, shortId } from './chain/fix.js'
import { statusMovesOf, type StatusMoves } from './chain/moves.js'
import { sameName, splitsMilestones, type ChainRules } from './chain/rules.js'
import type { Language } from './language.js'
import { fail } from './notice/notice.js'
import type { NotifySettings } from './notify/model.js'
import { colorsOf, type ProjectColor } from './projects/colors.js'
import { DEFAULT_PRIORITY } from './projects/order.js'
import type { RuleFileMap } from './projects/ruleFiles.js'
import type { ReportSettings } from './reports/model.js'
import type { PoolEntry } from './account/model.js'
import { launchLevel, settingsOver, type RunSettings } from './sessions/launch.js'
import { profileOf, type RunProfile } from './sessions/profiles.js'
import type { RunLevels } from './sessions/runs.js'
import type { CacheTtl, CheckpointShares, CiSettings, ContextScale, OwnKey, OwnValues, ProjectSettings, Standard, StatsConfig } from './state.js'
import { CI_KINDS, type RemoteProfiles } from './ci/model.js'
import { DEFAULT_CHANGELOG } from './changelog/file.js'
import { changesOf, type FormValue } from './settings/changes.js'
import { DEFAULT_ACCOUNTS, DEFAULT_BRANCH, DEFAULT_LANGUAGE } from './settings/defaults.js'
import type { Protection } from './sessions/protection.js'
import type { PassableStep } from './setup.js'
import type { TallyMode } from './stats/mode.js'
import { LEAK_NORM_KEYS, type LeakNorms } from './stats/leaks.js'
import { fileRows, isPlainObject, PROJECT_KEY, writeRows } from './settings/file.js'
import { at, OWN_KEYS } from './settings/registry.js'
import { checkRows, inherit, resolve, type ProjectRecord, type Resolved, type Values } from './settings/resolve.js'
import { ADAPTERS } from './tracker/adapters.js'
import type { TrackerAdapter } from './tracker/source.js'
import type { UpdateSettings } from './updates/release.js'
import type { BackupConfig } from './storage/backup-model.js'
import type { DictationText } from './dictation/clean.js'

export {
  CONFIG_FILE,
  DEFAULT_ACCOUNTS,
  DEFAULT_BRANCH,
  DEFAULT_CI,
  DEFAULT_COMPARE,
  DEFAULT_CONTEXT,
  DEFAULT_EXECUTION,
  DEFAULT_LANGUAGE,
  DEFAULT_MODELS,
} from './settings/defaults.js'
export { isPlainObject } from './settings/file.js'

export interface EvenKeelConfig {
  protection: Protection
  /** Names besides loopback and `EVEN_KEEL_HOST` the page may be reached by — a proxy's name, say. */
  allowedHosts: string[]
  /** The name machines reach the hub by, a port after it when not `EVEN_KEEL_MACHINES_PORT`; `null` — the hub does not listen for machines. */
  machinesAddress: string | null
  /** The remote repository the project memory is mirrored to, a branch per project (BTN-1649); `null` — no mirror. */
  memoryMirror: string | null
  /**
   * The repository of each project by its id, in the order of the file. Every map of a project here and in the service
   * names it by its id (a GUID that never changes, BTN-271): two projects may share a key.
   */
  projects: Record<string, string>
  /** The key of each project: what the page and the log show it by, and its tracker project unless one is named. */
  keys: Record<string, string>
  /** The names projects are shown by, only those that have one. */
  names: Record<string, string>
  /** The shared rules, defaults filled in; a project's own keys go over them into `rules`. */
  chain: ChainRules
  rules: Record<string, ChainRules>
  /** The rule keys each project sets itself; a tracker profile's rules go between the shared and these (`projectRules`). */
  ownRules: Record<string, Partial<ChainRules>>
  slots: Record<string, number>
  /** The colour of each project (`colorsOf`): its own `color` or a free slot; a project past the free ones has none. */
  colors: Record<string, ProjectColor>
  trackers: Record<string, string>
  trackerProjects: Record<string, string>
  /** The extra task feeds of each project that has any (BTN-66), in the order of its entry. */
  feeds: Record<string, Feed[]>
  /** The status moves each project's main tracker sets itself (BTN-554), only those that set any. */
  moves: Record<string, StatusMoves>
  /** The shared `brief`; `briefs` — what each project ends up with. `null` — left to the project's packages (`briefOn`). */
  brief: boolean | null
  briefs: Record<string, boolean | null>
  settings: Record<string, ProjectSettings>
  context: ContextScale
  /** The shared provider; a project's own `provider` goes over it. */
  provider: string
  /** The launch profiles (BTN-2104), chosen by id on every level: `profile`, a project's `profile`, a task's run. */
  profiles: RunProfile[]
  /** The shared launch profile by its id; `null` — none, sessions run on the agent's own defaults. */
  profile: string | null
  /** The shared account folder by provider, defaults filled in; the shared provider's entry is the active account of the header. */
  accounts: Record<string, string>
  /** The mode of each provider's sessions, defaults filled in; shared only: the Codex sandbox does not start under the service for any project. */
  execution: Record<string, string>
  /** Which CLI each provider's sessions run on (`CLI_SOURCES`), defaults filled in; shared only: an account folder has one daemon. */
  cli: Record<string, string>
  /** Appended to the prompt of every new session of every project, before the project's own `prompt`; null — none. */
  prompt: string | null
  stats: StatsConfig
  language: Language | null
  promptLanguage: Language
  /** Skills chain sessions get only for `/name` while trimming is on. */
  hiddenSkills: string[]
  /** Settings → Dictation: the own words and replacements (BTN-2565). */
  dictation: DictationText
  /** The words on a button of a foreign site that wait for a person's yes in the sessions' browser (`browser.risky`). */
  browserRisky: string[]
  /** A foreign site waits for a person's yes before the sessions' browser opens it (`browser.askForeign`). */
  browserAskForeign: boolean
  /** The page shows the tabs of the sessions' browser as video, not as a mirror (`browser.video`). */
  browserVideo: boolean
  /** A button of a foreign site that says one of `browserRisky` waits for a yes (`browser.askRisky`). */
  browserAskRisky: boolean
  /** What a step sends to a foreign site without a button that says so waits for a yes (`browser.askSend`). */
  browserAskSend: boolean
  /** A foreign site gets files only after a yes (`browser.askFiles`). */
  browserAskFiles: boolean
  /** The prompt cache TTL of chain sessions (`promptCacheTtl`); null leaves the CLI's own choice. A project's own goes over it. */
  cacheTtl: CacheTtl | null
  /** The cache trial (BTN-1412, by hand): a numbered Claude chain task's lifetime is its number's variant (`trialTtl`), not `cacheTtl`. */
  cacheTrial: boolean
  /** Handoffs by context size for every project without its own (BTN-255); what each ends up with is in `settings`. */
  contextHandoffs: boolean
  /** The shared `ci` keys and `fillMilestone`; what each project ends up with is in `settings`. */
  ci: CiSettings
  fillMilestone: boolean
  /** No new task of a project starts while a session resolves its landing (BTN-1582); what each project ends up with is in `settings`. */
  landingHold: boolean
  /** The shared waits of unattended mode, in minutes (BTN-2462, `QuietWaits`); what each project ends up with is in `settings`. */
  quietMinutes: number
  wakeMinutes: number
  /** Chains run at once; the rest wait in the queue. */
  parallel: number
  /** Hours a waiting chain session's cache is kept warm after its last answer (BTN-437); 0 — off. */
  keepWarm: number
  /** Live project chat sessions a machine keeps; a new one past them stops the longest idle (BTN-1653). */
  chatSessions: number
  /** The largest attachment of a built-in task, megabytes (BTN-773). */
  attachmentLimit: number
  /** The mode the project wizard offers a new project (BTN-886): `false` — without git; `null` — not asked yet, by whether git starts. */
  defaultGit: boolean | null
  /** The setup's steps gone past with no setting of their own (BTN-1023, `PASSABLE_STEPS`): not offered again. */
  setupPassed: PassableStep[]
  /** Run `cli-check` in the service on a new CLI version and weekly (BTN-569); off by default — it spends limits. */
  cliCheck: boolean
  /**
   * "Go on where a limit is left" (BTN-996): a task not started yet leaves a machine whose limit is spent for another
   * of the user's machines with limit left. Off by default, turned on behind a warning on provider terms.
   */
  switchOnLimit: boolean
  /** Ask for Claude's limit resets under Claude Code's name (BTN-2386); off by default, turned on behind a warning. */
  claudeResets: boolean
  /** Even Keel's setting rows the chain's switches write (`chain/unattended`, `chain/trim`), not the forms. */
  unattended: boolean
  trimTools: boolean
  /** The "Test" fold of the projects list (`home`) and the "Test projects" switch of /stats (`view/tests`, BTN-1364): off — test projects hidden. */
  homeShowTests: boolean
  statsShowTests: boolean
  /** Where Tally writes, set by the page's stats setup and settings (`stats/tally`); `null` — not chosen yet. */
  tally: TallyMode | null
  /** The switches only: the version whose toast was closed is state (`service_state`). */
  updates: Pick<UpdateSettings, 'check' | 'notify'>
  /** The automatic copies of the state database (BTN-1083). */
  backup: BackupConfig
  /** Even Keel's own `notices` entries (BTN-759), `false` — that kind is not shown; a project's own are in `settings`. */
  notices: Record<string, boolean>
  /** Even Keel's own switches of the shared rules files (BTN-2183); a project's, these filled in, are in `settings`. */
  ruleFiles: RuleFileMap
  /** Notifications to outside channels (BTN-123); the page writes them at once, never the form. */
  notifications: NotifySettings
}

/**
 * An extra task feed of a project (BTN-66): a place of a tracker, maybe another tracker than the project's, whose tasks
 * join the project's chain. Its tasks keep their tracker's ids — on GitHub `<key>-<number>` — and a task finds its feed
 * by the prefix of its id, so no project or other feed gives that prefix (`feedPrefix`).
 */
export interface Feed {
  /** A GUID: the tracker layer reads the feed as a project of this id. */
  id: string
  tracker: string
  key: string
  /** The place in its tracker by the tracker's project key (`github`, `linear`); none where the key names it. */
  place?: string
  /**
   * The chain rule keys the feed sets itself (BTN-553): its tasks run on these over its profile's and the shared ones,
   * never on the project's (`projectRules`); none — it sets none.
   */
  chain?: Partial<ChainRules>
  /** The status moves the feed sets itself (BTN-554), over its profile's; none — it sets none. */
  moves?: StatusMoves
}

export const RULE_KEYS = ['active', 'terminal', 'requiredLabels', 'excludedLabels', 'requiredMilestones', 'excludedMilestones'] as const
/** Keys an older config had; the address now comes from `EVEN_KEEL_HOST` and `EVEN_KEEL_PORT`. */
const IGNORED_KEYS = ['host', 'port'] as const
const DEFAULT_MCP_PORT = 4748

type AdapterShapes = Readonly<Record<string, Pick<TrackerAdapter, 'projectKey'>>>

/** The keys a project entry names its tracker's project by (`github`, `linear`). */
export const trackerKeysOf = (adapters: AdapterShapes) => [
  ...new Set(Object.values(adapters).flatMap(({ projectKey }) => (projectKey === undefined ? [] : [projectKey.key]))),
]

/** The file's project records and rows, each row checked by the registry, resolved into what the service runs on. */
export function parseConfig(raw: unknown, adapters: AdapterShapes = ADAPTERS): EvenKeelConfig {
  const { records, rows } = fileRows(raw, trackerKeysOf(adapters))
  return checkShared(configOf(records, resolve(records, checkRows(rows, records, { trackers: Object.keys(adapters) })), adapters), adapters)
}

const rulesOf = (values: Values): ChainRules => ({
  active: values['chain.active'] as string[] | null,
  terminal: values['chain.terminal'] as string[] | null,
  requiredLabels: values['chain.requiredLabels'] as string[],
  excludedLabels: values['chain.excludedLabels'] as string[],
  requiredMilestones: values['chain.requiredMilestones'] as string[],
  excludedMilestones: values['chain.excludedMilestones'] as string[],
})

/** The rule keys the project's own rows set: a tracker profile's rules do not go over them. */
const ownRulesOf = (own: Values): Partial<ChainRules> =>
  Object.fromEntries(RULE_KEYS.flatMap((key) => (own[`chain.${key}`] === undefined ? [] : [[key, own[`chain.${key}`]]])))

/**
 * The place in its tracker the project reads (`TrackerProjectKey.placeOf`), its key where the adapter has no such notion.
 * Projects with the same one read the tracker once.
 */
export function readKeyOf(config: Pick<EvenKeelConfig, 'keys' | 'trackers' | 'trackerProjects'>, project: string, adapters: AdapterShapes = ADAPTERS): string {
  return placeOf(config, project, adapters).read
}

/** The prefix of the project's task ids: its key, or the tracker's own where tasks keep the tracker's ids (`NAM` of `NAM-12`). */
export function idPrefixOf(config: Pick<EvenKeelConfig, 'keys' | 'trackers' | 'trackerProjects'>, project: string, adapters: AdapterShapes = ADAPTERS): string {
  return placeOf(config, project, adapters).ids
}

function placeOf(config: Pick<EvenKeelConfig, 'keys' | 'trackers' | 'trackerProjects'>, project: string, adapters: AdapterShapes) {
  const key = config.keys[project] ?? project
  const place = adapters[config.trackers[project] ?? '']?.projectKey?.placeOf
  return place === undefined ? { read: key, ids: key } : place(key, config.trackerProjects[project])
}

/**
 * What the log and the messages name a project by: its key, and where another project has the same key, the first of
 * its name, its branch and the start of its id that no such project shares.
 */
export function projectLabel(config: Pick<EvenKeelConfig, 'keys' | 'names' | 'settings'>, project: string): string {
  const key = config.keys[project]
  if (key === undefined) return project
  const others = Object.keys(config.keys).filter((other) => other !== project && config.keys[other] === key)
  if (others.length === 0) return key
  const apart = (pick: (each: string) => string | undefined) => {
    const mine = pick(project)
    return mine !== undefined && others.every((other) => pick(other) !== mine) ? mine : undefined
  }
  return `${key} (${apart((each) => config.names[each]) ?? apart((each) => config.settings[each]?.branch) ?? shortId(project)})`
}

/** A task feed named in a log line or a notice: its project's label and its key as one path, `ABC/WEB` (BTN-1382: no `·`). */
export const feedLabel = (project: string, key: string): string => `${project}/${key}`

/** What the log names a reader by (BTN-1210): a project by `projectLabel`, a feed by `feedLabel`. */
export function readerLabel(config: EvenKeelConfig, reader: string): string {
  const readers = readersOf(config)
  const owner = readers.owners[reader]
  return owner === undefined ? projectLabel(config, reader) : feedLabel(projectLabel(config, owner), readers.keys[reader]!)
}

/** The first project of each key, in the order of the file: Tally and the stats know a project by its key. */
export function firstByKey(config: Pick<EvenKeelConfig, 'keys'>): Record<string, string> {
  const found: Record<string, string> = {}
  for (const [project, key] of Object.entries(config.keys)) found[key] ??= project
  return found
}

/** `projectLabel` of every project. */
export function projectLabels(config: Pick<EvenKeelConfig, 'keys' | 'names' | 'settings'>): Record<string, string> {
  return Object.fromEntries(Object.keys(config.keys).map((project) => [project, projectLabel(config, project)]))
}

/**
 * Projects on one tracker project must split its tasks by milestone, or both chains would take the same task. A release
 * project merges into another project that merges into none.
 */
function checkShared(config: EvenKeelConfig, adapters: AdapterShapes): EvenKeelConfig {
  const label = (project: string) => projectLabel(config, project)
  const seen = new Map<string, string[]>()
  for (const project of Object.keys(config.projects)) {
    const shared = `${config.trackers[project]}\u0000${readKeyOf(config, project, adapters)}`
    const others = seen.get(shared) ?? []
    const elsewhere = keyElsewhere(config, project, others, adapters)
    if (elsewhere !== undefined) {
      throw fail('config.keyElsewhere', { key: config.keys[project]!, project: label(project), other: label(elsewhere), trackerProject: config.trackerProjects[project] ?? '' })
    }
    const other = others.find((each) => !splitsMilestones(config.rules[each]!, config.rules[project]!))
    if (other !== undefined) throw fail('config.trackerProjectShared', { project: label(project), other: label(other), trackerProject: readKeyOf(config, project, adapters) })
    seen.set(shared, [...others, project])
  }
  for (const [project, { mergeInto: into }] of Object.entries(config.settings)) {
    if (into !== null && (into === project || config.settings[into] === undefined || config.settings[into].mergeInto !== null || !config.settings[into].git)) {
      throw fail('config.mergeInto', { project: label(project), into: config.keys[into] === undefined ? into : label(into) })
    }
  }
  checkFeeds(config, adapters)
  return config
}

/**
 * Another project of the same place with the key but another tracker project: on a tracker whose task ids are made of
 * the key (no `placeOf`, GitHub) the ids of its two repositories would clash.
 */
export function keyElsewhere(
  config: Pick<EvenKeelConfig, 'trackers' | 'trackerProjects'>,
  project: string,
  others: readonly string[],
  adapters: AdapterShapes = ADAPTERS,
): string | undefined {
  if (adapters[config.trackers[project] ?? '']?.projectKey?.placeOf !== undefined) return undefined
  return others.find((other) => config.trackerProjects[other] !== config.trackerProjects[project])
}

/**
 * The project `mergeInto` names: by its id, or by its key where no other project but the one merging has it — a release
 * project often shares its key with the project it merges into. Anything else stays as written for `checkShared`.
 */
export function mergeTargetOf(records: readonly Pick<ProjectRecord, 'id' | 'key'>[], self: string, into: string | null): string | null {
  if (into === null || records.some((record) => record.id === into)) return into
  const found = records.filter((record) => record.key === into && record.id !== self)
  return found.length === 1 ? found[0]!.id : into
}

function configOf(records: ProjectRecord[], { shared, own, values }: Resolved, adapters: AdapterShapes): EvenKeelConfig {
  const byId = <T>(pick: (record: ProjectRecord, values: Values, own: Values) => T | undefined): Record<string, T> =>
    Object.fromEntries(
      records.flatMap((record) => {
        const value = pick(record, values[record.id]!, own[record.id]!)
        return value === undefined ? [] : [[record.id, value]]
      }),
    )
  const context = { warn: shared['context.warn'], danger: shared['context.danger'] } as ContextScale
  if (context.warn >= context.danger) throw fail('config.contextPercents', {})
  checkExecutionCli(shared.execution as Record<string, string>, shared.cli as Record<string, string>)
  const language = shared.language as Language | null
  const profiles = shared.profiles as RunProfile[]
  const knownProfile = (id: unknown, project: string | null): string | null => {
    if (id === undefined || id === null) return null
    if (profileOf(profiles, id as string) === undefined) throw fail('config.profile', { where: at({ project, qualifier: '' }, 'profile'), value: JSON.stringify(id) })
    return id as string
  }
  const promptLanguage = (values: Values) => (values.promptLanguage as Language | undefined) ?? language ?? DEFAULT_LANGUAGE
  return {
    allowedHosts: shared.allowedHosts as string[],
    machinesAddress: shared.machinesAddress as string | null,
    memoryMirror: shared.memoryMirror as string | null,
    projects: byId((record) => record.repo),
    keys: byId((record) => record.key),
    names: byId((record) => record.name ?? undefined),
    chain: rulesOf(shared),
    rules: byId((record, project) => checkRules(rulesOf(project), record.key)),
    ownRules: byId((_, __, ownRows) => ownRulesOf(ownRows)),
    slots: byId((_, { slot, git }) => (git === false ? undefined : slot === true ? 1 : typeof slot === 'number' ? slot : undefined)),
    colors: colorsOf(
      records.map((record) => record.id),
      byId((_, { color }) => color as ProjectColor | undefined),
    ),
    trackers: byId((_, project) => project.tracker as string),
    trackerProjects: byId((record, project) => trackerProjectOf(record, project.tracker as string, adapters)),
    feeds: feedsOf(records, adapters),
    moves: byId((_, __, own) => (own.statusMoves === undefined || Object.keys(own.statusMoves as object).length === 0 ? undefined : (own.statusMoves as StatusMoves))),
    brief: shared.brief as boolean | null,
    briefs: byId((_, project) => project.brief as boolean | null),
    settings: byId((record, project, ownRows) => ({
      ...settingsOf(record, project, ownRows),
      mergeInto: project.git === false ? null : mergeTargetOf(records, record.id, project.mergeInto as string | null),
      promptLanguage: promptLanguage(project),
      profile: knownProfile(ownRows.profile, record.key),
    })),
    context,
    provider: shared.provider as string,
    profiles,
    profile: knownProfile(shared.profile, null),
    accounts: shared.accounts as Record<string, string>,
    execution: shared.execution as Record<string, string>,
    cli: shared.cli as Record<string, string>,
    prompt: shared.prompt as string | null,
    stats: {
      compare: { minTasks: shared['stats.compare.minTasks'], minSessions: shared['stats.compare.minSessions'], days: shared['stats.compare.days'] },
      moves: shared['stats.moves'],
      otherBelow: shared['stats.otherBelow'],
      checkpointTokens: shared['stats.checkpointTokens'],
      checkpointShares: sharesOf(shared, null),
      leaks: leaksOf(shared),
    } as StatsConfig,
    language,
    promptLanguage: promptLanguage(shared),
    hiddenSkills: shared.hiddenSkills as string[],
    dictation: { words: shared['dictation.words'], fixes: shared['dictation.fixes'], fillers: shared['dictation.fillers'] } as DictationText,
    browserRisky: shared['browser.risky'] as string[],
    browserAskForeign: shared['browser.askForeign'] as boolean,
    browserVideo: shared['browser.video'] as boolean,
    browserAskRisky: shared['browser.askRisky'] as boolean,
    browserAskSend: shared['browser.askSend'] as boolean,
    browserAskFiles: shared['browser.askFiles'] as boolean,
    protection: shared.protection as Protection,
    cacheTtl: shared.cacheTtl as CacheTtl | null,
    cacheTrial: shared.cacheTrial as boolean,
    contextHandoffs: shared.contextHandoffs as boolean,
    ci: ciOf(shared),
    fillMilestone: shared.fillMilestone as boolean,
    landingHold: shared.landingHold as boolean,
    quietMinutes: shared.quietMinutes as number,
    wakeMinutes: shared.wakeMinutes as number,
    parallel: shared.parallel as number,
    keepWarm: shared.keepWarm as number,
    chatSessions: shared.chatSessions as number,
    attachmentLimit: shared.attachmentLimit as number,
    defaultGit: shared.defaultGit as boolean | null,
    setupPassed: shared.setupPassed as PassableStep[],
    cliCheck: shared.cliCheck as boolean,
    switchOnLimit: shared.switchOnLimit as boolean,
    claudeResets: shared.claudeResets as boolean,
    unattended: shared.unattended as boolean,
    trimTools: shared.trimTools as boolean,
    homeShowTests: shared.homeShowTests as boolean,
    statsShowTests: shared.statsShowTests as boolean,
    tally: shared.tally as TallyMode | null,
    updates: { check: shared['updates.check'] as boolean, notify: shared['updates.notify'] as boolean },
    backup: { dir: shared['backup.dir'] as string | null, keep: shared['backup.keep'] as number },
    notices: shared.notices as Record<string, boolean>,
    ruleFiles: shared.ruleFiles as RuleFileMap,
    notifications: shared.notifications as NotifySettings,
  }
}

/** An execution mode bound to the checked CLI (`needsCheckedCli`) on the installed one: `config.executionCli`, not a quiet `--bg`. */
function checkExecutionCli(execution: Record<string, string>, cli: Record<string, string>): void {
  for (const [provider, mode] of Object.entries(execution)) {
    if (needsCheckedCli(provider, mode) && cli[provider] !== 'checked') throw fail('config.executionCli', { provider, mode })
  }
}

const ciOf = (values: Values): CiSettings =>
  ({
    guard: values['ci.guard'],
    kinds: values['ci.kinds'],
    waitMinutes: values['ci.waitMinutes'],
    recheckMain: values['ci.recheckMain'],
    fixTask: values['ci.fixTask'],
    rerunFailed: values['ci.rerunFailed'],
  }) as CiSettings

/** The checkpoint shares a level ends up with, in order, or `config.checkpointShareOrder`; `project` — its key, `null` for the shared level. */
function sharesOf(values: Values, project: string | null): CheckpointShares {
  const shares = { first: values['stats.checkpointShares.first'], late: values['stats.checkpointShares.late'], hard: values['stats.checkpointShares.hard'] } as CheckpointShares
  if (shares.first >= shares.late || shares.late >= shares.hard) {
    throw fail('config.checkpointShareOrder', { where: at({ project, qualifier: '' }, 'stats.checkpointShares'), ...shares })
  }
  return shares
}

const leaksOf = (values: Values): LeakNorms => Object.fromEntries(LEAK_NORM_KEYS.map((key) => [key, values[`stats.leaks.${key}`]])) as LeakNorms

/** A project without git (BTN-883) has no PR mode, no release carry and no guard of main, whatever its entry says. */
function settingsOf(record: ProjectRecord, values: Values, own: Values): Omit<ProjectSettings, 'promptLanguage' | 'profile'> {
  const git = values.git as boolean
  const ci = ciOf(values)
  return {
    branch: record.branch,
    prompt: (own.prompt as string | undefined) ?? null,
    beforeStart: values['commands.beforeStart'] as string[],
    check: values['commands.check'] as string[],
    afterGreen: values['commands.afterGreen'] as string[],
    ci: git ? ci : { ...ci, guard: false },
    remoteProfiles: values.remoteProfiles as RemoteProfiles,
    pullRequests: git && (values.pullRequests as boolean),
    git,
    testProject: values.testProject as boolean,
    intakeLabel: values.intakeLabel as string | null,
    mergeInto: git ? (values.mergeInto as string | null) : null,
    carryAgent: values.carryAgent as boolean,
    fillMilestone: values.fillMilestone as boolean,
    landingHold: values.landingHold as boolean,
    quietMinutes: values.quietMinutes as number,
    wakeMinutes: values.wakeMinutes as number,
    milestoneOrder: values.milestoneOrder as string[],
    priority: values.priority as number,
    waitForTasks: values.waitForTasks as boolean,
    width: values.width as number,
    componentLanes: values.componentLanes as boolean,
    sessionLabels: values.sessionLabels as boolean,
    sessionComponents: values.sessionComponents as boolean,
    componentRequired: values.componentRequired as boolean,
    notify: values.notify as boolean,
    reports: values.reports as ReportSettings,
    continueCutOff: values.continueCutOff as boolean,
    slotCleanup: { clean: values['slotCleanup.clean'] as string[], keep: values['slotCleanup.keep'] as string[] },
    browser: { own: values['browser.own'] as string[], allowed: values['browser.allowed'] as string[] },
    badge: values.badge as BadgeSettings | null,
    changelog: values.changelog as string,
    standards: values.standards as Standard[],
    provider: (own.provider as string | undefined) ?? null,
    accounts: (own.accounts as Record<string, string> | undefined) ?? {},
    cacheTtl: values.cacheTtl as CacheTtl | null,
    contextHandoffs: values.contextHandoffs as boolean,
    protection: values.protection as Protection,
    checkpointTokens: values['stats.checkpointTokens'] as number | null,
    checkpointShares: sharesOf(values, record.key),
    leaks: leaksOf(values),
    ownLeaks: Object.fromEntries(LEAK_NORM_KEYS.flatMap((key) => (own[`stats.leaks.${key}`] === undefined ? [] : [[key, own[`stats.leaks.${key}`]]]))),
    notices: (own.notices as Record<string, boolean> | undefined) ?? {},
    ruleFiles: values.ruleFiles as RuleFileMap,
    ownRuleFiles: (own.ruleFiles as RuleFileMap | undefined) ?? {},
    own: Object.fromEntries(OWN_KEYS.flatMap((key) => (own[key] === undefined ? [] : [[key, own[key]]]))) as OwnValues,
  }
}

function trackerProjectOf(record: ProjectRecord, tracker: string, adapters: AdapterShapes): string | undefined {
  return placeOfEntry(record.trackerProjects, tracker, record.key, adapters)
}

/** The tracker's project key of an entry (a project's, a feed's), checked; `undefined` where the tracker has none or it is optional and not given. */
function placeOfEntry(fields: Record<string, unknown>, tracker: string, where: string, adapters: AdapterShapes): string | undefined {
  const projectKey = adapters[tracker]?.projectKey
  if (projectKey === undefined) return undefined
  const raw = fields[projectKey.key]
  if (projectKey.optional && raw === undefined) return undefined
  if (typeof raw !== 'string' || !projectKey.pattern.test(raw.trim())) throw fail('config.trackerProject', { where: `${where}.${projectKey.key}`, example: projectKey.example })
  return raw.trim()
}

/** Each project's feeds, checked by their trackers; a project without any is left out. A feed's id is unique among projects and feeds. */
function feedsOf(records: ProjectRecord[], adapters: AdapterShapes): Record<string, Feed[]> {
  const ids = new Map(records.map((record) => [record.id, record.key]))
  const feedOf = (raw: Record<string, unknown>, where: string): Feed => {
    const { id, tracker, key } = raw
    if (typeof id !== 'string' || id.trim() === '') throw fail('config.feedField', { where, field: 'id' })
    const first = ids.get(id)
    if (first !== undefined) throw fail('config.projectTwice', { field: 'id', value: JSON.stringify(id), first, second: where })
    ids.set(id, where)
    if (typeof tracker !== 'string') throw fail('config.trackerName', { where: `${where}.tracker` })
    if (adapters[tracker] === undefined) throw fail('config.trackerUnknown', { where: `${where}.tracker`, name: tracker, known: Object.keys(adapters) })
    if (typeof key !== 'string' || !PROJECT_KEY.test(key)) throw fail('config.projectKey', { where: `${where}.key`, value: String(JSON.stringify(key)) })
    const place = placeOfEntry(raw, tracker, where, adapters)
    const chain = feedRulesOf(raw.chain, `${where}.chain`)
    const moves = raw.moves === undefined ? {} : statusMovesOf(raw.moves, `${where}.moves`)
    return { id, tracker, key, ...(place === undefined ? {} : { place }), ...(chain === undefined ? {} : { chain }), ...(Object.keys(moves).length === 0 ? {} : { moves }) }
  }
  return Object.fromEntries(
    records.flatMap((record) => (record.feeds === undefined ? [] : [[record.id, record.feeds.map((raw, index) => feedOf(raw, `${record.key}.feeds[${index}]`))]])),
  )
}

/** A feed's own rule keys (BTN-553): lists of names, `null` of `active`/`terminal` — by the status category. */
function feedRulesOf(raw: unknown, where: string): Partial<ChainRules> | undefined {
  if (raw === undefined) return undefined
  const names = (value: unknown) => Array.isArray(value) && value.every((name) => typeof name === 'string')
  const valid = (key: string, value: unknown) =>
    (RULE_KEYS as readonly string[]).includes(key) && (names(value) || (value === null && (key === 'active' || key === 'terminal')))
  if (!isPlainObject(raw) || !Object.entries(raw).every(([key, value]) => valid(key, value))) throw fail('config.feedRules', { where, keys: [...RULE_KEYS] })
  return raw as Partial<ChainRules>
}

/** The rules a feed's tasks run on before its profile's go between (`rulesWith`): its own keys over the shared ones. */
export const feedRules = (config: Pick<EvenKeelConfig, 'chain'>, feed: Pick<Feed, 'chain'>): ChainRules => ({ ...config.chain, ...feed.chain })

/** What the tracker layer reads (BTN-66): every project, and every feed as a project of its own id on its owner's repository. */
export interface Readers extends Pick<EvenKeelConfig, 'projects' | 'keys' | 'trackers' | 'trackerProjects'> {
  /** The project of each feed, by the feed's id. */
  owners: Record<string, string>
}

const readersCache = new WeakMap<object, Readers>()

/** `Readers` of the config, made once per config object. */
export function readersOf(config: Pick<EvenKeelConfig, 'projects' | 'keys' | 'trackers' | 'trackerProjects' | 'feeds'>): Readers {
  const cached = readersCache.get(config)
  if (cached !== undefined) return cached
  const readers: Readers = {
    projects: { ...config.projects },
    keys: { ...config.keys },
    trackers: { ...config.trackers },
    trackerProjects: { ...config.trackerProjects },
    owners: {},
  }
  for (const [project, feeds] of Object.entries(config.feeds)) {
    for (const feed of feeds) {
      readers.owners[feed.id] = project
      readers.projects[feed.id] = config.projects[project]!
      readers.keys[feed.id] = feed.key
      readers.trackers[feed.id] = feed.tracker
      if (feed.place !== undefined) readers.trackerProjects[feed.id] = feed.place
    }
  }
  readersCache.set(config, readers)
  return readers
}

/**
 * What the session monitor keeps a session by (BTN-651): the stem of each project's fix and carry (`<KEY>-FIX`) and
 * the prefix of every reader's task ids — a project's and each of its feeds'.
 */
export function sessionPrefixes(config: Pick<EvenKeelConfig, 'projects' | 'keys' | 'trackers' | 'trackerProjects' | 'feeds'>): string[] {
  const readers = readersOf(config)
  const stems = Object.keys(config.projects).map((project) => fixStem(config.keys, project))
  return [...new Set([...stems, ...Object.keys(readers.projects).map((reader) => idPrefixOf(readers, reader))])]
}

/** The project a reader serves: a feed's owner, a project itself. */
export const ownerOf = (readers: Pick<Readers, 'owners'>, reader: string): string => readers.owners[reader] ?? reader

/** The project and its feeds, in order: whose lists make its chain's. */
export const readerIds = (config: Pick<EvenKeelConfig, 'feeds'>, project: string): string[] => [project, ...(config.feeds[project] ?? []).map((feed) => feed.id)]

/** The reader of a task of the project: the feed whose ids its id carries, else the project itself. */
export function readerOf(config: Pick<EvenKeelConfig, 'projects' | 'keys' | 'trackers' | 'trackerProjects' | 'feeds'>, project: string, task: string, adapters: AdapterShapes = ADAPTERS): string {
  const feeds = config.feeds[project]
  if (feeds === undefined) return project
  const prefix = task.slice(0, task.lastIndexOf('-'))
  const readers = readersOf(config)
  return feeds.find((feed) => idPrefixOf(readers, feed.id, adapters) === prefix)?.id ?? project
}

/**
 * A feed's ids and its place are its own: no project or other feed gives its prefix — a task finds its feed by it — or
 * reads its place, or a task would enter the chain twice.
 */
function checkFeeds(config: EvenKeelConfig, adapters: AdapterShapes): void {
  const readers = readersOf(config)
  const label = (reader: string) => readerLabel(config, reader)
  const all = Object.keys(readers.projects)
  // A tracker without `placeOf` (GitHub) reads by the key: its place is the repository the key names.
  const place = (reader: string) => {
    const tracker = readers.trackers[reader]!
    const where = adapters[tracker]?.projectKey?.placeOf === undefined ? (readers.trackerProjects[reader] ?? readers.keys[reader]) : readKeyOf(readers, reader, adapters)
    return `${tracker}\u0000${where}`
  }
  for (const [project, feeds] of Object.entries(config.feeds)) {
    for (const feed of feeds) {
      const prefix = idPrefixOf(readers, feed.id, adapters)
      const others = all.filter((other) => other !== feed.id)
      const same = others.find((other) => idPrefixOf(readers, other, adapters) === prefix)
      if (same !== undefined) throw fail('config.feedPrefix', { project: projectLabel(config, project), prefix, other: label(same) })
      const twice = others.find((other) => place(other) === place(feed.id))
      if (twice !== undefined) throw fail('config.feedPlace', { project: projectLabel(config, project), other: label(twice) })
      if (feed.chain !== undefined) checkRules(feedRules(config, feed), label(feed.id))
    }
  }
}

/** The rules, or the first name they put on both sides; `project` — what the message names the project by. */
export function checkRules(rules: ChainRules, project: string): ChainRules {
  const clash = (a: string[], b: string[]) => a.find((name) => b.some((other) => sameName(name, other)))
  const status = clash(rules.active ?? [], rules.terminal ?? [])
  if (status !== undefined) throw fail('config.statusBoth', { project, status })
  const label = clash(rules.requiredLabels, rules.excludedLabels)
  if (label !== undefined) throw fail('config.labelBoth', { project, label })
  const milestone = clash(rules.requiredMilestones, rules.excludedMilestones)
  if (milestone !== undefined) throw fail('config.milestoneBoth', { project, milestone })
  return rules
}

/**
 * The raw config with an id given to every project entry that has none — one added by hand — and the keys of those
 * entries; the same object when there are none. The service writes the result back into the file.
 */
export function withIds(raw: unknown, newId: () => string = randomUUID): { raw: unknown; keys: string[] } {
  const projects = isPlainObject(raw) ? raw.projects : undefined
  if (!Array.isArray(projects)) return { raw, keys: [] }
  const keys: string[] = []
  const filled = projects.map((entry: unknown) => {
    if (!isPlainObject(entry) || entry.id !== undefined) return entry
    keys.push(String(entry.key))
    return { id: newId(), ...entry }
  })
  return keys.length === 0 ? { raw, keys } : { raw: { ...(raw as Record<string, unknown>), projects: filled }, keys }
}

export { listenOf, localUrlOf } from './listen.js'

/** The port of the MCP gateway (`src/packages/gateway.ts`), always on 127.0.0.1. */
export function mcpPortOf(env: NodeJS.ProcessEnv): number {
  const text = env.EVEN_KEEL_MCP_PORT?.trim() || String(DEFAULT_MCP_PORT)
  const port = /^\d+$/.test(text) ? Number(text) : NaN
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('config.mcpPort', { value: text })
  return port
}

/** The keys of the raw config that are no longer read. */
export function ignoredKeys(raw: unknown): string[] {
  return isPlainObject(raw) ? IGNORED_KEYS.filter((key) => Object.hasOwn(raw, key)) : []
}

/**
 * What the project's sessions run on: the launch profile and the account, each from the project's own level over the
 * shared one. `levels` — on a machine elsewhere, its own two (BTN-2106): the project there goes over the project, the
 * machine between the project and the shared values.
 */
export function runSettings(config: Pick<EvenKeelConfig, 'settings' | 'provider' | 'profiles' | 'profile' | 'accounts'>, project: string | undefined, levels: RunLevels = {}): RunSettings {
  const machine = launchLevel(levels.machine)
  return settingsOver(config.profiles, project === undefined ? [config, machine] : [config, machine, config.settings[project], launchLevel(levels.project)])
}

type PoolConfig = Pick<EvenKeelConfig, 'settings' | 'accounts'>

/**
 * The pool entries of the config: the shared pool's, then each project's own. A shared entry equal to its built-in
 * default is marked so: the settings never write a value equal to the default (`changesOf`), so nobody picked it.
 */
export function poolEntries(config: PoolConfig, projects: string[]): PoolEntry[] {
  const entries = (project: string | null, accounts: Record<string, string> | undefined): PoolEntry[] =>
    Object.entries(accounts ?? {}).map(([provider, account]) => ({ project, provider, account }))
  const shared = entries(null, config.accounts).map((entry) => (DEFAULT_ACCOUNTS[entry.provider] === entry.account ? { ...entry, byDefault: true as const } : entry))
  return [...shared, ...projects.flatMap((project) => entries(project, config.settings[project]?.accounts))]
}

/**
 * The account folder each project's sessions run on by its provider (`runSettings`), as the projects on each folder.
 * `levelsOf` — a machine's own two levels.
 */
export function projectsByAccount(config: Parameters<typeof runSettings>[0], projects: string[], levelsOf?: (project: string) => RunLevels): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const project of projects) {
    const run = runSettings(config, project, levelsOf?.(project))
    const account = run.accounts[run.provider]
    if (account !== undefined) (found[account] ??= []).push(project)
  }
  return found
}

/** The providers sessions run on (`runSettings`): the shared one and each project's own; `levelsOf` — as in `projectsByAccount`. */
export function providersInUse(config: Parameters<typeof runSettings>[0], projects: string[], levelsOf?: (project: string | undefined) => RunLevels): Set<string> {
  return new Set([undefined, ...projects].map((project) => runSettings(config, project, levelsOf?.(project)).provider))
}

/** Whether the project's folder is no repository (BTN-883): nothing may call git in it — it may sit inside another repository. */
export const isPlain = (config: Pick<EvenKeelConfig, 'settings'>, project: string): boolean => config.settings[project]?.git === false

/** The projects whose folder is a repository, by id: what the git, CI and remote readers go over. */
export function gitProjects(config: Pick<EvenKeelConfig, 'projects' | 'settings'>): Record<string, string> {
  return Object.fromEntries(Object.entries(config.projects).filter(([project]) => !isPlain(config, project)))
}

/** The projects without git, by id, and their folders. */
export function plainProjects(config: Pick<EvenKeelConfig, 'projects' | 'settings'>): Record<string, string> {
  return Object.fromEntries(Object.entries(config.projects).filter(([project]) => isPlain(config, project)))
}

/** The config of the file, an entry without an id given one in memory only: for readers that do not write the file. */
export function loadConfig(file: string): EvenKeelConfig {
  return parseConfig(withIds(readRawConfig(file)).raw)
}

export function readRawConfig(file: string): unknown {
  const text = readFileSync(file, 'utf8')
  try {
    return JSON.parse(text)
  } catch (error) {
    throw fail('config.notJson', { file }, { detail: error instanceof Error ? error.message : String(error) })
  }
}

const BROWSER_SITES = ['own', 'allowed'] as const
export type BrowserSites = (typeof BROWSER_SITES)[number]

/**
 * The values of a project's settings as rows of its level: what the project has of its own, `undefined` where it
 * inherits. `written` — the entry as it is in the file, whose by-provider entries the settings leave out go.
 */
export function projectSettingValues(settings: ProjectSettings, written: Record<string, unknown> = {}): FormValue[] {
  const value = (group: keyof ProjectSettings, key: string, own: unknown, fallback?: unknown): FormValue => ({ group, key, qualifier: '', value: own, fallback })
  // A project has an agent and its account, or neither (BTN-2104).
  const accounts = [...new Set([...Object.keys(isPlainObject(written.accounts) ? written.accounts : {}), ...Object.keys(settings.accounts)])].map(
    (provider): FormValue => ({ group: 'accounts', key: 'accounts', qualifier: provider, value: provider === settings.provider ? settings.accounts[provider]?.trim() || undefined : undefined }),
  )
  const own = (key: OwnKey): FormValue => {
    const kinds = settings.own['ci.kinds']
    return { group: `own.${key}`, key, qualifier: '', value: key === 'ci.kinds' && kinds !== undefined ? CI_KINDS.filter((kind) => kinds.includes(kind)) : settings.own[key] }
  }
  return [
    value('prompt', 'prompt', settings.prompt?.trim() || undefined),
    ...(['beforeStart', 'check', 'afterGreen'] as const).map((key) =>
      value(key, `commands.${key}`, settings[key].map((line) => line.trim()).filter((line) => line !== ''), []),
    ),
    ...OWN_KEYS.map(own),
    value('remoteProfiles', 'remoteProfiles', settings.remoteProfiles, {}),
    value('pullRequests', 'pullRequests', settings.pullRequests, false),
    value('testProject', 'testProject', settings.testProject, false),
    value('intakeLabel', 'intakeLabel', settings.intakeLabel?.trim() || undefined),
    value('mergeInto', 'mergeInto', settings.mergeInto?.trim() || undefined),
    value('carryAgent', 'carryAgent', settings.carryAgent, false),
    value('priority', 'priority', settings.priority, DEFAULT_PRIORITY),
    value('waitForTasks', 'waitForTasks', settings.waitForTasks, false),
    value('width', 'width', settings.width, 1),
    value('componentLanes', 'componentLanes', settings.componentLanes, false),
    value('sessionLabels', 'sessionLabels', settings.sessionLabels, true),
    value('sessionComponents', 'sessionComponents', settings.sessionComponents, true),
    value('componentRequired', 'componentRequired', settings.componentRequired, false),
    value('continueCutOff', 'continueCutOff', settings.continueCutOff, false),
    value('changelog', 'changelog', settings.changelog, DEFAULT_CHANGELOG),
    value('standards', 'standards', settings.standards, []),
    // Each list its own group: a site allowed from the card stays while the form saves the other one.
    ...BROWSER_SITES.map((key): FormValue => ({ group: `browser.${key}`, key: `browser.${key}`, qualifier: '', value: settings.browser?.[key], fallback: [] })),
    value('provider', 'provider', settings.provider ?? undefined),
    value('profile', 'profile', settings.profile ?? undefined),
    ...accounts,
  ]
}

/**
 * The project's entry in the config file with `branch`, `prompt`, `commands`, `provider`, `profile`, `accounts`
 * and the keys of `own` set, or removed when empty or inherited; its other keys stay, and so do the
 * settings `changed` leaves out. The group of an own key is `own.<key>`, of a list of sites `browser.<key>`.
 */
export function withProjectSettings(
  entry: unknown,
  settings: ProjectSettings,
  changed: (field: keyof ProjectSettings | `own.${OwnKey}` | `browser.${BrowserSites}`) => boolean = () => true,
): Record<string, unknown> {
  const fields: Record<string, unknown> = isPlainObject(entry) ? { ...entry } : { repo: entry }
  const next = writeRows(fields, changesOf(null, projectSettingValues(settings, fields), (group) => changed(group as keyof ProjectSettings)))
  const name = settings.branch.trim()
  if (changed('branch') && name === DEFAULT_BRANCH) delete next.branch
  else if (changed('branch')) next.branch = name
  return next
}
