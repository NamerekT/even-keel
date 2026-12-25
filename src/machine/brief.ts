import { createHash } from 'node:crypto'
import type { CheckReport } from '../chain/checkreports.js'
import { isCarryName, isFixName, projectOfCarry, projectOfFix } from '../chain/fix.js'
import { isChatName } from '../chats/model.js'
import { parseConfig, type EvenKeelConfig } from '../config.js'
import type { ServerOverride } from '../link/view.js'
import type { MemoryFolder } from '../memory/git/folders.js'
import type { CatalogBrief } from '../packages/follow.js'
import type { WarmTask } from '../sessions/keepwarm.js'
import { levelsOn, type MachineLevels, type RunLevels, type TaskRun } from '../sessions/runs.js'
import type { BriefAccount } from './account-here.js'
import { sameJson } from './facts.js'

/** The hub's command that hands the machine what only the hub knows (`docs/machines/seam.md`, "The brief"). */
export const BRIEF_COMMAND = 'hub.brief'

/**
 * What the machine's assembly reads of the hub: its config, with the machine's own folder for each project it serves,
 * and the parts of the chain's state and the trackers' lists a launch, a move or keep-warm asks about.
 */
export interface HubBrief {
  /** Running projects, including their pause state, for account sign-in protection. */
  active?: { project: string; paused: boolean }[]
  /**
   * By the hub's account folder, whose account it is (BTN-1311): the machine runs a project on its own folder of the
   * account the config names (`folderHere`), not on a folder of the same name. A folder left out goes by its name.
   */
  accounts?: Record<string, BriefAccount>
  /**
   * By the hub's account folder, the machine's folder the user linked it to by hand (EKR-170, `AccountLinks`): it goes
   * over `accounts`' matching while it is there. A machine elsewhere only; a hub before it sends none.
   */
  links?: Record<string, string>
  /** The machine's own launch levels (BTN-2106, `RunLevelStore`), between a task and the hub's config. A machine elsewhere only. */
  levels?: MachineLevels
  /** The salt of `accounts`' key fingerprints (`hubKeySalt`, EKR-159): the machine prints its own folders' keys on it. */
  keySalt?: string
  /**
   * The secret the sessions' launch keys of `ek-secret` are signed with (`hubRunKey`, BTN-2077): the machine mints its
   * sessions' keys on it and the hub reads them. A hub before it sends none, and the sessions get no key.
   */
  runKey?: string
  /** Routes whose servers belong to the hub; never their targets or credentials. */
  hubServers?: string[]
  /** By route of `hubServers`, the names of the variables the hub lacks for its server (EKR-258). A hub before it sends none. */
  hubMissing?: Record<string, string[]>
  /** The providers whose checked CLI copy the hub downloaded with consent: the machine downloads its own by it (BTN-1516). */
  cliConsent?: string[]
  trackers?: Record<string, { server: string; required: boolean; also?: string }>
  /** For a machine elsewhere, the hub's catalog of its projects' packages that it follows (BTN-1299); the own machine shares the hub's. */
  packages?: CatalogBrief
  /**
   * The hub's config; `projects` holds only the machine's projects, each with its folder on the machine, and their
   * settings carry the machine's own command lists in place of the project's (BTN-994).
   */
  config: EvenKeelConfig
  /** By project, then package and server: the stdio command the machine runs instead of its catalog's (BTN-994). */
  servers?: Record<string, Record<string, Record<string, ServerOverride>>>
  /** By project, the tasks with a run of their own (`TaskRuns.ofProject`). */
  runs: Record<string, Record<string, TaskRun>>
  /** By project, the ids of the tasks its trackers list, in no particular order. */
  tasks: Record<string, string[]>
  /**
   * By project, the tasks of `tasks` already closed — the chain's archive of the last days. A machine elsewhere tells of
   * them only what it tells of a task not listed (BTN-1563); a hub before it sends none.
   */
  closed?: Record<string, string[]>
  /**
   * The projects whose every tracker, the project's and its feeds', the hub has read (BTN-1994): `tasks` holds each
   * project even before, empty. A hub before it sends none.
   */
  read?: string[]
  /**
   * The project chats not archived whose pins the machine's package file may hold (EKR-215): its own; for the hub's own
   * machine, which shares the hub's file, every one. None from a hub before it or one that has not read its chats yet.
   */
  chats?: string[]
  /** The current task of each running chain, with its project: a task the lists no longer have. */
  current: Record<string, string>
  /** The projects of the demo (BTN-776), which run on its own model. */
  demo: string[]
  unattended: boolean
  trimTools: boolean
  /** The sessions keep-warm pings (`warmTasks`). */
  warm: WarmTask[]
  /** By project and task, what the check before the merge reported (EKR-103). */
  reports: Record<string, Record<string, CheckReport>>
  /** For a machine elsewhere, its folders outside the pools bound to their projects' memory (BTN-1648). */
  memory?: MemoryFolder[]
  /** For a machine elsewhere, the address of the hub's page (`pageOriginOf`, BTN-2377); a hub before it, or one that knows none, sends none. */
  page?: string
  /** For a machine elsewhere, "Own configuration" is on: its `settings.json` and `CLAUDE.md` stay out of the sync (BTN-1745). */
  ownConfig?: true
}

