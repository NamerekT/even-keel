import type { CheckReports } from '../chain/checkreports.js'
import type { ChainState } from '../chain/model.js'
import type { EvenKeelConfig } from '../config.js'
import type { MachineProjectSettings } from '../link/view.js'
import type { BriefAccount } from '../machine/account-here.js'
import type { HubBrief } from '../machine/brief.js'
import type { CatalogBrief } from '../packages/follow.js'
import type { MemoryFolder } from '../memory/git/folders.js'
import { sameJson } from '../machine/facts.js'
import { warmTasks } from '../sessions/keepwarm.js'
import type { MachineLevels, TaskRun } from '../sessions/runs.js'
import { servesTasks, TASKS_SERVER } from '../taskmcp/server.js'
import { ADAPTERS } from '../tracker/adapters.js'
import { settingsOnMachine } from './machine-settings.js'

export interface BriefSources {
  config: () => EvenKeelConfig
  /** The machine's projects, each with its folder there. */
  folders: () => Record<string, string>
  /** The machine's own values in its projects (BTN-994); a project left out has none. */
  machineSettings?: () => Record<string, MachineProjectSettings>
  runsOf: (project: string) => Record<string, TaskRun>
  tasksOf: (project: string) => string[]
  /** The tasks of `tasksOf` already closed (BTN-1563). */
  closedOf?: (project: string) => string[]
  /** Whether the hub has read every tracker of the project (BTN-1994). */
  readOf?: (project: string) => boolean
  /** The active project chats whose pins the machine's package file may hold (EKR-215); `undefined` — not read yet. */
  chats?: () => string[] | undefined
  state: () => ChainState
  demoOwns: (project: string) => boolean
  reports: Pick<CheckReports, 'ofProject'>
  hubServers?: () => string[]
  hubMissing?: () => Record<string, string[]>
  /** The providers the hub consented to a checked CLI copy of (BTN-1516). */
  cliConsent?: () => string[]
  tracker?: (project: string) => TrackerServer | undefined
  /** The hub's catalog of these projects' packages, for a machine elsewhere (BTN-1299); the own machine shares the hub's file. */
  catalog?: (projects: string[]) => CatalogBrief
  /** Whose account each of the hub's account folders is (BTN-1311), for the machine to find its own folder of it. */
  accounts?: () => Record<string, BriefAccount>
  /** By the hub's folder, the machine's folder linked to it by hand (EKR-170); a machine elsewhere only. */
  links?: () => Record<string, string>
  /** The machine's own launch levels (BTN-2106); a machine elsewhere only. */
  levels?: () => MachineLevels
  /** The salt `accounts` prints keys on (EKR-159). */
  keySalt?: string
  /** The secret the sessions' launch keys are signed with (BTN-2077). */
  runKey?: string
  /** The machine's folders bound to projects' memory beyond its pool (BTN-1648); a machine elsewhere only. */
  memory?: () => MemoryFolder[]
  /** The machine's "Own configuration" (BTN-1745); a machine elsewhere only, the own one reads the hub's store. */
  ownConfig?: () => boolean
  /** The address of the hub's page by an outside name (BTN-2377), `null` — none known; a machine elsewhere only. */
  page?: () => string | null
}

export type TrackerServer = { server: string; required: boolean; also?: string }

/**
 * The tracker MCP server the project's sessions need, read from the hub's config: the brief's `trackers`, and a new
 * project's tasks package before any brief names it (EKR-195). `undefined` — a project unknown or its tracker without one.
 */
export function trackerServer(config: EvenKeelConfig, briefOn: (project: string) => boolean, project: string): TrackerServer | undefined {
  const adapter = ADAPTERS[config.trackers[project] ?? '']
  const server = adapter?.mcpServer
  if (server === undefined) return undefined
  return { server, required: !briefOn(project), ...(server !== TASKS_SERVER && servesTasks(adapter) ? { also: TASKS_SERVER } : {}) }
}

