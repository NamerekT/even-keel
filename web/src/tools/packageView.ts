import type { PackageProblem, PackagesView, PackageView, ProjectPackages } from '../../../src/state.js'
import { t } from '../i18n/index.js'

export type Transport = 'http' | 'stdio'

/** Even Keel's own tasks server (`TASKS_SERVER` of the service). */
const TASKS_SERVER = 'tasks'

const WORD = /"([^"]*)"|'([^']*)'|(\S+)/g
const HEADER = /^[\w!#$%&'*+.^`|~-]+$/
const VARIABLE = /^[A-Za-z_]\w*$/

/**
 * The entry of an MCP server from the add dialog: an address with its headers (`Name: value` lines), or a command with
 * its environment (`NAME=value` lines), split into arguments with a quoted one kept whole. `null` while anything is wrong.
 */
export function serverEntry(transport: Transport, target: string, lines: string): Record<string, unknown> | null {
  const line = target.trim()
  const pairs = serverPairs(transport, lines)
  if (line === '' || pairs === null) return null
  const extra = Object.keys(pairs).length === 0 ? {} : { [transport === 'http' ? 'headers' : 'env']: pairs }
  if (transport === 'http') return /^https?:\/\/\S+$/i.test(line) ? { type: 'http', url: line, ...extra } : null
  const [command, ...args] = [...line.matchAll(WORD)].map((match) => match[1] ?? match[2] ?? match[3]!)
  return { command, args, ...extra }
}

/** The headers or the environment lines; `null` when a line is not `Name: value` or `NAME=value`. */
export function serverPairs(transport: Transport, text: string): Record<string, string> | null {
  const [separator, name] = transport === 'http' ? [':', HEADER] : ['=', VARIABLE]
  const pairs: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const at = line.indexOf(separator)
    const key = line.slice(0, at).trim()
    if (at < 0 || !name.test(key)) return null
    pairs[key] = line.slice(at + 1).trim()
  }
  return pairs
}

/** Hold the chain for a moment after an install, and pass by themselves. */
export const PASSING = new Set<PackageProblem['kind']>(['installing', 'probing'])

/** Goes by itself: shown as a note, not an error. */
export const passes = (problem: PackageProblem) => PASSING.has(problem.kind) || (problem.kind === 'browser' && problem.notice.code === 'browser.installing')

/** A problem in a few words, as /tools shows it and a project's wait names it. */
export function problemText(problem: PackageProblem): string {
  const text = t.packages.problem
  switch (problem.kind) {
    case 'noKey':
      return text.noKey(problem.variables.map((name) => keyLabel(name, t.secrets.purpose)).join(', '))
    case 'noResponse':
      return text.noResponse(problem.servers.join(', '))
    case 'noTrackerMcp':
      return text.noTrackerMcp(problem.server)
    case 'unsupported':
      return problem.skills === true ? text.noHooks(problem.agent) : text.unsupported(problem.agent)
    case 'browser':
      if (problemCommand(problem) !== undefined) return text.browserLibraries
      return passes(problem) ? text.browserInstalling : text.browser
    case 'lost':
      return problem.marketplace === undefined ? text.lost : text.lostMarketplace(problem.marketplace)
    default:
      return text[problem.kind]
  }
}

/** The command that fixes the problem, for a person to run on the machine. */
export function problemCommand(problem: PackageProblem): string | undefined {
  return problem.kind === 'browser' && problem.notice.code === 'browser.noLibraries' ? String(problem.notice.params.command) : undefined
}

/** The project's chain waits on something that does not pass by itself. */
export function heldLong(found: ProjectPackages | undefined): boolean {
  if (found?.blocked !== true) return false
  const problems = problemsOf(found)
  return problems.length === 0 || problems.some((each) => !PASSING.has(each.kind))
}

/** The problems that hold the project's chain: of the set as a whole and of its enabled packages. */
function problemsOf(found: ProjectPackages): PackageProblem[] {
  return [...found.problems, ...Object.values(found.cells).flatMap((cell) => (cell.enabled ? cell.problems : []))].filter((each) => each.kind !== 'unsupported' && each.kind !== 'browser')
}

/** By project: the servers it was offered as they were when dismissed, joined by a comma. */
export type Dismissed = Record<string, string>

export function importOffers(view: PackagesView, projects: string[], dismissed: Dismissed): { project: string; servers: string[] }[] {
  return projects.flatMap((project) => {
    const servers = view.imports[project] ?? []
    return servers.length === 0 || dismissed[project] === servers.join(',') ? [] : [{ project, servers }]
  })
}

/** What the "Add to Claude Code" button runs, for a terminal of the user's own. */
export function marketplaceCommand(dir: string): string {
  return `claude plugin marketplace add "${dir}"`
}

const ABBREVIATIONS = new Set(['API', 'URL', 'ID', 'MCP', 'DB', 'SSH', 'CI', 'PAT'])