/** A brief with nothing in it: what the machine holds until the hub's first one comes. */
export function emptyBrief(): HubBrief {
  return { config: parseConfig({ projects: [] }), runs: {}, tasks: {}, current: {}, demo: [], unattended: false, trimTools: false, warm: [], reports: {} }
}

/**
 * Whether a new brief may let a missing CLI copy start downloading on the machine: the hub's consent changed (BTN-1516)
 * or its choice of copy did, as a switch to the newest release with the consent given long before (BTN-1981).
 */
export function copiesMayStart(before: HubBrief, after: HubBrief): boolean {
  return !sameJson(before.cliConsent ?? [], after.cliConsent ?? []) || !sameJson(before.config.cli, after.config.cli)
}

/**
 * A short digest of a project's task runs, the same on both ends of the link for the same runs (BTN-1914): the machine
 * echoes the one of its brief, and the hub holds a launch until it matches the hub's own runs.
 */
export function runsStamp(runs: Record<string, TaskRun> | undefined): string {
  const sorted = (_key: string, value: unknown): unknown =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value
  return createHash('sha256').update(JSON.stringify(runs ?? {}, sorted)).digest('hex').slice(0, 16)
}

/**
 * The machine's copy of the hub's brief: the last one the hub sent, replaced whole. Until the first one the machine
 * holds an empty config, and `received` is `false`: the machine does not say it has read its accounts, so no chain steps.
 */
export class BriefCopy {
  private brief: HubBrief = emptyBrief()
  private taken = false
  private kept = false

  take(brief: HubBrief): void {
    this.brief = brief
    this.taken = true
  }

  /**
   * The brief a process before took, read back from the machine's database so a machine without its hub moves its tasks
   * after a restart (BTN-1226). It is not `received`: the hub's own brief still comes before the chain steps. One of a
   * build before the launch profiles (BTN-2104) is left out: its config is not this build's, and the hub sends a new one.
   */
  keep(brief: HubBrief): void {
    if (this.taken || !Array.isArray(brief.config.profiles)) return
    this.brief = brief
    this.kept = true
  }

  get received(): boolean {
    return this.taken
  }

  get whole(): HubBrief {
    return this.brief
  }

  /** The machine holds a brief of the hub, its own or one kept from before. */
  get held(): boolean {
    return this.taken || this.kept
  }

  /** The project whose running chain has the task as its current one. */
  currentOf(task: string): string | undefined {
    return this.brief.current[task]
  }

  /** The config as the machine runs on it: the hub's, with the machine's folders. Read live: a new brief replaces it. */
  readonly configStore: { readonly current: EvenKeelConfig }

  constructor() {
    const read = () => this.brief.config
    this.configStore = { get current() { return read() } }
  }