/** What the machine's assembly reads of the hub now (`docs/machines/seam.md`, "The brief"). */
export function hubBrief(sources: BriefSources): HubBrief {
  const config = sources.config()
  const folders = sources.folders()
  const projects = Object.keys(folders).filter((project) => Object.hasOwn(config.projects, project))
  const state = sources.state()
  const own = sources.machineSettings?.() ?? {}
  const byProject = <T>(read: (project: string) => T): Record<string, T> => Object.fromEntries(projects.map((project) => [project, read(project)]))
  const settings = { ...config.settings }
  for (const project of projects) if (own[project] !== undefined && settings[project] !== undefined) settings[project] = settingsOnMachine(settings[project], own[project])
  const servers = Object.fromEntries(projects.flatMap((project) => (own[project]?.servers === undefined ? [] : [[project, own[project].servers]])))
  const chats = sources.chats?.()
  const page = sources.page?.() ?? null
  const current: Record<string, string> = {}
  for (const chain of state.active) if (chain.current !== null && projects.includes(chain.project)) current[chain.current.task] = chain.project
  return {
    active: state.active.filter((chain) => projects.includes(chain.project)).map(({ project, paused }) => ({ project, paused })),
    ...(sources.accounts === undefined ? {} : { accounts: sources.accounts() }),
    ...(sources.links === undefined ? {} : { links: sources.links() }),
    ...(sources.levels === undefined ? {} : { levels: sources.levels() }),
    ...(sources.keySalt === undefined ? {} : { keySalt: sources.keySalt }),
    ...(sources.runKey === undefined ? {} : { runKey: sources.runKey }),
    hubServers: sources.hubServers?.() ?? [],
    ...(sources.hubMissing === undefined ? {} : { hubMissing: sources.hubMissing() }),
    ...(sources.cliConsent === undefined ? {} : { cliConsent: sources.cliConsent() }),
    trackers: Object.fromEntries(projects.flatMap((project) => { const tracker = sources.tracker?.(project); return tracker === undefined ? [] : [[project, tracker]] })),
    ...(sources.catalog === undefined ? {} : { packages: sources.catalog(projects) }),
    config: { ...config, projects: Object.fromEntries(projects.map((project) => [project, folders[project]!])), settings },
    servers,
    runs: byProject(sources.runsOf),
    tasks: byProject(sources.tasksOf),
    ...(sources.closedOf === undefined ? {} : { closed: byProject(sources.closedOf) }),
    ...(sources.readOf === undefined ? {} : { read: projects.filter(sources.readOf) }),
    ...(chats === undefined ? {} : { chats }),
    current,
    demo: projects.filter(sources.demoOwns),
    unattended: state.unattended,
    trimTools: state.trimTools,
    warm: warmTasks(state),
    reports: byProject((project) => sources.reports.ofProject(project)),
    ...(sources.memory === undefined ? {} : { memory: sources.memory().filter((each) => Object.hasOwn(config.projects, each.project)) }),
    ...(sources.ownConfig?.() === true ? { ownConfig: true as const } : {}),
    ...(page === null ? {} : { page }),
  }
}

/**
 * Sends the machine the hub's brief when it changed since the one it took. A failed send is sent again at the next
 * `send`; `forget` — a new connection of the machine, whose process may hold no brief at all.
 */
export class BriefSender {
  private sent: HubBrief | undefined
  private sending: Promise<void> = Promise.resolve()

  constructor(
    private readonly build: () => HubBrief,
    private readonly tell: (brief: HubBrief) => Promise<void>,
  ) {}

  send(): Promise<void> {
    const run = this.sending.then(async () => {
      const brief = this.build()
      if (this.sent !== undefined && sameJson(this.sent, brief)) return
      this.sent = brief
      try {
        await this.tell(brief)
      } catch (error) {
        this.sent = undefined
        throw error
      }
    })
    this.sending = run.catch(() => {})
    return run
  }

  forget(): void {
    this.sent = undefined
  }
}