/** A key named for a person (`docs/design.md`, "Words, not internals"): the page's own name for it, else the variable spelled in words. */
export function keyLabel(name: string, known: Record<string, string>): string {
  const found = known[name]
  if (found !== undefined) return found
  const words = name.split('_').filter(Boolean).map((word) => (ABBREVIATIONS.has(word) ? word : word.toLowerCase()))
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export type TrackerPackage =
  /** `by` — the enabled package that brings the server, or the tasks server standing in for it (BTN-882). */
  | { state: 'brought'; server: string; by: string | null }
  /** `problem` — `brief` is off, so the chain waits (`noTrackerMcp`); `choices` — what brings the tracker's tasks, the default first. */
  | { state: 'missing'; server: string; problem: boolean; choices: TrackerChoice[] }

/** A server that brings the tracker's tasks: the catalog's installed package of it (`name`, one press turns it on), else Even Keel's plugin of it the add dialog offers (`plugin`). */
export interface TrackerChoice {
  server: string
  name: string | null
  plugin: string | null
}

/**
 * Whether the project's sessions get the tracker's MCP server from a package; `null` — the tracker has none. Where
 * Even Keel's tasks server serves the tracker it is the first choice, the tracker's own server beside it (BTN-874);
 * a server neither installed nor offered by Even Keel's marketplace is no choice.
 */
export function trackerPackage(view: PackagesView, project: string): TrackerPackage | null {
  const found = view.projects[project]
  if (found?.tracker == null) return null
  const { server, brought, through, also } = found.tracker
  if (brought) {
    const by = view.packages.find((each) => each.servers.includes(through ?? server) && found.cells[each.name]?.enabled === true)
    return { state: 'brought', server, by: by?.name ?? null }
  }
  const own = view.marketplace?.name
  const choices = [...(also === undefined ? [] : [also]), server].flatMap((each): TrackerChoice[] => {
    const name = trackerPackageOf(view, each)
    const plugin = name === null && own !== undefined && view.available.some((one) => one.plugin === each && one.marketplace === own) ? `${each}@${own}` : null
    return name === null && plugin === null ? [] : [{ server: each, name, plugin }]
  })
  return { state: 'missing', server, problem: found.problems.some((each) => each.kind === 'noTrackerMcp'), choices }
}

/** How a choice differs from the other one, in a line: Even Keel's tasks server or the tracker's own. */
export function choiceTip(choice: TrackerChoice): string {
  return choice.server === TASKS_SERVER ? t.packages.trackerChoice.tasks : t.packages.trackerChoice.own
}

/** What a choice's button says and where it goes: the plugin to add, else the installed package to turn on. */
export function choiceLabel(choice: TrackerChoice): string {
  return choice.plugin !== null ? t.packages.trackerAdd(choice.plugin) : t.packages.trackerOn(choice.name ?? choice.server)
}

/**
 * Both the tracker's own server and Even Keel's tasks server reach the project's sessions: two tool sets of one tracker
 * (BTN-874); `by` — the enabled package that brings the tasks server, which one press turns off (BTN-1028).
 */
export function trackerDoubled(view: PackagesView, project: string): { server: string; also: string; by: string | null } | null {
  const found = view.projects[project]
  const tracker = found?.tracker
  if (tracker?.both !== true || tracker.also === undefined) return null
  const by = view.packages.find((each) => each.servers.includes(tracker.also!) && found!.cells[each.name]?.enabled === true)
  return { server: tracker.server, also: tracker.also, by: by?.name ?? null }
}

/** Even Keel's logbook server (BTN-1781): a session reads the project's past sessions on any machine. */
export const LOGBOOK_SERVER = 'logbook'

/** What "Add" of the logbook offer does: turn the installed package on (`name`), else add Even Keel's plugin (`plugin`). */
export interface LogbookOffer {
  name: string | null
  plugin: string | null
}

/**
 * The logbook offered to a project (BTN-1783): with more than one machine taking its work a transcript's path in a
 * handover stops reaching the next session, so the package is offered there until it is on or the offer is dismissed.
 * On one machine nothing breaks without it: no offer, the package only stands in the catalog.
 */
export function logbookOffer(view: PackagesView, project: string, machines: number, dismissed: boolean): LogbookOffer | null {
  const found = view.projects[project]
  if (found === undefined || machines < 2 || dismissed) return null
  if (view.packages.some((each) => each.servers.includes(LOGBOOK_SERVER) && found.cells[each.name]?.enabled === true)) return null
  const name = trackerPackageOf(view, LOGBOOK_SERVER)
  const own = view.marketplace?.name
  const plugin = name === null && own !== undefined && view.available.some((each) => each.plugin === LOGBOOK_SERVER && each.marketplace === own) ? `${LOGBOOK_SERVER}@${own}` : null
  return name === null && plugin === null ? null : { name, plugin }
}

/** The catalog's installed package that brings the server, for one press to turn it on for a project; `null` — it is to be added first. */
export function trackerPackageOf(view: PackagesView, server: string): string | null {
  return view.packages.find((each) => each.installed && !each.removed && each.servers.includes(server))?.name ?? null
}

/** The problems that reach the project's sessions: of its enabled packages and of the set as a whole. */
export function problemCount(view: PackagesView, project: string): number {
  const found = view.projects[project]
  if (found === undefined) return 0
  return found.problems.length + Object.values(found.cells).reduce((sum, cell) => sum + (cell.enabled ? cell.problems.length : 0), 0)
}

/** By name, a removed package that a running task still holds at the end. */
export function shownPackages(view: PackagesView): PackageView[] {
  return [...view.packages].sort((a, b) => Number(a.removed) - Number(b.removed) || a.name.localeCompare(b.name))
}

export interface PendingCommand {
  name: string
  command: 'packages/install' | 'packages/update'
}

/** The catalog rows' Install and Update buttons, which Update all presses in turn (EKR-127). */
export function pendingCommands(view: PackagesView): PendingCommand[] {
  return view.packages.flatMap((pkg): PendingCommand[] => {
    if (pkg.removed || pkg.installing) return []
    if (rowNeedsInstall(pkg)) return [{ name: pkg.name, command: 'packages/install' }]
    return pkg.latest === null ? [] : [{ name: pkg.name, command: 'packages/update' }]
  })
}

/** A row offers Install, not Update: the package is not installed or its install failed. An own one that is off is installed by its switch (BTN-2223). */
export function rowNeedsInstall(pkg: PackageView): boolean {
  return pkg.offered !== true && (!pkg.installed || pkg.error !== null)
}