  get unattended(): boolean {
    return this.brief.unattended
  }

  get trimTools(): boolean {
    return this.brief.trimTools
  }

  active(): { project: string; paused: boolean }[] { return this.brief.active ?? [] }
  /** Whose account the hub's folder is; `undefined` — the hub did not say. */
  accountOf(key: string): BriefAccount | undefined { return this.brief.accounts?.[key] }
  /** Every hub folder the brief names, by its key. */
  accounts(): Record<string, BriefAccount> { return this.brief.accounts ?? {} }
  /** By the hub's folder, this machine's folder linked to it by hand (EKR-170). */
  links(): Record<string, string> { return this.brief.links ?? {} }
  /** This machine's two levels of the project, as `runSettings` takes them: none on the hub's own machine. */
  levelsOf(project: string | undefined): RunLevels { return levelsOn(this.brief.levels ?? { projects: {} }, project) }
  /** The salt of the hub's key fingerprints; `undefined` — a hub before EKR-159. */
  keySalt(): string | undefined { return this.brief.keySalt }
  /** What the sessions' launch keys are signed with; `undefined` — no brief yet, or a hub before BTN-2077. */
  runKey(): string | undefined { return this.brief.runKey }
  hubServers(): string[] { return this.brief.hubServers ?? [] }
  hubMissing(): Record<string, string[]> { return this.brief.hubMissing ?? {} }
  cliConsent(): string[] { return this.brief.cliConsent ?? [] }
  tracker(project: string) { return this.brief.trackers?.[project] }
  /** The stdio command of a package's server on this machine in the project, where the hub names one. */
  serverOf(project: string, name: string, server: string): ServerOverride | undefined { return this.brief.servers?.[project]?.[name]?.[server] }

  warm(): WarmTask[] {
    return this.brief.warm
  }

  runOf(project: string | undefined, task: string): TaskRun | undefined {
    return project === undefined ? undefined : this.brief.runs[project]?.[task]
  }

  /** `runsStamp` of the project's task runs in this brief. */
  runsStamp(project: string): string {
    return runsStamp(this.brief.runs[project])
  }

  /** Whether the hub has read the project's tasks: an empty list is a list too. */
  lists(project: string): boolean {
    return Object.hasOwn(this.brief.tasks, project)
  }

  tasksOf(project: string): string[] {
    return this.brief.tasks[project] ?? []
  }

  /**
   * Whether the hub's trackers no longer hold the task open (BTN-1994): closed, or not listed at all, and no chain's
   * current one. `false` for a fix or a carry, for a project the hub has not read every tracker of, and from a hub
   * before BTN-1994. A project chat is dropped once the hub's active chats are told without it (EKR-215).
   */
  dropped(project: string, task: string): boolean {
    const { read, closed, tasks, current, chats } = this.brief
    if (isChatName(task)) return chats !== undefined && !chats.includes(task)
    if (read === undefined || closed === undefined || !read.includes(project)) return false
    if (isFixName(task) || isCarryName(task) || current[task] !== undefined) return false
    return !(tasks[project] ?? []).includes(task) || (closed[project] ?? []).includes(task)
  }

  demoOwns(project: string | undefined): boolean {
    return project !== undefined && this.brief.demo.includes(project)
  }

  report(project: string, task: string): CheckReport | undefined {
    return this.brief.reports[project]?.[task]
  }

  reported(project: string): string[] {
    return Object.keys(this.brief.reports[project] ?? {})
  }

  /** The project of a task: the one whose list has it, else the project a fix or carry name gives, else a chain's current one. */
  projectOf(task: string): string | undefined {
    const { tasks, config, current } = this.brief
    for (const [project, ids] of Object.entries(tasks)) if (ids.includes(task)) return project
    const fixed = isFixName(task)
      ? projectOfFix(config.keys, task)
      : isCarryName(task)
        ? projectOfCarry(config.keys, (from) => config.settings[from]?.mergeInto ?? undefined, task)
        : undefined
    return fixed ?? current[task]
  }
}
