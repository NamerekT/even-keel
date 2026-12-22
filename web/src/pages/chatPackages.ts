import type { ChatChoice } from '../../../src/chats/model.js'
import type { PackagesView } from '../../../src/state.js'
import { projectGroups, shortName, type PackageGroup } from '../tools/packageGroups.js'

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
 * the model and the effort is the CLI's, a `null` machine the hub's pick, no own packages none sent. No account — none.
 */
export function pickedChoice(
  pick: { machine: string | null; account: { key: string } | undefined; model: string; effort: string },
  own: OwnPackages,
): ChatChoice | undefined {
  if (pick.account === undefined) return undefined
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
