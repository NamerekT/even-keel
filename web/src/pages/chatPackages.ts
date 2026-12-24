import type { ChatChoice, ChatMachineBlock } from '../../../src/chats/model.js'
import type { PackagesView } from '../../../src/state.js'
import { groupTitle, projectGroups, shortName, type PackageGroup } from '../tools/packageGroups.js'

/** A chat's own choice of packages over the project's set (BTN-1696): absent — as the level above has it. */
export type OwnPackages = Record<string, boolean>

export type OwnChoice = 'inherit' | 'on' | 'off'

/** Where a package's value comes from: the catalog's default, the project, the chat; the built-in one is always on. */
export type PackageSource = 'evenKeel' | 'project' | 'chat' | 'builtIn'

export interface ChatPackageRow {
  name: string
  label: string
  builtIn: boolean
  own: OwnChoice
  /** What the chat's session gets. */
  enabled: boolean
  source: PackageSource
  /** What it would get without the chat's own value. */
  above: { enabled: boolean; source: Exclude<PackageSource, 'chat'> }
}

export interface ChatSwitchRow extends ChatPackageRow {
  /** The title of its group in the catalog, where another row has the same label (BTN-2350). */
  origin: string | null
}

export interface ChatPackageGroup extends Pick<PackageGroup, 'kind' | 'marketplace'> {
  rows: ChatPackageRow[]
}

/**
 * The project's packages by group as a chat sees them: each with the chat's own value, the outcome and its source.
 * One not installed yet is left out: a chat's choice installs nothing (BTN-2223).
 */
export function chatPackageGroups(view: PackagesView, project: string, own: OwnPackages): ChatPackageGroup[] {
  const cells = view.projects[project]?.cells ?? {}
  const groups = projectGroups(view, project).map((group) => ({
    kind: group.kind,
    marketplace: group.marketplace,
    rows: [...group.packages, ...group.folded].filter((pkg) => pkg.offered !== true).map((pkg): ChatPackageRow => {
      const found = cells[pkg.name]
      const above = pkg.builtIn
        ? { enabled: true, source: 'builtIn' as const }
        : { enabled: found?.enabled === true, source: found?.choice === null || found?.choice === undefined ? ('evenKeel' as const) : ('project' as const) }
      const value = pkg.builtIn ? undefined : own[pkg.name]
      return {
        name: pkg.name,
        label: shortName(pkg),
        builtIn: pkg.builtIn,
        own: value === undefined ? 'inherit' : value ? 'on' : 'off',
        enabled: value ?? above.enabled,
        source: value === undefined ? above.source : 'chat',
        above,
      }
    }),
  }))
  return groups.filter((group) => group.rows.length > 0)
}

/**
 * What an open chat may switch (BTN-2320): its installed packages with an MCP server and the built-in one, on first and
 * by name within each part, those of one name in the order of the catalog's groups. A package of skills alone is not
 * here: the chat's `/` menu shows those.
 */
export function chatSwitches(view: PackagesView, project: string, own: OwnPackages): ChatSwitchRow[] {
  const shown = new Set(view.packages.filter((each) => each.builtIn || (each.installed && each.servers.length > 0)).map((each) => each.name))
  const rows = chatPackageGroups(view, project, own)
    .flatMap((group) => group.rows.map((row) => ({ ...row, origin: groupTitle(group) })))
    .filter((row) => shown.has(row.name))
  const met = new Map<string, number>()
  for (const { label } of rows) met.set(label, (met.get(label) ?? 0) + 1)
  return rows
    .map((row) => (met.get(row.label) === 1 ? { ...row, origin: null } : row))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.label.localeCompare(b.label))
}

/** The order an open list keeps, whatever is switched in it: a row must not leave from under the pointer. */
export const heldOrder = (rows: readonly ChatPackageRow[]): string[] => rows.map((row) => row.name)

/** The rows in the held order; one that came since stands at the end. */
export function inOrder<Row extends ChatPackageRow>(rows: readonly Row[], order: readonly string[]): Row[] {
  const place = (row: Row) => {
    const at = order.indexOf(row.name)
    return at === -1 ? order.length : at
  }
  return [...rows].sort((a, b) => place(a) - place(b))
}

/** The chat's own choice after a press on the row's switch: a value the project gives anyway is no choice of the chat. */
export function toggled(own: OwnPackages, row: ChatPackageRow): OwnPackages {
  const next = !row.enabled
  return withChoice(own, row.name, next === row.above.enabled ? 'inherit' : next ? 'on' : 'off')
}

const MOST_ROWS = 10.5

/** How many rows a list shows in `room` px: always a half at the end, so the cut row tells there is more below. */
export function fittingRows(room: number, rowHeight: number): number {
  return Math.min(MOST_ROWS, Math.max(1, Math.floor(room / rowHeight - 0.5)) + 0.5)
}

/** The chat's own values of packages the project no longer has: out of the catalog or removed. The session gets none. */
export function goneChoices(view: PackagesView, project: string, own: OwnPackages): { name: string; on: boolean }[] {
  const cells = view.projects[project]?.cells ?? {}
  const live = new Set(view.packages.filter((each) => !each.removed && each.offered !== true && cells[each.name] !== undefined).map((each) => each.name))
  return Object.entries(own)
    .filter(([name]) => !live.has(name))
    .map(([name, on]) => ({ name, on }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function withChoice(own: OwnPackages, name: string, choice: OwnChoice): OwnPackages {
  const { [name]: _dropped, ...rest } = own
  return choice === 'inherit' ? rest : { ...rest, [name]: choice === 'on' }
}

export const ownCount = (own: OwnPackages): number => Object.keys(own).length

/**
 * What the "New session" window sends for its pick — to make a chat or, on every change, to keep it (BTN-2045): `''` of
 * the model and the effort is the CLI's, a `null` machine the hub's pick, no own packages none sent. No account
 * or a machine that takes no chat now (BTN-2424) — none.
 */
export function pickedChoice(
  pick: { machine: string | null; block?: ChatMachineBlock | null; account: { key: string } | undefined; model: string; effort: string },
  own: OwnPackages,
): ChatChoice | undefined {
  if (pick.account === undefined || (pick.block ?? null) !== null) return undefined
  return {
    account: pick.account.key,
    model: pick.model === '' ? null : pick.model,
    effort: pick.effort === '' ? null : pick.effort,
    ...(pick.machine !== null && { machine: pick.machine }),
    ...(ownCount(own) > 0 && { packages: own }),
  }
}

/**
 * What "Continue in new session" sends (BTN-2051): the packages always, `{}` too — the new chat with none of its own,
 * where none sent would keep the old chat's.
 */
export function renewedChoice(pick: Parameters<typeof pickedChoice>[0], own: OwnPackages): ChatChoice | undefined {
  const picked = pickedChoice(pick, own)
  return picked === undefined ? undefined : { ...picked, packages: own }
}
