import { fail } from '../notice/notice.js'
import type { LeakAction, LeakApplyItem, LeakServer, LoadKind } from '../stats/leaks.js'
import type { LeakChoices } from './choices.js'

export interface LeakApplyDeps {
  choices: LeakChoices
  /** By the name a session's tools carry, the enabled package each MCP server of the project comes from. */
  owners: (project: string) => Record<string, { pkg: string; server: string }>
  /** The servers of the project's tracker, by their name in a package: never turned off from here. */
  trackerServers: (project: string) => string[]
  turnOff: (project: string, pkg: string) => void
  hiddenSkills: () => string[]
  /** Even Keel's "Hidden skills", whole: shared by every project. */
  hideSkills: (names: string[]) => void
  now?: () => Date
}

/** The MCP servers the Leaks page may turn off: those of a package, the tracker's marked. */
export function leakServers(deps: Pick<LeakApplyDeps, 'owners' | 'trackerServers'>, project: string): Record<string, LeakServer> {
  const tracker = deps.trackerServers(project)
  return Object.fromEntries(Object.entries(deps.owners(project)).map(([name, owner]) => [name, { pkg: owner.pkg, tracker: tracker.includes(owner.server) }]))
}

/**
 * The "Connected but barely used" window's "Apply" (BTN-2032): an MCP server off — its package off in the project's
 * set; a skill off — into the hidden skills; postpone and keep — the project's choice. A person's files stay as they
 * are. Every item is checked before anything changes.
 */
export async function applyLeaks(deps: LeakApplyDeps, project: string, items: readonly LeakApplyItem[]): Promise<void> {
  const servers = leakServers(deps, project)
  const packages: string[] = []
  for (const item of items) {
    if (item.kind !== 'mcp' || item.action !== 'off') continue
    const server = servers[item.name]
    if (server === undefined || server.tracker) throw fail('leaks.notOff', { name: item.name })
    if (!packages.includes(server.pkg)) packages.push(server.pkg)
  }
  const at = (deps.now?.() ?? new Date()).toISOString()
  const skills = items.filter((item) => item.kind === 'skill' && item.action === 'off').map((item) => item.name)
  for (const pkg of packages) deps.turnOff(project, pkg)
  const hidden = deps.hiddenSkills()
  const more = skills.filter((name) => !hidden.includes(name))
  if (more.length > 0) deps.hideSkills([...hidden, ...more])
  for (const item of items) {
    if (item.action === 'off') await deps.choices.drop(project, item.kind, item.name)
    else await deps.choices.choose(project, item.kind, item.name, item.action, at)
  }
}

const KINDS: readonly LoadKind[] = ['mcp', 'skill']
const ACTIONS: readonly LeakAction[] = ['off', 'postpone', 'keep']

/** The request's `items`, checked. */
export function leakItemsOf(value: unknown): LeakApplyItem[] {
  if (!Array.isArray(value)) throw fail('leaks.badItem', {})
  return value.map((each: unknown) => {
    const item = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>
    if (!KINDS.includes(item.kind as LoadKind) || typeof item.name !== 'string' || item.name.trim() === '' || !ACTIONS.includes(item.action as LeakAction)) throw fail('leaks.badItem', {})
    return { kind: item.kind as LoadKind, name: item.name, action: item.action as LeakAction }
  })
}
